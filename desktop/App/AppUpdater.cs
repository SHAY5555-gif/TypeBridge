using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace TypeBridge.Desktop;

// In-app updater: downloads the published release zip, verifies its SHA-256,
// and swaps the install folder from a helper script after this process exits.
public static class AppUpdater
{
    public static bool IsTrustedReleaseUrl(string value)
    {
        if (!Uri.TryCreate(value ?? "", UriKind.Absolute, out var uri)) return false;
        return uri.Scheme == Uri.UriSchemeHttps
            && (string.Equals(uri.Host, "github.com", StringComparison.OrdinalIgnoreCase)
                || uri.Host.EndsWith(".githubusercontent.com", StringComparison.OrdinalIgnoreCase));
    }

    public static string InstallDirectory => AppContext.BaseDirectory.TrimEnd('\\', '/');

    public static bool CanWriteInstallDirectory()
    {
        try
        {
            string probe = Path.Combine(InstallDirectory, ".update-probe-" + Guid.NewGuid().ToString("N"));
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            return true;
        }
        catch
        {
            return false;
        }
    }

    public static async Task<string> DownloadAndStageAsync(string url, string sha256, Action<double> progress, CancellationToken token)
    {
        if (!IsTrustedReleaseUrl(url)) throw new InvalidOperationException("UPDATE_URL_UNTRUSTED");
        string expected = (sha256 ?? "").Trim().ToLowerInvariant();
        if (expected.Length != 64) throw new InvalidOperationException("UPDATE_CHECKSUM_MISSING");
        if (!File.Exists(Path.Combine(InstallDirectory, "TypeBridge.exe"))) throw new InvalidOperationException("UPDATE_INSTALL_NOT_FOUND");
        if (!CanWriteInstallDirectory()) throw new InvalidOperationException("UPDATE_REQUIRES_ADMIN");

        string work = Path.Combine(Path.GetTempPath(), "TypeBridge-update-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(work);
        string zipPath = Path.Combine(work, "update.zip");

        using (var client = new HttpClient { Timeout = TimeSpan.FromMinutes(20) })
        {
            client.DefaultRequestHeaders.UserAgent.ParseAdd("TypeBridge-Updater");
            using var response = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, token);
            response.EnsureSuccessStatusCode();
            long total = response.Content.Headers.ContentLength ?? 0;
            await using var source = await response.Content.ReadAsStreamAsync(token);
            await using var target = File.Create(zipPath);
            byte[] buffer = new byte[256 * 1024];
            long done = 0;
            int read;
            while ((read = await source.ReadAsync(buffer.AsMemory(0, buffer.Length), token)) > 0)
            {
                await target.WriteAsync(buffer.AsMemory(0, read), token);
                done += read;
                if (total > 0) progress?.Invoke(Math.Min(0.95, (double)done / total * 0.95));
            }
        }

        string actual;
        using (var stream = File.OpenRead(zipPath))
        {
            actual = Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
        }
        if (!string.Equals(actual, expected, StringComparison.Ordinal))
        {
            try { Directory.Delete(work, true); } catch { }
            throw new InvalidOperationException("UPDATE_CHECKSUM_MISMATCH");
        }

        string extracted = Path.Combine(work, "x");
        ZipFile.ExtractToDirectory(zipPath, extracted);
        string staged = Path.Combine(extracted, "TypeBridge");
        if (!File.Exists(Path.Combine(staged, "TypeBridge.exe")) || !File.Exists(Path.Combine(staged, "server", "index.mjs")))
        {
            try { Directory.Delete(work, true); } catch { }
            throw new InvalidOperationException("UPDATE_PACKAGE_INVALID");
        }
        progress?.Invoke(1.0);
        return staged;
    }

    private static string Quote(string value) => "'" + (value ?? "").Replace("'", "''") + "'";

    // Writes and starts a hidden helper that waits for this app to exit, replaces the files, and relaunches.
    public static void LaunchSwapAndRestart(string stagedDirectory)
    {
        string install = InstallDirectory;
        string work = Path.GetDirectoryName(Path.GetDirectoryName(stagedDirectory)) ?? stagedDirectory;
        string script = Path.Combine(work, "apply-update.ps1");
        var sb = new StringBuilder();
        sb.AppendLine("$ErrorActionPreference = 'SilentlyContinue'");
        sb.AppendLine("$appPid = " + Environment.ProcessId);
        sb.AppendLine("$install = " + Quote(install));
        sb.AppendLine("$staged = " + Quote(stagedDirectory));
        sb.AppendLine("$work = " + Quote(work));
        sb.AppendLine("Wait-Process -Id $appPid -Timeout 40");
        sb.AppendLine("Get-Process -Id $appPid -ErrorAction SilentlyContinue | Stop-Process -Force");
        sb.AppendLine("Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($install, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }");
        sb.AppendLine("Start-Sleep -Milliseconds 700");
        sb.AppendLine("& robocopy $staged $install /E /R:5 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null");
        sb.AppendLine("Start-Process -FilePath (Join-Path $install 'TypeBridge.exe') -ArgumentList '--tray' -WorkingDirectory $install");
        sb.AppendLine("Start-Sleep -Seconds 3");
        sb.AppendLine("Remove-Item -LiteralPath $work -Recurse -Force");
        File.WriteAllText(script, sb.ToString(), new UTF8Encoding(true));

        Process.Start(new ProcessStartInfo
        {
            FileName = "powershell.exe",
            Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + script + "\"",
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = work,
        });
    }
}
