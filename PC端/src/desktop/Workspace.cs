using System;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

namespace GAlgame;

// Only these collections are addressed from the renderer. Never accept a path from a card or plugin.
internal sealed class Workspace
{
    internal const string Origin = "https://galgame.invalid";
    private const string Prefix = "https://workspace.invalid/";
    private static readonly string[] Groups = {
        "userCards", "characters", "worldBooks", "workflows", "stories", "saves", "plugins", "appearance"
    };
    private static readonly Regex Digest = new(@"\A[a-f0-9]{64}\z");
    private readonly string root;
    private readonly JavaScriptSerializer json = new() { MaxJsonLength = 8192 };
    private readonly UTF8Encoding utf8 = new(false);
    internal Workspace(string dir)
    {
        root = dir;
        foreach (var group in Groups.Concat(new[] { "unpacked", "exports", "library" }))
            EnsureDirectory(Path.Combine(root, group));
    }

    internal static void EnsureDirectory(string path)
    {
        var info = Directory.CreateDirectory(path);
        if ((info.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new IOException("应用数据目录不能是链接。");
    }

    internal void Connect(CoreWebView2 web)
    {
        web.AddWebResourceRequestedFilter(Prefix + "*", CoreWebView2WebResourceContext.All,
            CoreWebView2WebResourceRequestSourceKinds.All);
        web.WebResourceRequested += async (_, args) => {
            var request = args.Request;
            if (!request.Uri.StartsWith(Prefix, StringComparison.Ordinal)) return;
            using var wait = args.GetDeferral();
            int status = 403;
            byte[] response = Array.Empty<byte>();
            try
            {
                var pieces = request.Uri.Substring(Prefix.Length).Split('/');
                var method = request.Method;
                if (web.Source.StartsWith(Origin + "/", StringComparison.Ordinal)
                    && request.Headers.Contains("Origin") && request.Headers.GetHeader("Origin") == Origin)
                {
                    // The WebView COM request stream must be consumed on its STA.
                    byte[] content = null;
                    if (method == "POST")
                    {
                        using var buffer = new MemoryStream();
                        request.Content.CopyTo(buffer);
                        content = buffer.ToArray();
                    }
                    response = await Task.Run(() => Dispatch(method, pieces, content));
                    status = 200;
                }
            }
            catch (Exception) { status = 500; }
            try {
                args.Response = web.Environment.CreateWebResourceResponse(new MemoryStream(response), status,
                    status == 200 ? "OK" : "Storage error",
                    "Access-Control-Allow-Origin: " + Origin + "\r\nContent-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff");
            } catch (InvalidOperationException) { /* window closed */ }
        };
    }

    private static string Hash(byte[] bytes)
    {
        using var sha = SHA256.Create();
        return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
    }

    private void WriteAtomic(string dest, byte[] content)
    {
        string temp = dest + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                file.Write(content, 0, content.Length);
                file.Flush(true);
            }
            if (File.Exists(dest)) File.Replace(temp, dest, null);
            else File.Move(temp, dest);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    private byte[] Dispatch(string method, string[] parts, byte[] content)
    {
        var group = parts[0];
        if (group == "credential" && method == "POST" && parts.Length == 2 && content?.Length is > 0 and <= 1048576)
        {
            var purpose = utf8.GetBytes("gAlgame/connection/v1");
            string result = parts[1] switch
            {
                "seal" => Convert.ToBase64String(ProtectedData.Protect(content, purpose, DataProtectionScope.CurrentUser)),
                "open" => utf8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(utf8.GetString(content)), purpose, DataProtectionScope.CurrentUser)),
                _ => throw new ArgumentException()
            };
            return utf8.GetBytes(new JavaScriptSerializer().Serialize(result));
        }
        if (group == "index" && method == "GET" && parts.Length == 1)
        {
            string index = Path.Combine(root, "index.json");
            return File.Exists(index) ? File.ReadAllBytes(index) : utf8.GetBytes("null");
        }
        if (group == "commit" && method == "POST" && parts.Length == 1)
        {
            var refs = json.Deserialize<Dictionary<string, string>>(utf8.GetString(content));
            if (refs.Count != Groups.Length || !Groups.All(g => refs.ContainsKey(g) && Digest.IsMatch(refs[g])
                && File.Exists(Path.Combine(root, g, refs[g] + ".json")))) throw new InvalidDataException();
            string index = Path.Combine(root, "index.json");
            if (!File.Exists(index) || !File.ReadAllBytes(index).SequenceEqual(content)) WriteAtomic(index, content);
            foreach (var key in Groups)
            {
                string dir = Path.Combine(root, key);
                EnsureDirectory(dir);
                foreach (string old in Directory.EnumerateFiles(dir, "*.json"))
                {
                    string name = Path.GetFileNameWithoutExtension(old);
                    if (Digest.IsMatch(name) && name != refs[key]) File.Delete(old);
                }
            }
            return utf8.GetBytes("{}");
        }
        if (!Groups.Contains(group)) throw new ArgumentException();
        string folder = Path.Combine(root, group);
        EnsureDirectory(folder);
        if (method == "GET" && parts.Length == 2 && Digest.IsMatch(parts[1]))
        {
            byte[] bytes = File.ReadAllBytes(Path.Combine(folder, parts[1] + ".json"));
            if (Hash(bytes) != parts[1]) throw new InvalidDataException();
            return bytes;
        }
        if (method != "POST" || parts.Length != 1 || content == null || content.Length < 2) throw new ArgumentException();
        string id = Hash(content);
        string path = Path.Combine(folder, id + ".json");
        if (!File.Exists(path)) WriteAtomic(path, content);
        return utf8.GetBytes(new JavaScriptSerializer().Serialize(new { id }));
    }
}
