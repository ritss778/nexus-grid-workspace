// Dialogs of the chat: a new poll, a scheduled message, KILO's summary and the export (web: Polls.tsx, Extras.tsx).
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

public static class ChatForms
{
    static Palette P => Tokens.P;
    public static void Poll(ChatRoom r)
    {
        var v = K.V(10); var opts = new List<string> { "", "" }; bool multi = false, anon = false, busy = false; Overlay.Layer? l = null; var q = Form.Box(new Field1("e.g. Which day suits the safety training?") { MaxLength = 300 }); v.AddChild(K.Text("Question", 13, P.Text2, 500)); v.AddChild(q); v.AddChild(K.Text("Answers", 13, P.Text2, 500)); var list = K.V(6);
        void Draw(int focus = -1)
        {
            foreach (var c in list.GetChildren()) { list.RemoveChild(c); c.QueueFree(); }
            for (int i = 0; i < opts.Count; i++) { int k = i; var h = K.H(6); var e = Form.Box(new Field1($"Answer {i + 1}", 14, opts[i]) { MaxLength = 120 }); e.TextChanged += t => opts[k] = t; e.TextSubmitted += _ => { if (k == opts.Count - 1 && opts.Count < 12) { opts.Add(""); Draw(k + 1); } }; h.AddChild(e.Grow()); if (opts.Count > 2) h.AddChild(ChatBits.Ib("x", "Remove", () => { opts.RemoveAt(k); Draw(); }, 14)); list.AddChild(h); if (i == focus) e.CallDeferred(Control.MethodName.GrabFocus); }
            if (opts.Count < 12) list.AddChild(ChatBits.Link("Add answer", () => { opts.Add(""); Draw(opts.Count - 1); }, "plus"));
        }
        Control Check(string t, Action<bool> set) { var h = K.H(10); h.AddChild(new Toggle(false, set)); h.AddChild(K.Text(t, 13.5f, P.Text2)); return h; }
        async void Go() { var good = opts.Select(o => o.Trim()).Where(o => o != "").ToList(); if (busy) return; if (q.Text.Trim().Length < 2 || good.Count < 2) { Overlay.I.Toast("Write a question and at least two answers.", true); return; } busy = true; var (_, err, _) = await Api.Call("POST", r.Path + "/poll", new JsonObject { ["q"] = q.Text.Trim(), ["options"] = new JsonArray(good.Select(x => (JsonNode)x).ToArray()), ["multi"] = multi, ["anon"] = anon }); busy = false; if (err != "") { ChatPage.Said(err); return; } l?.Close(); Overlay.I.Toast("Poll posted"); }
        Draw(); v.AddChild(list); v.AddChild(Check("Allow several answers", b => multi = b)); v.AddChild(Check("Anonymous (hide who voted for what)", b => anon = b)); l = ChatBits.Dialog("im-poll", "New poll", new Scroll(v), 500, 560, K.Spacer(0, 0).Grow(), U.Btn("Cancel", () => l?.Close()), U.Primary("Post poll", Go)); q.GrabFocus();
    }
    public static void Schedule(ChatRoom r, string text, Action done)
    {
        var v = K.V(10); Overlay.Layer? l = null; var at = DateTime.Now.AddHours(1); var t = new TextEdit { Text = text, WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new(0, 104) }; Form.Style(t); v.AddChild(K.Text("Message", 13, P.Text2, 500)); v.AddChild(t); v.AddChild(K.Text("Send at", 13, P.Text2, 500)); var when = K.H(8); v.AddChild(when);
        void Draw()
        {
            foreach (var c in when.GetChildren()) { when.RemoveChild(c); c.QueueFree(); } when.AddChild(Form.DateBox(at.ToString("yyyy-MM-dd"), s => { if (DateTime.TryParse(s, out var d)) at = d.Date + at.TimeOfDay; Draw(); }, 150, false)); var tm = Form.Box(new Field1("HH:MM", 14, at.ToString("HH:mm")) { MaxLength = 5 }); tm.CustomMinimumSize = new(90, 40); tm.TextChanged += s => { if (TimeSpan.TryParseExact(s, new[] { @"h\:mm", @"hh\:mm" }, null, out var x)) at = at.Date + x; }; when.AddChild(tm);
        }
        async void Go() { if (t.Text.Trim() == "") { Overlay.I.Toast("Write a message first.", true); return; } if (at < DateTime.Now.AddMinutes(1)) { Overlay.I.Toast("Choose a time in the future.", true); return; } var (_, err, _) = await Api.Call("POST", r.Path + "/schedule", new JsonObject { ["body"] = t.Text.Trim(), ["at"] = new DateTimeOffset(at).ToUnixTimeMilliseconds() }); if (err != "") { ChatPage.Said(err); return; } l?.Close(); done(); Overlay.I.Toast($"Scheduled for {at.ToString("d MMM, HH:mm", Fmt.C)}"); }
        var ch = K.H(6); var mon = DateTime.Today.AddDays(((int)DayOfWeek.Monday - (int)DateTime.Today.DayOfWeek + 7) % 7 is 0 ? 7 : ((int)DayOfWeek.Monday - (int)DateTime.Today.DayOfWeek + 7) % 7).AddHours(9); foreach (var (n, d) in new[] { ("In 1 hour", DateTime.Now.AddHours(1)), ("Tomorrow 9:00", DateTime.Today.AddDays(1).AddHours(9)), ("Monday 9:00", mon) }) ch.AddChild(ChatBits.Chip(n, false, () => { at = d; Draw(); })); v.AddChild(ch); Draw();
        l = ChatBits.Dialog("im-sched", $"Schedule a message to {ChatPage.Cut(r.Name, 30)}", v, 480, 410, K.Spacer(0, 0).Grow(), U.Btn("Cancel", () => l?.Close()), U.Primary("Schedule", Go, "lucide:clock")); t.GrabFocus();
    }
    public static void Summary(ChatRoom r)
    {
        var v = K.V(10); var chips = K.H(6); var res = K.V(6); Overlay.Layer? l = null; int hours = 0; bool busy = false; string last = ""; v.AddChild(chips); v.AddChild(new Scroll(res)); var copy = U.Btn("Copy", () => Live.Copy(last), "lucide:copy"); copy.Visible = false; bool Alive() => GodotObject.IsInstanceValid(v) && l is { Closing: false };
        void Clear() { foreach (var c in res.GetChildren()) { res.RemoveChild(c); c.QueueFree(); } }
        void Chips() { foreach (var c in chips.GetChildren()) { chips.RemoveChild(c); c.QueueFree(); } foreach (var (h, t) in new[] { (24, "Last 24 hours"), (72, "3 days"), (168, "7 days") }) chips.AddChild(ChatBits.Chip(t, hours == h, () => { if (!busy) Go(h); })); }
        void Show(string t, int n) { Clear(); if (n > 0) res.AddChild(K.Text($"{n} messages read", 12, P.Muted)); res.AddChild(ChatBits.Text(t, "", false, 470, out _, out _)); }
        async void Go(int h)
        {
            hours = h; busy = true; copy.Visible = false; Chips(); Clear(); res.AddChild(U.Wrap("KILO AI is reading the chat… this can take a few minutes — keep this window open.", 13, P.Text2)); var (d, err, _) = await Api.Call("POST", r.Path + "/summary", new JsonObject { ["hours"] = h }); var t0 = DateTime.Now;
            while (err == "" && Alive()) { var (j, e2, _) = await Api.Call("GET", "/api/im/summary/" + Uri.EscapeDataString(d.Txt("job"))); if (!Alive()) return; if (e2 != "") { err = e2; break; } if (j.Txt("state") == "error") { err = j.Txt("text"); break; } if (j.Txt("state") == "done") { last = j.Txt("text"); Show(last, j.Num("count")); copy.Visible = true; break; } if (j.Txt("text") != "") Show(j.Txt("text") + " …", j.Num("count")); if ((DateTime.Now - t0).TotalMinutes > 10) { err = "KILO AI took too long. Try again later."; break; } await Task.Delay(3000); }
            busy = false; if (err != "" && Alive()) { Clear(); res.AddChild(U.Wrap(err, 13, P.Crit)); }
        }
        Chips(); res.AddChild(U.Wrap("Pick a period to get the key points, decisions and who has to do what.", 13, P.Muted)); var note = U.Wrap("KILO AI runs on NEXUS-GRID's own server — nothing leaves the company.", 12, P.Muted); l = ChatBits.Dialog("im-sum", $"Summary of {ChatPage.Cut(r.Name, 34)}", v, 540, 480, note.Grow(), copy.Center(), U.Btn("Close", () => l?.Close()).Center());
    }
    public static void Export(ChatRoom r)
    {
        static string T(DateTime d) => d.ToString("dd/MM/yyyy, HH:mm:ss", Fmt.C); var lines = r.Events.Where(e => e.Kind is "msg" or "call" or "notice").Select(e => e.Kind == "call" ? $"[{T(e.At)}] {e.Name}: ({(e.Missed ? "missed call" : e.Act == "ring" ? "started a call" : "call event")})" : e.Kind == "notice" ? $"[{T(e.At)}] — {e.Body}" : $"[{T(e.At)}] {e.Name}: {(e.Poll != null ? $"[poll] {e.Poll.Txt("q")} — {string.Join(" / ", e.Poll.List("options").Select(o => o?.ToString()))}" : e.Url != "" ? $"[file] {e.Body}" : e.Body)}").ToList();
        var name = r.Name; foreach (var c in System.IO.Path.GetInvalidFileNameChars()) name = name.Replace(c, '-'); var dir = System.IO.Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.UserProfile), "Downloads"); System.IO.Directory.CreateDirectory(dir); var f = System.IO.Path.Combine(dir, $"{name} - {DateTime.Now:yyyy-MM-dd}.txt");
        try { System.IO.File.WriteAllText(f, $"{r.Name}\nExported from NEXUS-GRID Chat on {T(DateTime.Now)} ({lines.Count} messages loaded)\n\n{string.Join("\n", lines)}\n"); Overlay.I.Toast($"Saved in Downloads: {System.IO.Path.GetFileName(f)}", false, "Open", () => Native.Programs.OpenFile(f)); } catch (Exception) { Overlay.I.Toast("The chat could not be saved.", true); }
    }
}
