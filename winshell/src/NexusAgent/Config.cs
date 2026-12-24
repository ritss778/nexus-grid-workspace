// KILO-Shell Agent settings: HKLM\SOFTWARE\NexusGrid\Agent, readable only by SYSTEM and Administrators.
// The device secret is also DPAPI-protected (machine scope). The enrolment token is removed once it has been used.
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32;

namespace Nexus.Agent;

static class Config
{
    public const string KeyPath = @"SOFTWARE\NexusGrid\Agent";
    public const string GpoPath = @"SOFTWARE\Policies\NexusGrid\Shell";       // Group Policy (NexusShell.admx) overrides
    public const string DefaultServer = "https://home.example.com";
    public const string DefaultPin = "";        // none: normal certificate checks
    static readonly object Gate = new();

    static RegistryKey Key() => Registry.LocalMachine.CreateSubKey(KeyPath, true)!;

    public static void Protect()
    {
        lock (Gate)
        {
            using var k = Key();
            var sec = new RegistrySecurity();
            sec.SetAccessRuleProtection(true, false);
            foreach (var sid in new[] { WellKnownSidType.LocalSystemSid, WellKnownSidType.BuiltinAdministratorsSid })
                sec.AddAccessRule(new RegistryAccessRule(new SecurityIdentifier(sid, null), RegistryRights.FullControl,
                    InheritanceFlags.ContainerInherit, PropagationFlags.None, AccessControlType.Allow));
            k.SetAccessControl(sec);
        }
    }

    public static string Get(string name, string dflt = "")
    {
        lock (Gate) { using var k = Key(); return k.GetValue(name) as string ?? dflt; }
    }

    public static void Set(string name, string? value)
    {
        lock (Gate)
        {
            using var k = Key();
            if (value == null) k.DeleteValue(name, false); else k.SetValue(name, value, RegistryValueKind.String);
        }
    }

    static string Gpo(string name)
    {
        using var k = Registry.LocalMachine.OpenSubKey(GpoPath);
        return k?.GetValue(name) as string ?? "";
    }

    public static string Server
    {
        get
        {
            var s = Gpo("ServerUrl");
            if (string.IsNullOrWhiteSpace(s)) s = Get("ServerUrl", DefaultServer);
            s = s.Trim().TrimEnd('/');
            return s.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ? s : DefaultServer;
        }
    }

    public static string[] Pins
    {
        get
        {
            var p = Gpo("ServerPin");
            if (string.IsNullOrWhiteSpace(p)) p = Get("Spki", DefaultPin);
            return p.Split(new[] { ',', ';', ' ' }, StringSplitOptions.RemoveEmptyEntries);
        }
    }

    public static string DeviceId => Get("DeviceId");

    public static string Secret
    {
        get
        {
            var b64 = Get("Secret");
            if (string.IsNullOrEmpty(b64)) return "";
            try { return Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(b64), null, DataProtectionScope.LocalMachine)); }
            catch { return ""; }
        }
        set => Set("Secret", Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(value), null, DataProtectionScope.LocalMachine)));
    }

    /// <summary>Only from the installer (MSI property ENROLLTOKEN). Never from Group Policy: policy files are readable by every domain user.</summary>
    public static string EnrollToken => Get("EnrollToken").Trim();

    public static string MachineId
    {
        get
        {
            using var k = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
            var g = k?.GetValue("MachineGuid") as string ?? Environment.MachineName;
            return new string(g.Where(c => char.IsLetterOrDigit(c) || c is '-' or '{' or '}').ToArray());
        }
    }

    public static string Version => typeof(Config).Assembly.GetName().Version?.ToString(3) ?? "1.0.0";

    public static string DataDir
    {
        get
        {
            var d = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "NEXUS-GRID", "Agent");
            Directory.CreateDirectory(d);
            return d;
        }
    }
}
