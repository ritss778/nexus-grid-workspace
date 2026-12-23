// Dates, numbers and sizes written the way the dashboard writes them.
using System;
using System.Globalization;

namespace Nexus.Shell.Ui;

public static class Fmt
{
    public static readonly CultureInfo C = CultureInfo.InvariantCulture;
    public static DateTime? D(string? s)
    {
        if (string.IsNullOrEmpty(s)) return null;
        if (s.Length == 10 && DateTime.TryParseExact(s, "yyyy-MM-dd", C, DateTimeStyles.None, out var d)) return d;
        if (double.TryParse(s, NumberStyles.Float, C, out var u) && u > 1e8) return DateTimeOffset.FromUnixTimeMilliseconds((long)(u > 1e11 ? u : u * 1000)).LocalDateTime;
        return DateTimeOffset.TryParse(s, C, DateTimeStyles.AssumeLocal, out var o) ? o.LocalDateTime : null;
    }
    public static string Day(string? s) => D(s) is DateTime d ? d.ToString(d.Year == DateTime.Now.Year ? "d MMM" : "d MMM yyyy", C) : "";
    public static string Full(string? s) => D(s) is DateTime d ? d.ToString("d MMM yyyy", C) : "";
    public static string Long(DateTime d) => d.ToString("dddd, d MMMM", C);
    public static string When(string? s) => D(s) is DateTime d ? d.Date == DateTime.Today ? "Today " + d.ToString("HH:mm", C) : d.Date == DateTime.Today.AddDays(-1) ? "Yesterday " + d.ToString("HH:mm", C) : d.ToString(d.Year == DateTime.Now.Year ? "d MMM, HH:mm" : "d MMM yyyy, HH:mm", C) : "";
    public static string Time(string? s) => D(s) is DateTime d ? d.ToString("HH:mm", C) : "";
    public static string Iso(DateTime d) => d.ToString("yyyy-MM-dd", C);
    public static string Range(string a, string b) => a == b || b == "" ? Day(a) : $"{Day(a)} – {Day(b)}";
    public static string Ago(string? s) => D(s) is DateTime d ? Ago(d) : "";
    public static string Ago(DateTime d)
    {
        var t = DateTime.Now - d; var f = t < TimeSpan.Zero; if (f) t = -t;
        string v = t.TotalSeconds < 60 ? "" : t.TotalMinutes < 60 ? $"{(int)t.TotalMinutes} min" : t.TotalHours < 24 ? $"{(int)t.TotalHours} h" : t.TotalDays < 60 ? $"{(int)t.TotalDays} d" : $"{(int)(t.TotalDays / 30.4)} mo";
        return v == "" ? "just now" : f ? "in " + v : v + " ago";
    }
    public static string N(double v, int dec = 0) => v.ToString((dec > 0 ? "#,0." + new string('#', dec) : "#,0"), C);
    public static string Money(double v, string cur = "AED") => $"{cur} {v.ToString(v == Math.Floor(v) ? "#,0" : "#,0.00", C)}";
    public static string Bytes(double b) { string[] u = { "B", "KB", "MB", "GB", "TB", "PB" }; int i = 0; while (b >= 1024 && i < u.Length - 1) { b /= 1024; i++; } return b.ToString(i < 2 || b >= 100 ? "0" : "0.0", C) + " " + u[i]; }
    public static string Dur(double sec) => sec < 60 ? $"{(int)sec} s" : sec < 3600 ? $"{(int)(sec / 60)} min" : sec < 86400 ? $"{(int)(sec / 3600)} h {(int)(sec % 3600 / 60)} min" : $"{(int)(sec / 86400)} d {(int)(sec % 86400 / 3600)} h";
    public static string S(int n, string one, string? many = null) => $"{N(n)} {(n == 1 ? one : many ?? one + "s")}";
    public static string Join(params string?[] p) => string.Join(" · ", Array.FindAll(p, x => !string.IsNullOrEmpty(x)));
}
