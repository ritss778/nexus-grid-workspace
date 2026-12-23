// Base of the native pages. A page has state (fields), Load() that reads the dashboard's APIs, and View() that describes the
// screen from that state; Redraw() describes it again. Loading, refusal and connection problems look the same everywhere.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public abstract partial class Live : Page
{
    public sealed class TState { public int Col = -1; public bool Desc; public int Shown; }
    /// <summary>Data by name; Load() fills it, View() reads it. A missing entry is null and every reader accepts null.</summary>
    protected readonly Bag D = new();
    public sealed class Bag : Dictionary<string, JsonNode?> { public new JsonNode? this[string k] { get => TryGetValue(k, out var v) ? v : null; set => base[k] = value; } }
    protected string Err = "", ErrTitle = ""; protected bool Loaded; bool _busy, _dead;
    readonly Dictionary<string, TState> _tables = new(); readonly Dictionary<string, (string text, int caret)> _keep = new(); VBoxContainer _root = null!; double _t; bool _queued;
    /// <summary>Seconds between automatic refreshes; 0 = only when asked.</summary>
    protected virtual double Every => 0;
    protected virtual string Title => "";
    protected virtual string HeadIcon => "circle";
    protected abstract Task Load();
    protected abstract void View(U u);

    public override void Build() { _root = K.V(12); _root.SizeFlagsHorizontal = SizeFlags.ExpandFill; if (Fills) _root.SizeFlagsVertical = SizeFlags.ExpandFill; AddChild(_root); TreeExiting += () => _dead = true; Paint(); _ = Reload(); }
    public void Back() { if (Shell.ShellView.I?.Run("back-or-home") != true) Go?.Invoke("/"); }
    public void Leave() => Go?.Invoke("/");
    /// <summary>?key= of the page's address.</summary>
    protected string Q(string key) { var i = Path.IndexOf('?'); if (i < 0) return ""; foreach (var kv in Path[(i + 1)..].Split('&')) { var p = kv.Split('=', 2); if (p[0] == key) return Uri.UnescapeDataString(p.Length > 1 ? p[1] : ""); } return ""; }
    /// <summary>The last part of the address: /people/jdoe → jdoe.</summary>
    protected string Id => Uri.UnescapeDataString(Path.Split('?')[0].TrimEnd('/').Split('/')[^1]);

    public async Task Reload()
    {
        if (_busy) return; _busy = true; Err = "";
        try { await Load(); } catch (Exception e) { Log.W($"{GetType().Name}: {e.Message}"); if (!Loaded) Err = "This page could not be loaded."; }
        _busy = false; if (_dead || !IsInstanceValid(this)) return; if (Err == "") Loaded = true; Redraw();
    }
    /// <summary>Reads one address into D[name]. The first refusal is what the page shows when nothing could be loaded.</summary>
    protected async Task<JsonNode?> Get(string name, string path, bool optional = false)
    {
        var (d, err, st) = await Api.Call("GET", path); if (err == "") { D[name] = d; return d; }
        if (!optional && !Loaded && Err == "") { Err = err; ErrTitle = st == 403 ? "Not for your account" : ""; } return null;
    }
    protected Task Get(params (string name, string path)[] all) => Task.WhenAll(all.Select(a => Get(a.name, a.path, true)));
    /// <summary>A change on the server: shows what went wrong or <paramref name="ok"/>, then reloads. Returns true when it worked.</summary>
    public async Task<bool> Do(string path, JsonNode? body = null, string ok = "", string method = "POST", bool reload = true)
    {
        var (d, err, _) = await Api.Call(method, path, body); if (err != "") { Overlay.I.Toast(err, true); return false; }
        LastReply = d; var m = ok != "" ? ok : d.Txt("message"); if (m != "") Overlay.I.Toast(m); if (reload && IsInstanceValid(this)) _ = Reload(); return true;
    }
    protected JsonNode? LastReply;
    /// <summary>For a form's submit: "" when done, else the message to show in the form.</summary>
    public async Task<string> Send(string path, JsonNode? body, string ok = "", string method = "POST") { var (d, err, _) = await Api.Call(method, path, body); if (err != "") return err; LastReply = d; var m = ok != "" ? ok : d.Txt("message", "Saved"); Overlay.I.Toast(m); if (IsInstanceValid(this)) _ = Reload(); return ""; }
    public void Ask(string title, string text, string yes, Func<Task> act, bool danger = true) => Overlay.I.Confirm(title, text, yes, () => _ = act(), danger);

    public void Redraw() { if (_queued || _dead) return; _queued = true; Callable.From(() => { _queued = false; if (!_dead && IsInstanceValid(this)) Paint(); }).CallDeferred(); }
    void Paint()
    {
        foreach (var c in _root.GetChildren()) { _root.RemoveChild(c); c.QueueFree(); }
        var u = new U(_root, this);
        if (Err != "" && !Loaded) { if (Title != "") u.Header(Title, "", HeadIcon); u.Empty(ErrTitle != "" ? ErrTitle : "This page can't be shown", Err, "lucide:lock", ErrTitle == "" ? U.Small("Try again", () => _ = Reload(), "lucide:refresh-cw") : null); return; }
        if (!Loaded) { if (Title != "") u.Header(Title, "", HeadIcon); _root.AddChild(new SkeletonView()); return; }
        try { View(u); } catch (Exception e) { Log.W($"{GetType().Name}: {e}"); u.Note("Part of this page could not be drawn.", "warn", U.Small("Try again", () => _ = Reload())); }
    }
    public override void _Process(double delta) { if (Every <= 0 || !Loaded) return; _t += delta; if (_t < Every) return; _t = 0; if (Overlay.I.Any || _keep.Count > 0 || GetViewport().GuiGetFocusOwner() is LineEdit or TextEdit || !IsVisibleInTree() || ShellView.Covered) return; _ = Reload(); }

    // ---- kept between redraws ----
    public TState TableState(string key) { if (!_tables.TryGetValue(key, out var t)) _tables[key] = t = new TState(); return t; }
    public void Keep(string key, LineEdit e) => _keep[key] = (e.Text, e.CaretColumn);
    public void Unkeep(string key) { if (!_queued) _keep.Remove(key); }
    public void Refocus(string key, LineEdit e) { if (!_keep.TryGetValue(key, out var k)) return; e.Text = k.text; Callable.From(() => { if (IsInstanceValid(e) && e.IsInsideTree()) { e.GrabFocus(); e.CaretColumn = k.caret; } }).CallDeferred(); }

    // ---- files ----
    /// <summary>Saves a dashboard file in Downloads and offers to open it (the web's download buttons).</summary>
    public static async Task Download(string path, string name)
    {
        var dir = System.IO.Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.UserProfile), "Downloads"); System.IO.Directory.CreateDirectory(dir); foreach (var c in System.IO.Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
        var f = System.IO.Path.Combine(dir, name); for (int i = 1; System.IO.File.Exists(f); i++) f = System.IO.Path.Combine(dir, $"{System.IO.Path.GetFileNameWithoutExtension(name)} ({i}){System.IO.Path.GetExtension(name)}");
        Overlay.I.Toast("Downloading…"); if (await Api.Download(path, f)) Saved(f); else Overlay.I.Toast("The file could not be downloaded.", true);
    }
    static void Saved(string f) => Overlay.I.Toast($"Saved in Downloads: {System.IO.Path.GetFileName(f)}", false, "Open", () => OS.ShellOpen(f));
    /// <summary>Writes rows as CSV in Downloads (UTF-8 with BOM, formulas made harmless like the web's csvCell).</summary>
    public static void SaveCsv(string name, IEnumerable<IEnumerable<object?>> rows)
    {
        static string Cell(object? o) { var s = o switch { null => "", double d => d.ToString(System.Globalization.CultureInfo.InvariantCulture), _ => o.ToString() ?? "" }; if (s.Length > 0 && "=+-@\t\r".Contains(s[0]) && !double.TryParse(s, out _)) s = "'" + s; return s.IndexOfAny(new[] { ',', '"', '\n', '\r' }) >= 0 ? "\"" + s.Replace("\"", "\"\"") + "\"" : s; }
        var dir = System.IO.Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.UserProfile), "Downloads"); System.IO.Directory.CreateDirectory(dir); var f = System.IO.Path.Combine(dir, name); for (int i = 1; System.IO.File.Exists(f); i++) f = System.IO.Path.Combine(dir, $"{System.IO.Path.GetFileNameWithoutExtension(name)} ({i}).csv");
        try { System.IO.File.WriteAllText(f, string.Join("\n", rows.Select(r => string.Join(",", r.Select(Cell)))), new System.Text.UTF8Encoding(true)); Saved(f); } catch (Exception) { Overlay.I.Toast("The file could not be saved.", true); }
    }
    public static void Copy(string text, string said = "Copied") { DisplayServer.ClipboardSet(text); Overlay.I.Toast(said); }
    /// <summary>A local file as { name, mime, data (base64), size }, the shape the web's readFileUpload sends. Null and a toast when it is too large.</summary>
    public static JsonObject? ReadUpload(string file, int maxMb = 12)
    {
        try { var i = new System.IO.FileInfo(file); if (i.Length > maxMb * 1024L * 1024) { Overlay.I.Toast($"{i.Name} is too large (max {maxMb} MB).", true); return null; } return new JsonObject { ["name"] = i.Name, ["mime"] = Mime(i.Extension), ["data"] = Convert.ToBase64String(System.IO.File.ReadAllBytes(file)), ["size"] = i.Length }; }
        catch (Exception) { Overlay.I.Toast("Could not read the file.", true); return null; }
    }
    public static string Mime(string ext) => ext.ToLowerInvariant().TrimStart('.') switch { "pdf" => "application/pdf", "png" => "image/png", "jpg" or "jpeg" => "image/jpeg", "webp" => "image/webp", "gif" => "image/gif", "svg" => "image/svg+xml", "txt" or "log" => "text/plain", "csv" => "text/csv", "md" => "text/markdown", "json" => "application/json", "zip" => "application/zip", "mp4" => "video/mp4", "webm" => "video/webm", "mp3" => "audio/mpeg", "doc" => "application/msword", "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "xls" => "application/vnd.ms-excel", "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation", _ => "application/octet-stream" };

    /// <summary>The control centres' password question (web: UnlockPrompt).</summary>
    protected static void AskUnlock(string label, Action retry)
    {
        Form.Open("Confirm your password", new[]
        {
            F.Info($"Control centres make changes with your own AD permissions. Confirm your password to continue ({label}). It stays unlocked for 30 minutes of activity, for every control centre."),
            F.Secret("password", "Your password", "Your password").Req(),
        }, "Unlock", async v =>
        {
            var (_, err, _) = await Api.Call("POST", "/api/console/unlock", new JsonObject { ["password"] = v.Txt("password") });
            if (err != "") return err;
            Callable.From(retry).CallDeferred();
            return "";
        }, 460, "lucide:lock");
    }

    // ---- side panel ----
    /// <summary>A sheet from the right with its own content (the web's Drawer). The returned action redraws it.</summary>
    public Action Drawer(string title, string sub, Action<U> body, float width = 560, params Control[] foot)
    {
        var o = Overlay.I; Overlay.Layer? l = null; var v = K.V(0); var inner = K.V(12); var h = K.H(10); var t = K.V(2); t.SizeFlagsHorizontal = SizeFlags.ExpandFill; t.AddChild(K.Text(title, 17, P.Text, 700).Ellipsis()); if (sub != "") t.AddChild(K.Text(sub, 12.5f, P.Muted).Ellipsis()); h.AddChild(t); h.AddChild(Sidebar.IconButton("lucide:x", 16, "Close", () => l?.Close()).Fixed(34, 34).Center());
        v.AddChild(K.Pad(18, 14, 14, 12, h)); v.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore }); v.AddChild(new Scroll(K.Pad(18, 14, 14, 24, inner)));
        if (foot.Length > 0) { v.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore }); var f = K.H(8); f.Alignment = BoxContainer.AlignmentMode.End; foreach (var b in foot) f.AddChild(b); v.AddChild(K.Pad(16, 12, 16, 12, f)); }
        void Fill() { if (!IsInstanceValid(inner)) return; foreach (var c in inner.GetChildren()) { inner.RemoveChild(c); c.QueueFree(); } try { body(new U(inner, this)); } catch (Exception e) { Log.W("drawer: " + e.Message); } }
        Fill(); float w = Math.Min(width, o.Size.X - 24); l = o.Show("drawer", K.Panel(Overlay.SheetBox(14), v), new Rect2(o.Size.X - w - 12, 12, w, o.Size.Y - 24), new Vector2(o.Size.X, o.Size.Y / 2), true); return () => Callable.From(Fill).CallDeferred();
    }
    protected static void CloseDrawer() => Overlay.I.CloseTop();
}

/// <summary>Grey blocks with a slow shimmer while the first data loads.</summary>
public partial class SkeletonView : Control
{
    double _t; public SkeletonView() { CustomMinimumSize = new Vector2(0, 420); MouseFilter = MouseFilterEnum.Ignore; }
    public override void _Process(double d) { _t += d; QueueRedraw(); }
    public override void _Draw() { var P = Tokens.P; float a = Look.Effects == "light" ? 0.7f : 0.55f + 0.2f * Mathf.Sin((float)_t * 2.4f), w = Size.X, k = (w - 36) / 4; var b = K.Box(Tokens.With(P.Card, a), 12, Tokens.With(P.Line, a)); for (int i = 0; i < 4; i++) DrawStyleBox(b, new Rect2(i * (k + 12), 0, k, 75)); DrawStyleBox(b, new Rect2(0, 87, w, 150)); DrawStyleBox(b, new Rect2(0, 249, w, 150)); }
}
