using System;
using System.IO;
using System.Reflection;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;

namespace GAlgame;

// Only run from a disposable install. Load the installed WinForms shell itself.
internal static class DesktopTests
{
    [STAThread]
    static int Main(string[] args)
    {
        var root = AppDomain.CurrentDomain.BaseDirectory;
        if (!File.Exists(Path.Combine(root, ".disposable-tests")) || args.Length != 1) return 2;
        int result = 1;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var app = Assembly.LoadFrom(Path.Combine(root,"gAlgame.exe"));
        using var form = (Form)Activator.CreateInstance(app.GetType("GAlgame.Studio"), true);
        var view = form.Controls.OfType<WebView2>().Single();
        form.ShowInTaskbar = false;
        form.Opacity = 0;
        view.CoreWebView2InitializationCompleted += (_, init) => {
            if (!init.IsSuccess) { Console.WriteLine(init.InitializationException); return; }
            var core = view.CoreWebView2;
            core.Settings.AreDefaultScriptDialogsEnabled = false;
            core.ScriptDialogOpening += (_, dlg) => { Console.WriteLine("dialog " + dlg.Message.Substring(0,Math.Min(120,dlg.Message.Length))); };
            core.WebResourceResponseReceived += (_, res) => {
                if (res.Response.StatusCode >= 400) Console.WriteLine("HTTP " + res.Response.StatusCode + " " + new Uri(res.Request.Uri).AbsolutePath);
            };
            core.NavigationCompleted += (_, nav) => Console.WriteLine("Navigation: " + nav.WebErrorStatus);
            core.AddScriptToExecuteOnDocumentCreatedAsync(@"window.faults=[];
              addEventListener('error',e=>faults.push(e.message+' '+e.filename+':'+e.lineno));
              addEventListener('unhandledrejection',e=>faults.push(String(e.reason)));");
        };
        form.Shown += async (_,__) => {
            try {
                for (int i = 0; i < 160; ++i)
                {
                    await Task.Delay(120);
                    if(view.CoreWebView2 == null) continue;
                    var ready = await view.ExecuteScriptAsync("!!window.__finishDesktopWrites");
                    if(ready == "true") break;
                    if(i == 159) throw new Exception("Boot failure " + await view.ExecuteScriptAsync("[location.href,document.querySelector('#app')?.textContent?.trim()?.slice(0,70), window.faults]"));
                }
                var script = File.ReadAllText(Path.Combine(root, "test.js"));
                var fixture = Path.Combine(root, "fixture.zip");
                var useModel = args[0] == "story" && File.Exists(fixture);
                if (useModel) {
                    // Avoid overflowing ExecuteScript's single-message limit on 8K models.
                    var bytes = File.ReadAllBytes(fixture);
                    const int chunk = 384 * 1024;
                    await view.ExecuteScriptAsync("window.qaLiveModel=[]");
                    for (int offset=0;offset<bytes.Length;offset+=chunk) {
                        var part = Convert.ToBase64String(bytes, offset, Math.Min(chunk,bytes.Length-offset));
                        await view.ExecuteScriptAsync("window.qaLiveModel.push('" + part + "')");
                    }
                }
                await view.ExecuteScriptAsync("window.round='" + args[0] + "'; (async()=>{" + script + "})().then(()=>window.outcome='ok',e=>window.outcome=String(e)+' '+e.stack);");
                string last = null;
                for(int i=0;i<(useModel ? 1450 : 300);i++)
                {
                    await Task.Delay(100);
                    var step = await view.ExecuteScriptAsync("window.step");
                    if (step != last) { Console.WriteLine(step); last=step; }
                    var status = await view.ExecuteScriptAsync("window.outcome");
                    if (status=="null") continue;
                    Console.WriteLine("Result: "+status);
                    Console.WriteLine("Page faults: "+ await view.ExecuteScriptAsync("window.faults"));
                    if (status=="\"ok\"" && await view.ExecuteScriptAsync("window.faults.length")=="0") result=0;
                    break;
                }
            }
            catch(Exception ex) {Console.WriteLine(ex);}
            finally {form.Close();}
        };
        Application.Run(form);
        return result;
    }
}
