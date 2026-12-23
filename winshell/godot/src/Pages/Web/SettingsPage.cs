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

    static readonly (string id, string label, string sub)[] DeviceModes =
    {
        ("auto", "Auto", "Detect screen"),
        ("phone", "Phone", "Compact touch"),
        ("foldable", "Foldable", "Dual / square"),
        ("tablet", "Tablet", "Touch slate"),
        ("laptop", "Laptop", "720p–1080p"),
        ("desktop", "Desktop", "1080p–1440p"),
        ("ultrawide", "4K / Wide", "21:9 & UHD"),
        ("display", "Smart Display", "Counter / Wall"),
        ("tv", "Smart TV", "10-ft D-pad"),
        ("kiosk", "Kiosk", "Public terminal"),
    };

    static readonly (string id, string label)[] PerfModes =
    {
        ("auto", "Auto"), ("60", "60 Hz"), ("90", "90 Hz"), ("120", "120 Hz+"), ("lite", "Lite"),
    };

    static readonly (string key, string label)[] OvPanels =
    {
        ("status", "System status"), ("tasks", "My tasks"), ("alerts", "Active alerts"),
        ("pulse", "Estate pulse"), ("backups", "Backups"), ("switches", "Switches"),
        ("clock", "World clocks"), ("weather", "Weather"), ("recent", "Recent places"), ("notes", "Quick notes"),
    };

    static readonly (string id, string label, string icon, string hue)[] IconSamples =
    {
        ("/tickets", "Tickets", "lucide:ticket", "#ff375f"),
        ("/t/vault", "Vault", "lucide:lock", "#30b0c7"),
        ("/consoles/servers", "Servers", "lucide:server", "#5e5ce6"),
        ("ext:grafana", "Grafana", "lucide:chart-column", "#ff9f0a"),
        ("/calendar", "Calendar", "lucide:calendar", "#34c759"),
        ("/people", "People", "lucide:users", "#0a84ff"),
    };

    static readonly (string tab, string title, string desc, string kw, bool adminOnly)[] SearchIndex =
    {
        ("appearance", "Theme (Light / Dark)", "Switch between Light and Dark studio themes", "mode night day color", false),
        ("appearance", "Accent colour", "Choose a preset or custom accent colour", "palette highlight", false),
        ("appearance", "Icons & logos", "Icon pack, brand logos and tile colours", "3d line brand", false),
        ("appearance", "Wallpaper", "Studio matte, living sky, aurora, waves, mesh or stars", "background image", false),
        ("appearance", "Display brightness, dim & panel opacity", "Tune legibility over wallpapers", "contrast glass transparency", false),
        ("appearance", "Reset appearance defaults", "Restore default theme, wallpaper and spacing", "restore", false),
        ("sound", "Master sound On / Off", "Turn all synthesized interface sounds on or off", "audio mute volume", false),
        ("sound", "Master volume", "Adjust interface sound loudness (0–100%)", "loudness level audio", false),
        ("sound", "Sound test buttons", "Preview notify, alert, success, toggle, kilo and message tones", "beep chime preview", false),
        ("sound", "Critical alert chime", "Play a tone when critical alerts arrive", "notify bell", false),
        ("sound", "Chat message sounds", "Soft two-note blip for new incoming messages", "im chat blip", false),
        ("notifications", "Desktop browser notifications", "Allow system pop-ups from NEXUS-GRID", "browser permission popup", false),
        ("notifications", "Alert severities", "Show or hide critical, warning, info and task alerts", "filter bell", false),
        ("notifications", "Phone push alerts (ntfy)", "Configure mobile push notifications", "mobile android iphone", false),
        ("quiet", "Do Not Disturb (DND)", "Pause pop-ups and sounds for 1h, 4h, until 8:00 or indefinitely", "mute silence pause", false),
        ("quiet", "Daily quiet hours", "Automatically silence alerts between two times every day", "schedule sleep night", false),
        ("quiet", "Critical alert breakthrough", "Allow critical alerts even during Quiet mode", "urgent override", false),
        ("quiet", "KILO quiet mode", "Pause KILO pop-up bubbles and idle skits", "assistant robot", false),
        ("accessibility", "Text & spacing size", "Compact, Studio, Comfortable, Large or Huge", "font scale zoom readable", false),
        ("accessibility", "Compact card spacing", "Tighter density for information-heavy views", "density layout", false),
        ("accessibility", "Animation level & reduced motion", "Full, Balanced or Light effects; honours OS reduced-motion", "motion vestibular", false),
        ("accessibility", "Smoothness / refresh rate", "Auto, 60 Hz, 90 Hz, 120 Hz+ or Lite battery saver", "fps performance", false),
        ("accessibility", "Card tilt & glass blur", "Disable 3D tilt or translucent blur for clarity", "transparency contrast", false),
        ("accessibility", "Touch haptics", "Gentle vibration feedback on phones and tablets", "vibrate", false),
        ("accessibility", "Screen type override", "Auto, Phone, Tablet, Laptop, Desktop, TV or Kiosk", "device responsive", false),
        ("privacy", "Browser notification permission", "Check current desktop notification access", "permissions", false),
        ("privacy", "Chat presence & Do Not Disturb", "Control visibility and silence in Chat", "status online", false),
        ("privacy", "Clear recent places", "Remove locally saved navigation history", "history local data", false),
        ("privacy", "Clear overview quick notes", "Erase scratch notes stored on this browser", "delete local storage", false),
        ("home", "Arrange Home cards", "Reorder cards on your personal Home dashboard", "layout widgets", false),
        ("home", "Reset Home layout", "Return to the company or standard Home layout", "default restore", false),
        ("home", "Sidebar default state", "Start with the navigation sidebar expanded or collapsed", "menu rail", false),
        ("home", "Overview drawer panels", "Choose which panels show when you press ]", "telemetry drawer", false),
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

    static string GetPresetId() => Local.Get("ga-studio-preset", Tokens.P.Dark ? "dark" : "light");
    static double GetDbl(string key, double dflt) => double.TryParse(Local.Get(key, ""), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d) ? d : dflt;
    static void SetDbl(string key, double v) => Local.Set(key, v.ToString(System.Globalization.CultureInfo.InvariantCulture));
    static bool GetBool(string key, bool dflt) => Local.Get(key, dflt ? "1" : "0") != "0";
    static void SetBool(string key, bool v) => Local.Set(key, v ? "1" : "0");

    static long DndVal => long.TryParse(Local.Get("ga-notify-dnd", "0"), out var n) ? n : 0;
    static bool QuietOn => GetBool("ga-notify-quiet-on", false);
    static string QuietFrom => Local.Get("ga-notify-quiet-from", "22:00");
    static string QuietTo => Local.Get("ga-notify-quiet-to", "07:00");
    static bool CritThrough => GetBool("ga-notify-crit-through", true);
    static long NowMs => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    static int ToMins(string t)
    {
        var p = (t ?? "0:0").Split(':');
        int h = p.Length > 0 && int.TryParse(p[0], out var hh) ? hh : 0;
        int m = p.Length > 1 && int.TryParse(p[1], out var mm) ? mm : 0;
        return h * 60 + m;
    }

    static bool InQuietHours()
    {
        if (!QuietOn) return false;
        var now = DateTime.Now.Hour * 60 + DateTime.Now.Minute;
        int a = ToMins(QuietFrom), b = ToMins(QuietTo);
        return a <= b ? now >= a && now < b : now >= a || now < b;
    }

    static bool IsMutedNow() => DndVal == -1 || DndVal > NowMs || InQuietHours();

    static string DndSummary()
    {
        var dnd = DndVal;
        if (dnd == -1) return "until turned back on";
        if (dnd > NowMs)
        {
            var dt = DateTimeOffset.FromUnixTimeMilliseconds(dnd).LocalDateTime;
            var t = dt.ToString("HH:mm");
            return dt.Date == DateTime.Today ? $"until {t}" : $"until tomorrow {t}";
        }
        return InQuietHours() ? $"quiet hours until {QuietTo}" : "";
    }

    static string TabLabel(string id) => id switch
    {
        "admin" => "Admin",
        "alerts" => "Alert recipients",
        _ => UserTabs.FirstOrDefault(t => t.id == id).label ?? id,
    };

    public override void Build()
    {
        var qTab = Q("tab");
        if (qTab != "") _tab = ValidTab(qTab);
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
        _tab = ValidTab(t);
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
        var presetId = GetPresetId();
        var activeAccent = ThemeObj.Txt("accent");
        var activeWall = ThemeObj.Txt("wallpaper", "off");
        var bright = GetDbl("ga-vis-bright", 1.0);
        var dim = GetDbl("ga-vis-dim", 0.0);
        var glass = GetDbl("ga-vis-glass", 0.78);
        int brightPct = (int)Math.Round((bright - 0.35) / 0.65 * 100);
        int dimPct = (int)Math.Round(dim / 0.8 * 100);
        int glassPct = (int)Math.Round((glass - 0.25) / 0.7 * 100);

        u.Panel("Appearance", "", p =>
        {
            p.Faint("Visual preferences save to this device and match Control Centre instantly.");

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

            // Icons & logos (web: icons/IconMenu.tsx)
            var icPack = Local.Get("ga-icon-pack", "line");
            var icLogos = Local.Get("ga-icon-logos", "theme");
            var icTint = Local.Get("ga-icon-tint", "app");
            p.Add(CapsHead("Icons & logos"));
            var sampleRow = new HFlowContainer();
            sampleRow.AddThemeConstantOverride("h_separation", 10);
            sampleRow.AddThemeConstantOverride("v_separation", 8);
            foreach (var (_, lbl, ic, hue) in IconSamples)
            {
                var tile = K.Panel(K.Box(icTint == "mono" ? P.Bg2 : Tokens.With(icTint == "accent" ? P.Accent : Tokens.Hex(hue), 0.16f), 10, P.Line), new CenterContainer());
                tile.CustomMinimumSize = new Vector2(40, 40);
                tile.GetChild(0).AddChild(Icons.Rect(ic, 18, icTint == "mono" ? P.Muted : icTint == "accent" ? P.Accent : Tokens.Hex(hue)));
                tile.TooltipText = lbl;
                sampleRow.AddChild(tile);
            }
            p.Add(sampleRow);
            p.Setting("lucide:shapes", "Icon pack", "Line, 3D or automatic icon style", U.Seg(icPack, v => { Local.Set("ga-icon-pack", v); Redraw(); }, ("line", "Line"), ("3d", "3D"), ("auto", "Auto")));
            p.Setting("lucide:badge-check", "Product logos", "Theme colour, brand colours or hidden", U.Seg(icLogos, v => { Local.Set("ga-icon-logos", v); Redraw(); }, ("theme", "Theme colour"), ("brand", "Brand colours"), ("off", "No logos")));
            p.Setting("lucide:palette", "Tile colour", "Each app's colour, theme accent or neutral", U.Seg(icTint, v => { Local.Set("ga-icon-tint", v); Redraw(); }, ("app", "Each app's colour"), ("accent", "Theme accent"), ("mono", "Neutral")));
            p.Faint("Change one app's icon: Apps → Edit icons → tap the app.");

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
            p.Faint("To upload your own image/video wallpaper or run a slideshow, open Control Centre (Ctrl+Shift+C).");

            p.Add(CapsHead("Display legibility"));
            AddSlider(p, "lucide:sun", "Brightness", bright * 100, 35, 100, $"{brightPct}%", v => { SetDbl("ga-vis-bright", v / 100.0); Redraw(); });
            AddSlider(p, "lucide:moon", "Dim wallpaper", dim * 100, 0, 80, $"{dimPct}%", v => { SetDbl("ga-vis-dim", v / 100.0); Redraw(); });
            AddSlider(p, "lucide:eye", "Panel opacity", glass * 100, 25, 95, $"{glassPct}%", v => { SetDbl("ga-vis-glass", v / 100.0); Redraw(); });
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

    static void AddSlider(U p, string icon, string label, double val, double min, double max, string rightText, Action<double> changed, bool enabled = true)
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
        sl.ValueChanged += v => { changed(v); };
        h.AddChild(sl);
        h.AddChild(em);
        p.Add(K.Pad(2, 4, 2, 4, h));
    }

    void ApplyPreset(string id)
    {
        Local.Set("ga-studio-preset", id);
        Tokens.Apply(id == "dark", ThemeObj.Txt("accent") is { Length: > 0 } a ? a : null, ThemeObj.Txt("accent2") is { Length: > 0 } b ? b : null);
        Redraw();
    }

    void SaveThemePatch(JsonObject patch)
    {
        _ = Api.EditPrefs(prefs =>
        {
            if (prefs["theme"] is not JsonObject t) prefs["theme"] = t = new JsonObject();
            foreach (var kv in patch) t[kv.Key] = kv.Value?.DeepClone();
        }).ContinueWith(_ => Callable.From(() =>
        {
            if (!IsInstanceValid(this)) return;
            var a1 = ThemeObj.Txt("accent"); var a2 = ThemeObj.Txt("accent2");
            Tokens.Apply(GetPresetId() == "dark", a1 != "" ? a1 : null, a2 != "" ? a2 : null);
            Redraw();
        }).CallDeferred());
        Redraw();
    }

    void ResetAppearance() => Ask("Reset appearance", "Reset theme, wallpaper, sliders and display overrides to defaults?", "Reset", async () =>
    {
        Local.Set("ga-studio-preset", "light");
        SetDbl("ga-vis-bright", 1.0);
        SetDbl("ga-vis-dim", 0.0);
        SetDbl("ga-vis-glass", 0.78);
        SetBool("ga-vis-tilt", true);
        SetBool("ga-vis-blur", true);
        Local.Set("ga-density", "studio");
        Local.Set("ga-compact", "");
        Local.Set("ga-device-override", "auto");
        Local.Set("ga-perf", "auto");
        await Api.EditPrefs(p =>
        {
            p["compact"] = false;
            if (p["theme"] is not JsonObject t) p["theme"] = t = new JsonObject();
            t["accent"] = null; t["accent2"] = null; t["wallpaper"] = "off"; t["effects"] = "full";
        });
        Tokens.Apply(false, null, null);
        Overlay.I.Toast("Appearance reset to defaults");
        Redraw();
    });

    void DrawSound(U u)
    {
        bool muted = IsMutedNow();
        bool on = GetBool("ga-sound-on", true);
        double vol = GetDbl("ga-sound-vol", 70);
        var style = Local.Get("ga-sound-style", "chime");
        bool alertChime = GetBool("ga-notify-sound", false);
        bool imSound = GetBool("nexus-im-sound", true);
        bool kiloQuiet = GetBool("kilo-quiet", false);

        u.Panel("Sound", "", p =>
        {
            p.Faint("Short synthesized tones — no audio files needed, and silent during Quiet mode / Do Not Disturb.");
            if (muted) p.Note($"Quiet mode is active ({DndSummary()}). Regular sounds stay silent until it ends. Test buttons below still preview.", "warn",
                DndVal != 0 ? U.Small("Turn off", () => SetDndHours(0)) : null);

            p.Setting("lucide:volume-2", "Master sound", "Turn all NEXUS-GRID dashboard sounds on or off on this device", U.Switch(on, v => { SetBool("ga-sound-on", v); if (v) PlayPreview("toggle", style, vol); Redraw(); }));
            p.Setting("lucide:music", "Sound style", "Choose the tone used for notifications and cues",
                U.Seg(style, s => { Local.Set("ga-sound-style", s); PlayPreview("notify", s, vol); Redraw(); },
                    ("chime", "Soft chime"), ("bell", "Classic bell"), ("minimal", "Minimal")));
            AddSlider(p, "lucide:volume", "Master volume", vol, 0, 100, $"{(int)Math.Round(vol)}%", v => { SetDbl("ga-sound-vol", v); Redraw(); }, on);

            p.Add(CapsHead("Preview sounds"));
            p.Grid(240, SoundCatalog.Select(s => p.Card(c =>
            {
                c.Bar(U.T(s.label, 13.5f, 650), U.Small("Test", () => PlayPreview(s.id, style, vol), "lucide:volume"));
                c.Faint($"{s.desc} · {s.ms} ms");
            })));

            p.Add(CapsHead("Channel sounds"));
            p.Setting("lucide:bell", "Critical alert chime", "Play a chime when critical monitoring alerts arrive", U.Switch(alertChime, v => { SetBool("ga-notify-sound", v); if (v) PlayPreview("alert", style, vol); Redraw(); }));
            p.Setting("lucide:message-circle", "Chat message sounds", "Play a soft blip when a new chat message arrives", U.Switch(imSound, v => { SetBool("nexus-im-sound", v); if (v) PlayPreview("message", style, vol); Redraw(); }));
            p.Setting("lucide:bot", "KILO quiet mode", "Silence KILO pop-up bubbles and idle skits", U.Switch(kiloQuiet, ToggleKiloQuiet));
        }, U.Small(muted ? "Quiet mode is on" : "Quiet mode", () => SetTab("quiet"), muted ? "lucide:bell-off" : "lucide:bell"));
    }

    void PlayPreview(string id, string style, double volPct)
    {
        try
        {
            const int rate = 44100;
            double f1 = id switch
            {
                "alert" => 880, "success" => 523.25, "toggle" => 440,
                "kilo" => 659.25, "message" => 587.33, _ => 523.25,
            };
            double f2 = id switch
            {
                "alert" => 659.25, "success" => 783.99, "toggle" => 440,
                "kilo" => 987.77, "message" => 880, _ => 659.25,
            };
            double pitchMul = style switch { "bell" => 1.2, "minimal" => 0.85, _ => 1.0 };
            int ms = style == "minimal" ? 65 : id == "toggle" ? 45 : 135;
            int samples = Math.Max(1, rate * ms / 1000);
            var pcm = new byte[samples * 2];
            double amp = Math.Clamp(volPct / 100.0, 0.05, 1.0) * (style == "minimal" ? 0.18 : 0.28);
            int half = samples / 2;

            for (int i = 0; i < samples; i++)
            {
                double t = (double)i / rate;
                double freq = (i < half ? f1 : f2) * pitchMul;
                double env = Math.Sin(Math.PI * i / samples);
                double wave = style == "bell"
                    ? (Math.Sin(2 * Math.PI * freq * t) + 0.35 * Math.Sin(4 * Math.PI * freq * t)) * 0.75
                    : Math.Sin(2 * Math.PI * freq * t);
                short s = (short)Math.Clamp(wave * env * amp * 32767.0, short.MinValue, short.MaxValue);
                pcm[i * 2] = (byte)(s & 0xff);
                pcm[i * 2 + 1] = (byte)((s >> 8) & 0xff);
            }

            var wav = new AudioStreamWav
            {
                Format = AudioStreamWav.FormatEnum.Format16Bits,
                MixRate = rate,
                Stereo = false,
                LoopMode = AudioStreamWav.LoopModeEnum.Disabled,
                Data = pcm,
            };
            var player = new AudioStreamPlayer { Stream = wav, VolumeDb = 0f, Autoplay = false };
            player.Finished += player.QueueFree;
            AddChild(player);
            player.Play();
        }
        catch (Exception ex)
        {
            Log.W("sound preview: " + ex.Message);
            Overlay.I.Toast($"Sound preview ({id}) could not play on this device.", true);
        }
    }

    void DrawNotifications(U u)
    {
        bool desktop = GetBool("ga-notify-desktop", false);
        u.Panel("Notifications", "", p =>
        {
            p.Faint("Choose which alerts appear on this browser and send a test desktop alert.");
            p.Setting("lucide:monitor", "Desktop browser notifications", "Status: Managed in the web browser / desktop notifications",
                U.RowOf(U.Switch(desktop, v => { SetBool("ga-notify-desktop", v); Redraw(); }),
                    U.Small("Send test", () => Overlay.I.Toast("Desktop notifications are working."))));

            p.Add(CapsHead("Alert severities"));
            p.Faint("Control which alert levels show inside the notification bell.");
            var sevs = new[] { "critical", "warning", "info", "task" };
            p.Row(sevs.Select(sev =>
            {
                var key = "ga-notify-sev-" + sev;
                bool active = GetBool(key, true);
                var label = char.ToUpperInvariant(sev[0]) + sev[1..];
                return U.Small(label, () => { SetBool(key, !active); Redraw(); }, "", active ? "primary" : "");
            }).ToArray());

            p.Setting("lucide:smartphone", "Phone push notifications", "Receive personal notices and estate alerts on Android or iPhone via our self-hosted ntfy server.",
                U.Small("Open Phone alerts", () => Go?.Invoke("/push"), "lucide:chevron-right"));
        }, U.Small("Phone alerts (ntfy)", () => Go?.Invoke("/push"), "lucide:smartphone"));
    }

    void SetDndHours(double hours)
    {
        long next = hours == 0 ? 0 : hours < 0 ? -1 : NowMs + (long)(hours * 3600_000);
        Local.Set("ga-notify-dnd", next.ToString());
        Overlay.I.Toast(hours == 0 ? "Quiet mode turned off" : $"Muted {DndSummary()}");
        Redraw();
    }

    static double ToMorningHours()
    {
        var now = DateTime.Now;
        var target = now.Date.AddHours(8);
        if (target <= now) target = target.AddDays(1);
        return Math.Max(0.5, (target - now).TotalHours);
    }

    void ToggleKiloQuiet(bool on)
    {
        SetBool("kilo-quiet", on);
        Overlay.I.Toast(on ? "KILO quiet mode on" : "KILO quiet mode off");
        Redraw();
    }

    void DrawQuiet(U u)
    {
        bool muted = IsMutedNow();
        var dnd = DndVal;
        bool kiloQuiet = GetBool("kilo-quiet", false);

        u.Panel("Quiet mode & Do Not Disturb", "", p =>
        {
            p.Faint("Pause pop-ups, desktop alerts and dashboard sounds. Shortcut: Shift + M.");
            p.Note(muted ? $"Muted — {DndSummary()}{(CritThrough ? " · critical alerts break through" : "")}" : "Active — notifications and sounds follow your normal preferences.",
                muted ? "warn" : "ok", dnd != 0 ? U.Small("Resume now", () => SetDndHours(0)) : null);

            p.Add(CapsHead("Quick mute"));
            p.Row(
                U.Small("Off", () => SetDndHours(0), "", dnd == 0 ? "primary" : ""),
                U.Small("1 hour", () => SetDndHours(1)),
                U.Small("4 hours", () => SetDndHours(4)),
                U.Small("Until 8:00", () => SetDndHours(ToMorningHours())),
                U.Small("Until turned on", () => SetDndHours(-1), "", dnd == -1 ? "primary" : ""));

            p.Setting("lucide:clock", "Daily quiet hours", $"Automatically silence alerts and sounds every day between these times ({QuietFrom} – {QuietTo})",
                U.RowOf(U.Switch(QuietOn, v => { SetBool("ga-notify-quiet-on", v); Redraw(); }),
                    U.Small(_quietEditing ? "Close" : "Set times", () =>
                    {
                        _quietEditing = !_quietEditing;
                        _quietForm["from"] = QuietFrom;
                        _quietForm["to"] = QuietTo;
                        Redraw();
                    })));

            if (_quietEditing)
            {
                p.Fields(_quietForm, F.Row(F.Time("from", "Quiet hours start", QuietFrom), F.Time("to", "Quiet hours end", QuietTo)));
                p.Row(U.Primary("Save times", () =>
                {
                    if (_quietForm.Txt("from") != "") Local.Set("ga-notify-quiet-from", _quietForm.Txt("from"));
                    if (_quietForm.Txt("to") != "") Local.Set("ga-notify-quiet-to", _quietForm.Txt("to"));
                    _quietEditing = false;
                    Overlay.I.Toast("Quiet hours updated");
                    Redraw();
                }));
            }

            p.Setting("lucide:triangle-alert", "Let critical alerts break through", "Urgent critical outages still alert you during Quiet mode",
                U.Switch(CritThrough, v => { SetBool("ga-notify-crit-through", v); Redraw(); }));
            p.Setting("lucide:bot", "KILO quiet mode", "Stop idle KILO pop-up bubbles and animations",
                U.Switch(kiloQuiet, ToggleKiloQuiet));
        });
    }

    void DrawAccessibility(U u)
    {
        var size = Local.Get("ga-density", "studio");
        bool compact = Prefs.IsOn("compact");
        var effects = ThemeObj.Txt("effects", "full");
        var perf = Local.Get("ga-perf", "auto");
        bool blur = GetBool("ga-vis-blur", true);
        bool tilt = GetBool("ga-vis-tilt", true);
        bool hap = GetBool("ga-haptics", true);
        var dev = Local.Get("ga-device-override", "auto");
        var win = DisplayServer.WindowGetSize();

        u.Panel("Accessibility & Display", "", p =>
        {
            p.Faint("Scale text, calm motion, disable blur/tilt for higher contrast, and tune touch feedback.");

            p.Add(CapsHead("Text & spacing size"));
            p.Add(U.Seg(size, v => { Local.Set("ga-density", v); Redraw(); },
                ("compact", "Compact"), ("studio", "Studio"), ("comfortable", "Comfortable"), ("large", "Large"), ("huge", "Huge")));

            p.Setting("lucide:minimize-2", "Compact card spacing", "Fit more items on screen with tighter padding",
                U.Switch(compact, on =>
                {
                    Local.Set("ga-compact", on ? "1" : "");
                    _ = Api.EditPrefs(pr => pr["compact"] = on);
                    Redraw();
                }));

            p.Setting("lucide:sparkles", "Animation level", "Reduce decorative motion and transitions across the dashboard",
                U.Seg(effects, e => SaveThemePatch(new JsonObject { ["effects"] = e }),
                    ("full", "Full"), ("balanced", "Balanced"), ("light", "Light")));

            p.Setting("lucide:gauge", "Smoothness / refresh target", "Lite saves battery on older devices",
                U.Seg(perf, m => { Local.Set("ga-perf", m); Redraw(); }, PerfModes));

            p.Setting("lucide:eye", "Glass blur", "Turn off for crisper solid surfaces and higher readability",
                U.Switch(blur, v => { SetBool("ga-vis-blur", v); Redraw(); }));
            p.Setting("lucide:layers", "Card tilt", "Subtle pointer tilt on dashboard tiles (desktop only)",
                U.Switch(tilt, v => { SetBool("ga-vis-tilt", v); Redraw(); }));
            p.Setting("lucide:vibrate", "Touch haptics", "Gentle vibration feedback on phones and tablets",
                U.Switch(hap, v => { SetBool("ga-haptics", v); Redraw(); }));

            p.Add(CapsHead("Screen type override"));
            p.Faint($"Active: desktop · {win.X}×{win.Y}");
            p.Grid(170, DeviceModes.Select(m =>
            {
                bool on = dev == m.id;
                return p.Card(c =>
                {
                    c.Bar(U.T(m.label, 13.5f, 650), on ? U.Badge("On", "accent") : null);
                    c.Faint(m.sub);
                }, () =>
                {
                    Local.Set("ga-device-override", m.id);
                    Overlay.I.Toast(m.id == "auto" ? "Screen type: Auto" : $"Screen type: {m.label}");
                    Redraw();
                }, on ? "accent" : "");
            }));
        });
    }

    void DrawPrivacy(U u)
    {
        u.Panel("Privacy & Local Data", "", p =>
        {
            p.Faint("Control what this browser stores and review notification/chat privacy controls.");
            p.Setting("lucide:bell", "Browser notification access", "Manage site permissions via the padlock icon in your browser address bar.",
                U.Small("Manage alerts", () => SetTab("notifications")));
            p.Setting("lucide:message-circle", "Chat presence & Do Not Disturb", "Change your online/away/DND status from your avatar menu or inside Chat.",
                U.Small("Open Chat", () => Go?.Invoke("/chat")));
            p.Setting("lucide:history", "Recent places history", "Pages visited recently stored only locally (ga-recent).",
                U.Small("Clear history", () => Ask("Clear recent places", "Remove your locally saved navigation history?", "Clear", () => { Local.Set("ga-recent", ""); Overlay.I.Toast("Recent places cleared"); return Task.CompletedTask; }), "", "danger"));
            p.Setting("lucide:sticky-note", "Overview drawer quick notes", "Scratchpad text stored only locally (ga-notes).",
                U.Small("Clear notes", () => Ask("Clear quick notes", "Erase the overview drawer scratch notes saved on this browser?", "Clear", () => { Local.Set("ga-notes", ""); Overlay.I.Toast("Quick notes cleared"); return Task.CompletedTask; }), "", "danger"));
            p.Setting("lucide:rotate-ccw", "Reset visual preferences", "Restore default theme, wallpaper, opacity and display overrides.",
                U.Small("Reset defaults", ResetAppearance));
        });
    }

    void DrawHome(U u)
    {
        bool hasPersonal = Prefs["home_layout"] != null;
        bool hasDefault = Api.Me?["home_layout_default"] != null;
        bool sideOpen = GetBool("ga-st-side", true);
        var savedOv = Local.Get("ga-ov-panels", "");
        var ovSet = savedOv == "" ? OvPanels.Select(x => x.key).ToHashSet() : savedOv.Split(',', StringSplitOptions.RemoveEmptyEntries).ToHashSet();

        u.Panel("Home Layout & Language", "", p =>
        {
            p.Faint("Personalize your Home dashboard cards, sidebar behavior, and Overview drawer panels.");
            p.Setting("lucide:home", "Home dashboard cards",
                hasPersonal ? "Using your personal card arrangement." : hasDefault ? "Using the company default layout." : "Using the standard layout.",
                U.RowOf(U.Small("Open Home", () => Go?.Invoke("/"), "", "primary"),
                    hasPersonal ? U.Small("Reset layout", () => Ask("Reset Home layout", "Return your Home dashboard cards to the company or standard layout?", "Reset", async () =>
                    {
                        await Api.EditPrefs(pr => pr["home_layout"] = null);
                        Overlay.I.Toast(hasDefault ? "Home reset to company layout" : "Home reset to standard layout");
                        Redraw();
                    })) : null));

            p.Setting("lucide:panel-left", "Sidebar expanded by default", "Remember whether the left navigation rail starts open (shortcut: [).",
                U.Switch(sideOpen, on =>
                {
                    SetBool("ga-st-side", on);
                    Overlay.I.Toast("Saved — applies next time you reload");
                    Redraw();
                }));

            p.Add(CapsHead("Overview drawer panels"));
            p.Faint("Pick which panels appear when you open the Overview drawer (]).");
            p.Grid(210, OvPanels.Select(op =>
            {
                bool on = ovSet.Contains(op.key);
                return p.Card(c => c.Bar(U.T(op.label, 13, 600), U.Switch(on, _ =>
                {
                    if (ovSet.Contains(op.key) && ovSet.Count > 1) ovSet.Remove(op.key);
                    else ovSet.Add(op.key);
                    Local.Set("ga-ov-panels", string.Join(",", ovSet));
                    Redraw();
                })));
            }));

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
