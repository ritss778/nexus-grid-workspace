// Unified Settings hub (/settings, web: pages/Settings.tsx with components/AccountPanel.tsx and icons/IconMenu.tsx).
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

[Route("/settings")]
public partial class SettingsPage : Live
{
    protected override string Title => "Settings";
    protected override string HeadIcon => "lucide:settings";

    string _tab = "account", _query = "";
    static string _last = "";               // the open section stays open when a new theme or text size draws the page again
    bool _quietEditing;
    readonly JsonObject _quietForm = new();

    static readonly (string id, string label, string icon)[] UserTabs =
    {
        ("account", "Account", "lucide:key"),
        ("appearance", "Appearance", "lucide:sliders"),
        ("sound", "Sound", "lucide:volume"),
        ("notifications", "Notifications", "lucide:bell"),
        ("quiet", "Quiet mode", "lucide:bell-off"),
        ("accessibility", "Accessibility", "lucide:eye"),
        ("privacy", "Privacy", "lucide:shield"),
        ("home", "Home", "lucide:home"),
    };

    static readonly (string id, string name, string sub, string bg, string card, string accent)[] ThemePresets =
    {
        ("light", "Light", "Bright, clean workspace", "#f4f6fb", "#ffffff", "#2563eb"),
        ("dark", "Dark", "Low-glare navy", "#0b1120", "#141f36", "#3b82f6"),
    };

    static readonly (string id, string name, string sub)[] Wallpapers =
    {
        ("off", "Clean Studio", "Solid architectural matte"),
        ("living", "Living Sky", "Adapts smoothly to time of day"),
        ("aurora", "Soft Aurora", "Subtle flowing M3 pastel mesh"),
        ("waves", "Material Waves", "Topographic tonal ribbons"),
        ("network", "3D Mesh", "Interactive geometric constellation"),
        ("stars", "Horizon Stars", "Calm evening starfield"),
    };

    static readonly (string id, string label, string desc, int ms)[] SoundCatalog =
    {
        ("notify", "Notification", "Soft two-note chime for notices and updates", 130),
        ("alert", "Alert", "Crisp attention pulse for critical warnings", 145),
        ("success", "Success", "Warm ascending cue when a task or ticket finishes", 140),
        ("toggle", "Toggle", "Subtle tactile tick for switches and controls", 45),
        ("kilo", "KILO", "Friendly chirp when KILO responds", 120),
        ("message", "Message", "Gentle two-note blip for incoming chat messages", 110),
    };

    static readonly (string tab, string title, string desc, string kw, bool adminOnly)[] SearchIndex =
    {
        ("appearance", "Theme (Light / Dark)", "Switch between Light and Dark studio themes", "mode night day color", false),
        ("appearance", "Accent colour", "Choose a preset or custom accent colour", "palette highlight", false),
        ("appearance", "Wallpaper", "Studio matte, living sky, aurora, waves, mesh or stars", "background image", false),
        ("appearance", "Brightness and dimming", "Easier to read over a wallpaper", "contrast glass transparency", false),
        ("appearance", "Reset appearance defaults", "Restore default theme, wallpaper and spacing", "restore", false),
        ("sound", "Master sound On / Off", "Turn all synthesized interface sounds on or off", "audio mute volume", false),
        ("sound", "Master volume", "Adjust interface sound loudness (0–100%)", "loudness level audio", false),
        ("sound", "Sound test buttons", "Preview notify, alert, success, toggle, kilo and message tones", "beep chime preview", false),
        ("sound", "Critical alert chime", "Play a tone when critical alerts arrive", "notify bell", false),
        ("sound", "Chat message sounds", "Soft two-note blip for new incoming messages", "im chat blip", false),
        ("notifications", "Notifications on this PC", "Send a test message or a test call", "test call message popup", false),
        ("notifications", "Alert severities", "Show or hide critical, warning, info and task alerts", "filter bell", false),
        ("notifications", "Phone push alerts (ntfy)", "Configure mobile push notifications", "mobile android iphone", false),
        ("quiet", "Do Not Disturb (DND)", "Pause pop-ups and sounds for 1h, 4h, until 8:00 or indefinitely", "mute silence pause", false),
        ("quiet", "Daily quiet hours", "Automatically silence alerts between two times every day", "schedule sleep night", false),
        ("quiet", "Critical alert breakthrough", "Allow critical alerts even during Quiet mode", "urgent override", false),
        ("quiet", "KILO quiet mode", "Pause KILO pop-up bubbles and idle skits", "assistant robot", false),
        ("accessibility", "Text and control size", "Small, Normal, Large or Very large", "font scale zoom readable", false),
        ("accessibility", "Animation level & reduced motion", "Full, Balanced or Light effects; for calmer motion", "motion vestibular", false),
        ("privacy", "Chat presence & Do Not Disturb", "Control visibility and silence in Chat", "status online", false),
        ("privacy", "Clear recent places", "Remove locally saved navigation history", "history local data", false),
        ("home", "Arrange Home cards", "Reorder cards on your personal Home dashboard", "layout widgets", false),
        ("home", "Reset Home layout", "Return to the company or standard Home layout", "default restore", false),
        ("home", "Menu on the left", "Keep the menu open or closed", "menu rail", false),
        ("home", "Language & translation", "Interface language info and private Translate tool", "arabic french hindi english", false),
        ("alerts", "Alert recipients (Phone & WhatsApp)", "Manage who gets Phone app (ntfy) and WhatsApp alerts", "ntfy whatsapp push callmebot", true),
        ("admin", "People & effective access", "AD users and what each person can access", "users directory", true),
        ("admin", "Permission rules", "Manage role, group, department and user rules", "security rbac", true),
        ("admin", "Groups & roles", "Manage access groups and role mappings", "ad groups", true),
        ("admin", "Department templates", "Tabs, panels and colours per department", "layouts designs", true),
        ("admin", "Sessions & audit log", "Active sign-ins, switches and audit history", "security audit", true),
        ("admin", "Workflow designer", "Request forms, approval chains and webhooks", "approvals", true),
        ("admin", "Android launcher", "Managed launcher devices, map and enrolment", "mdm kiosk", true),
        ("admin", "Automations & API gateway", "Superadmin watchers and gateway controls", "superadmin", true),
    };

    static bool IsSu => Api.User.IsOn("superadmin");
    static bool CanAdmin => IsSu || Api.User.Txt("role") == "admin" || Api.User.IsOn("manager") || Api.Can("feature:permissions");
    static bool CanDesigner => IsSu || Api.User.Txt("role") == "admin" || Api.User.IsOn("manager") || Api.Can("feature:layout_edit");
    static bool CanWfAdmin => IsSu || Api.Can("feature:workflows_admin", "full");
    static bool ShowAdminTab => CanAdmin || CanDesigner || CanWfAdmin || IsSu;

    static JsonObject Prefs => Api.Me?["prefs"] as JsonObject ?? new JsonObject();
    static JsonObject ThemeObj => Prefs["theme"] as JsonObject ?? new JsonObject();
    static bool LockedAccent => Api.Me?["layout"]?["theme"].IsOn("lock") ?? false;

    static bool GetBool(string key, bool dflt) => Local.Get(key, dflt ? "1" : "0") != "0";
    static void SetBool(string key, bool v) => Local.Set(key, v ? "1" : "0");

    static string DndSummary() => Mute.Summary;

    static string TabLabel(string id) => id switch
    {
        "admin" => "Admin",
        "alerts" => "Alert recipients",
        _ => UserTabs.FirstOrDefault(t => t.id == id).label ?? id,
    };

    public override void Build()
    {
        var qTab = Q("tab");
        if (Shell.ShellView.Redrawing && _last != "") _tab = _last; else if (qTab != "") _tab = ValidTab(qTab);
        _last = _tab;
        base.Build();
    }

    static string ValidTab(string raw)
    {
        if (UserTabs.Any(t => t.id == raw)) return raw;
        if (ShowAdminTab && raw is "admin" or "alerts") return raw;
        return "account";
    }

    protected override async Task Load()
    {
        var tasks = new List<Task> { Get("pw", "/api/pwexpiry/me", true) };
        if (CanAdmin) tasks.Add(Get("ar", "/api/alert-recipients", true));
        await Task.WhenAll(tasks);
    }

    void SetTab(string t)
    {
        _last = _tab = ValidTab(t);
        Redraw();
    }

    static Label CapsHead(string text)
    {
        var l = K.Text(text.ToUpperInvariant(), 11.5f, P.Muted, 700);
        l.LabelSettings.Font = Fonts.Tight(700, 1);
        return l;
    }

    protected override void View(U u)
    {
        _tab = ValidTab(_tab);
        u.Header("Settings", "Appearance, sound, notifications, quiet mode, accessibility, privacy and Home layout in one place.", "lucide:settings");
        var searchBox = u.Search("q", "Search settings (theme, sound, quiet, motion, privacy…)", _query, s => { _query = s; Redraw(); }, 240, 0.08);
        searchBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        u.Add(searchBox);

        var trimmed = _query.Trim().ToLowerInvariant();
        if (trimmed != "")
        {
            DrawSearch(u, trimmed);
            return;
        }

        var cols = new Columns2(new[] { 1f, 3.6f }, 16, 760);
        var navList = K.V(4);
        foreach (var t in UserTabs)
            navList.AddChild(NavTab(t.id, t.label, t.icon));
        if (ShowAdminTab)
        {
            navList.AddChild(K.Pad(8, 6, 8, 6, new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore }));
            if (CanAdmin) navList.AddChild(NavTab("alerts", "Alert recipients", "lucide:bell-ring"));
            navList.AddChild(NavTab("admin", "Admin", "lucide:lock"));
        }
        var navCard = K.Panel(Parts.GlassBox(12, 8, 8), navList);
        navCard.CustomMinimumSize = new Vector2(190, 0);
        navCard.SizeFlagsVertical = SizeFlags.ShrinkBegin;
        cols.AddChild(navCard);

        var contentBox = K.V(12);
        contentBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var cu = u.In(contentBox);
        switch (_tab)
        {
            case "appearance": DrawAppearance(cu); break;
            case "sound": DrawSound(cu); break;
            case "notifications": DrawNotifications(cu); break;
            case "quiet": DrawQuiet(cu); break;
            case "accessibility": DrawAccessibility(cu); break;
            case "privacy": DrawPrivacy(cu); break;
            case "home": DrawHome(cu); break;
            case "alerts": if (CanAdmin) DrawAlerts(cu); else DrawAccount(cu); break;
            case "admin": if (ShowAdminTab) DrawAdmin(cu); else DrawAccount(cu); break;
            default: DrawAccount(cu); break;
        }
        cols.AddChild(contentBox);
        u.Add(cols);
    }

    Hit NavTab(string id, string label, string icon)
    {
        bool on = _tab == id;
        var h = new Hit
        {
            Normal = on ? K.Box(Tokens.With(P.Accent, 0.16f), 10) : K.Empty(),
            Hover = K.Box(on ? Tokens.With(P.Accent, 0.22f) : Tokens.With(P.Text, 0.06f), 10),
            Click = () => SetTab(id),
            CustomMinimumSize = new Vector2(0, 40),
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
        };
        var r = K.H(10);
        r.AddChild(Icons.Rect(icon, 16, on ? P.Accent : P.Muted));
        r.AddChild(K.Text(label, 13.5f, on ? P.Accent : P.Text2, on ? 650 : 500).Ellipsis());
        h.AddChild(K.Pad(12, 0, 12, 0, r));
        return h;
    }

    void DrawSearch(U u, string q)
    {
        var hits = SearchIndex.Where(item =>
            (!item.adminOnly || ShowAdminTab) &&
            (item.tab != "alerts" || CanAdmin) &&
            $"{item.title} {item.desc} {item.kw} {item.tab}".ToLowerInvariant().Contains(q)).ToList();

        u.Panel("Search results", $"{hits.Count} match{(hits.Count == 1 ? "" : "es")}", p =>
        {
            if (hits.Count == 0)
            {
                p.Empty("No matching settings", $"Nothing matches “{_query}”. Try “theme”, “volume”, “quiet”, “text size”, or “notifications”.", "lucide:search",
                    U.Small("Clear search", () => { _query = ""; Redraw(); }));
                return;
            }
            foreach (var h in hits)
            {
                var target = h.tab;
                p.Item(h.title, h.desc, null, () => { _query = ""; SetTab(target); }, U.Badge(TabLabel(target)));
            }
        });
    }

    void DrawAccount(U u)
    {
        var usr = Api.User;
        var pw = D.GetValueOrDefault("pw");
        var day = pw.Txt("expires") is { Length: > 0 } exp ? Fmt.Full(exp) : "";
        string tone = "ok", head = "", sub = "";
        bool known = pw.IsOn("known");
        if (known)
        {
            var days = pw?["days"] == null ? (int?)null : pw.Num("days");
            if (pw.IsOn("never"))
            {
                head = "Your password doesn't expire";
                sub = "Change it any time if you think someone else knows it.";
            }
            else if (pw.IsOn("must_change"))
            {
                tone = "warn";
                head = "Set your own password";
                sub = "Your account is waiting for you to choose a password. Until then, Windows and email sign-in won't work.";
            }
            else if (days is < 0)
            {
                tone = "crit";
                head = "Your password has expired";
                sub = $"It expired on {day}. Change it now to sign in again.";
            }
            else if (days is <= 7)
            {
                tone = "warn";
                head = days == 0 ? "Your password expires today" : $"Your password expires in {days} day{(days == 1 ? "" : "s")}";
                sub = $"On {day}. Change it before then so email, Wi-Fi and your PC keep working.";
            }
            else if (days != null)
            {
                var maxAge = pw.Num("max_age_days");
                head = $"Your password expires on {day}";
                sub = $"In {days} days.{(maxAge > 0 ? $" Passwords last {maxAge} days." : "")}";
            }
        }

        u.Panel("Account", "", p =>
        {
            p.Faint("Your sign-in for the dashboard, Windows, email and Wi-Fi.");
            p.Setting("lucide:user", usr.Txt("name"), Fmt.Join(usr.Txt("username"), usr.Txt("division_label"), usr.Txt("role_label"), usr.Txt("title")), null);
            var pwSub = pw == null ? "Checking…" : !known ? "This account's password date isn't available." : Fmt.Join(sub, "On an office PC you can also press Ctrl+Alt+Del and choose “Change a password”.");
            var pwTitle = pw == null || !known ? "Password" : head;
            var changeUrl = pw.Txt("change_url", "/portal/password");
            p.Setting("lucide:key", pwTitle, pwSub,
                U.Small("Change password", () =>
                {
                    if (changeUrl.StartsWith("http", StringComparison.OrdinalIgnoreCase)) Native.Launch.External(changeUrl);
                    else Page.OpenWeb(changeUrl);
                }, "lucide:key", tone != "ok" ? "primary" : ""));
            p.Setting("lucide:smartphone", "Phone alerts", "Get reminders like this one on your phone.",
                U.Small("Set up", () => Go?.Invoke("/push")));
        });
    }

    void DrawAppearance(U u)
    {
        var presetId = Look.Dark ? "dark" : "light";
        var activeAccent = ThemeObj.Txt("accent");
        var activeWall = ThemeObj.Txt("wallpaper", "off");
        var bright = (double)Look.Bright;
        var dim = (double)Look.Dim;
        int brightPct = (int)Math.Round((bright - 0.35) / 0.65 * 100);
        int dimPct = (int)Math.Round(dim / 0.8 * 100);

        u.Panel("Appearance", "", p =>
        {
            p.Faint("Light or dark, brightness and dimming belong to this PC. The accent colour and the wallpaper follow you on the web too.");

            p.Add(CapsHead("Theme"));
            p.Grid(220, ThemePresets.Select(t =>
            {
                bool on = presetId == t.id;
                return p.Card(c =>
                {
                    var sw = K.H(8);
                    sw.AddChild(K.Panel(K.Box(Tokens.Hex(t.bg), 6, P.Line), K.Spacer(36, 20)));
                    sw.AddChild(K.Panel(K.Box(Tokens.Hex(t.card), 6, P.Line), K.Spacer(20, 20)));
                    sw.AddChild(K.Panel(K.Box(Tokens.Hex(activeAccent != "" ? activeAccent : t.accent), 6), K.Spacer(16, 20)));
                    c.Add(sw);
                    c.Bar(U.T(t.name, 14, 650), on ? U.Badge("Active", "accent") : null);
                    c.Faint(t.sub);
                }, () => ApplyPreset(t.id), on ? "accent" : "");
            }));

            p.Add(CapsHead("Accent colour"));
            if (LockedAccent) p.Faint("Your department's accent is locked by IT policy.");
            var swRow = new HFlowContainer { MouseFilter = MouseFilterEnum.Ignore };
            swRow.AddThemeConstantOverride("h_separation", 8);
            swRow.AddThemeConstantOverride("v_separation", 8);
            var defAcc = Api.Me?["layout"]?["theme"].Txt("accent", "#2563eb") ?? "#2563eb";
            swRow.AddChild(Swatch("Default", defAcc, activeAccent == "", !LockedAccent, () => SaveThemePatch(new JsonObject { ["accent"] = null, ["accent2"] = null })));
            foreach (var ap in Tokens.Accents)
            {
                var a1 = ap.A; var a2 = ap.B;
                swRow.AddChild(Swatch(ap.Name, a1, activeAccent == a1, !LockedAccent, () => SaveThemePatch(new JsonObject { ["accent"] = a1, ["accent2"] = a2 })));
            }
            if (!LockedAccent)
            {
                var cp = new ColorPickerButton { Color = Tokens.Hex(activeAccent != "" ? activeAccent : "#2563eb"), EditAlpha = false, CustomMinimumSize = new Vector2(36, 30), TooltipText = "Custom accent colour" };
                cp.ColorChanged += col => { var hx = "#" + col.ToHtml(false); SaveThemePatch(new JsonObject { ["accent"] = hx, ["accent2"] = hx }); };
                swRow.AddChild(cp);
            }
            p.Add(swRow);

            p.Add(CapsHead("Wallpaper"));
            p.Grid(190, Wallpapers.Select(w =>
            {
                bool on = activeWall == w.id;
                return p.Card(c =>
                {
                    c.Bar(U.T(w.name, 13.5f, 650), on ? U.Badge("On", "accent") : null);
                    c.Faint(w.sub);
                }, () => SaveThemePatch(new JsonObject { ["wallpaper"] = w.id }), on ? "accent" : "");
            }));
            p.Faint("For your own picture or video as wallpaper, open Appearance from the top bar.");

            p.Add(CapsHead("Display legibility"));
            AddSlider(p, "lucide:sun", "Brightness", bright * 100, 35, 100, $"{brightPct}%", v => { Look.Bright = (float)(v / 100); Look.Save(); ShellView.I?.ApplyLive(); }, true, v => $"{(int)Math.Round((v / 100.0 - 0.35) / 0.65 * 100)}%");
            AddSlider(p, "lucide:moon", "Dim wallpaper", dim * 100, 0, 80, $"{dimPct}%", v => { Look.Dim = (float)(v / 100); Look.Save(); ShellView.I?.ApplyLive(); }, true, v => $"{(int)Math.Round(v / 100.0 / 0.8 * 100)}%");
        }, U.Small("Reset defaults", ResetAppearance));
    }

    static Hit Swatch(string tip, string hex, bool on, bool enabled, Action act)
    {
        var h = new Hit
        {
            Normal = K.Box(Tokens.Hex(hex), 15, on ? Tokens.P.Text : Tokens.P.Line, on ? 2 : 1),
            Hover = K.Box(Tokens.Hex(hex), 15, Tokens.P.Text, 2),
            Tip = tip,
            CustomMinimumSize = new Vector2(30, 30),
        };
        if (enabled) h.Click = act;
        else { h.Modulate = new Color(1, 1, 1, 0.45f); h.MouseDefaultCursorShape = Control.CursorShape.Arrow; }
        return h;
    }

    static void AddSlider(U p, string icon, string label, double val, double min, double max, string rightText, Action<double> changed, bool enabled = true, Func<double, string>? format = null)
    {
        var h = K.H(10);
        h.AddChild(Icons.Rect(icon, 15, P.Muted));
        var lbl = K.Text(label, 13.5f, P.Text, 500);
        lbl.CustomMinimumSize = new Vector2(120, 0);
        h.AddChild(lbl);
        var sl = new HSlider { MinValue = min, MaxValue = max, Step = 1, Value = val, Editable = enabled, SizeFlagsHorizontal = SizeFlags.ExpandFill, CustomMinimumSize = new Vector2(140, 24) };
        var em = K.Text(rightText, 12.5f, P.Muted, 600);
        em.CustomMinimumSize = new Vector2(44, 0);
        em.HorizontalAlignment = HorizontalAlignment.Right;
        sl.ValueChanged += v => { if (format != null) em.Text = format(v); changed(v); };
        h.AddChild(sl);
        h.AddChild(em);
        p.Add(K.Pad(2, 4, 2, 4, h));
    }

    void ApplyPreset(string id)
    {
        if (Look.Dark == (id == "dark")) return;
        Look.Dark = id == "dark"; Look.Save(); Shown();
    }
    /// <summary>The whole desktop takes the new colours and wallpaper; this page is drawn again with it.</summary>
    static void Shown() { ShellView.I?.Redraw(); Look.Notify(); }

    void SaveThemePatch(JsonObject patch)
    {
        _ = Api.EditPrefs(prefs =>
        {
            if (prefs["theme"] is not JsonObject t) prefs["theme"] = t = new JsonObject();
            foreach (var kv in patch) t[kv.Key] = kv.Value?.DeepClone();
        }).ContinueWith(_ => Callable.From(Shown).CallDeferred());
    }

    void ResetAppearance() => Ask("Reset appearance", "Set the theme, accent colour, wallpaper, brightness and text size back to the start?", "Reset", async () =>
    {
        Look.Bright = 1; Look.Dim = 0; Look.Size = 1; Look.Save(); Screens.Again();
        await Api.EditPrefs(p =>
        {
            if (p["theme"] is not JsonObject t) p["theme"] = t = new JsonObject();
            t["accent"] = null; t["accent2"] = null; t["wallpaper"] = "off"; t["effects"] = "full";
        });
        Overlay.I.Toast("Appearance reset to defaults");
        Shown();
    });

    void DrawSound(U u)
    {
        bool muted = Mute.Quiet;
        bool on = Tone.On, alertChime = Tone.Chime, imSound = Chat.Sound;
        double vol = Tone.Volume;
        var style = Tone.Style;
        bool kiloQuiet = GetBool("kilo-quiet", false);

        u.Panel("Sound", "", p =>
        {
            p.Faint("Short sounds for messages, notices and alerts. They stay silent in quiet mode.");
            if (muted) p.Note($"Quiet mode is active ({DndSummary()}). Regular sounds stay silent until it ends. Test buttons below still preview.", "warn",
                Mute.Dnd != 0 ? U.Small("Turn off", () => SetDndHours(0)) : null);

            p.Setting("lucide:volume-2", "Master sound", "All short sounds on this PC. Calls still ring.", U.Switch(on, v => { Tone.On = v; if (v) Tone.Cue("toggle"); Redraw(); }));
            p.Setting("lucide:music", "Sound style", "Choose the tone used for notifications and cues",
                U.Seg(style, s => { Tone.Style = s; Tone.Cue("notify"); Redraw(); },
                    ("chime", "Soft chime"), ("bell", "Classic bell"), ("minimal", "Minimal")));
            AddSlider(p, "lucide:volume", "Master volume", vol, 0, 100, $"{(int)Math.Round(vol)}%", v => Tone.Volume = v, on, v => $"{(int)Math.Round(v)}%");

            p.Add(CapsHead("Preview sounds"));
            p.Grid(240, SoundCatalog.Select(s => p.Card(c =>
            {
                c.Bar(U.T(s.label, 13.5f, 650), U.Small("Test", () => Tone.Cue(s.id), "lucide:volume"));
                c.Faint($"{s.desc} · {s.ms} ms");
            })));

            p.Add(CapsHead("Channel sounds"));
            p.Setting("lucide:bell", "Critical alert chime", "Play a chime when critical monitoring alerts arrive", U.Switch(alertChime, v => { Tone.Chime = v; if (v) Tone.Cue("alert"); Redraw(); }));
            p.Setting("lucide:message-circle", "Messages and notices", "A soft sound when a chat message or a notice arrives", U.Switch(imSound, v => { Chat.Sound = v; if (v) Tone.Cue("message"); Redraw(); }));
            p.Setting("lucide:bot", "KILO quiet mode", "Silence KILO pop-up bubbles and idle skits", U.Switch(kiloQuiet, ToggleKiloQuiet));
            p.Setting("lucide:phone-incoming", "KILO says who is calling", "Out loud on this PC, for calls and meetings; silent in Do Not Disturb", U.Switch(Native.Say.On, v => { Native.Say.On = v; if (v) _ = Native.Say.Out("I will tell you who is calling."); Redraw(); }));
        }, U.Small(muted ? "Quiet mode is on" : "Quiet mode", () => SetTab("quiet"), muted ? "lucide:bell-off" : "lucide:bell"));
    }

    void DrawNotifications(U u)
    {
        u.Panel("Notifications", "", p =>
        {
            p.Faint("KILO shows messages, calls and meetings on this PC and says who is calling. Quiet mode stops the voice and the sound.");
            p.Setting("lucide:monitor", "Notifications on this PC", "Send yourself a test message, or a test call that KILO announces. Nobody else sees it.",
                U.RowOf(U.Small("Test message", () => _ = SendTest(false), "lucide:bell"), U.Small("Test call", () => _ = SendTest(true), "lucide:phone")));

            p.Add(CapsHead("Alert severities"));
            p.Faint("Which alerts show in the bell and as cards on this PC.");
            var sevs = new[] { "critical", "warning", "info", "task" };
            p.Row(sevs.Select(sev =>
            {
                bool active = Mute.Sev(sev);
                var label = char.ToUpperInvariant(sev[0]) + sev[1..];
                return U.Small(label, () => { Mute.SetSev(sev, !active); Redraw(); }, "", active ? "primary" : "");
            }).ToArray());

            p.Setting("lucide:smartphone", "Phone push notifications", "Receive personal notices and estate alerts on Android or iPhone via our self-hosted ntfy server.",
                U.Small("Open Phone alerts", () => Go?.Invoke("/push"), "lucide:chevron-right"));
        }, U.Small("Phone alerts (ntfy)", () => Go?.Invoke("/push"), "lucide:smartphone"));
    }

    static async Task SendTest(bool call)
    {
        var (_, err, _) = await Api.Call("POST", $"/api/notify/test?call={(call ? "true" : "false")}");
        if (err != "") Overlay.I.Toast(err, true);
        else if (!call && Mute.Quiet) Overlay.I.Toast("Sent. Quiet mode is on, so no card is shown.");
    }

    void SetDndHours(double hours)
    {
        Mute.Hours(hours);
        Overlay.I.Toast(hours == 0 ? "Quiet mode turned off" : $"Muted {DndSummary()}");
        Redraw();
    }

    void ToggleKiloQuiet(bool on)
    {
        SetBool("kilo-quiet", on);
        Overlay.I.Toast(on ? "KILO quiet mode on" : "KILO quiet mode off");
        Redraw();
    }

    void DrawQuiet(U u)
    {
        bool muted = Mute.Quiet;
        var dnd = Mute.Dnd;
        bool kiloQuiet = GetBool("kilo-quiet", false);

        u.Panel("Quiet mode & Do Not Disturb", "", p =>
        {
            p.Faint("Pause pop-ups, sounds and KILO's voice on this PC. Calls still show.");
            p.Note(muted ? $"Muted — {DndSummary()}{(Mute.Critical ? " · critical alerts break through" : "")}" : "Active — notifications and sounds follow your normal preferences.",
                muted ? "warn" : "ok", dnd != 0 ? U.Small("Resume now", () => SetDndHours(0)) : null);

            p.Add(CapsHead("Quick mute"));
            p.Row(
                U.Small("Off", () => SetDndHours(0), "", dnd == 0 ? "primary" : ""),
                U.Small("1 hour", () => SetDndHours(1)),
                U.Small("4 hours", () => SetDndHours(4)),
                U.Small("Until 8:00", () => SetDndHours(Mute.UntilMorning)),
                U.Small("Until turned on", () => SetDndHours(-1), "", dnd == -1 ? "primary" : ""));

            p.Setting("lucide:clock", "Daily quiet hours", $"Automatically silence alerts and sounds every day between these times ({Mute.From} – {Mute.To})",
                U.RowOf(U.Switch(Mute.HoursOn, v => { Mute.HoursOn = v; Redraw(); }),
                    U.Small(_quietEditing ? "Close" : "Set times", () =>
                    {
                        _quietEditing = !_quietEditing;
                        _quietForm["from"] = Mute.From;
                        _quietForm["to"] = Mute.To;
                        Redraw();
                    })));

            if (_quietEditing)
            {
                p.Fields(_quietForm, F.Row(F.Time("from", "Quiet hours start", Mute.From), F.Time("to", "Quiet hours end", Mute.To)));
                p.Row(U.Primary("Save times", () =>
                {
                    if (_quietForm.Txt("from") != "") Mute.From = _quietForm.Txt("from");
                    if (_quietForm.Txt("to") != "") Mute.To = _quietForm.Txt("to");
                    _quietEditing = false;
                    Overlay.I.Toast("Quiet hours updated");
                    Redraw();
                }));
            }

            p.Setting("lucide:triangle-alert", "Let critical alerts break through", "Urgent critical outages still alert you during Quiet mode",
                U.Switch(Mute.Critical, v => { Mute.Critical = v; Redraw(); }));
            p.Setting("lucide:bot", "KILO quiet mode", "Stop idle KILO pop-up bubbles and animations",
                U.Switch(kiloQuiet, ToggleKiloQuiet));
        });
    }

    void DrawAccessibility(U u)
    {
        var size = Look.Size; var effects = ThemeObj.Txt("effects", "full");
        u.Panel("Accessibility & Display", "", p =>
        {
            p.Faint("Larger text and calmer motion.");
            p.Setting("lucide:a-large-small", "Text and control size", "On top of the scale that Windows uses for this display",
                U.Seg(size < 0.95f ? "s" : size < 1.08f ? "m" : size < 1.22f ? "l" : "x", v => { Look.Size = v switch { "s" => 0.9f, "l" => 1.15f, "x" => 1.3f, _ => 1 }; Look.Save(); Screens.Again(); Redraw(); },
                    ("s", "Small"), ("m", "Normal"), ("l", "Large"), ("x", "Very large")));
            p.Setting("lucide:sparkles", "Animation level", "Light turns off decorative motion on this PC and on the web",
                U.Seg(effects, e => SaveThemePatch(new JsonObject { ["effects"] = e }), ("full", "Full"), ("balanced", "Balanced"), ("light", "Light")));
        });
    }

    void DrawPrivacy(U u)
    {
        u.Panel("Privacy & Local Data", "", p =>
        {
            p.Faint("What this PC remembers for you.");
            p.Setting("lucide:message-circle", "Chat status", "Set yourself online, away or do not disturb in Chat.",
                U.Small("Open Chat", () => Go?.Invoke("/chat")));
            p.Setting("lucide:history", "Recent places", "The pages and programs you opened last, kept only on this PC.",
                U.Small("Clear history", () => Ask("Clear recent places", "Remove the list of pages and programs you opened last?", "Clear", () => { Local.Set("launcher-recent", ""); Overlay.I.Toast("Recent places cleared"); return Task.CompletedTask; }), "", "danger"));
            p.Setting("lucide:rotate-ccw", "Reset the look", "The theme, wallpaper, brightness and text size as they were at the start.",
                U.Small("Reset", ResetAppearance));
        });
    }

    void DrawHome(U u)
    {
        bool hasPersonal = Prefs["home_layout"] != null;
        bool hasDefault = Api.Me?["home_layout_default"] != null;
        u.Panel("Home Layout & Language", "", p =>
        {
            p.Faint("Your Home cards and the menu.");
            p.Setting("lucide:home", "Home dashboard cards",
                hasPersonal ? "Using your personal card arrangement." : hasDefault ? "Using the company default layout." : "Using the standard layout.",
                U.RowOf(U.Small("Open Home", () => Go?.Invoke("/"), "", "primary"),
                    hasPersonal ? U.Small("Reset layout", () => Ask("Reset Home layout", "Return your Home dashboard cards to the company or standard layout?", "Reset", async () =>
                    {
                        await Api.EditPrefs(pr => pr["home_layout"] = null);
                        Overlay.I.Toast(hasDefault ? "Home reset to company layout" : "Home reset to standard layout");
                        Redraw();
                    })) : null));

            p.Setting("lucide:panel-left", "Menu on the left", "Keep the menu open beside every page.",
                U.Switch(ShellView.I?.SideOpen ?? true, on => { if (ShellView.I != null) ShellView.I.SideOpen = on; }));

            p.Add(CapsHead("Language"));
            p.Setting("lucide:languages", "Interface language", "The NEXUS-GRID dashboard interface is currently in English. Use Translate for documents and messages.",
                U.Small("Open Translate", () => Go?.Invoke("/translate"), "lucide:chevron-right"));
        });
    }

    void DrawAdmin(U u)
    {
        var links = new List<(string icon, string title, string sub, string to)>();
        if (CanAdmin)
        {
            links.Add(("lucide:users", "People & effective access", "Inspect AD users and see why they have access.", "/manage/users"));
            links.Add(("lucide:lock", "Permission rules", "Manage role, group, department and user rules.", "/manage/rules"));
            links.Add(("lucide:key", "Groups & roles", "Configure access groups and privileges.", "/manage/access"));
            links.Add(("lucide:clock", "Sessions & audit", "Active sign-ins, break-glass switches and audit log.", "/manage/system"));
            links.Add(("lucide:smartphone", "Android launcher", "Managed devices, map and enrolment settings.", "/manage/launcher"));
        }
        if (CanDesigner)
            links.Add(("lucide:layout-grid", "Department templates", "Tabs, panels and locked accents per department.", "/manage/layouts"));
        if (CanWfAdmin)
            links.Add(("lucide:sliders", "Workflow designer", "Request forms, approval chains and webhooks.", "/manage/workflows"));
        if (IsSu)
        {
            links.Add(("lucide:zap", "Automations", "Watchers, approvals and scheduled jobs.", "/automations"));
            links.Add(("lucide:layers", "API gateway", "Service allow-lists and rate limits.", "/gateway"));
        }

        u.Panel("Admin Settings", "", p =>
        {
            p.Faint("Existing admin consoles and configuration pages permitted for your role. Access checks remain enforced on every page.");
            p.Grid(260, links.Select(l => p.Card(c =>
            {
                var r = K.H(10);
                r.AddChild(Icons.Rect(l.icon, 18, P.Accent));
                var v = K.V(2);
                v.AddChild(K.Text(l.title, 13.5f, P.Text, 650));
                v.AddChild(U.Wrap(l.sub, 12, P.Muted));
                r.AddChild(v.Grow());
                c.Add(r);
            }, () => Go?.Invoke(l.to))));
        });
    }
}
