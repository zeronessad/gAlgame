using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
[assembly: AssemblyTitle("卸载 gAlgame")]
[assembly: AssemblyProduct("gAlgame")]
[assembly: AssemblyVersion("1.0.0.0")]
internal static class RemoveApp
{
    [STAThread] static int Main(string[] args)
    {
        var path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "runtime", "uninstall", "unins000.exe");
        try
        {
            var options = new System.Collections.Generic.List<string>();
            foreach (var arg in args) {
                switch (arg.ToUpperInvariant()) {
                    case "/SILENT": case "/VERYSILENT": case "/NORESTART": case "/SUPPRESSMSGBOXES":
                    case "/PURGEDATA=1": options.Add(arg); break;
                }
            }
            Process.Start(new ProcessStartInfo(path, string.Join(" ", options))
                { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
            return 0;
        }
        catch (Exception) {
            MessageBox.Show("未找到完整的卸载记录，请先用原安装包修复。", "gAlgame");
            return 1;
        }
    }
}
