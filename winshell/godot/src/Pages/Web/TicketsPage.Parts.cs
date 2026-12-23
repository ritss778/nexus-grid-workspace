// New ticket & new task drawers and people picker for TicketsPage (web: pages/Tickets.tsx).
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

public partial class TicketsPage
{
    async Task<List<JsonNode>> LoadPeople()
    {
        if (_peopleCache != null) return _peopleCache;
        var r = await Api.Get(T("people"));
        _peopleCache = r.Rows("people");
        return _peopleCache;
    }

    static string MapTplIcon(string icon) => icon switch
    {
        "bug" => "lucide:wrench",
        "chat" => "lucide:message-circle",
        "" => "lucide:help-circle",
        _ => icon.StartsWith("lucide:") ? icon : "lucide:" + icon,
    };

    void DrawPersonPick(U u, List<JsonNode> people, string label, string value, Action<string> onChange, string searchBuf, Action<string> onSearch, Action redraw)
    {
        u.H(label);
        var who = people.FirstOrDefault(p => p.Txt("login") == value);
        if (who != null)
        {
            u.Bar(
                K.H(8).Also(h =>
                {
                    h.AddChild(U.Face(who.Txt("name"), who.Txt("login"), 24));
                    h.AddChild(U.T(who.Txt("name"), 13.5f, 600));
                    h.AddChild(U.M(who.Txt("dept"), 12));
                }),
                U.Small("Change", () => { onChange(""); redraw(); }));
            return;
        }

        var ed = Form.Box(new Field1("Type a name or department…", 13.5f, searchBuf));
        var hitsBox = K.V(4);
        void RenderHits(string q)
        {
            foreach (var c in hitsBox.GetChildren()) c.QueueFree();
            var ql = q.Trim().ToLowerInvariant();
            if (ql == "") return;
            var matches = people.Where(p => $"{p.Txt("name")} {p.Txt("login")} {p.Txt("dept")}".ToLowerInvariant().Contains(ql)).Take(8).ToList();
            if (matches.Count == 0) { hitsBox.AddChild(U.M("Nobody matches.", 12.5f)); return; }
            foreach (var p in matches)
            {
                var login = p.Txt("login");
                var name = p.Txt("name");
                var dept = p.Txt("dept");
                var btn = U.Small(dept != "" ? $"{name} · {dept}" : name, () => { onChange(login); onSearch(""); redraw(); }, "lucide:user");
                hitsBox.AddChild(btn);
            }
        }
        ed.TextChanged += s => { onSearch(s); RenderHits(s); };
        u.Add(ed);
        u.Add(hitsBox);
        if (searchBuf != "") RenderHits(searchBuf);
    }

    async Task OpenNewTicket(JsonNode me)
    {
        var people = await LoadPeople();
        var tpls = me.Rows("templates");
        var initTplId = Q("tpl");
        JsonNode? tpl = initTplId != "" ? tpls.FirstOrDefault(x => x.Txt("id") == initTplId) : null;
        string tq = "", to = "", title = "", body = "", errMsg = "", pSearch = "";
        bool busy = false;
        var fields = new Dictionary<string, string>();
        var multi = new Dictionary<string, List<string>>();
        Action redraw = () => { };

        async Task Submit()
        {
            if (tpl == null || busy) return;
            busy = true;
            errMsg = "";
            redraw();
            var fObj = new JsonObject();
            foreach (var kv in fields) fObj[kv.Key] = kv.Value;
            foreach (var kv in multi) fObj[kv.Key] = new JsonArray(kv.Value.Select(x => (JsonNode)x).ToArray());
            var payload = new JsonObject
            {
                ["template"] = tpl.Txt("id"),
                ["fields"] = fObj,
                ["title"] = title,
                ["body"] = body,
            };
            if (to != "") payload["to"] = to;
            var (res, err, _) = await Api.Call("POST", T("new"), payload);
            busy = false;
            if (err != "") { errMsg = err; redraw(); return; }
            CloseDrawer();
            _tab = "tickets";
            _selId = res.Num("id");
            _ = Reload();
        }

        redraw = Drawer("New ticket", "What do you need?", p =>
        {
            if (tpl == null)
            {
                var sEd = Form.Box(new Field1("Search forms — e.g. password, printer, leave, visa…", 13.5f, tq));
                sEd.TextChanged += s => { tq = s; redraw(); };
                p.Add(sEd);

                var ql = tq.Trim().ToLowerInvariant();
                foreach (var grp in tpls.GroupBy(x => x.Txt("group")))
                {
                    var items = grp.Where(x => ql == "" || $"{x.Txt("name")} {x.Txt("desc")} {x.Txt("group")}".ToLowerInvariant().Contains(ql)).ToList();
                    if (items.Count == 0) continue;
                    p.H(grp.Key);
                    p.Grid(240, items.Select(item =>
                    {
                        var picked = item;
                        return p.Card(c =>
                        {
                            var row = K.H(8);
                            row.AddChild(Icons.Rect(MapTplIcon(picked.Txt("icon")), 18, P.Accent));
                            row.AddChild(U.T(picked.Txt("name"), 13.5f, 650).Ellipsis());
                            c.Add(row);
                            c.Faint(picked.Txt("desc"));
                        }, () => { tpl = picked; fields.Clear(); multi.Clear(); to = ""; title = ""; body = ""; errMsg = ""; redraw(); });
                    }));
                }
                return;
            }

            p.Row(U.Small("Choose a different request type", () => { tpl = null; redraw(); }, "lucide:arrow-left"));
            p.H(tpl.Txt("name"));
            p.Faint(tpl.Txt("desc"));

            var route = tpl.Txt("route");
            if (route is "person" or "optional")
            {
                var label = route == "person"
                    ? $"Send to * — {tpl.Txt("to_hint", "pick a person")}"
                    : "Also send to a person (optional)";
                DrawPersonPick(p, people, label, to, v => to = v, pSearch, s => pSearch = s, redraw);
            }

            var tFields = tpl.Rows("fields");
            if (tFields.Count == 0)
            {
                p.H("Subject");
                var subEd = Form.Box(new Field1("In a few words", 13.5f, title));
                subEd.TextChanged += s => title = s;
                p.Add(subEd);
            }

            foreach (var fx in tFields)
            {
                var fid = fx.Txt("id");
                var flabel = fx.Txt("label") + (fx.IsOn("required") ? " *" : "");
                var ftype = fx.Txt("type");
                var fhint = fx.Txt("placeholder");
                var opts = fx.List("options").Select(o => o?.ToString() ?? "").Where(o => o != "").ToList();

                p.H(flabel);
                if (ftype == "select")
                {
                    var cur = fields.GetValueOrDefault(fid, "");
                    var selOpts = new[] { ("", "— pick —") }.Concat(opts.Select(o => (o, o))).ToList();
                    p.Add(U.Select(cur, selOpts, v => { fields[fid] = v; redraw(); }, 260));
                }
                else if (ftype == "multi")
                {
                    var curList = multi.TryGetValue(fid, out var ml) ? ml : new List<string>();
                    p.Row(opts.Select(o =>
                    {
                        var val = o;
                        bool on = curList.Contains(val);
                        return U.Small(val, () =>
                        {
                            if (!multi.TryGetValue(fid, out var list)) multi[fid] = list = new List<string>();
                            if (!list.Remove(val)) list.Add(val);
                            redraw();
                        }, on ? "lucide:check" : "", on ? "primary" : "");
                    }).ToArray());
                }
                else if (ftype == "textarea")
                {
                    var ta = new TextEdit { Text = fields.GetValueOrDefault(fid, ""), PlaceholderText = fhint, WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 90) };
                    Form.Style(ta);
                    ta.TextChanged += () => fields[fid] = ta.Text;
                    p.Add(ta);
                }
                else if (ftype == "date")
                {
                    p.Add(Form.DateBox(fields.GetValueOrDefault(fid, ""), v => { fields[fid] = v; redraw(); }, 180));
                }
                else
                {
                    var ed = Form.Box(new Field1(fhint, 13.5f, fields.GetValueOrDefault(fid, "")));
                    ed.TextChanged += s => fields[fid] = s;
                    p.Add(ed);
                }
            }

            p.H(tFields.Count > 0 ? "Anything else" : "Describe it");
            var bodyEd = new TextEdit { Text = body, WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, tFields.Count > 0 ? 80 : 140) };
            Form.Style(bodyEd);
            bodyEd.TextChanged += () => body = bodyEd.Text;
            p.Add(bodyEd);

            if (errMsg != "") p.Note(errMsg, "crit");
            p.Row(
                U.Btn("Cancel", CloseDrawer),
                U.Primary(busy ? "Sending…" : (to != "" ? "Send" : "Create ticket"), () => _ = Submit(), "", !busy));
        }, 620);
    }

    async Task OpenNewTask(JsonNode me, string initTo = "")
    {
        var people = await LoadPeople();
        var tts = me.Rows("task_templates");
        var priOpts = new[] { ("", "Normal") }
            .Concat(me.List("priorities").Select(x => x?.ToString() ?? "").Where(x => x != "")
                .Select(p => (p, System.Text.RegularExpressions.Regex.Replace(p, @"^\d\s*", ""))))
            .ToList();

        bool pick = tts.Count > 0, busy = false;
        string tq = "", to = initTo, title = "", body = "", due = "", priority = "", stepTxt = "", errMsg = "", pSearch = "";
        var cl = new List<string>();
        Action redraw = () => { };

        async Task Submit()
        {
            if (busy || to == "" || title.Trim() == "") return;
            busy = true;
            errMsg = "";
            redraw();
            var payload = new JsonObject
            {
                ["to"] = to,
                ["title"] = title.Trim(),
                ["body"] = body,
                ["due"] = due,
                ["priority"] = priority,
                ["checklist"] = new JsonArray(cl.Select(x => (JsonNode)x).ToArray()),
            };
            var (_, err, _) = await Api.Call("POST", T("task"), payload);
            busy = false;
            if (err != "") { errMsg = err; redraw(); return; }
            Overlay.I.Toast("Task sent");
            CloseDrawer();
            _tab = "tasks";
            _ = Reload();
        }

        redraw = Drawer("Send a task", "", p =>
        {
            if (pick)
            {
                var sEd = Form.Box(new Field1("Search task templates — e.g. review, month-end, safety…", 13.5f, tq));
                sEd.TextChanged += s => { tq = s; redraw(); };
                p.Bar(sEd, U.Primary("Blank task", () => { pick = false; redraw(); }, "lucide:plus"));

                var ql = tq.Trim().ToLowerInvariant();
                foreach (var grp in tts.GroupBy(x => x.Txt("group")))
                {
                    var items = grp.Where(x => ql == "" || $"{x.Txt("name")} {x.Txt("group")}".ToLowerInvariant().Contains(ql)).ToList();
                    if (items.Count == 0) continue;
                    p.H(grp.Key);
                    p.Grid(210, items.Select(item =>
                    {
                        var tpl = item;
                        var stepsCount = tpl.List("checklist").Count;
                        var dd = tpl["due_days"];
                        var sub = (stepsCount > 0 ? $"{stepsCount} steps" : "free text") + (dd != null ? $" · due in {dd} d" : "");
                        return p.Card(c =>
                        {
                            c.Add(U.T(tpl.Txt("name"), 13.5f, 650).Ellipsis());
                            c.Faint(sub);
                        }, () =>
                        {
                            title = tpl.Txt("title");
                            body = tpl.Txt("body");
                            priority = tpl.Txt("priority");
                            due = dd != null ? Fmt.Iso(DateTime.Today.AddDays(tpl.Num("due_days"))) : "";
                            cl = tpl.List("checklist").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                            pick = false;
                            redraw();
                        });
                    }));
                }
                return;
            }

            if (tts.Count > 0)
                p.Row(U.Small("Choose a task template", () => { pick = true; redraw(); }, "lucide:arrow-left"));

            DrawPersonPick(p, people, "For * — anyone in the company", to, v => to = v, pSearch, s => pSearch = s, redraw);

            p.H("Task *");
            var titleEd = Form.Box(new Field1("What needs doing", 13.5f, title));
            titleEd.TextChanged += s => title = s;
            p.Add(titleEd);

            p.H("Details");
            var bodyEd = new TextEdit { Text = body, WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 80) };
            Form.Style(bodyEd);
            bodyEd.TextChanged += () => body = bodyEd.Text;
            p.Add(bodyEd);

            p.H("Steps");
            for (int i = 0; i < cl.Count; i++)
            {
                int idx = i;
                p.Item(cl[idx], "", Icons.Rect("lucide:check-square", 14, P.Muted), null,
                    U.Icon("lucide:x", "Remove step", () => { cl.RemoveAt(idx); redraw(); }, 26));
            }
            var stepEd = Form.Box(new Field1("Add a step and press Enter", 13.5f, stepTxt));
            stepEd.TextChanged += s => stepTxt = s;
            void AddStep()
            {
                if (stepTxt.Trim() == "") return;
                cl.Add(stepTxt.Trim());
                stepTxt = "";
                redraw();
            }
            stepEd.TextSubmitted += _ => AddStep();
            p.Bar(stepEd, U.Small("Add", AddStep, "lucide:plus"));

            p.Cols(new[] { 1f, 1f },
                l =>
                {
                    l.H("Due");
                    l.Add(Form.DateBox(due, v => { due = v; redraw(); }, 140));
                },
                r =>
                {
                    r.H("Priority");
                    r.Add(U.Select(priority, priOpts, v => { priority = v; redraw(); }, 140));
                });

            if (errMsg != "") p.Note(errMsg, "crit");
            p.Row(
                U.Btn("Cancel", CloseDrawer),
                U.Primary(busy ? "Sending…" : "Send task", () => _ = Submit(), "lucide:send", !busy));
        }, 600);
    }
}
