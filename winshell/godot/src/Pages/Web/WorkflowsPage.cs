// Manage workflows (web: pages/admin/Workflows.tsx): edit request forms, approval chains, SLAs, webhook & delegation.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/manage/workflows")]
public partial class WorkflowsPage : Live
{
    protected override string Title => "Manage workflows";
    protected override string HeadIcon => "lucide:clipboard-check";

    static readonly string[] FallbackFieldTypes =
    {
        "text", "textarea", "number", "money", "date", "datetime", "time",
        "select", "multiselect", "checkbox", "person", "file", "vehicle", "driver"
    };

    static readonly string[] IconSuggestions =
    {
        "file-text", "clipboard-check", "clipboard-list", "wallet", "receipt", "credit-card",
        "coins", "shopping-cart", "car", "truck", "plane", "users", "user-plus", "briefcase",
        "shield", "wrench", "package", "warehouse", "hardhat", "calendar-clock", "mail", "stamp"
    };

    sealed class FieldDraft
    {
        public string Key = "", Label = "", Type = "text", OptionsStr = "", Help = "";
        public bool Required;
        public JsonNode? Min, Max;
    }

    sealed class StepDraft
    {
        public string Key = "", Name = "", Kind = "approve", WhoJson = "{}", WhenJson = "", SlaHours = "", Notify = "", ActionsJson = "";
        public JsonNode? Fields, Escalate;
    }

    bool _forbidden, _isNew, _enabled = true, _saving, _deleting, _webhookSaving, _loadedEditor;
    string _editKey = "", _editorMode = "structured", _rawJson = "", _rawErr = "", _togglingKey = "";
    string[] _fieldTypes = FallbackFieldTypes;
    JsonObject _baseSpec = MakeEmptySpec();
    List<FieldDraft> _fieldDrafts = new();
    List<StepDraft> _stepDrafts = new();
    readonly JsonObject _webhookState = new();
    readonly JsonObject _delegateState = new();
    readonly JsonObject _metaState = new();
    string? _pendingSelectKey;

    static JsonObject MakeEmptySpec() => new()
    {
        ["name"] = "New workflow",
        ["category"] = "General",
        ["icon"] = "file-text",
        ["description"] = "",
        ["prefix"] = "REQ",
        ["title"] = "",
        ["amount"] = "",
        ["start"] = new JsonObject { ["all"] = true },
        ["fields"] = new JsonArray { new JsonObject { ["key"] = "details", ["label"] = "Details", ["type"] = "textarea", ["required"] = true } },
        ["steps"] = new JsonArray { new JsonObject { ["key"] = "approve", ["name"] = "Manager approval", ["kind"] = "approve", ["who"] = new JsonObject { ["managers"] = true }, ["sla_hours"] = 24 } },
    };

    static FieldDraft ToFieldDraft(JsonNode f) => new()
    {
        Key = f.Txt("key"),
        Label = f.Txt("label"),
        Type = f.Txt("type", "text"),
        Required = f.IsOn("required"),
        OptionsStr = f["options"] is JsonArray oa ? string.Join(", ", oa.Select(x => x?.ToString() ?? "")) : "",
        Help = f.Txt("help"),
        Min = f["min"]?.DeepClone(),
        Max = f["max"]?.DeepClone(),
    };

    static JsonObject FromFieldDraft(FieldDraft d)
    {
        var k = d.Key.Trim();
        var o = new JsonObject
        {
            ["key"] = k,
            ["label"] = d.Label.Trim() != "" ? d.Label.Trim() : k,
            ["type"] = d.Type != "" ? d.Type : "text",
        };
        if (d.Required) o["required"] = true;
        var opts = d.OptionsStr.Split(',').Select(s => s.Trim()).Where(s => s != "").ToList();
        if (opts.Count > 0 || d.Type is "select" or "multiselect")
        {
            var arr = new JsonArray();
            foreach (var opt in opts) arr.Add(opt);
            o["options"] = arr;
        }
        if (d.Help != "") o["help"] = d.Help;
        if (d.Min != null) o["min"] = d.Min.DeepClone();
        if (d.Max != null) o["max"] = d.Max.DeepClone();
        return o;
    }

    static StepDraft ToStepDraft(JsonNode s) => new()
    {
        Key = s.Txt("key"),
        Name = s.Txt("name"),
        Kind = s.Txt("kind", "approve"),
        WhoJson = s["who"] != null ? s["who"]!.ToJsonString() : "{}",
        WhenJson = s["when"] != null ? s["when"]!.ToJsonString() : "",
        SlaHours = s["sla_hours"] != null ? s.Txt("sla_hours") : "",
        Notify = s.Txt("notify"),
        ActionsJson = s["actions"] is JsonArray aa && aa.Count > 0 ? aa.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) : "",
        Fields = s["fields"]?.DeepClone(),
        Escalate = s["escalate"]?.DeepClone(),
    };

    static JsonNode? ParseJsonOpt(string raw, string label)
    {
        var t = raw.Trim();
        if (t == "") return null;
        try { return JsonNode.Parse(t); }
        catch (Exception e) { throw new InvalidOperationException($"{label} is invalid JSON: {e.Message}"); }
    }

    static JsonObject FromStepDraft(StepDraft s, int idx)
    {
        var name = s.Name.Trim() != "" ? s.Name.Trim() : $"Step {idx + 1}";
        var o = new JsonObject { ["name"] = name, ["kind"] = s.Kind != "" ? s.Kind : "approve" };
        if (s.Key.Trim() != "") o["key"] = s.Key.Trim();
        var who = ParseJsonOpt(s.WhoJson, $"Step \"{name}\" who");
        if (who != null) o["who"] = who;
        var when = ParseJsonOpt(s.WhenJson, $"Step \"{name}\" when");
        if (when != null) o["when"] = when;
        if (s.SlaHours.Trim() != "")
        {
            if (!double.TryParse(s.SlaHours, NumberStyles.Float, CultureInfo.InvariantCulture, out var n) || n < 0)
                throw new InvalidOperationException($"Step \"{name}\" SLA hours must be a positive number.");
            o["sla_hours"] = n % 1 == 0 ? (JsonNode)(int)n : n;
        }
        if (s.Notify.Trim() != "") o["notify"] = s.Notify.Trim();
        var acts = ParseJsonOpt(s.ActionsJson, $"Step \"{name}\" actions");
        if (acts != null)
        {
            if (acts is not JsonArray) throw new InvalidOperationException($"Step \"{name}\" actions must be a JSON array.");
            o["actions"] = acts;
        }
        if (s.Fields is JsonArray fa && fa.Count > 0) o["fields"] = fa.DeepClone();
        if (s.Escalate != null) o["escalate"] = s.Escalate.DeepClone();
        return o;
    }

    static void Move<T>(List<T> list, int idx, int dir)
    {
        int target = idx + dir;
        if (target < 0 || target >= list.Count) return;
        (list[idx], list[target]) = (list[target], list[idx]);
    }

    void SyncMetaFromSpec()
    {
        _metaState["key"] = _editKey;
        _metaState["name"] = _baseSpec.Txt("name");
        _metaState["category"] = _baseSpec.Txt("category");
        _metaState["icon"] = _baseSpec.Txt("icon", "file-text");
        _metaState["prefix"] = _baseSpec.Txt("prefix");
        _metaState["description"] = _baseSpec.Txt("description");
        _metaState["title"] = _baseSpec.Txt("title");
        _metaState["amount"] = _baseSpec.Txt("amount");
    }

    void LoadIntoEditor(string key, JsonObject spec, bool enabled, bool fresh)
    {
        _isNew = fresh;
        _editKey = key;
        _enabled = enabled;
        _baseSpec = spec.DeepClone() as JsonObject ?? new JsonObject();
        _fieldDrafts = _baseSpec.Rows("fields").Select(ToFieldDraft).ToList();
        _stepDrafts = _baseSpec.Rows("steps").Select(ToStepDraft).ToList();
        _rawJson = _baseSpec.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
        _rawErr = "";
        _editorMode = "structured";
        SyncMetaFromSpec();
        _loadedEditor = true;
    }

    protected override async Task Load()
    {
        var (dRes, err, st) = await Api.Call("GET", "/api/wf/definitions");
        if (err != "")
        {
            if (st == 403) { _forbidden = true; Err = ""; return; }
            if (!Loaded) { Err = err; ErrTitle = ""; }
            return;
        }
        _forbidden = false;
        D["defs"] = dRes;

        var fts = dRes.List("field_types").Select(x => x?.ToString() ?? "").Where(x => x != "").ToArray();
        if (fts.Length > 0) _fieldTypes = fts;

        await Get("settings", "/api/wf/settings", true);
        await Get("delegate", "/api/wf/delegate", true);
        _webhookState["webhook"] = D["settings"].Txt("webhook");
        if (D.TryGetValue("delegate", out var del) && del != null)
        {
            _delegateState["to_user"] = del.Txt("to_user");
            var ut = del.Txt("until");
            _delegateState["until"] = ut.Length >= 10 ? ut[..10] : ut;
        }

        var items = dRes.Rows("items");
        var selKey = _pendingSelectKey ?? (!_isNew && _editKey != "" ? _editKey : null);
        _pendingSelectKey = null;
        if (!_loadedEditor || selKey != null)
        {
            var target = (selKey != null ? items.FirstOrDefault(x => x.Txt("key") == selKey) : null) ?? items.FirstOrDefault();
            if (target != null)
                LoadIntoEditor(target.Txt("key"), target["spec"] as JsonObject ?? new JsonObject(), target.IsOn("enabled"), false);
        }
    }

    JsonObject BuildSpecFromStructured()
    {
        var next = _baseSpec.DeepClone() as JsonObject ?? new JsonObject();
        next["name"] = _metaState.Txt("name").Trim();
        var cat = _metaState.Txt("category").Trim();
        next["category"] = cat != "" ? cat : "Other";
        var icon = _metaState.Txt("icon").Trim();
        next["icon"] = icon != "" ? icon : "file-text";
        next["description"] = _metaState.Txt("description").Trim();
        next["prefix"] = _metaState.Txt("prefix").Trim().ToUpperInvariant();
        next["title"] = _metaState.Txt("title").Trim();

        var amt = _metaState.Txt("amount").Trim();
        if (amt != "") next["amount"] = amt;
        else next.Remove("amount");

        var fields = new JsonArray();
        foreach (var fd in _fieldDrafts.Where(f => f.Key.Trim() != "")) fields.Add(FromFieldDraft(fd));
        next["fields"] = fields;

        var steps = new JsonArray();
        for (int i = 0; i < _stepDrafts.Count; i++) steps.Add(FromStepDraft(_stepDrafts[i], i));
        next["steps"] = steps;
        return next;
    }

    void SwitchMode(string next)
    {
        if (next == _editorMode) return;
        if (next == "raw")
        {
            try
            {
                var spec = BuildSpecFromStructured();
                _rawJson = spec.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
                _rawErr = "";
                _editorMode = "raw";
                Redraw();
            }
            catch (Exception e) { Overlay.I.Toast(e.Message, true); }
        }
        else
        {
            try
            {
                var parsed = JsonNode.Parse(_rawJson) as JsonObject;
                if (parsed == null) { _rawErr = "JSON root must be an object."; Redraw(); return; }
                _baseSpec = parsed;
                _fieldDrafts = parsed.Rows("fields").Select(ToFieldDraft).ToList();
                _stepDrafts = parsed.Rows("steps").Select(ToStepDraft).ToList();
                _rawErr = "";
                _editorMode = "structured";
                SyncMetaFromSpec();
                Redraw();
            }
            catch (Exception e) { _rawErr = e.Message; Redraw(); }
        }
    }

    protected override void View(U u)
    {
        if (_forbidden)
        {
            u.Header("Workflows", "", "lucide:clipboard-check");
            u.Empty("Not allowed", "Only workflow admins can view or edit workflow definitions.", "lucide:lock",
                U.RowOf(U.Btn("Go to Requests", () => Go?.Invoke("/requests")), U.Btn("Back to Home", () => Go?.Invoke("/"))));
            return;
        }

        var defs = D["defs"].Rows("items");
        u.Header("Manage workflows",
            "Define request forms, approval chains, SLAs, webhook automation and out-of-office delegation.",
            "lucide:clipboard-check",
            U.Small("Requests", () => Go?.Invoke("/requests"), "lucide:arrow-left"),
            U.Primary("New workflow", () => { LoadIntoEditor("new_workflow", MakeEmptySpec(), true, true); Redraw(); }, "lucide:plus"));

        u.Cols(new[] { 1f, 2f }, left =>
        {
            left.Panel("Workflows", $"{defs.Count}", p =>
            {
                if (defs.Count == 0) { p.Faint("No workflow definitions yet."); return; }
                foreach (var grp in defs.GroupBy(d => d["spec"].Txt("category", "Other")))
                {
                    p.H(grp.Key);
                    p.Items(grp, (i, item) =>
                    {
                        var d = item;
                        var key = d.Txt("key");
                        var spec = d["spec"] as JsonObject ?? new JsonObject();
                        var open = d.Num("open");
                        bool en = d.IsOn("enabled");
                        i.Item(
                            spec.Txt("name", key),
                            open > 0 ? $"{key} · {open} open" : key,
                            Icons.Rect(spec.Txt("icon", "file-text"), 16, !_isNew && _editKey == key ? Tokens.P.Accent : Tokens.P.Muted),
                            () => { LoadIntoEditor(key, spec, en, false); Redraw(); },
                            U.Switch(en, on => { if (_togglingKey == "") { var t = ToggleDefEnabled(d); } })
                        );
                    });
                }
            });

            left.Panel("Automation webhook (n8n)", "", p =>
            {
                p.Fields(_webhookState,
                    F.Text("webhook", "Webhook URL", _webhookState.Txt("webhook"), "https://n8n.example.com/webhook/…")
                        .Note("Receives created, step, completed, rejected, returned, cancelled and escalated events."));
                p.Row(
                    U.Primary(_webhookSaving ? "Saving…" : "Save webhook", () => { if (!_webhookSaving) _ = SaveWebhook(_webhookState.Txt("webhook").Trim()); }, "", !_webhookSaving),
                    _webhookState.Txt("webhook") != "" ? U.Small("Clear", () => { if (!_webhookSaving) _ = SaveWebhook(""); }) : null
                );
            });

            RequestsPage.DrawDelegateCard(left, this, _delegateState, D.GetValueOrDefault("delegate"), () => _ = Reload());
        }, right =>
        {
            var title = _isNew ? "New workflow" : $"Edit: {(_metaState.Txt("name") is { Length: > 0 } nm ? nm : _editKey)}";
            right.Panel(title, "", p =>
            {
                if (_isNew)
                {
                    var keyEdit = Form.Box(new Field1("e.g. cash_advance", 14, _editKey));
                    keyEdit.TextChanged += s => { _editKey = s.ToLowerInvariant(); _metaState["key"] = _editKey; };
                    p.H("Key (lowercase_id)");
                    p.Add(keyEdit);
                }
                else
                {
                    p.Kv(("Key (lowercase_id)", _editKey));
                }

                var enRow = K.H(10);
                enRow.AddChild(U.Switch(_enabled, on => { _enabled = on; Redraw(); }));
                enRow.AddChild(U.T("Enabled (users can raise this request)", 13.5f, 500));
                p.Add(enRow);

                if (_editorMode == "raw")
                {
                    p.H("Workflow spec (JSON)");
                    var te = new TextEdit
                    {
                        Text = _rawJson,
                        CustomMinimumSize = new Vector2(0, 420),
                        WrapMode = TextEdit.LineWrappingMode.None
                    };
                    Form.Style(te);
                    te.AddThemeFontOverride("font", Fonts.MonoFont);
                    te.AddThemeFontSizeOverride("font_size", 12);
                    te.TextChanged += () => { _rawJson = te.Text; _rawErr = ""; };
                    p.Add(te);
                    if (_rawErr != "") p.Note(_rawErr, "crit");
                }
                else
                {
                    p.Fields(_metaState,
                        F.Row(F.Text("name", "Name *", _metaState.Txt("name")), F.Text("category", "Category", _metaState.Txt("category"), "Finance, HR, Fleet…")),
                        F.Row(F.Suggest("icon", "Icon", IconSuggestions, _metaState.Txt("icon", "file-text"), "file-text"), F.Text("prefix", "Reference prefix", _metaState.Txt("prefix"), "CASH")),
                        F.Text("description", "Description", _metaState.Txt("description")),
                        F.Row(F.Text("title", "Title template", _metaState.Txt("title"), "{amount} {currency} — {purpose}"), F.Text("amount", "Amount field key", _metaState.Txt("amount"), "amount"))
                    );

                    // Form fields editor
                    p.Bar(U.T($"Form fields ({_fieldDrafts.Count})", 14, 650),
                        U.Small("Add field", () =>
                        {
                            _fieldDrafts.Add(new FieldDraft { Key = $"field_{_fieldDrafts.Count + 1}", Type = "text" });
                            Redraw();
                        }, "lucide:plus"));

                    for (int i = 0; i < _fieldDrafts.Count; i++)
                    {
                        int idx = i;
                        var fd = _fieldDrafts[idx];
                        p.Add(p.Card(c =>
                        {
                            var kIn = Form.Box(new Field1("key", 13, fd.Key)); kIn.TextChanged += s => fd.Key = s; kIn.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                            var lIn = Form.Box(new Field1("Label", 13, fd.Label)); lIn.TextChanged += s => fd.Label = s; lIn.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                            var tSel = U.Select(fd.Type, _fieldTypes.Select(t => (t, t)), v => { fd.Type = v; Redraw(); }, 135);
                            var oIn = Form.Box(new Field1(fd.Type is "select" or "multiselect" ? "Opt 1, Opt 2" : "Options (comma-separated)", 13, fd.OptionsStr));
                            oIn.TextChanged += s => fd.OptionsStr = s; oIn.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;

                            c.Bar(U.M($"Field {idx + 1}", 12),
                                U.Switch(fd.Required, on => fd.Required = on), U.M("Req", 12),
                                U.Icon("lucide:arrow-up", "Move up", () => { if (idx > 0) { Move(_fieldDrafts, idx, -1); Redraw(); } }, 26),
                                U.Icon("lucide:arrow-down", "Move down", () => { if (idx < _fieldDrafts.Count - 1) { Move(_fieldDrafts, idx, 1); Redraw(); } }, 26),
                                U.Icon("lucide:trash-2", "Remove field", () => { _fieldDrafts.RemoveAt(idx); Redraw(); }, 26));
                            c.Row(kIn, lIn, tSel);
                            c.Add(oIn);
                        }));
                    }

                    // Steps editor
                    p.Bar(U.T($"Steps ({_stepDrafts.Count})", 14, 650),
                        U.Small("Add step", () =>
                        {
                            _stepDrafts.Add(new StepDraft
                            {
                                Key = $"step_{_stepDrafts.Count + 1}",
                                Name = "Approval",
                                Kind = "approve",
                                WhoJson = "{\"managers\": true}",
                                SlaHours = "24",
                            });
                            Redraw();
                        }, "lucide:plus"));

                    for (int i = 0; i < _stepDrafts.Count; i++)
                    {
                        int idx = i;
                        var sd = _stepDrafts[idx];
                        p.Add(p.Card(c =>
                        {
                            c.Bar(U.T($"Step {idx + 1}", 13.5f, 650),
                                U.Icon("lucide:arrow-up", "Move step up", () => { if (idx > 0) { Move(_stepDrafts, idx, -1); Redraw(); } }, 26),
                                U.Icon("lucide:arrow-down", "Move step down", () => { if (idx < _stepDrafts.Count - 1) { Move(_stepDrafts, idx, 1); Redraw(); } }, 26),
                                U.Icon("lucide:trash-2", "Remove step", () => { _stepDrafts.RemoveAt(idx); Redraw(); }, 26));

                            var nIn = Form.Box(new Field1("Step name", 13, sd.Name)); nIn.TextChanged += s => sd.Name = s; nIn.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                            var kSel = U.Select(sd.Kind, new[] { ("approve", "approve"), ("act", "act"), ("confirm", "confirm") }, v => { sd.Kind = v; }, 120);
                            var slaIn = Form.Box(new Field1("SLA hours", 13, sd.SlaHours)); slaIn.TextChanged += s => sd.SlaHours = s; slaIn.CustomMinimumSize = new Vector2(100, 40);
                            var notIn = Form.Box(new Field1("Notify requester text", 13, sd.Notify)); notIn.TextChanged += s => sd.Notify = s; notIn.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;

                            c.Row(nIn, kSel, slaIn);
                            c.Add(notIn);
                            c.Add(MonoBox("Who (JSON)", sd.WhoJson, 56, "", s => sd.WhoJson = s));
                            c.Add(MonoBox("When rule (JSON, optional)", sd.WhenJson, 56, "{\"field\": \"amount\", \"op\": \">\", \"value\": 500}", s => sd.WhenJson = s));
                            c.Add(MonoBox("Actions (JSON array, optional)", sd.ActionsJson, 68, "[{\"key\":\"approve\",\"label\":\"Approve\",\"outcome\":\"next\",\"style\":\"primary\"}]", s => sd.ActionsJson = s));
                        }));
                    }
                }

                p.Row(
                    U.Primary(_saving ? "Saving…" : "Save workflow", () => { if (!_saving) _ = SaveDefinition(); }, "lucide:check", !_saving),
                    U.Btn("Duplicate", DuplicateCurrent, "lucide:copy", "", !_saving),
                    !_isNew ? U.Btn(_deleting ? "Deleting…" : "Delete", () => Ask("Delete workflow",
                        $"Delete workflow \"{_editKey}\"? (If it already has requests, it will be disabled instead to keep history.)",
                        "Delete", DeleteCurrent), "lucide:trash-2", "danger", !_deleting && !_saving) : null
                );
            }, U.Seg(_editorMode, SwitchMode, ("structured", "Structured"), ("raw", "Raw JSON")));
        });
    }

    static Control MonoBox(string label, string value, float height, string hint, Action<string> onChange)
    {
        var v = K.V(4);
        v.AddChild(K.Text(label, 12, Tokens.P.Muted, 600));
        var te = new TextEdit { Text = value, PlaceholderText = hint, CustomMinimumSize = new Vector2(0, height), WrapMode = TextEdit.LineWrappingMode.Boundary };
        Form.Style(te);
        te.AddThemeFontOverride("font", Fonts.MonoFont);
        te.AddThemeFontSizeOverride("font_size", 12);
        te.TextChanged += () => onChange(te.Text);
        v.AddChild(te);
        return v;
    }

    async Task SaveDefinition()
    {
        var key = _editKey.Trim().ToLowerInvariant();
        if (!Regex.IsMatch(key, "^[a-z][a-z0-9_]{1,47}$"))
        {
            Overlay.I.Toast("Key must be 2–48 lowercase letters, digits, or _ (starting with a letter).", true);
            return;
        }
        JsonObject spec;
        try
        {
            if (_editorMode == "raw")
                spec = JsonNode.Parse(_rawJson) as JsonObject ?? throw new InvalidOperationException("Spec JSON must be an object.");
            else
                spec = BuildSpecFromStructured();
        }
        catch (Exception e) { Overlay.I.Toast(e.Message, true); return; }

        _saving = true;
        Redraw();
        try
        {
            var ok = await Do("/api/wf/definitions", new JsonObject { ["key"] = key, ["spec"] = spec, ["enabled"] = _enabled },
                $"Saved workflow \"{spec.Txt("name", key)}\"", "PUT", false);
            if (ok) { _pendingSelectKey = key; _ = Reload(); }
        }
        finally { _saving = false; Redraw(); }
    }

    async Task ToggleDefEnabled(JsonNode d)
    {
        var key = d.Txt("key");
        bool next = !d.IsOn("enabled");
        _togglingKey = key;
        Redraw();
        try
        {
            var spec = d["spec"]?.DeepClone() ?? new JsonObject();
            var ok = await Do("/api/wf/definitions", new JsonObject { ["key"] = key, ["spec"] = spec, ["enabled"] = next },
                $"{d["spec"].Txt("name", key)} {(next ? "enabled" : "disabled")}", "PUT", false);
            if (ok)
            {
                if (key == _editKey && !_isNew) _enabled = next;
                _pendingSelectKey = _editKey != "" ? _editKey : key;
                _ = Reload();
            }
        }
        finally { _togglingKey = ""; Redraw(); }
    }

    void DuplicateCurrent()
    {
        JsonObject spec;
        try { spec = _editorMode == "raw" ? (JsonNode.Parse(_rawJson) as JsonObject ?? new JsonObject()) : BuildSpecFromStructured(); }
        catch { spec = _baseSpec.DeepClone() as JsonObject ?? new JsonObject(); }

        var existingKeys = new HashSet<string>(D["defs"].Rows("items").Select(d => d.Txt("key")));
        var baseKey = Regex.Replace(_editKey != "" ? _editKey : "workflow", "_copy\\d*$", "");
        var candidate = $"{baseKey}_copy";
        int n = 2;
        while (existingKeys.Contains(candidate)) candidate = $"{baseKey}_copy{n++}";
        if (candidate.Length > 48) candidate = candidate[..48];
        spec["name"] = $"{spec.Txt("name", _editKey)} (Copy)";
        LoadIntoEditor(candidate, spec, true, true);
        Overlay.I.Toast("Duplicated — adjust the key and press Save.");
        Redraw();
    }

    async Task DeleteCurrent()
    {
        if (_isNew || _editKey == "" || _deleting) return;
        _deleting = true;
        Redraw();
        try
        {
            var ok = await Do($"/api/wf/definitions/{Uri.EscapeDataString(_editKey)}", null, $"Removed {_editKey}", "DELETE");
            if (ok) { _editKey = ""; _loadedEditor = false; }
        }
        finally { _deleting = false; Redraw(); }
    }

    async Task SaveWebhook(string url)
    {
        _webhookSaving = true;
        Redraw();
        try
        {
            var (_, err, _) = await Api.Call("PUT", "/api/wf/settings", new JsonObject { ["webhook"] = url });
            if (err != "") { Overlay.I.Toast(err, true); return; }
            _webhookState["webhook"] = url;
            Overlay.I.Toast(url != "" ? "Webhook saved" : "Webhook cleared");
        }
        finally { _webhookSaving = false; Redraw(); }
    }
}
