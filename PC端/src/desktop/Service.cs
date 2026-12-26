using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

namespace GAlgame;

// Close the whole service tree, including external stdio plugins, even after a shell crash.
internal sealed class Service : IDisposable
{
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool SetInformationJobObject(SafeFileHandle job, int info, IntPtr data, uint length);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);
    private SafeFileHandle job;
    private Process process;
    private bool closing;
    public event Action Stopped;
    internal async Task<string> StartAsync(string root)
    {
        var runtime = Path.Combine(root, "runtime");
        var info = new ProcessStartInfo(Path.Combine(runtime, "node.exe"), "--disable-warning=ExperimentalWarning service/desktop.mjs")
        {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = runtime,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        foreach (var name in new [] { "NODE_OPTIONS", "NODE_PATH", "NODE_DEBUG", "PORT", "GALGAME_MCP_TOKEN", "GALGAME_MCP_URL" })
            info.EnvironmentVariables.Remove(name);
        info.EnvironmentVariables["PATH"] = runtime + ";" + info.EnvironmentVariables["PATH"];
        process = Process.Start(info);
        process.ErrorDataReceived += (_, _) => { };
        process.BeginErrorReadLine();
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on win-x64. LimitFlags at offset 16.
        job = CreateJobObject(IntPtr.Zero, null);
        var limits = Marshal.AllocHGlobal(144);
        try {
            Marshal.Copy(new byte[144], 0, limits, 144);
            Marshal.WriteInt32(limits, 16, 0x2000); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if (job.IsInvalid || !SetInformationJobObject(job, 9, limits, 144) || !AssignProcessToJobObject(job, process.Handle))
                throw new IOException("无法创建独立的后台服务进程组。");
        }
        finally { Marshal.FreeHGlobal(limits); }

        var line = process.StandardOutput.ReadLineAsync();
        if (await Task.WhenAny(line, Task.Delay(15000)) != line) throw new IOException("本机服务启动超时。");
        var value = await line ?? "";
        if (!Regex.IsMatch(value, @"\A[0-9]{1,5}:[0-9a-f]{64}\z")) throw new IOException("本机服务启动失败，请修复安装。");
        process.Exited += (_, _) => { if (!closing) Stopped?.Invoke(); };
        process.EnableRaisingEvents = true;
        return value;
    }

    public void Dispose()
    {
        closing = true;
        if (process != null)
        {
            try {
                process.StandardInput.Close();
                if (!process.WaitForExit(1200)) process.Kill();
            } catch (InvalidOperationException) { }
            process.Dispose();
            process = null;
        }
        job?.Dispose();
    }
}
