# Porting a dashboard page to the native NEXUS Shell

The NEXUS Shell (Godot 4.8 .NET, C# 13, `net10.0`, nullable on, warnings matter) shows the dashboard's pages **natively**: no HTML, no web view.
Each web page `web/pages/X.tsx` becomes one C# class in `shell/src/Pages/Web/XPage.cs`. The data, texts, buttons, forms, permissions
and order on screen must be **the same as in the .tsx file**. Do not invent data, endpoints, texts or features, and do not leave any out.

## Rules
1. Only create files in `shell/src/Pages/Web/`. Change nothing else. One page class per web page, sub-views as methods of it.
2. `[Route("/path", Area = "...", Staff = true, Hr = true, Su = true)]` on the class, exactly as `main.tsx` guards that path. Several `[Route]`s are allowed ("/requests/*" matches one more part; `Id` gives it).
3. Same endpoints, methods and bodies as the .tsx (`/api/...`, `/svc/...`, `/files/api/...` written the same way). JSON numbers stay numbers, booleans stay booleans: use `v.Dbl`, `(int)`, `v.IsOn`.
4. Whatever the web hides by permission (`can(...)`, `me.user.superadmin`, `d.can_manage` …) must be hidden the same way: `Api.Can("area","modify")`, `Api.User.IsOn("superadmin")`, `d.IsOn("can_manage")`.
5. Never print or log personal data. No `Console.WriteLine`, no `GD.Print`.
6. Destructive actions use `Ask(...)` or a `Form.Open(..., danger: true)`, with the web's wording.
7. Links: `Go?.Invoke("/path")` for dashboard pages, `Native.Launch.External("https://…")` for other sites.
8. If one part truly cannot be drawn natively (an embedded office editor, a map tile service, a live video player), give it a button "Open in the browser" → `Page.OpenWeb("/path")` and say so in a one-line comment.
9. Icons: `"lucide:name"` with the same Lucide name as the web's `<Icon name=…>` (all Lucide icons are available).
10. File header: one or two comment lines (what the page is, which .tsx it comes from). Compact code, short names, no other comments unless they explain a "why".

## Page skeleton (read `src/Pages/LeavePage.cs` and `src/Pages/BookingsPage.cs` first: they are the model)
```csharp
[Route("/polls")]
public partial class PollsPage : Live            // must be `partial`
{
    protected override string Title => "Polls"; protected override string HeadIcon => "lucide:vote"; protected override double Every => 60; // usePoll interval in seconds, 0 = none
    string _tab = "open";                         // useState → a field, then Redraw()
    protected override Task Load() => Get("d", "/api/polls");      // several: Get(("a","/api/a"),("b","/api/b")). Optional ones never block the page
    protected override void View(U u) { var d = D["d"]; u.Header(...); ... }   // runs again after every Redraw()/Reload()
}
```
`D["name"]` is the JSON (null when missing; all readers accept null). `Reload()` loads again, `Redraw()` draws again.
Changing what is loaded (another tab or filter needs another address): set the field, then `_ = Reload();`.
- `await Do("/api/x", new JsonObject { ["a"] = 1 }, "Saved", "POST")` → toast + reload, returns bool. In a click: `() => _ = Do(...)`.
- `Send(path, body, okText, method)` → for forms, returns "" or the error text shown in the form.
- `LastReply` holds the JSON answer of the last Do/Send.
- `Ask("Title", "Text?", "Yes label", () => Do(...))` → confirm, then act (returns Task).
- `Overlay.I.Toast("text", bad: true)`; `Overlay.I.Menu(...)`. `Q("tab")` reads `?tab=`.
- `var redraw = Drawer("Title", "sub", u => { ... }, 560, footButtons)` → side panel. `CloseDrawer()`.

## JSON helpers (extension methods, `using Nexus.Shell.Data;`)
`n.Txt("key","default")` string · `n.Dbl("key")` double · `n.Num("key")` int · `n.IsOn("key")` bool · `n.Rows("key")` List<JsonNode> of objects · `n.List("key")` JsonArray · `n?["a"]?["b"]`.

## Formatting (`Fmt`)
`Day("2026-12-23")`→"23 Dec" · `Full`→"23 Dec 2026" · `When(iso)`→"Today 14:05" · `Time` · `Ago(iso)`→"5 min ago" · `Iso(DateTime)` · `Range(a,b)` · `D(s)`→DateTime? · `N(1234.5,1)` · `Money(12,"AED")` · `Bytes` · `Dur(seconds)` · `S(3,"day")`→"3 days" · `Join(a,b,c)` joins the non-empty parts with " · ".

## Building blocks (`U u`, see `src/Ui/U.cs`)
| Web | Native |
|---|---|
| `<PageHeader title sub icon actions>` | `u.Header(title, sub, "lucide:x", U.Primary("Add", act, "lucide:plus"), …)` (null actions are skipped) |
| `<section className="panel glass">` with h2 + small | `u.Panel("Title", "small", p => { … }, rightButtons)`; `u.PanelOf(...)` returns it as a Control |
| `.tiles` / `<Tile>` | `u.Tiles(("Label","12","ok|warn|crit|info|","hint"), …)`; clickable: `U.Tile(...)` with `u.Tiles(controls)` |
| KpiStrip | `u.Kpis((label, value, small, tone), …)` |
| rows `.bk-mine`, `<Item>` | `p.Items(list, (i, r) => i.Item(title, sub, left, click, right…), "None yet.")` |
| `<table>` | `u.Table("key", rows, new[]{ new Col("Name", r => r.Txt("name"), Flex: 2, Weight: 600), new Col("Qty", r => r.Dbl("qty"), W: 90, Right: true) }, click, "Nothing.")`; a cell may be a Control (badge, button); sorts by click |
| `<Badge tone>` | `U.Badge("text","ok|warn|crit|info|accent")` |
| `.btn`, `.btn.primary`, `.btn.danger`, `.btn.sm` | `U.Btn(label, act, icon, "danger", enabled)`, `U.Primary(...)`, `U.Small(label, act, icon, "danger"/"primary")`, `U.Icon("lucide:x","Tooltip",act,30)` |
| tabs `.seg`, `.wf-tabs` | `u.Tabs(_tab, t => { _tab = t; Redraw(); }, ("id","Label","lucide:icon" or null), …)`; inline: `U.Seg(cur, pick, (id,label)…)`; `U.Chips(cur, pick, items)` |
| search field | `u.Search("key","Placeholder",_q, s => { _q = s; Redraw(); }, 300)` (keeps the caret) |
| `<select>` in a toolbar | `U.Select(cur, items, pick, 180)` |
| several controls in one line | `u.Row(a, b, c)` (wraps), `u.Bar(left, right…)` |
| cards in a grid | `u.Grid(260, list.Select(x => u.Card(c => {…}, click, tone)))` |
| two columns | `u.Cols(new[]{2f,1f}, left => {…}, right => {…})` |
| text | `u.H("Heading","small")`, `u.Text(s)` (wraps), `u.Faint(s)`, `u.Mono(s)`, `u.Kv(("Label","value"),…)`; single labels `U.T(s,size,weight)`, `U.M(s)` muted |
| empty / notice | `u.Empty("Nothing yet", "sub", "lucide:inbox", button)`, `u.Note("text","warn|crit|ok|info", button)` |
| charts | `u.Chart(ChartKind.Columns|Stacked|Line|Area, labels, new[]{("Name", values)}, 190, v => …)`, `u.Bars(list)`, `U.Ring(pct,"label")`, `U.Spark(values)`, `u.Progress("Label", pct, "right text", "ok")` |
| person | `U.Face(name, login, 32, photo)` as the `left` of an Item |

## More blocks (`src/Ui/More.cs`, file helpers in `Live`)
| Web | Native |
|---|---|
| fields directly on the page | page field `readonly JsonObject _f = new();` then `u.Fields(_f, F.Text(...), F.Row(...))` and a button that calls `U.Check(_f, …)`; read with `_f.Txt("key")`. Clear with `_f.Clear(); Redraw();` |
| `useViewMode` + `ViewModeToggle` | `u.ViewMode("page")` (control) and `U.Mode("page") == "cards"` |
| `localStorage` | `Local.Get("key","default")`, `Local.Set("key", value)` |
| `<TranslateButton text>` | `u.Translate(text)` |
| `celebrate()` | `U.Celebrate()` |
| Markdown / server HTML | `u.Markdown(md)`, `u.Html(html)` (links work) |
| pictures from the API | `U.Photo("/api/…", w, h, cover)`; QR/label SVG text: `U.Svg(svg, 160)` |
| download / CSV export / copy | `_ = Download("/api/…", "name.csv")`, `SaveCsv("name.csv", rows)`, `Copy(text)` |
| `readFileUpload` (base64 JSON) | `var o = ReadUpload(localPath, maxMb)` → `{name,mime,data,size}` or null (toast shown) |
| kanban / columns | `u.Board(cols.Select(c => (c.title, c.small, (Action<U>)(b => …))))` (instead of dragging, give each card a "Move to…" menu) |
| month calendar | `u.Month(month, (c, day) => c.Add(U.Pill("text", colour, click)), day => …)` |
| history | `u.Timeline(rows)`; wizard steps `u.Steps(at, "One", "Two")` |
| settings row, switch | `u.Setting("lucide:x","Title","sub", U.Switch(on, v => …))` |
| own scroll area, console output | `u.Scroller(300, s => …)`, `u.Output(text, 260)` |
| `<PersonLink>` | `u.Person(name, login)` |
| `<datalist>`, tick several | `F.Suggest("group","Group", known, value)`, `F.Many("days","Days", options, on)` (value = array of ids) |
Icon names: the web's own names as written in the .tsx (`"chart"`, `"trash"`), or the web's own short names from `web/components/bits.tsx` (`"chart"`, `"trash"`, `"tasks"`) both work.

## Forms (`Form.Open(title, fields, "Save", v => Send("/api/x", v), width)`, see `src/Ui/Form.cs`)
Fields: `F.Text F.Area F.Num F.Date F.Time F.Check F.Select F.Depends F.Person F.People F.Colour F.File F.Secret F.Info`, side by side with `F.Row(a, b)`;
`.Req()` required, `.When(v => v.Txt("kind") == "x")` shown only then, `.Limits(0, 100)`, `.Note("help")`.
The values arrive as one JsonObject with the field keys. Selects give strings: convert ids with `int.Parse` when the web sends a number.
`F.Select("kind","Type", new[]{("a","Label A"),("b","Label B")}, current)`. Uploads: `F.File("path","File",".pdf")` gives a local path; send it with `Api.Call("POST", path, null, content)` where content is a `MultipartFormDataContent` or raw `StreamContent`, as the web does.

## C# reminders
- `using` lines needed: System, System.Collections.Generic, System.Linq, System.Text.Json.Nodes, System.Threading.Tasks, Nexus.Shell.Data, Nexus.Shell.Shell, Nexus.Shell.Ui, Godot. Namespace `Nexus.Shell.Pages;`.
- A JsonNode can have only one parent: use `x.DeepClone()` when putting an existing node into a new object.
- Godot also has `Range`, `Timer`, `Environment`, `Path`, `Label`, `Container`: write `System.Range`, `System.IO.Path` when you mean .NET's. Inside a page `Path` is the page's address.
- Lambdas in loops capture the variable of that turn (`foreach` is safe; copy `for` counters).
- Do not use names already in Godot.Node/Control for members (`Name`, `Size`, `Position`, `Scale`, `Theme`, `Draw`, `Ready`, `Show`, `Hide`).
