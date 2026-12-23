// Driver inventory and Snappy Driver Installer Origin (SDIO, GPLv3, a separate program) as the second driver source.
// Windows Update is the normal source. SDIO runs only when an administrator starts it, and only for devices that have no driver:
// it fetches its driver packs over BitTorrent, so it must never run by itself on the company network.
// The archive and the program are pinned by SHA-256; both were checked against the author's code signature on 23 Dec 2026.
// Its commands are in "SDIO Reference Manual.pdf" (chapter Scripting) inside the archive.
using System.Diagnostics;
using System.IO.Compression;
using System.Management;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text.Json.Nodes;
using Nexus.Common;

namespace Nexus.Agent;

sealed class DriversManager
{
    public const string SdioUrl = "https://glenn.delahoy.com/downloads/sdio/SDIO_2.0.10.898.zip";
    public const string SdioSha256 = "a1b8a52c453be538457b9d3b74deefc5eda22943e8b19c62a610e60ac8cef6b1";
    const string SdioExeName = "SDIO_x64_R898.exe";
    const string SdioExeSha256 = "f731b7dbbdf03ba5752a14acd3244210a8400a9f5ffafe4a51489082f9fd247e";
    public const string SdioDir = @"C:\ProgramData\NexusGrid\Drivers\sdio";
    const string SdioZipName = "SDIO_2.0.10.898.zip";

    /// <summary>What SDIO is told to do. dry = everything except the installation itself.</summary>
    static string Script(bool dry) => string.Join("\r\n",
        "verbose 384", "logdir logs", "logging on", "drpdir drivers", "indexdir indexes", @"extractdir C:\ProgramData\NexusGrid\Drivers\tmp",
        "enableinstall " + (dry ? "off" : "on"), "init", "checkupdates", "onerror goto :failed", "get indexes", "onerror goto :failed", "init",
        "select missing", "install", "onerror goto :failed", "echo NEXUS-DONE", "end", ":failed", "echo NEXUS-FAILED", "end", "");

    readonly SemaphoreSlim _gate = new(1, 1);

    public JsonObject ListDevicesAndDrivers()
    {
        var problems = new Dictionary<string, (int code, string status, string name)>(StringComparer.OrdinalIgnoreCase);
        try
        {
            using var errSearcher = new ManagementObjectSearcher(@"root\cimv2",
                "SELECT DeviceID, Name, ConfigManagerErrorCode, Status FROM Win32_PnPEntity");
            using var errResults = errSearcher.Get();
            foreach (ManagementObject o in errResults)
            {
                using (o)
                {
                    var id = Convert.ToString(o["DeviceID"]) ?? "";
                    if (id == "") continue;
                    int code = 0;
                    try { code = Convert.ToInt32(o["ConfigManagerErrorCode"] ?? 0); } catch { }
                    problems[id] = (code, Convert.ToString(o["Status"]) ?? "", Convert.ToString(o["Name"]) ?? "");
                }
            }
        }
        catch (Exception e)
        {
            Log.Write($"drivers pnp entities: {e.Message}");
        }

        var devices = new JsonArray();
        var problemDevices = new JsonArray();
        var seenIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        try
        {
            using var drvSearcher = new ManagementObjectSearcher(@"root\cimv2",
                "SELECT DeviceID, DeviceName, Manufacturer, DriverVersion, DriverDate, DriverProviderName, InfName, DeviceClass, IsSigned FROM Win32_PnPSignedDriver");
            using var drvResults = drvSearcher.Get();
            foreach (ManagementObject o in drvResults)
            {
                using (o)
                {
                    var name = Convert.ToString(o["DeviceName"]) ?? "";
                    var id = Convert.ToString(o["DeviceID"]) ?? "";
                    if (name == "" && id == "") continue;
                    seenIds.Add(id);

                    int errCode = 0;
                    string status = "OK";
                    if (id != "" && problems.TryGetValue(id, out var pinfo))
                    {
                        errCode = pinfo.code;
                        status = pinfo.status;
                    }

                    string drvDate = "";
                    try
                    {
                        var rawDate = Convert.ToString(o["DriverDate"]) ?? "";
                        if (rawDate.Length >= 8)
                            drvDate = $"{rawDate[..4]}-{rawDate[4..6]}-{rawDate[6..8]}";
                    }
                    catch { }

                    var item = new JsonObject
                    {
                        ["device_id"] = id,
                        ["name"] = name,
                        ["manufacturer"] = Convert.ToString(o["Manufacturer"]) ?? "",
                        ["provider"] = Convert.ToString(o["DriverProviderName"]) ?? "",
                        ["version"] = Convert.ToString(o["DriverVersion"]) ?? "",
                        ["date"] = drvDate,
                        ["inf"] = Convert.ToString(o["InfName"]) ?? "",
                        ["class"] = Convert.ToString(o["DeviceClass"]) ?? "",
                        ["signed"] = o["IsSigned"] is bool b && b,
                        ["error_code"] = errCode,
                        ["status"] = status,
                        ["has_problem"] = errCode != 0,
                        ["problem"] = errCode != 0 ? DescribeErrorCode(errCode) : "",
                    };
                    devices.Add(item);
                    if (errCode != 0) problemDevices.Add(item.DeepClone());
                }
            }
        }
        catch (Exception e)
        {
            Log.Write($"drivers signed list: {e.Message}");
            return new JsonObject
            {
                ["ok"] = false,
                ["error"] = $"Could not read installed drivers: {e.Message}",
            };
        }

        // Include any PnP device with an error code that lacked a Win32_PnPSignedDriver entry
        foreach (var (id, info) in problems)
        {
            if (info.code == 0 || seenIds.Contains(id)) continue;
            var pitem = new JsonObject
            {
                ["device_id"] = id,
                ["name"] = info.name != "" ? info.name : id,
                ["manufacturer"] = "",
                ["provider"] = "",
                ["version"] = "",
                ["date"] = "",
                ["inf"] = "",
                ["class"] = "",
                ["signed"] = false,
                ["error_code"] = info.code,
                ["status"] = info.status,
                ["has_problem"] = true,
                ["problem"] = DescribeErrorCode(info.code),
            };
            problemDevices.Add(pitem);
        }

        var sdio = SdioStatus();
        return new JsonObject
        {
            ["ok"] = true,
            ["devices"] = devices,
            ["problems"] = problemDevices,
            ["device_count"] = devices.Count,
            ["problem_count"] = problemDevices.Count,
            ["sdio"] = sdio,
        };
    }

    public JsonObject SdioStatus()
    {
        bool ready = FindSdioExe() != null;
        return new JsonObject
        {
            ["installed"] = ready,
            ["ready"] = ready,
            ["status"] = ready ? "ready" : "not_installed",
            ["message"] = ready ? "The extra driver tool (Snappy Driver Installer Origin) is ready." : "The extra driver tool (Snappy Driver Installer Origin) is downloaded the first time IT uses it.",
            ["source_note"] = "Snappy Driver Installer Origin by Glenn Delahoy (GPLv3), a separate program.",
        };
    }

    public async Task<JsonObject> EnsureSdioAsync(CancellationToken ct)
    {
        if (!await _gate.WaitAsync(0, ct))
            return new JsonObject { ["ok"] = false, ["error"] = "Another driver job is already running." };

        var zipPath = "";
        try
        {
            if (FindSdioExe() != null) return new JsonObject { ["ok"] = true, ["sdio"] = SdioStatus() };
            EnsureSecureDirectory(Path.GetDirectoryName(SdioDir)!);
            if (Directory.Exists(SdioDir)) Directory.Delete(SdioDir, true);       // never run anything that was already lying there
            EnsureSecureDirectory(SdioDir);

            var tmpDir = Path.Combine(Path.GetDirectoryName(SdioDir)!, "download");
            EnsureSecureDirectory(tmpDir);
            zipPath = Path.Combine(tmpDir, SdioZipName);

            using (var http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) })
            {
                using var res = await http.GetAsync(SdioUrl, HttpCompletionOption.ResponseHeadersRead, ct);
                if (!res.IsSuccessStatusCode)
                    return new JsonObject { ["ok"] = false, ["error"] = $"Download failed with status {(int)res.StatusCode}." };
                await using var fs = new FileStream(zipPath, FileMode.Create, FileAccess.Write, FileShare.None);
                await res.Content.CopyToAsync(fs, ct);
            }

            string actualHash;
            await using (var fs = File.OpenRead(zipPath))
            {
                actualHash = Convert.ToHexString(await SHA256.HashDataAsync(fs, ct)).ToLowerInvariant();
            }

            if (!string.Equals(actualHash, SdioSha256, StringComparison.OrdinalIgnoreCase))
            {
                try { File.Delete(zipPath); } catch { }
                Log.Write($"drivers: SDIO SHA-256 mismatch (got {actualHash})");
                return new JsonObject
                {
                    ["ok"] = false,
                    ["error"] = "Downloaded file did not match the expected SHA-256 checksum and was deleted.",
                };
            }

            var stageDir = Path.Combine(tmpDir, "unpack");
            if (Directory.Exists(stageDir)) Directory.Delete(stageDir, true);
            EnsureSecureDirectory(stageDir);

            ZipFile.ExtractToDirectory(zipPath, stageDir, overwriteFiles: true);
            try { File.Delete(zipPath); } catch { }

            CopyDirectory(stageDir, SdioDir);
            try { Directory.Delete(stageDir, true); } catch { }
            if (FindSdioExe() == null) return new JsonObject { ["ok"] = false, ["error"] = "The driver tool in the archive is not the version we checked. Nothing was run." };
            return new JsonObject { ["ok"] = true, ["sdio"] = SdioStatus() };
        }
        catch (Exception e)
        {
            if (zipPath != "" && File.Exists(zipPath))
            {
                try { File.Delete(zipPath); } catch { }
            }
            Log.Write($"drivers ensure sdio: {e.Message}");
            return new JsonObject { ["ok"] = false, ["error"] = $"Could not prepare driver tool: {e.Message}" };
        }
        finally
        {
            _gate.Release();
        }
    }

    int ProblemCount() => ListDevicesAndDrivers().Int("problem_count");

    public async Task<JsonObject> InstallDriversAsync(bool dry, CancellationToken ct)
    {
        var got = await EnsureSdioAsync(ct);
        if (!got.Bool("ok")) return got;
        if (!await _gate.WaitAsync(0, ct))
            return new JsonObject { ["ok"] = false, ["error"] = "Another driver job is already running." };
        try
        {
            var exe = FindSdioExe()!;
            int before = await Task.Run(ProblemCount, ct);
            if (before == 0 && !dry)
                return new JsonObject { ["ok"] = true, ["status"] = "nothing_to_do", ["before"] = 0, ["after"] = 0, ["message"] = "Every device already has a working driver." };
            var (restoreOk, restoreMsg) = dry ? (false, "Test run: no restore point needed.") : TryCreateRestorePoint("Before NEXUS-GRID driver update");
            var script = Path.Combine(SdioDir, "nexus.txt");
            await File.WriteAllTextAsync(script, Script(dry), ct);

            var psi = new ProcessStartInfo(exe, "-script:nexus.txt")
            {
                WorkingDirectory = SdioDir, CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true,
            };
            using var proc = Process.Start(psi) ?? throw new InvalidOperationException("The driver tool did not start.");
            var outTask = proc.StandardOutput.ReadToEndAsync(CancellationToken.None);
            var errTask = proc.StandardError.ReadToEndAsync(CancellationToken.None);
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(TimeSpan.FromMinutes(45));
            bool finished = true;
            try { await proc.WaitForExitAsync(limit.Token); }
            catch (OperationCanceledException) { finished = false; try { proc.Kill(true); } catch { } }
            var text = ((await outTask) + "\n" + (await errTask)).Trim();
            if (text.Length > 2000) text = text[^2000..];
            int after = await Task.Run(ProblemCount, CancellationToken.None);
            bool ok = finished && text.Contains("NEXUS-DONE");
            Log.Write($"drivers: sdio {(dry ? "test " : "")}{(ok ? "done" : finished ? "failed" : "stopped after 45 minutes")}, devices without a working driver {before} -> {after}");
            return new JsonObject
            {
                ["ok"] = ok, ["status"] = ok ? "done" : "failed", ["dry"] = dry, ["before"] = before, ["after"] = after,
                ["restore_point"] = restoreOk, ["restore_message"] = restoreMsg, ["output"] = text,
                ["message"] = $"Devices without a working driver: {before} before, {after} now.",
                ["error"] = ok ? "" : finished ? "The driver tool could not finish. It may be blocked by the network." : "The driver tool took more than 45 minutes and was stopped.",
            };
        }
        catch (Exception e)
        {
            Log.Write($"drivers install: {e.Message}");
            return new JsonObject { ["ok"] = false, ["status"] = "failed", ["error"] = e.Message };
        }
        finally { _gate.Release(); }
    }

    static (bool ok, string msg) TryCreateRestorePoint(string description)
    {
        try
        {
            var restoreClass = new ManagementClass(@"\\.\root\default:SystemRestore");
            var args = restoreClass.GetMethodParameters("CreateRestorePoint");
            args["Description"] = description;
            args["RestorePointType"] = 12; // MODIFY_SETTINGS
            args["EventType"] = 100;        // BEGIN_SYSTEM_CHANGE
            var res = restoreClass.InvokeMethod("CreateRestorePoint", args, null);
            int code = Convert.ToInt32(res?["ReturnValue"] ?? -1);
            if (code == 0) return (true, "System Restore point created.");
            return (false, $"System Restore returned code {code} (it may be turned off).");
        }
        catch (Exception e)
        {
            Log.Write($"drivers restore point: {e.Message}");
            return (false, "Could not create a System Restore point (it may be turned off).");
        }
    }

    /// <summary>The driver tool, only if it is byte for byte the program we checked.</summary>
    static string? FindSdioExe()
    {
        var f = Path.Combine(SdioDir, SdioExeName);
        if (!File.Exists(f)) return null;
        using var fs = File.OpenRead(f);
        return Convert.ToHexString(SHA256.HashData(fs)).Equals(SdioExeSha256, StringComparison.OrdinalIgnoreCase) ? f : null;
    }

    static void EnsureSecureDirectory(string path)
    {
        var dir = Directory.CreateDirectory(path);
        var sec = new DirectorySecurity();
        sec.SetAccessRuleProtection(true, false);
        var inherit = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
        sec.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            FileSystemRights.FullControl, inherit, PropagationFlags.None, AccessControlType.Allow));
        sec.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            FileSystemRights.FullControl, inherit, PropagationFlags.None, AccessControlType.Allow));
        dir.SetAccessControl(sec);
    }

    static void CopyDirectory(string src, string dst)
    {
        Directory.CreateDirectory(dst);
        foreach (var file in Directory.GetFiles(src))
        {
            var destFile = Path.Combine(dst, Path.GetFileName(file));
            File.Copy(file, destFile, overwrite: true);
        }
        foreach (var sub in Directory.GetDirectories(src))
        {
            CopyDirectory(sub, Path.Combine(dst, Path.GetFileName(sub)));
        }
    }

    static string DescribeErrorCode(int code) => code switch
    {
        1 => "Device is not configured properly.",
        3 => "Driver may be corrupted or memory is low.",
        10 => "Device cannot start.",
        12 => "Not enough free resources for this device.",
        14 => "Restart the PC so this device can work.",
        18 => "Reinstall the drivers for this device.",
        22 => "Device is disabled.",
        24 => "Device is not present or its drivers are missing.",
        28 => "Drivers for this device are not installed.",
        31 => "Windows cannot load the required drivers.",
        32 => "A driver service for this device was disabled.",
        43 => "Windows stopped this device because it reported problems.",
        45 => "Device is currently not connected.",
        52 => "Windows cannot verify the digital signature for the drivers.",
        _ => $"Device problem code {code}.",
    };
}
