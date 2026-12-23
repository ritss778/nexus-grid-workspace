// CCTV (web: pages/Hubs.tsx): camera snapshot grid, zoom view, rename modal, and 24 h movement events.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/cctv", Area = "feature:cctv")]
public partial class CctvPage : Live
{
    protected override string Title => "CCTV";
    protected override string HeadIcon => "lucide:camera";
    protected override double Every => _mode == "live" ? 0 : 20;

    int _cols = 3;
    string _mode = "live", _qual = "main";
    long _nonce = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    protected override Task Load()
    {
        _nonce = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return Get(("cams", "/api/live/cctv/cameras"), ("ev", "/api/live/cctv/events"));
    }

    protected override void View(U u)
    {
        var cams = D.GetValueOrDefault("cams").Rows("cameras");
        bool canRename = D.GetValueOrDefault("cams").IsOn("can_rename");
        var ev = D.GetValueOrDefault("ev").Rows("events");

        u.Header("CCTV", "TVT NVR · click any camera to open view · after-hours movement appears below", "lucide:camera",
            U.Seg(_mode, m => { _mode = m; Redraw(); }, ("live", "Live"), ("snap", "Low-data")),
            U.Seg(_cols.ToString(), c => { _cols = int.Parse(c); Redraw(); }, ("2", "2×"), ("3", "3×"), ("4", "4×")),
            canRename && cams.Count > 0 ? U.Small("Rename", () => OpenRename(cams), "lucide:pencil") : null,
            U.Small("TV Wall", () => OpenWeb("/cctv/"), "lucide:external-link"));

        if (cams.Count == 0)
        {
            u.Empty("No cameras loaded", "Could not load cameras from the recorder.", "lucide:camera",
                U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw"));
        }
        else
        {
            float tileMin = _cols switch { 2 => 400, 4 => 200, _ => 270 };
            u.Grid(tileMin, cams.Select(c =>
            {
                int ch = c.Num("ch");
                var name = c.Txt("name");
                var snapPath = $"/svc/cctv/snap/{ch}?t={_nonce}";
                return u.Card(cd =>
                {
                    cd.Add(Cam(ch, "sub", snapPath, 240, 140, 8, _mode == "live"));
                    cd.Bar(U.T(name, 13.5f, 650), U.Badge(_mode == "live" ? $"live · ch {ch}" : $"low-data · ch {ch}"));
                }, () => OpenCam(cams, ch));
            }), 10);
        }

        u.Panel("Movement · last 24 h", $"{ev.Count} events", p =>
        {
            if (ev.Count == 0) { p.Faint("No movement events in the last 24 hours."); return; }
            p.Grid(220, ev.Take(24).Select(e =>
            {
                var id = e.Txt("id");
                var name = e.Txt("name");
                var sub = Fmt.Join(Fmt.Ago(e.Txt("start")), $"{e.Num("hits")}×", e.IsOn("armed") ? "after hours" : "");
                return p.Card(cd =>
                {
                    cd.Add(U.Photo($"/svc/cctv/event/{id}.jpg", 200, 120, true, true));
                    cd.Text(name, 13, 650);
                    cd.Faint(sub);
                });
            }), 10);
        });
    }

    void OpenCam(List<JsonNode> cams, int ch)
    {
        int curCh = ch;
        Action redraw = null!;
        redraw = Drawer("Camera view", "Live picture", u =>
        {
            int idx = cams.FindIndex(x => x.Num("ch") == curCh);
            if (idx < 0) return;
            var cam = cams[idx];
            var name = cam.Txt("name");
            u.Bar(
                U.T($"{name} (ch {curCh})", 15, 700),
                U.Seg(_qual, q => { _qual = q; redraw(); }, ("sub", "SD"), ("main", "HD"))
            );
            u.Add(Cam(curCh, _qual, $"/svc/cctv/snap/{curCh}?t={_nonce}", 480, 430, 15, true));
            u.Row(
                U.Small("Previous", () => { curCh = cams[(idx - 1 + cams.Count) % cams.Count].Num("ch"); redraw(); }, "lucide:chevron-left"),
                U.Small("Next", () => { curCh = cams[(idx + 1) % cams.Count].Num("ch"); redraw(); }, "lucide:chevron-right"),
                U.Small("Refresh", () => { _nonce = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); redraw(); }, "lucide:refresh-cw"),
                U.Btn("Open in the browser", () => OpenWeb("/cctv/"), "lucide:external-link", "sm primary")
            );
        }, 860);
    }
    /// <summary>The last still picture with the live one on top as soon as it arrives.</summary>
    static Godot.Control Cam(int ch, string q, string snap, float w, float h, double fps, bool live)
    {
        var p = U.Photo(snap, w, h, true, false); if (live) p.AddChild(new LiveCam($"/svc/cctv/mjpeg/{ch}?q={q}&t={DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}", fps)); return p;
    }

    void OpenRename(List<JsonNode> cams)
    {
        var fields = new List<FormField>
        {
            F.Info("Shown everywhere in the dashboard. Leave empty to use the recorder's default name."),
        };
        foreach (var c in cams)
        {
            int ch = c.Num("ch");
            fields.Add(F.Text($"ch_{ch}", $"ch {ch}", c.Txt("name"), c.Txt("nvr_name")));
        }

        Form.Open("Camera names", fields.ToArray(), "Save", v =>
        {
            var names = new JsonObject();
            foreach (var c in cams)
            {
                int ch = c.Num("ch");
                names[ch.ToString()] = v.Txt($"ch_{ch}");
            }
            return Send("/api/live/cctv/names", new JsonObject { ["names"] = names }, "Camera names saved", "PUT");
        }, 520);
    }
}
