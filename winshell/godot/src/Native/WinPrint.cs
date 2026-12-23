// Printers through the Windows spooler: list, default printer, waiting jobs, test page, the queue window and adding one.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;

namespace Nexus.Shell.Native;

public sealed record PrinterInfo(string Name, string Port, string Driver, string Comment, string Location, uint Status, uint Attributes, int Jobs, bool Default)
{
    public bool Offline => (Status & 0x80) != 0 || (Attributes & 0x400) != 0;
    public string State => Offline ? "Offline" : (Status & 0x10) != 0 ? "No paper" : (Status & 0x08) != 0 ? "Paper jam" : (Status & 0x02) != 0 ? "Problem" : (Status & 0x01) != 0 ? "Paused" : Jobs > 0 ? $"{Jobs} waiting" : "Ready";
    public bool Bad => Offline || (Status & (0x02 | 0x08 | 0x10)) != 0;
}

public static class WinPrint
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct INFO2 { public string? Server, Name, Share, Port, Driver, Comment, Location; public IntPtr DevMode; public string? Sep, Proc, DataType, Params; public IntPtr Sec; public uint Attributes, Priority, DefPri, Start, Until, Status, Jobs, Ppm; }
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool EnumPrinters(uint flags, string? name, uint level, IntPtr buf, uint size, out uint need, out uint count);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool GetDefaultPrinter(StringBuilder? s, ref int n);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool SetDefaultPrinter(string name);

    public static List<PrinterInfo> All()
    {
        var list = new List<PrinterInfo>(); if (!Env.Windows) return list;
        try
        {
            int dn = 0; GetDefaultPrinter(null, ref dn); var sb = new StringBuilder(Math.Max(dn, 1)); var def = GetDefaultPrinter(sb, ref dn) ? sb.ToString() : "";
            EnumPrinters(2 | 4, null, 2, IntPtr.Zero, 0, out var need, out _); if (need == 0) return list;
            var buf = Marshal.AllocHGlobal((int)need);
            try { if (EnumPrinters(2 | 4, null, 2, buf, need, out _, out var n)) { int size = Marshal.SizeOf<INFO2>(); for (int i = 0; i < n; i++) { var p = Marshal.PtrToStructure<INFO2>(buf + i * size); list.Add(new PrinterInfo(p.Name ?? "", p.Port ?? "", p.Driver ?? "", p.Comment ?? "", p.Location ?? "", p.Status, p.Attributes, (int)p.Jobs, p.Name == def)); } } }
            finally { Marshal.FreeHGlobal(buf); }
        }
        catch (Exception e) { Data.Log.W("printers: " + e.Message); }
        return list.OrderByDescending(p => p.Default).ThenBy(p => p.Name).ToList();
    }
    public static bool Use(string name) => Env.Windows && SetDefaultPrinter(name);
    // Windows' own printer dialogs; the printer name is one argument of its own, never part of a command line
    static void Ui(params string[] a) { if (!Env.Windows) return; try { var p = new ProcessStartInfo(System.IO.Path.Combine(Environment.SystemDirectory, "rundll32.exe")) { UseShellExecute = false }; p.ArgumentList.Add("printui.dll,PrintUIEntry"); foreach (var x in a) p.ArgumentList.Add(x); Process.Start(p); } catch (Exception e) { Data.Log.W("printui: " + e.Message); } }
    public static void Queue(string name) => Ui("/o", "/n", name);
    public static void TestPage(string name) => Ui("/k", "/n", name);
    public static void Preferences(string name) => Ui("/e", "/n", name);
    public static void Add() => Ui("/il");
}
