using System;
using System.Diagnostics;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Threading;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using System.Reflection;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("gAlgame")]
[assembly: AssemblyProduct("gAlgame")]
[assembly: AssemblyDescription("AI 视觉小说工作台")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace GAlgame;

internal static class Program
{
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int command);
    [STAThread] private static void Main()
    {
        using var single = new Mutex(true, @"Local\gAlgame.Desktop.452b8125", out bool owner);
        if (!owner)
        {
            foreach (var other in Process.GetProcessesByName("gAlgame"))
            {
                var handle = other.MainWindowHandle;
                if (handle == IntPtr.Zero) continue;
                if (IsIconic(handle)) ShowWindow(handle, 9);
                SetForegroundWindow(handle);
                break;
            }
            return;
        }
        try
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using var window = new Studio();
            Application.Run(window);
        }
        catch (Exception ex) { MessageBox.Show("无法启动，请检查安装文件和目录权限。\n" + ex.Message, "gAlgame", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }
}

internal sealed class Studio : Form
{
    private readonly Service service = new();
    private readonly WebView2 view = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(248,249,251) };
    private readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    private FormWindowState previousState;
    private Rectangle previousBounds;
    private bool fullscreen, closing, canClose;
    internal Studio()
    {
        Text = "gAlgame";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        var area = Screen.PrimaryScreen.WorkingArea;
        MinimumSize = new Size(Math.Min(area.Width, 520), Math.Min(area.Height, 380));
        Size = new Size(Math.Min(1510, area.Width * 9/10), Math.Min(960, area.Height * 9/10));
        BackColor = view.DefaultBackgroundColor;
        Controls.Add(view);
        Shown += async (_, _) => {
            try { await StartAsync(); }
            catch (Exception ex)
            {
                if (!closing) Fail("桌面工作台启动失败，请检查目录写入权限和 WebView2 运行时。\n" + ex.Message);
            }
        };
        FormClosing += BeforeClose;
        FormClosed += (_, _) => { view.Dispose(); service.Dispose(); };
    }

    private void Fail(string message)
    {
        if (closing || IsDisposed) return;
        MessageBox.Show(this, message, "gAlgame", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        canClose = true;
        Close();
    }

    private async Task StartAsync()
    {
        string data = Path.Combine(root, "data");
        Workspace.EnsureDirectory(data);
        Workspace.EnsureDirectory(Path.Combine(root, "config"));
        var files = new Workspace(data);
        service.Stopped += () => {
            if (!closing && IsHandleCreated) BeginInvoke(new Action(() => Fail("后台服务已退出，请重新启动 gAlgame。")));
        };
        var connection = await service.StartAsync(root);
        if (closing) return;
        var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(data, "library"),
            new CoreWebView2EnvironmentOptions { Language = "zh-CN" });
        if (closing) return;
        await view.EnsureCoreWebView2Async(env);
        if (closing) return;
        var web = view.CoreWebView2;
        web.Settings.AreDevToolsEnabled = false;
        web.Settings.AreHostObjectsAllowed = false;
        web.Settings.AreBrowserAcceleratorKeysEnabled = false;
        web.Settings.IsStatusBarEnabled = false;
        web.Settings.IsSwipeNavigationEnabled = false;
        web.Settings.IsPasswordAutosaveEnabled = false;
        web.Settings.IsGeneralAutofillEnabled = false;
        web.Settings.IsZoomControlEnabled = false;
        web.Settings.IsWebMessageEnabled = true;
        web.WebMessageReceived += (_, e) => {
            if (!e.Source.StartsWith(Workspace.Origin + "/", StringComparison.Ordinal)) return;
            string folder = e.WebMessageAsJson == "\"config\"" ? "config" :
                e.WebMessageAsJson == "\"data\"" ? "data" : null;
            if (folder == null) return;
            try {
                var target = Path.Combine(root, folder);
                Workspace.EnsureDirectory(target);
                Process.Start(new ProcessStartInfo(target) { UseShellExecute = true, Verb = "open" });
            } catch (Exception) {
                MessageBox.Show(this, "无法打开个人目录。", "gAlgame");
            }
        };
        web.SetVirtualHostNameToFolderMapping("galgame.invalid", Path.Combine(root, "runtime", "view"),
            CoreWebView2HostResourceAccessKind.Deny);
        files.Connect(web);
        web.NavigationStarting += (_, e) => {
            if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) ||
                uri.GetLeftPart(UriPartial.Authority) != Workspace.Origin ||
                (uri.AbsolutePath != "/" && uri.AbsolutePath != "/index.html")) e.Cancel = true;
        };
        web.NewWindowRequested += (_, e) => {
            e.Handled = true;
            if (e.IsUserInitiated && Uri.TryCreate(e.Uri, UriKind.Absolute, out var dest) &&
                (dest.Scheme == "https" || dest.Scheme == "http"))
                try { Process.Start(new ProcessStartInfo(dest.AbsoluteUri) { UseShellExecute = true }); } catch { }
        };
        web.ContainsFullScreenElementChanged += (_, _) => ChangeFullscreen(web.ContainsFullScreenElement);
        web.ProcessFailed += (_, e) => {
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                Fail("界面进程意外退出。请重新启动 gAlgame。");
        };
        var init = File.ReadAllText(Path.Combine(root, "runtime", "service", "bootstrap.js"));
        await web.AddScriptToExecuteOnDocumentCreatedAsync(init.Replace("__SESSION__", connection));
        web.Navigate(Workspace.Origin + "/index.html");
    }

    private void ChangeFullscreen(bool enter)
    {
        if (fullscreen == enter) return;
        fullscreen = enter;
        if (enter)
        {
            previousState = WindowState;
            previousBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            var bounds = Screen.FromControl(this).Bounds;
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = bounds;
        }
        else
        {
            FormBorderStyle = FormBorderStyle.Sizable;
            Bounds = previousBounds;
            WindowState = previousState;
        }
    }

    private async void BeforeClose(object sender, FormClosingEventArgs e)
    {
        if (canClose || view.CoreWebView2 == null || e.CloseReason == CloseReason.WindowsShutDown)
        {
            closing = true;
            return;
        }
        e.Cancel = true;
        if (closing) return;
        closing = true;
        try {
            view.Enabled = false;
            await view.ExecuteScriptAsync("window.__finishDesktopWrites?.()");
            for (int i = 0; ; ++i)
            {
                var state = await view.ExecuteScriptAsync("window.__writingDesktop === true ? 'saving' : window.__desktopExitIssue");
                string warning;
                if (state == "\"failed\"") warning = "最近的修改未能保存。仍要退出吗？";
                else if (state == "\"busy\"") warning = "导入或生成尚未完成。仍要退出吗？";
                else if (state != "\"saving\"") break;
                else if (i == 100) warning = "仍有资料正在写入，强制关闭可能丢失最近的修改。确定退出吗？";
                else
                {
                    await Task.Delay(100);
                    continue;
                }

                var choice = MessageBox.Show(this, warning,
                    "gAlgame", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2);
                if (choice == DialogResult.Yes) break;
                closing = false;
                view.Enabled = true;
                return;
            }
        } catch (Exception) { }
        canClose = true;
        BeginInvoke(new Action(Close));
    }
}
