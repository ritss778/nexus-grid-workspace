// Lock, sign out, restart and shut down through the documented Windows calls, as the signed-in user.
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Nexus.Shell.Native;

public static class Power
{
    [DllImport("user32.dll")] static extern bool LockWorkStation();
    [DllImport("user32.dll")] static extern bool ExitWindowsEx(uint flags, uint reason);
    public static void Lock() { if (Env.Windows) LockWorkStation(); }
    public static void SignOut() { if (Env.Windows) ExitWindowsEx(0, 0); }
    [DllImport("powrprof.dll")] static extern bool SetSuspendState(bool hibernate, bool force, bool noWake);
    public static void Sleep() { if (Env.Windows) SetSuspendState(false, false, false); }
    public static void Restart() => Run("/r /t 0");
    public static void ShutDown() => Run("/s /t 0");
    /// <summary>KILO-Shell Agent's watchdog starts the shell again within seconds.</summary>
    public static void RestartShell() => ((Godot.SceneTree)Godot.Engine.GetMainLoop()).Quit();
    static void Run(string a) { if (Env.Windows) Process.Start(new ProcessStartInfo(System.IO.Path.Combine(System.Environment.SystemDirectory, "shutdown.exe"), a) { UseShellExecute = false, CreateNoWindow = true }); }
}
