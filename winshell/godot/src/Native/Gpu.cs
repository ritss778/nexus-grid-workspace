// Good manners on the graphics chip: the desktop steps back when another program needs it, and on laptops with two chips it
// runs on the power-saving one, so the fast one stays free (and can sleep).
using System;
using System.Runtime.InteropServices;

namespace Nexus.Shell.Native;

public static partial class Gpu
{
#if WINDOWS
    [LibraryImport("gdi32.dll")] private static partial int D3DKMTSetProcessSchedulingPriorityClass(IntPtr process, int priority);
    [LibraryImport("kernel32.dll")] private static partial IntPtr GetCurrentProcess();
    const string Key = @"Software\Microsoft\DirectX\UserGpuPreferences";
    /// <summary>"" = power saving (the default here), "auto" = Windows decides, "fast" = the fast chip. Counts from the next start.</summary>
    public static string Choice
    {
        get { using var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(Key); var v = k?.GetValue(Env.Exe) as string ?? ""; return v.Contains("=2") ? "fast" : v.Contains("=0") ? "auto" : ""; }
        set { using var k = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(Key); k.SetValue(Env.Exe, $"GpuPreference={(value == "fast" ? 2 : value == "auto" ? 0 : 1)};"); }
    }
    public static void Polite()
    {
        try { int r = D3DKMTSetProcessSchedulingPriorityClass(GetCurrentProcess(), 1); if (r != 0) Data.Log.W($"graphics priority: 0x{r:X8}"); } catch (Exception e) { Data.Log.W("graphics priority: " + e.Message); }        // 1 = below normal
        try { using var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(Key); if (k?.GetValue(Env.Exe) == null) Choice = ""; } catch (Exception e) { Data.Log.W("graphics choice: " + e.Message); }
    }
#else
    public static string Choice { get; set; } = "";
    public static void Polite() { }
#endif
}
