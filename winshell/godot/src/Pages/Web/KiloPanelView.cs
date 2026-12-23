// KILO assistant panel (web: components/kilo/KiloPanel.tsx, KiloCard.tsx, BriefingCard.tsx, lines.ts, types.ts, bus.ts).
// Shown in a floating sheet: no [Route] and no u.Header.
// Voice input (STT) and read-aloud speech (TTS) are omitted in the desktop shell.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class KiloPanelView : Live
{

    static readonly Dictionary<string, string> SourceKindLabel = new(StringComparer.OrdinalIgnoreCase)
    {
        ["guide"] = "Guide", ["policy"] = "Policy", ["document"] = "Document", ["wiki"] = "Wiki", ["company"] = "Company",
    };

    static readonly (string label, string prompt, string icon, string hint)[] Chips =
    {
        ("Guide me around", "Give me a quick tour of the dashboard: the 5 most useful pages for me and what each is for.", "lucide:globe", "The most useful pages for you"),
        ("What's new in the company?", "What's going on in the company? Summarise the latest news and upcoming events.", "lucide:bell", "News and what's coming up"),
        ("Boost my productivity", "Look at my tasks and tickets and help me plan my day: what first, what next, and one focus tip.", "lucide:zap", "Plan your day from your tasks"),
        ("My achievements", "", "lucide:star", "Badges, points and goals"),
        ("I'm bored!", "", "lucide:smile", "A fun fact or a riddle"),
    };

    string _tab = "chat";
    bool _quiet, _docs, _busy, _briefLoading, _paperless, _exited;
    string _chatInput = "";
    string _placeLabel = "";
    List<JsonNode> _placeOffers = new();
    List<JsonObject> _msgs = new();
    readonly HashSet<int> _openAnswers = new();

    // Tasks state
    string _taskFilter = "all", _taskQ = "", _newTaskTitle = "", _newTaskDue = "", _newTaskProj = "";

    // Tickets state
    string _tixScope = "mine", _tixState = "active", _tixQ = "", _tixReply = "";
    int _openTicketId;
    bool _tixReplyBusy;

    public string PendingRoute = "/";
    public string PendingQ = "";

    public override void Build()
    {
        _quiet = Local.Get("kilo-quiet", "0") == "1";
        LoadMsgs(); _tab = StartTab;
        TreeExiting += () => _exited = true;
        base.Build();
    }

    public void OpenTab(string tab, string q = "")
    {
        _tab = tab;
        if (!string.IsNullOrWhiteSpace(q)) { _tab = "chat"; _ = SendChat(q); }
        else _ = Reload();
    }

    void LoadMsgs()
    {
        try
        {
            if (JsonNode.Parse(Local.Get("kilo-chat", "[]")) is JsonArray arr)
                _msgs = arr.OfType<JsonObject>().TakeLast(30).ToList();
        }
        catch { _msgs = new(); }
    }

    void SaveMsgs()
    {
        try
        {
            var a = new JsonArray();
            foreach (var m in _msgs.TakeLast(30)) a.Add(m.DeepClone());
            Local.Set("kilo-chat", a.ToJsonString());
        }
        catch { }
    }

    static string TodayIso() => DateTime.Now.ToString("yyyy-MM-dd");
    static string Tix(string p) => $"/svc/tickets/api/{p}";

    static string SourceKindWord(string kind)
    {
        if (SourceKindLabel.TryGetValue(kind, out var w)) return w;
        return string.IsNullOrEmpty(kind) ? "Document" : char.ToUpperInvariant(kind[0]) + kind[1..];
    }

    static string CleanReply(string text, JsonArray? nav)
    {
        var clean = Regex.Replace(text, @"\[\[(\/[^\]\s]*)\]\]", m =>
        {
            var to = m.Groups[1].Value;
            if (nav != null)
            {
                foreach (var n in nav)
                {
                    var nt = n.Txt("to");
                    if (nt == to || nt.Split('?')[0] == to)
                        return $"**{n.Txt("label")}**";
                }
            }
            return "";
        });
        clean = Regex.Replace(clean, @" {2,}", " ");
        clean = Regex.Replace(clean, @" ([.,;:!?])", "$1");
        clean = Regex.Replace(clean, @"\n{3,}", "\n\n");
        return clean.Trim();
    }

    static string MapBriefIcon(string name)
    {
        var k = (name ?? "").ToLowerInvariant();
        if (k.Contains("ticket")) return "lucide:ticket";
        if (k.Contains("task") || k.Contains("check")) return "lucide:check-square";
        if (k.Contains("alert") || k.Contains("warn") || k.Contains("urgent")) return "lucide:triangle-alert";
        if (k.Contains("cal") || k.Contains("event") || k.Contains("date")) return "lucide:calendar";
        if (k.Contains("mail") || k.Contains("msg") || k.Contains("chat")) return "lucide:message-circle";
        if (k.Contains("req") || k.Contains("file") || k.Contains("doc")) return "lucide:file-text";
        if (k.Contains("user") || k.Contains("people") || k.Contains("leave")) return "lucide:users";
        if (k.Contains("asset") || k.Contains("laptop")) return "lucide:laptop";
        return "lucide:circle-alert";
    }

    protected override async Task Load()
    {
        if (_tab == "chat")
        {
            var route = string.IsNullOrEmpty(PendingRoute) ? "/" : PendingRoute;
            var stTask = Get("kstatus", "/api/knowledge/status", true);
            var plTask = Get("place", "/api/kilo/place?route=" + Uri.EscapeDataString(route), true);
            await Task.WhenAll(stTask, plTask);
            _paperless = D["kstatus"].IsOn("paperless");
            var pl = D["place"];
            _placeLabel = pl.Txt("record") is { Length: > 0 } rec ? rec : pl.Txt("page");
            _placeOffers = pl.Rows("offers").Take(3).ToList();
            if (!string.IsNullOrWhiteSpace(PendingQ))
            {
                var q = PendingQ;
                PendingQ = "";
                _ = SendChat(q);
            }
        }
        else if (_tab == "tasks")
        {
            await Get("tasks", "/api/tasks/overview", true);
        }
        else if (_tab == "tickets")
        {
            await Get("tixme", Tix("me"), true);
            await Get("tixlist", Tix($"list?scope={Uri.EscapeDataString(_tixScope)}{(_tixQ != "" ? "&q=" + Uri.EscapeDataString(_tixQ) : "")}"), true);
            if (_openTicketId > 0) await Get("tixone", Tix($"t/{_openTicketId}"), true);
        }
        else if (_tab == "hub")
        {
            var d = await Get("hub", "/api/kilo/hub", true);
            if (d != null)
            {
                var earned = new JsonArray();
                foreach (var a in d.Rows("achievements").Concat(d.Rows("badges")))
                    if (a.IsOn("earned")) earned.Add(a.Txt("key"));
                Local.Set("kilo-seen-ach", earned.ToJsonString());
            }
        }
    }

    void DrawBriefing(U u, JsonObject bf)
    {
        var head = "Your briefing" + (bf.Txt("date") is { Length: > 0 } dt ? $" · {dt}" : "");
        u.Row(Icons.Rect("lucide:sun", 14, P.Accent), U.T(head, 13.5f, 700));
        var items = bf.Rows("items").OrderByDescending(x => x.IsOn("urgent")).ToList();
        if (items.Count == 0) { u.Faint("Nothing urgent today."); return; }
        foreach (var it in items)
        {
            bool urg = it.IsOn("urgent");
            var to = it.Txt("to");
            u.Item(it.Txt("text", "—"), "", Icons.Rect(MapBriefIcon(it.Txt("icon")), 14, urg ? P.Crit : P.Muted), null,
                urg ? U.Badge("Urgent", "crit") : null,
                to != "" ? U.Small("Open", () => Go?.Invoke(to)) : null);
        }
    }

    void DrawCard(U u, int msgIdx, JsonObject card, JsonObject? state)
    {
        var kind = card.Txt("kind");
        if (kind == "assets")
        {
            u.Add(u.Card(c =>
            {
                c.Row(Icons.Rect("lucide:laptop", 14, P.Accent), U.T("Assets", 13.5f, 700));
                var items = card.Rows("items");
                if (items.Count == 0) c.Faint("—");
                else c.Items(items, (i, it) => i.Item(it.Txt("name", it.Txt("model", "—")), Fmt.Join(it.Txt("tag"), it.Txt("assigned"), it.Txt("status"))));
                if (card.Txt("to") is { Length: > 0 } to) c.Add(U.Small("Open the asset manager", () => Go?.Invoke(to)));
            }));
            return;
        }

        string status = state.Txt("status", "open");
        string name = card.Txt("name", kind == "ticket" ? "New ticket" : kind == "task" ? "New task" : "New request");
        string icon = kind == "ticket" ? "lucide:ticket" : kind == "task" ? "lucide:check-square" : "lucide:file-text";

        u.Add(u.Card(c =>
        {
            c.Row(Icons.Rect(icon, 14, P.Accent), U.T(name, 13.5f, 700));
            if (kind == "request")
            {
                if (card.Txt("description") is { Length: > 0 } desc) c.Faint(desc);
                var filled = card.Rows("filled");
                if (filled.Count > 0) c.Kv(filled.Select(f => (f.Txt("label", "—"), f.Txt("value", "—"))).ToArray());
            }

            if (status == "open" && (kind == "ticket" || kind == "task"))
            {
                string titleVal = state?.Txt("title") is { Length: > 0 } st ? st : card.Txt("title");
                string bodyVal = state?.Txt("body") is { Length: > 0 } sb ? sb : card.Txt("body");
                string dueVal = state?.Txt("due") is { Length: > 0 } sd ? sd : card.Txt("due");

                var titleIn = Form.Box(new Field1("Title", 13, titleVal));
                titleIn.MaxLength = 250;
                titleIn.TextChanged += s => SetCardField(msgIdx, "title", s);
                c.Add(titleIn);
                if (kind == "ticket")
                {
                    var bodyIn = new TextEdit { Text = bodyVal, PlaceholderText = "Details", WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 64) };
                    Form.Style(bodyIn);
                    bodyIn.TextChanged += () => SetCardField(msgIdx, "body", bodyIn.Text);
                    c.Add(bodyIn);
                }
                else
                {
                    c.Add(Form.DateBox(dueVal, d => SetCardField(msgIdx, "due", d), 140));
                }
            }

            if (state.Txt("error") is { Length: > 0 } err) c.Note(err, "crit");
            if (status == "done")
            {
                c.Text("Done" + (state.Txt("say") is { Length: > 0 } sy ? $" — {sy}" : ""), 13, 600);
                if (state.Txt("to") is { Length: > 0 } to) c.Add(U.Small("Open", () => Go?.Invoke(to), "", "primary"));
            }
            else if (status == "cancelled") c.Faint("Cancelled. Nothing was done.");
            else if (status == "expired" && state.Txt("error") == "") c.Faint("This card has expired.");

            if (status == "open")
            {
                c.Row(
                    U.Small(kind == "request" ? "Open the form" : "Confirm", () => _ = ConfirmCard(msgIdx, card), "", "primary"),
                    U.Small("Cancel", () => _ = CancelCard(msgIdx, card)));
            }
        }));
    }

    void SetCardField(int idx, string key, string val)
    {
        if (idx < 0 || idx >= _msgs.Count) return;
        if (_msgs[idx]["cardState"] is not JsonObject st)
            _msgs[idx]["cardState"] = st = new JsonObject { ["status"] = "open" };
        st[key] = val;
        SaveMsgs();
    }

    async Task ConfirmCard(int idx, JsonObject card)
    {
        if (idx < 0 || idx >= _msgs.Count) return;
        var st = _msgs[idx]["cardState"] as JsonObject;
        var kind = card.Txt("kind");
        string title = (st?["title"] != null ? st.Txt("title") : card.Txt("title")).Trim();
        string body = (st?["body"] != null ? st.Txt("body") : card.Txt("body")).Trim();
        string due = (st?["due"] != null ? st.Txt("due") : card.Txt("due")).Trim();

        if ((kind == "ticket" || kind == "task") && title == "")
        {
            _msgs[idx]["cardState"] = new JsonObject { ["status"] = "open", ["error"] = "Title is required.", ["title"] = title, ["body"] = body, ["due"] = due };
            Redraw();
            return;
        }

        var payload = kind switch
        {
            "ticket" => new JsonObject { ["title"] = title, ["body"] = body, ["due"] = null },
            "task" => new JsonObject { ["title"] = title, ["body"] = "", ["due"] = due != "" ? due : null },
            _ => new JsonObject { ["title"] = card.Txt("name"), ["body"] = card.Txt("description"), ["due"] = null },
        };
        var (res, err, status) = await Api.Call("POST", $"/api/kilo/actions/{Uri.EscapeDataString(card.Txt("id"))}/confirm", payload);
        if (err != "")
        {
            _msgs[idx]["cardState"] = new JsonObject
            {
                ["status"] = status == 409 ? "expired" : "open",
                ["error"] = err,
                ["title"] = title, ["body"] = body, ["due"] = due,
            };
        }
        else
        {
            var nextTo = res.Txt("to");
            _msgs[idx]["cardState"] = new JsonObject
            {
                ["status"] = "done",
                ["say"] = res.Txt("say", "Done."),
                ["to"] = nextTo,
                ["title"] = title, ["body"] = body, ["due"] = due,
            };
            if (kind == "request" && (res.IsOn("form") || nextTo.Contains("/requests")))
            {
                string reqKey = "";
                var qi = nextTo.IndexOf("new=");
                if (qi >= 0) reqKey = Uri.UnescapeDataString(nextTo[(qi + 4)..].Split('&')[0]);
                if (reqKey != "")
                {
                    var pref = new JsonObject { ["key"] = reqKey, ["data"] = (card["prefill"] ?? new JsonObject()).DeepClone() };
                    Local.Set("wf-prefill", pref.ToJsonString());
                    Go?.Invoke(nextTo != "" ? nextTo : "/requests?new=" + Uri.EscapeDataString(reqKey));
                }
            }
        }
        SaveMsgs();
        Redraw();
    }

    async Task CancelCard(int idx, JsonObject card)
    {
        if (idx < 0 || idx >= _msgs.Count) return;
        var (_, err, status) = await Api.Call("POST", $"/api/kilo/actions/{Uri.EscapeDataString(card.Txt("id"))}/cancel", new JsonObject());
        if (err != "")
        {
            _msgs[idx]["cardState"] = new JsonObject { ["status"] = status == 409 ? "expired" : "open", ["error"] = err };
        }
        else
        {
            _msgs[idx]["cardState"] = new JsonObject { ["status"] = "cancelled" };
        }
        SaveMsgs();
        Redraw();
    }

    void OnChip(string label, string prompt)
    {
        if (label.Contains("bored")) { _ = Bored(); return; }
        if (label.Contains("achievements")) { _tab = "hub"; Redraw(); _ = Reload(); return; }
        _ = SendChat(prompt);
    }

    async Task Bored()
    {
        _msgs.Add(new JsonObject { ["role"] = "user", ["content"] = "I'm bored!" });
        SaveMsgs(); Redraw();
        var (f, err, _) = await Api.Call("GET", "/api/kilo/fact");
        if (err != "") _msgs.Add(new JsonObject { ["role"] = "assistant", ["content"] = err });
        else _msgs.Add(new JsonObject { ["role"] = "assistant", ["content"] = "", ["fact"] = f?.DeepClone() });
        SaveMsgs(); Redraw();
    }

    public void Briefing() => _ = ShowBriefing();
    async Task ShowBriefing()
    {
        if (_briefLoading) return;
        _briefLoading = true; Redraw();
        try
        {
            var (b, err, _) = await Api.Call("GET", "/api/kilo/briefing");
            if (err != "") _msgs.Add(new JsonObject { ["role"] = "assistant", ["content"] = err });
            else _msgs.Add(new JsonObject { ["role"] = "assistant", ["content"] = "", ["briefing"] = b?.DeepClone() });
            SaveMsgs();
        }
        finally { _briefLoading = false; Redraw(); }
    }

    async Task SendChat(string q)
    {
        q = q.Trim();
        if (q == "" || _busy) return;
        _chatInput = "";
        _busy = true;

        var history = new JsonArray();
        foreach (var m in _msgs.Where(m => m["fact"] == null && m["briefing"] == null).TakeLast(6))
            history.Add(new JsonObject { ["role"] = m.Txt("role"), ["content"] = m.Txt("content") });

        var asst = new JsonObject { ["role"] = "assistant", ["content"] = "" };
        _msgs.Add(new JsonObject { ["role"] = "user", ["content"] = q });
        _msgs.Add(asst);
        OnMood?.Invoke("think"); Redraw();

        try
        {
            if (_docs)
            {
                var (r, err, _) = await Api.Call("POST", "/api/knowledge/ask-docs", new JsonObject { ["question"] = q, ["history"] = history });
                if (err != "") asst["content"] = err;
                else
                {
                    asst["content"] = r.Txt("answer");
                    var srcs = new JsonArray();
                    foreach (var s in r.Rows("sources"))
                        srcs.Add(new JsonObject { ["title"] = s.Txt("title", "Document"), ["kind"] = s.Txt("kind", "document"), ["to"] = s.Txt("to", s.Txt("url")) });
                    if (srcs.Count > 0) asst["sources"] = srcs;
                }
            }
            else
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(180));
                bool started = false;
                var startTimer = new CancellationTokenSource(TimeSpan.FromSeconds(100));
                using var linked = CancellationTokenSource.CreateLinkedTokenSource(cts.Token, startTimer.Token);

                using var req = new HttpRequestMessage(HttpMethod.Post, Api.Url("/api/kilo/chat"));
                req.Headers.Add("X-CSRF-Token", Api.Csrf);
                req.Headers.Add("X-GA-Media", "1");
                req.Content = new StringContent(new JsonObject
                {
                    ["message"] = q,
                    ["history"] = history,
                    ["route"] = string.IsNullOrEmpty(PendingRoute) ? "/" : PendingRoute,
                }.ToJsonString(), Encoding.UTF8, "application/json");

                try
                {
                    using var res = await Api.Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, linked.Token);
                    if (!res.IsSuccessStatusCode)
                    {
                        var errTxt = await res.Content.ReadAsStringAsync(cts.Token);
                        string detail = $"HTTP {(int)res.StatusCode}";
                        try { if (JsonNode.Parse(errTxt) is JsonObject eo && eo.Txt("detail") != "") detail = eo.Txt("detail"); } catch { }
                        asst["content"] = detail;
                    }
                    else
                    {
                        await using var stream = await res.Content.ReadAsStreamAsync(cts.Token);
                        using var reader = new System.IO.StreamReader(stream, Encoding.UTF8);
                        var sb = new StringBuilder();
                        var buf = new char[1024];
                        int n;
                        while ((n = await reader.ReadAsync(buf, 0, buf.Length)) > 0)
                        {
                            if (_exited) break;
                            sb.Append(buf, 0, n);
                            var all = sb.ToString();
                            int sep;
                            while ((sep = all.IndexOf("\n\n", StringComparison.Ordinal)) >= 0)
                            {
                                var chunk = all[..sep];
                                all = all[(sep + 2)..];
                                if (!chunk.StartsWith("data: ", StringComparison.Ordinal)) continue;
                                JsonNode? j;
                                try { j = JsonNode.Parse(chunk[6..]); } catch { continue; }
                                if (j == null) continue;
                                if (j.Txt("t") is { Length: > 0 } tok)
                                {
                                    if (!started) { started = true; startTimer.CancelAfter(Timeout.Infinite); }
                                    asst["content"] = asst.Txt("content") + tok;
                                    Redraw();
                                }
                                if (j.IsOn("done"))
                                {
                                    if (j["nav"] is JsonArray na) asst["nav"] = na.DeepClone();
                                    if (j["sources"] is JsonArray sa && sa.Count > 0) asst["sources"] = sa.DeepClone();
                                    if (j["card"] is JsonObject ca)
                                    {
                                        asst["card"] = ca.DeepClone();
                                        asst["cardState"] = new JsonObject { ["status"] = "open" };
                                    }
                                    Redraw();
                                }
                            }
                            sb.Clear();
                            sb.Append(all);
                        }
                    }
                }
                catch (OperationCanceledException)
                {
                    if (asst.Txt("content") == "") asst["content"] = "I'm thinking too slowly right now. Please try again in a minute.";
                }
            }
        }
        catch (Exception e)
        {
            if (asst.Txt("content") == "") asst["content"] = e.Message;
        }
        finally
        {
            _busy = false; OnMood?.Invoke("attentive");
            SaveMsgs();
            Redraw();
        }
    }
}

