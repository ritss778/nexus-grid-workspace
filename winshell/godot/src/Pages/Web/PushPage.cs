// Phone alerts (web: pages/Push.tsx): ntfy push notifications setup, quiet hours, categories and admin recipients tab.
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

[Route("/push")]
public partial class PushPage : Live
{
    protected override string Title => "Phone alerts";
    protected override string HeadIcon => "lucide:smartphone";
    protected override double Every => 60;

    static readonly (string id, string label)[] Sevs =
    {
        ("critical", "Critical only"),
        ("warning", "Critical + warnings"),
        ("info", "Everything"),
    };

    string _tab = "mine", _pw = "", _busy = "";
    bool _dirty, _inited;
    JsonObject? _st;

    bool IsAdmin => Api.User.IsOn("superadmin") || Api.User.Txt("role") == "admin";

    protected override async Task Load()
    {
        if (!_inited)
        {
            _inited = true;
            if (IsAdmin && Q("tab") == "recipients") _tab = "recipients";
        }
        if (_tab == "recipients" && IsAdmin)
        {
            await Get("rec", "/api/alert-recipients");
            return;
        }
        var d = await Get("d", "/api/push");
        if (d.IsOn("can_alerts"))
            await Get("al", "/api/live/alerts", optional: true);
        if (d?["settings"] is JsonObject s && !_dirty)
            _st = s.DeepClone() as JsonObject;
    }

    static string AgoUnix(JsonNode? n, string key)
    {
        var v = n.Dbl(key);
        if (v <= 0) return "never";
        double s = DateTimeOffset.UtcNow.ToUnixTimeSeconds() - v;
        if (s < 90) return "just now";
        if (s < 3600) return $"{(int)Math.Round(s / 60)} min ago";
        if (s < 86400) return $"{(int)Math.Round(s / 3600)} h ago";
        return $"{(int)Math.Round(s / 86400)} d ago";
    }

    void Upd(string key, JsonNode? val)
    {
        _st ??= new JsonObject();
        _st[key] = val?.DeepClone();
        _dirty = true;
        Redraw();
    }

    async Task RunAct(string key, Func<Task> fn)
    {
        if (_busy != "") return;
        _busy = key;
        Redraw();
        try { await fn(); }
        finally { _busy = ""; Redraw(); }
    }

    protected override void View(U u)
    {
        if (_tab == "recipients" && IsAdmin)
        {
            u.Header("Phone alerts", "Who hears about it when a system has a problem.", "lucide:smartphone");
            u.Tabs(_tab, t => { _tab = t; _ = Reload(); }, ("mine", "My phone", null), ("recipients", "Who gets alerts", null));
            DrawRecipients(u);
            return;
        }

        u.Header("Phone alerts",
            "Get the bell and your personal notices as push notifications on your phone — through our own server, nothing goes to a third party.",
            "lucide:smartphone");

        if (IsAdmin)
            u.Tabs(_tab, t => { _tab = t; _ = Reload(); }, ("mine", "My phone", null), ("recipients", "Who gets alerts", null));

        var d = D["d"];
        if (!d.IsOn("on"))
        {
            var r = K.H(28); r.AddChild(U.IconTile("lucide:smartphone", Tokens.Hex("#ff9f0a"), Tokens.Hex("#ff453a"), 120, 30, 46)); var v = K.V(6); v.CustomMinimumSize = new Vector2(300, 0); var tx = new U(v, this) { Inner = true }; r.AddChild(v.Grow());
            tx.Add(U.T("Alerts in your pocket", 22, 700));
            tx.Text(d.IsOn("can_alerts")
                ? "Critical problems (a server down, a backup that failed, an attack) reach your phone within a minute — with quiet hours and the categories you choose."
                : "Your bills, forms to fill in and things waiting for you reach your phone the moment they arrive."); tx.Gap(2);
            foreach (var t in new[] { "Your own private channel — only you can read it", "Free ntfy app for Android and iPhone", "Turn it off any time" }) { var l = K.H(8); l.AddChild(Icons.Rect("lucide:check", 14, P.Ok)); l.AddChild(U.Wrap(t, 13, P.Text)); tx.Add(l); }
            tx.Gap(6);
            tx.Row(U.Primary(_busy == "setup" ? "Setting up…" : "Turn on phone alerts", () => _ = RunAct("setup", async () =>
            {
                if (await Do("/api/push/setup", new JsonObject(), "Phone alerts turned on")) _pw = LastReply.Txt("password");
            }), "lucide:bell", _busy == ""));
            u.Add(K.Panel(Parts.GlassBox(12, 28, 26), r));
            return;
        }

        bool canAlerts = d.IsOn("can_alerts");
        var server = d.Txt("server");
        var topic = d.Txt("topic");
        var user = d.Txt("user");
        var qr = d.Txt("qr");
        var cats = (D["al"]?["cats"] as JsonObject ?? new JsonObject())
            .Select(kv => (key: kv.Key, label: kv.Value?.ToString() ?? kv.Key)).ToList();

        u.Cols(new[] { 1.1f, 1f },
            left => left.Panel("Connect your phone", "three steps, once", p =>
            {
                p.H("1. Install ntfy");
                p.Row(
                    U.Small("Android (Google Play)", () => Native.Launch.External("https://play.google.com/store/apps/details?id=io.heckel.ntfy"), "lucide:external-link"),
                    U.Small("iPhone (App Store)", () => Native.Launch.External("https://apps.apple.com/app/ntfy/id1625396347"), "lucide:external-link"));

                p.H("2. Add the subscription");
                p.Text($"Scan this with your phone's camera, or in ntfy tap +, choose Use another server: {server}");
                p.Row(U.M("Topic:"), U.Small(topic, () => Copy(topic), "lucide:copy"));
                if (qr != "") p.Add(U.Svg(qr, 180));

                p.H("3. Sign in when ntfy asks");
                p.Row(U.M("Username:"), U.Small(user, () => Copy(user), "lucide:copy"));
                if (_pw != "")
                {
                    p.Row(U.M("Password:"), U.Small(_pw, () => Copy(_pw), "lucide:copy"));
                    p.Note("Shown only now — copy it into the app.", "warn");
                }
                else
                {
                    p.Row(U.Small("Show a new password", () => _ = RunAct("setup", async () =>
                    {
                        if (await Do("/api/push/setup", new JsonObject(), "New password made"))
                            _pw = LastReply.Txt("password");
                    })));
                }

                p.Row(
                    U.Btn("Send a test", () => _ = RunAct("test", () => Do("/api/push/test", new JsonObject(), "Test sent — check your phone", "POST", false)), "lucide:send", "", _busy == ""),
                    U.Btn("Turn off", () => Ask("Turn off phone alerts", "Turn phone alerts off and remove your ntfy login?", "Turn off",
                        () => RunAct("off", async () =>
                        {
                            if (await Do("/api/push", null, "Phone alerts are off", "DELETE")) _pw = "";
                        })), "lucide:trash-2", "danger", _busy == ""));
                p.Faint($"{d.Num("sent")} sent · last {AgoUnix(d, "last")}");

                if (d?["reachable"] is JsonValue rv && rv.TryGetValue<bool>(out var reach) && !reach)
                    p.Note($"Phones can't reach {server} from the internet yet — it needs a Cloudflare Tunnel hostname (IT).", "warn");
            }),
            right =>
            {
                if (_st == null) return;
                var st = _st;
                var quiet = st["quiet"] as JsonObject ?? new JsonObject();
                bool alertsOn = st.IsOn("alerts");
                var excluded = st.List("cats").Select(x => x?.ToString() ?? "").ToList();

                right.Panel("What reaches your phone", "", p =>
                {
                    p.Setting("lucide:bell", "Phone alerts on", "", U.Switch(st.IsOn("enabled"), v => Upd("enabled", v)));
                    p.Setting("lucide:inbox", "My notices", "bills, forms, reviews, birthdays", U.Switch(st.IsOn("notices"), v => Upd("notices", v)));
                    if (canAlerts)
                    {
                        p.Setting("lucide:triangle-alert", "Estate alerts from the bell", "", U.Switch(alertsOn, v => Upd("alerts", v)));
                        p.H("How serious");
                        p.Add(U.Seg(st.Txt("min", "critical"), v => Upd("min", v), Sevs));
                        if (cats.Count > 0)
                        {
                            p.H("Categories (tap to leave out)");
                            p.Row(cats.Select(c =>
                            {
                                var k = c.key;
                                bool off = excluded.Contains(k);
                                return U.Small((off ? "✕ " : "✓ ") + c.label, () =>
                                {
                                    var next = excluded.ToList();
                                    if (!next.Remove(k)) next.Add(k);
                                    Upd("cats", new JsonArray(next.Select(x => (JsonNode)x).ToArray()));
                                }, "", off ? "" : "primary");
                            }).ToArray());
                        }
                    }

                    p.Setting("lucide:moon", "Quiet hours", $"{quiet.Txt("from", "22:00")} – {quiet.Txt("to", "07:00")}",
                        U.Switch(quiet.IsOn("on"), v =>
                        {
                            var nq = quiet.DeepClone() as JsonObject ?? new JsonObject();
                            nq["on"] = v;
                            Upd("quiet", nq);
                        }));
                    p.Row(
                        U.M("From"),
                        Form.Box(new Field1("22:00", 13.5f, quiet.Txt("from", "22:00"))).Fixed(90, 36).Also(e =>
                        {
                            e.MaxLength = 5;
                            e.TextChanged += s =>
                            {
                                if (_st!["quiet"] is not JsonObject nq) _st["quiet"] = nq = quiet.DeepClone() as JsonObject ?? new JsonObject();
                                nq["from"] = s;
                                if (!_dirty) { _dirty = true; Keep("qh-from", e); Redraw(); }
                            };
                            e.FocusExited += () => Unkeep("qh-from");
                            Refocus("qh-from", e);
                        }),
                        U.M("To"),
                        Form.Box(new Field1("07:00", 13.5f, quiet.Txt("to", "07:00"))).Fixed(90, 36).Also(e =>
                        {
                            e.MaxLength = 5;
                            e.TextChanged += s =>
                            {
                                if (_st!["quiet"] is not JsonObject nq) _st["quiet"] = nq = quiet.DeepClone() as JsonObject ?? new JsonObject();
                                nq["to"] = s;
                                if (!_dirty) { _dirty = true; Keep("qh-to", e); Redraw(); }
                            };
                            e.FocusExited += () => Unkeep("qh-to");
                            Refocus("qh-to", e);
                        }));

                    if (canAlerts)
                        p.Setting("lucide:zap", "Critical alerts in quiet hours", "Still come through", U.Switch(st.IsOn("crit_through"), v => Upd("crit_through", v)));

                    p.Faint("The bell's own mute (on this browser) doesn't change your phone — these settings do.");
                }, _dirty ? U.Primary("Save", () => _ = RunAct("save", async () =>
                {
                    if (await Do("/api/push/settings", _st?.DeepClone(), "Saved", "PUT")) _dirty = false;
                }), "lucide:check", _busy == "") : null);
            });

        if (d?["people"] is JsonArray)
        {
            var people = d.Rows("people");
            u.Panel("Who has phone alerts", $"{people.Count} people · superadmins only", p =>
                p.Items(people, (i, x) =>
                {
                    var name = x.Txt("name") is { Length: > 0 } nm ? nm : x.Txt("username");
                    bool al = x.IsOn("alerts");
                    i.Item(name, x.Txt("username"), null, null,
                        U.Badge(al ? "alerts + notices" : "notices", al ? "info" : ""),
                        U.M($"{x.Num("sent")} sent · {AgoUnix(x, "last")}"));
                }, "Nobody yet."));
        }
    }
}

static class FieldExt
{
    public static T Also<T>(this T v, Action<T> fn) { fn(v); return v; }
}
