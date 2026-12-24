// Win32 interop for KILO-Shell Agent: terminal-services sessions, user tokens, starting a program in the user's session,
// known folders, pipe client identity.
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;
using Microsoft.Win32.SafeHandles;

namespace Nexus.Agent;

static class Win32
{
    /// <summary>Is a program with this name running in the session? Lets go of every process it looked at.</summary>
    public static bool Runs(string name, uint session, Func<Process, bool>? also = null)
    {
        bool hit = false;
        foreach (var p in Process.GetProcessesByName(name)) using (p) try { hit |= p.SessionId == session && (also == null || also(p)); } catch { }
        return hit;
    }

    public static readonly IntPtr WTS_CURRENT_SERVER = IntPtr.Zero;

    [DllImport("kernel32.dll")] public static extern uint WTSGetActiveConsoleSessionId();
    [DllImport("wtsapi32.dll", SetLastError = true)] public static extern bool WTSQueryUserToken(uint sessionId, out IntPtr token);
    [DllImport("wtsapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool WTSQuerySessionInformation(IntPtr server, uint sessionId, int infoClass, out IntPtr buffer, out uint bytes);
    [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr p);
    [DllImport("wtsapi32.dll", SetLastError = true)] public static extern bool WTSDisconnectSession(IntPtr server, uint sessionId, bool wait);
    [DllImport("wtsapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool WTSSendMessage(IntPtr server, uint sessionId, string title, int titleLen, string msg, int msgLen, uint style, uint timeout, out uint response, bool wait);

    const int WTSUserName = 5, WTSDomainName = 7, WTSConnectState = 8;

    static string QueryString(uint session, int cls)
    {
        if (!WTSQuerySessionInformation(WTS_CURRENT_SERVER, session, cls, out var p, out _)) return "";
        try { return Marshal.PtrToStringUni(p) ?? ""; } finally { WTSFreeMemory(p); }
    }

    /// <summary>The person signed in at the PC's own screen right now: (session, "DOMAIN\\user"), or (0, "") when nobody is.</summary>
    public static (uint session, string user) ConsoleUser()
    {
        uint s = WTSGetActiveConsoleSessionId();
        if (s == 0xFFFFFFFF || s == 0) return (0, "");
        var u = QueryString(s, WTSUserName);
        if (string.IsNullOrEmpty(u)) return (s, "");
        var d = QueryString(s, WTSDomainName);
        return (s, string.IsNullOrEmpty(d) ? u : d + "\\" + u);
    }

    public static bool SessionActive(uint session)
    {
        if (!WTSQuerySessionInformation(WTS_CURRENT_SERVER, session, WTSConnectState, out var p, out _)) return false;
        try { return Marshal.ReadInt32(p) == 0; /* WTSActive */ } finally { WTSFreeMemory(p); }
    }

    public static SafeAccessTokenHandle? UserToken(uint session)
    {
        if (session == 0 || !WTSQueryUserToken(session, out var t)) return null;
        return new SafeAccessTokenHandle(t);
    }

    [DllImport("kernel32.dll")] public static extern bool ProcessIdToSessionId(uint pid, out uint session);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern bool GetNamedPipeClientProcessId(IntPtr pipe, out uint pid);

    // ---------------------------------------------------------------- token groups (also deny-only ones: an admin's UAC-filtered token)
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool GetTokenInformation(IntPtr token, int cls, IntPtr info, int len, out int retLen);
    [StructLayout(LayoutKind.Sequential)] struct SID_AND_ATTRIBUTES { public IntPtr Sid; public uint Attributes; }

    public static List<SecurityIdentifier> TokenGroups(SafeAccessTokenHandle token)
    {
        var list = new List<SecurityIdentifier>();
        GetTokenInformation(token.DangerousGetHandle(), 2 /* TokenGroups */, IntPtr.Zero, 0, out int len);
        if (len <= 0) return list;
        var buf = Marshal.AllocHGlobal(len);
        try
        {
            if (!GetTokenInformation(token.DangerousGetHandle(), 2, buf, len, out _)) return list;
            int count = Marshal.ReadInt32(buf);
            var first = buf + IntPtr.Size;                      // DWORD GroupCount + padding to pointer size
            int size = Marshal.SizeOf<SID_AND_ATTRIBUTES>();
            for (int i = 0; i < count; i++)
            {
                var sa = Marshal.PtrToStructure<SID_AND_ATTRIBUTES>(first + i * size);
                try { list.Add(new SecurityIdentifier(sa.Sid)); } catch { }
            }
        }
        finally { Marshal.FreeHGlobal(buf); }
        return list;
    }

    // ---------------------------------------------------------------- start a program as the signed-in person (the shell watchdog)
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb; public string? lpReserved; public string? lpDesktop; public string? lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessAsUser(IntPtr token, string? app, string cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags,
        IntPtr env, string? dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("userenv.dll", SetLastError = true)] static extern bool CreateEnvironmentBlock(out IntPtr env, IntPtr token, bool inherit);
    [DllImport("userenv.dll", SetLastError = true)] static extern bool DestroyEnvironmentBlock(IntPtr env);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

    public static int StartAsUser(uint session, string exe, string args)
    {
        using var tok = UserToken(session) ?? throw new InvalidOperationException("nobody signed in");
        if (!CreateEnvironmentBlock(out var env, tok.DangerousGetHandle(), false)) env = IntPtr.Zero;
        try
        {
            var si = new STARTUPINFO { cb = Marshal.SizeOf<STARTUPINFO>(), lpDesktop = @"winsta0\default" };
            var cmd = $"\"{exe}\" {args}".Trim();
            const uint CREATE_UNICODE_ENVIRONMENT = 0x400, CREATE_NEW_PROCESS_GROUP = 0x200;
            if (!CreateProcessAsUser(tok.DangerousGetHandle(), exe, cmd, IntPtr.Zero, IntPtr.Zero, false,
                    CREATE_UNICODE_ENVIRONMENT | CREATE_NEW_PROCESS_GROUP, env, Path.GetDirectoryName(exe), ref si, out var pi))
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
            return pi.dwProcessId;
        }
        finally { if (env != IntPtr.Zero) DestroyEnvironmentBlock(env); }
    }

    // ---------------------------------------------------------------- the person's own folders (follows folder redirection, e.g. H:)
    [DllImport("shell32.dll")]
    static extern int SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint flags, IntPtr token, out IntPtr path);
    [DllImport("ole32.dll")] static extern void CoTaskMemFree(IntPtr p);

    public static readonly Dictionary<string, Guid> KnownFolders = new(StringComparer.OrdinalIgnoreCase)
    {
        ["desktop"] = new("B4BFCC3A-DB2C-424C-B029-7FE99A87C641"),
        ["documents"] = new("FDD39AD0-238F-46AF-ADB4-6C85480369C7"),
        ["downloads"] = new("374DE290-123F-4565-9164-39C4925E467B"),
        ["pictures"] = new("33E28130-4E1E-4676-835A-98395C3BC3BB"),
        ["music"] = new("4BD8D571-6D19-48D3-BE97-422220080E43"),
        ["videos"] = new("18989B1D-99B5-455B-841C-AB7C74E4DDFC"),
    };

    public static string? KnownFolder(string root, SafeAccessTokenHandle token)
    {
        if (!KnownFolders.TryGetValue(root, out var id)) return null;
        if (SHGetKnownFolderPath(id, 0, token.DangerousGetHandle(), out var p) != 0) return null;
        try { return Marshal.PtrToStringUni(p); } finally { CoTaskMemFree(p); }
    }

    /// <summary>The Start menu folder of whoever is signed in to this session ("" when there is none).</summary>
    public static string UserStartMenu(uint session)
    {
        using var tok = UserToken(session); if (tok == null || SHGetKnownFolderPath(new Guid("A77F5D77-2E2B-44C3-A6A2-ABA601054A51"), 0, tok.DangerousGetHandle(), out var p) != 0) return "";
        try { return Marshal.PtrToStringUni(p) ?? ""; } finally { CoTaskMemFree(p); }
    }

    public static string NormUser(string u)
    {
        u = (u ?? "").Trim().ToLowerInvariant();
        if (u.Contains('\\')) u = u[(u.IndexOf('\\') + 1)..];
        if (u.Contains('@')) u = u[..u.IndexOf('@')];
        return u;
    }
}
