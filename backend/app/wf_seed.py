"""The built-in workflows. Added once (by key); after that managers edit them in Manage → Workflows and this file never
overwrites their changes. Who acts comes from teams.py (settings.json "teams": directory groups, job titles, users),
"managers" = the requester's line manager. Sites come from settings.json structure.locations; currencies from
org.currencies (default USD, EUR, GBP, AED, INR)."""
from sqlalchemy import select

from nexus_settings import S
from . import teams as _t


def _sites():
    locs = [str(l.get("name") if isinstance(l, dict) else l) for l in (S.structure.get("locations") or [])]
    return [x for x in locs if x] + ["Other"] if locs else ["Head office", "Other"]


CUR = list((S.data.get("org") or {}).get("currencies") or ["USD", "EUR", "GBP", "AED", "INR"])
SITES = _sites()

HR = _t.team("HR")
CFO = {"titles": ["CFO", "Finance Director"]}
CASHIER = {"titles": ["Cashier"]}
ACCOUNTS = _t.team("Accounts")
MGR = {"managers": True, "titles": ["HOD", "Manager"]}
TOP = _t.team("Management")
DESK = _t.team("Transport")
PURCH = _t.team("Purchasing")
STORES = _t.team("Stores")
SAFETY = _t.team("Safety")
MAINT = _t.team("Maintenance")
FACIL = _t.team("Admin")
IT = _t.team("IT")
SECURITY = _t.team("Security")

APPROVE = None   # default actions: Approve · Send back · Reject


def money(required=True):
    return [{"key": "amount", "label": "Amount", "type": "money", "required": required, "min": 0},
            {"key": "currency", "label": "Currency", "type": "select", "options": CUR, "required": required}]


def F(key, label, type="text", required=False, **kw):
    return {"key": key, "label": label, "type": type, "required": required, **kw}


def S(key, name, kind="approve", who=None, sla=24, when=None, actions=None, fields=None, notify=None, escalate=None):
    s = {"key": key, "name": name, "kind": kind, "sla_hours": sla}
    if who: s["who"] = who
    if when: s["when"] = when
    if actions: s["actions"] = actions
    if fields: s["fields"] = fields
    if notify: s["notify"] = notify
    if escalate: s["escalate"] = escalate
    return s


def A(key, label, outcome="next", style="primary", comment=None, hook=None):
    a = {"key": key, "label": label, "outcome": outcome, "style": style}
    if comment: a["comment"] = comment
    if hook: a["hook"] = hook
    return a


REJECT = A("reject", "Reject", "reject", "danger", "required")
BACK = A("back", "Send back", "back", "ghost", "required")
GT = lambda v: {"field": "amount", "op": ">", "value": v}

DEFS = {
    # ---------------------------------------------------------------- Finance & cash
    "cash_advance": {
        "name": "Cash advance", "category": "Money", "icon": "wallet", "prefix": "CASH",
        "description": "Cash in hand for work: travel, site expenses, small purchases. HR and the CFO approve, the cashier tells you when to collect it.",
        "fields": [F("purpose", "What is it for?", "textarea", True), *money(), F("kind", "Type", "select", True, options=["Travel", "Site expenses", "Purchase", "Event", "Personal advance", "Other"]),
                   F("needed_by", "Needed by", "date", True), F("site", "Collect at", "select", True, options=SITES), F("files", "Quotes or supporting documents", "file")],
        "title": "{amount} {currency} — {purpose}", "amount": "amount", "viewers": ACCOUNTS,
        "steps": [S("hr", "HR approval", who=HR, sla=24, escalate=TOP),
                  S("cfo", "CFO approval", who=CFO, sla=24, escalate=TOP),
                  S("cashier", "Cashier prepares the cash", "act", CASHIER, sla=24,
                    actions=[A("ready", "Cash is ready — call for pickup"), A("no_cash", "Not enough cash — send back", "back", "ghost", "required")],
                    fields=[F("pickup_where", "Collect from", "text", True, help="e.g. Cashier office, ground floor"), F("pickup_from", "Available from", "datetime", True), F("voucher_no", "Voucher number", "text")],
                    notify="Your cash is ready. Bring your ID to the cashier and press “I collected it” after pickup."),
                  S("collect", "Collect the cash", "confirm", sla=72, actions=[A("collected", "I collected the cash")]),
                  S("settle", "Settle with receipts", "act", ACCOUNTS, sla=24 * 14, when={"field": "kind", "op": "!=", "value": "Personal advance"},
                    actions=[A("settled", "Settled — receipts checked"), A("deduct", "Not settled — deduct from salary", "done", "danger", "required")],
                    fields=[F("spent", "Amount spent", "money"), F("returned", "Cash returned", "money")],
                    notify="Please hand your receipts and any unspent cash to Accounts within 14 days.")],
    },
    "petty_cash": {
        "name": "Petty cash", "category": "Money", "icon": "coins", "prefix": "PC",
        "description": "Small amounts (taxi, stationery, water, small tools). Your manager approves, the cashier pays.",
        "fields": [F("purpose", "What for?", "text", True), *money(), F("receipt", "Receipt (if you already paid)", "file")],
        "title": "{amount} {currency} — {purpose}", "amount": "amount", "viewers": ACCOUNTS,
        "steps": [S("mgr", "Manager approval", who=MGR, sla=12),
                  S("cfo", "CFO approval (over 1,000)", who=CFO, when=GT(1000)),
                  S("pay", "Cashier pays", "act", CASHIER, sla=24, actions=[A("paid", "Paid"), BACK], fields=[F("voucher_no", "Voucher number")],
                    notify="The cashier is preparing your petty cash.")],
    },
    "expense_claim": {
        "name": "Expense claim", "category": "Money", "icon": "receipt", "prefix": "EXP",
        "description": "Get back money you spent for the company. Attach every receipt.",
        "fields": [F("items", "What did you pay for? (one line each)", "textarea", True), *money(), F("spent_on", "Date spent", "date", True),
                   F("cost_centre", "Cost centre / project", "text"), F("receipts", "Receipts", "file", True), F("pay_by", "Pay me by", "select", True, options=["Cash", "Bank transfer", "With salary"])],
        "title": "{amount} {currency} — expenses {spent_on}", "amount": "amount", "viewers": ACCOUNTS,
        "steps": [S("mgr", "Manager approval", who=MGR), S("acc", "Accounts check receipts", who=ACCOUNTS, sla=48),
                  S("cfo", "CFO approval (over 2,000)", who=CFO, when=GT(2000)),
                  S("pay", "Payment", "act", {**ACCOUNTS, **{"titles": ["Cashier", "Accounts"]}}, sla=72, actions=[A("paid", "Paid")],
                    fields=[F("paid_ref", "Payment reference / voucher", "text", True)], notify="Your claim is approved and being paid.")],
    },
    "advance_settlement": {
        "name": "Settle a cash advance", "category": "Money", "icon": "clipboard-check", "prefix": "SET",
        "description": "Close an advance you received: what you spent, receipts, and cash you are returning.",
        "fields": [F("advance_ref", "Advance reference (e.g. CASH-2026-0012)", "text", True), F("amount", "Amount spent", "money", True), F("currency", "Currency", "select", True, options=CUR),
                   F("returned", "Cash returned", "money"), F("receipts", "Receipts", "file", True), F("notes", "Notes", "textarea")],
        "title": "{advance_ref} — spent {amount} {currency}", "amount": "amount", "viewers": ACCOUNTS,
        "steps": [S("acc", "Accounts check", who=ACCOUNTS, sla=48), S("cash", "Cashier receives returned cash", "act", CASHIER, when={"field": "returned", "op": ">", "value": 0},
                                                                     actions=[A("received", "Cash received")])],
    },
    "salary_advance": {
        "name": "Salary advance", "category": "Money", "icon": "banknote" if False else "credit-card", "prefix": "SAL",
        "description": "Part of your salary early, repaid from the next months' salary.",
        "fields": [*money(), F("months", "Repay over (months)", "select", True, options=["1", "2", "3", "4", "6"]), F("reason", "Reason (kept confidential)", "textarea", True)],
        "title": "{amount} {currency} over {months} months", "amount": "amount", "start": {"all": True},
        "steps": [S("hr", "HR approval", who=HR), S("cfo", "CFO approval", who=CFO), S("md", "MD approval (over 10,000)", who=TOP, when=GT(10000)),
                  S("payroll", "Payroll schedules it", "act", ACCOUNTS, actions=[A("scheduled", "Paid and deductions scheduled")], fields=[F("first_deduction", "First deduction month", "date", True)])],
    },
    "staff_loan": {
        "name": "Staff loan", "category": "Money", "icon": "landmark", "prefix": "LOAN",
        "description": "A loan from the company (housing, medical, family emergency).",
        "fields": [*money(), F("months", "Repay over (months)", "number", True, min=1, max=36), F("reason", "Reason (confidential)", "textarea", True), F("docs", "Supporting documents", "file")],
        "title": "Loan {amount} {currency} / {months} months", "amount": "amount",
        "steps": [S("mgr", "Manager recommendation", who=MGR), S("hr", "HR approval", who=HR), S("cfo", "CFO approval", who=CFO), S("md", "MD approval", who=TOP),
                  S("pay", "Accounts disburse", "act", ACCOUNTS, actions=[A("paid", "Disbursed")], fields=[F("paid_ref", "Payment reference", "text", True)])],
    },
    "vendor_payment": {
        "name": "Supplier payment", "category": "Money", "icon": "landmark", "prefix": "PAY",
        "description": "Pay a supplier invoice.",
        "fields": [F("supplier", "Supplier", "text", True), F("invoice_no", "Invoice number", "text", True), *money(), F("due", "Due date", "date"),
                   F("po_ref", "PO / requisition reference", "text"), F("invoice", "Invoice", "file", True)],
        "title": "{supplier} — {amount} {currency} (inv {invoice_no})", "amount": "amount", "viewers": ACCOUNTS,
        "steps": [S("hod", "Department head confirms goods/service received", who=MGR), S("acc", "Accounts check", who=ACCOUNTS),
                  S("cfo", "CFO approval", who=CFO), S("md", "MD approval (over 50,000)", who=TOP, when=GT(50000)),
                  S("pay", "Payment", "act", ACCOUNTS, actions=[A("paid", "Paid")], fields=[F("paid_ref", "Bank reference", "text", True), F("paid_on", "Paid on", "date", True)])],
    },
    # ---------------------------------------------------------------- HR
    "hr_letter": {
        "name": "HR letter / certificate", "category": "HR", "icon": "file-text", "prefix": "LTR",
        "description": "Salary certificate, employment certificate, NOC, experience letter, bank or embassy letter.",
        "fields": [F("letter", "Letter", "select", True, options=["Salary certificate", "Employment certificate", "No objection certificate (NOC)", "Experience letter", "Bank letter", "Embassy / visa letter", "Other"]),
                   F("addressed_to", "Addressed to", "text", True, help="e.g. a bank, an embassy"), F("language", "Language", "select", True, options=["English", "French", "Arabic"]),
                   F("copies", "Copies", "select", options=["Digital (PDF)", "1 stamped original", "2 stamped originals"]), F("needed_by", "Needed by", "date"), F("notes", "Notes", "textarea")],
        "title": "{letter} — {addressed_to}",
        "steps": [S("hr", "HR prepares the letter", "act", HR, sla=48, actions=[A("issued", "Issued"), BACK, REJECT],
                    fields=[F("letter_file", "Letter (PDF)", "file")], notify="HR is preparing your letter.")],
    },
    "overtime_claim": {
        "name": "Overtime claim", "category": "HR", "icon": "clock", "prefix": "OT",
        "description": "Extra hours you worked, for pay or time off.",
        "fields": [F("day", "Date", "date", True), F("hours", "Hours", "number", True, min=0.5, max=16), F("reason", "Work done", "textarea", True), F("compensate", "I want", "select", True, options=["Overtime pay", "Time off in lieu"])],
        "title": "{hours} h on {day}",
        "steps": [S("mgr", "Supervisor confirms", who=MGR, sla=48), S("hr", "HR records it", "act", HR, actions=[A("recorded", "Recorded for payroll"), REJECT])],
    },
    "travel_request": {
        "name": "Business travel & visa", "category": "HR", "icon": "plane", "prefix": "TRV",
        "description": "Flights, hotel, visa and travel advance for a work trip (e.g. head office ⇄ a plant).",
        "fields": [F("from_city", "From", "text", True), F("to_city", "To", "text", True), F("depart", "Departure", "date", True), F("return_date", "Return", "date"),
                   F("purpose", "Purpose", "textarea", True), F("needs", "I need", "multiselect", True, options=["Flight", "Hotel", "Visa", "Airport pickup", "Travel insurance", "Cash advance"]),
                   F("amount", "Estimated total cost", "money"), F("currency", "Currency", "select", options=CUR), F("passport", "Passport copy (for visa / tickets)", "file")],
        "title": "{from_city} → {to_city} · {depart}", "amount": "amount",
        "steps": [S("mgr", "Manager approval", who=MGR), S("hr", "HR approval", who=HR), S("cfo", "CFO approval (over 5,000)", who=CFO, when=GT(5000)),
                  S("book", "Travel desk books it", "act", HR, sla=72, actions=[A("booked", "Booked — documents attached")],
                    fields=[F("tickets", "Tickets / hotel / visa", "file"), F("itinerary", "Itinerary", "textarea", True)], notify="Your trip is approved; the travel desk is booking it.")],
    },
    "training_request": {
        "name": "Training request", "category": "HR", "icon": "graduation-cap", "prefix": "TRN",
        "description": "A course, certification or workshop.",
        "fields": [F("course", "Course", "text", True), F("provider", "Provider", "text"), F("dates", "Dates", "text"), *money(False), F("why", "How it helps your work", "textarea", True)],
        "title": "{course}", "amount": "amount",
        "steps": [S("mgr", "Manager approval", who=MGR), S("hr", "HR approval", who=HR), S("cfo", "CFO approval (over 3,000)", who=CFO, when=GT(3000))],
    },
    "manpower_request": {
        "name": "New hire (manpower requisition)", "category": "HR", "icon": "user-plus", "prefix": "MPR",
        "description": "Ask for a new position or a replacement.",
        "fields": [F("position", "Position", "text", True), F("count", "How many", "number", True, min=1, max=200), F("site", "Site", "select", True, options=SITES),
                   F("kind", "Type", "select", True, options=["New position", "Replacement", "Temporary / seasonal", "Driver", "Plant worker"]),
                   F("salary", "Salary range", "text"), F("start", "Wanted from", "date"), F("why", "Why", "textarea", True)],
        "title": "{count} × {position} ({site})",
        "steps": [S("hod", "Department head", who=MGR), S("hr", "HR", who=HR), S("md", "MD approval", who=TOP), S("hire", "HR recruits", "act", HR, sla=24 * 30, actions=[A("filled", "Filled")])],
    },
    "resignation": {
        "name": "Resignation", "category": "HR", "icon": "log-out", "prefix": "RES",
        "description": "Tell HR you are leaving. HR then starts the leaving checklist (hand-over, assets, final settlement).",
        "fields": [F("last_day", "Proposed last working day", "date", True), F("reason", "Reason (optional)", "textarea"), F("letter", "Signed letter", "file")],
        "title": "Last day {last_day}",
        "steps": [S("mgr", "Manager acknowledges", who=MGR, actions=[A("ack", "Acknowledge"), A("talk", "Ask to talk first", "back", "ghost", "required")]),
                  S("hr", "HR accepts and starts offboarding", "act", HR, actions=[A("accepted", "Accepted — offboarding started")], fields=[F("agreed_last_day", "Agreed last day", "date", True)])],
    },
    "grievance": {
        "name": "Confidential concern", "category": "HR", "icon": "shield", "prefix": "GRV",
        "description": "Raise a concern privately with HR (harassment, safety, unfair treatment). Only HR sees it.",
        "fields": [F("topic", "Topic", "select", True, options=["Harassment", "Discrimination", "Safety", "Pay", "Manager", "Other"]), F("detail", "What happened", "textarea", True), F("evidence", "Evidence", "file")],
        "title": "{topic}",
        "steps": [S("hr", "HR reviews", "act", HR, sla=48, actions=[A("resolved", "Resolved"), A("closed", "Closed — no action", "done", "ghost", "required")], fields=[F("outcome", "Outcome", "textarea", True)])],
    },
    "shift_swap": {
        "name": "Shift swap", "category": "HR", "icon": "swap", "prefix": "SWP",
        "description": "Swap a shift with a colleague; they agree, then your supervisor.",
        "fields": [F("swap_with", "Swap with", "person", True), F("my_shift", "My shift (date and time)", "text", True), F("their_shift", "Their shift", "text", True), F("reason", "Reason", "text")],
        "title": "Swap with {swap_with}: {my_shift} ⇄ {their_shift}",
        "steps": [S("peer", "Colleague agrees", who={"fields": ["swap_with"]}, sla=24, actions=[A("agree", "I agree"), A("decline", "Decline", "reject", "danger")]),
                  S("sup", "Supervisor approves", who=MGR, sla=24)],
    },
    "uniform_id": {
        "name": "Uniform, ID card or business cards", "category": "HR", "icon": "badge", "prefix": "UNI",
        "fields": [F("items", "I need", "multiselect", True, options=["ID card", "Access card", "Uniform", "Business cards", "Name badge"]), F("size", "Uniform size", "select", options=["S", "M", "L", "XL", "XXL", "XXXL"]),
                   F("reason", "Reason", "select", options=["New joiner", "Lost", "Damaged", "Name/title change"]), F("photo", "Photo (for ID)", "file")],
        "title": "{items}", "description": "ID / access card, uniform or business cards.",
        "steps": [S("hr", "HR / admin issues", "act", HR, actions=[A("issued", "Issued"), REJECT])],
    },
    # ---------------------------------------------------------------- Purchasing & stores
    "purchase_requisition": {
        "name": "Purchase requisition", "category": "Purchasing", "icon": "shopping-cart", "prefix": "PR",
        "description": "Buy goods or services. Your manager, then the CFO (over 1,000) and MD (over 20,000) approve; purchasing raises the PO and stores receive it.",
        "fields": [F("items", "Items (one per line: quantity × description)", "textarea", True), *money(), F("supplier", "Suggested supplier", "text"),
                   F("needed_by", "Needed by", "date", True), F("site", "Deliver to", "select", True, options=SITES), F("cost_centre", "Cost centre / project", "text"),
                   F("quotes", "Quotations", "file"), F("urgent", "Urgent (production stopped)", "checkbox")],
        "title": "{amount} {currency} — {items}", "amount": "amount", "viewers": _t.teams("Accounts", "Purchasing"),
        "steps": [S("mgr", "Manager approval", who=MGR, sla=24), S("cfo", "CFO approval", who=CFO, when=GT(1000)), S("md", "MD approval", who=TOP, when=GT(20000)),
                  S("po", "Purchasing raises the PO", "act", PURCH, sla=48, actions=[A("ordered", "Ordered"), BACK, REJECT],
                    fields=[F("po_no", "PO number", "text", True), F("supplier_final", "Supplier", "text", True), F("eta", "Expected delivery", "date")]),
                  S("grn", "Stores receive the goods", "act", STORES, sla=24 * 21, actions=[A("received", "Received in full"), A("partial", "Partly received — keep open", "back", "ghost", "required")],
                    fields=[F("grn_no", "Goods received note number", "text", True)])],
    },
    "stores_requisition": {
        "name": "Stores / material issue", "category": "Plant floor", "icon": "package", "prefix": "MIS",
        "description": "Take material, spares or consumables from the warehouse.",
        "fields": [F("items", "Items and quantities", "textarea", True), F("site", "Site", "select", True, options=SITES), F("area", "Line / area", "text", True), F("job", "Work order / job", "text")],
        "title": "{area}: {items}",
        "steps": [S("sup", "Supervisor approval", who=MGR, sla=8), S("issue", "Stores issue", "act", STORES, sla=8, actions=[A("issued", "Issued"), A("short", "Out of stock — raise purchase", "reject", "danger", "required")],
                                                                    fields=[F("issue_no", "Issue slip number")]),
                  S("got", "Received by requester", "confirm", sla=24, actions=[A("got", "I received the items")])],
    },
    "ppe_request": {
        "name": "PPE request", "category": "Plant floor", "icon": "hard-hat", "prefix": "PPE",
        "description": "Safety gear: helmet, boots, gloves, goggles, ear protection, vest, mask, coverall.",
        "fields": [F("items", "Items", "multiselect", True, options=["Helmet", "Safety boots", "Gloves", "Goggles", "Ear protection", "High-vis vest", "Dust mask / respirator", "Coverall", "Face shield", "Harness"]),
                   F("sizes", "Sizes (boots, coverall)", "text"), F("for_whom", "For", "select", True, options=["Me", "My team (list below)", "New joiners"]), F("names", "Names", "textarea"),
                   F("site", "Site", "select", True, options=SITES), F("reason", "Reason", "select", options=["New", "Worn out", "Lost", "Damaged"])],
        "title": "{items} — {site}",
        "steps": [S("sup", "Supervisor approval", who=MGR, sla=8), S("issue", "Stores issue the PPE", "act", STORES, sla=24, actions=[A("issued", "Issued")]),
                  S("got", "Received", "confirm", sla=48, actions=[A("got", "Received and wearing it")])],
    },
    "gate_pass": {
        "name": "Material gate pass", "category": "Plant floor", "icon": "truck", "prefix": "GP",
        "description": "Take company material out of a site (returnable or not).",
        "fields": [F("items", "Items and quantities", "textarea", True), F("site", "Site", "select", True, options=SITES), F("vehicle_plate", "Vehicle plate", "text"),
                   F("returnable", "Returnable", "checkbox"), F("return_by", "Return by", "date"), F("reason", "Reason", "text", True)],
        "title": "{site}: {items}",
        "steps": [S("mgr", "Manager approval", who=MGR, sla=8), S("gate", "Security checks out", "act", SECURITY, sla=24, actions=[A("out", "Checked out at the gate")], fields=[F("checked_at", "Time out", "datetime", True)])],
    },
    "work_permit": {
        "name": "Permit to work", "category": "Plant floor", "icon": "shield-check", "prefix": "PTW",
        "description": "Hot work, work at height, confined space, electrical isolation — approved by the area supervisor and safety before work starts.",
        "fields": [F("work", "Type of work", "multiselect", True, options=["Hot work (welding/cutting)", "Work at height", "Confined space", "Electrical isolation", "Excavation", "Crane / lifting", "Chemical handling"]),
                   F("site", "Site", "select", True, options=SITES), F("location", "Exact location / equipment", "text", True), F("from_at", "From", "datetime", True), F("to_at", "To", "datetime", True),
                   F("crew", "Crew / contractor", "textarea", True), F("precautions", "Precautions in place", "multiselect", True, options=["Area barricaded", "Fire extinguisher ready", "Gas test done", "Lock-out tag-out", "Harness & anchor", "Standby person", "PPE checked"]),
                   F("method", "Method statement / risk assessment", "file")],
        "title": "{work} — {location}",
        "steps": [S("area", "Area supervisor", who=MGR, sla=4), S("hse", "Safety officer", who=SAFETY, sla=4),
                  S("close", "Close the permit after the work", "act", SAFETY, sla=24, actions=[A("closed", "Work finished, area safe — permit closed")], fields=[F("closed_note", "Close-out notes", "textarea")])],
    },
    "safety_incident": {
        "name": "Safety incident / near miss", "category": "Plant floor", "icon": "triangle-alert", "prefix": "HSE",
        "description": "Report any injury, near miss, fire, spill or damage — quickly, even if small. Photos help.",
        "fields": [F("type", "What happened", "select", True, options=["Near miss", "First aid injury", "Lost-time injury", "Fire", "Chemical spill", "Property damage", "Vehicle accident", "Environmental"]),
                   F("severity", "Severity", "select", True, options=["Low", "Medium", "High", "Critical"]), F("site", "Site", "select", True, options=SITES), F("area", "Area / machine", "text", True),
                   F("when", "When", "datetime", True), F("people", "People involved", "textarea"), F("description", "Description", "textarea", True),
                   F("action_taken", "Immediate action taken", "textarea", True), F("photos", "Photos", "file")],
        "title": "{type} ({severity}) — {site} {area}",
        "steps": [S("sup", "Supervisor review", who=MGR, sla=4, actions=[A("ok", "Reviewed")]),
                  S("investigate", "Safety investigation", "act", SAFETY, sla=72, actions=[A("done", "Investigation complete")],
                    fields=[F("root_cause", "Root cause", "textarea", True), F("corrective", "Corrective actions", "textarea", True), F("due", "Actions due by", "date", True), F("owner", "Action owner", "person", True)]),
                  S("mgmt", "Management sign-off", who=TOP, when={"field": "severity", "op": "in", "value": ["High", "Critical"]}, sla=48, actions=[A("signed", "Signed off")])],
    },
    "maintenance_request": {
        "name": "Equipment breakdown / maintenance", "category": "Plant floor", "icon": "wrench", "prefix": "MNT",
        "description": "A machine, line or building problem for the maintenance team.",
        "fields": [F("site", "Site", "select", True, options=SITES), F("equipment", "Machine / equipment / room", "text", True), F("problem", "Problem", "textarea", True),
                   F("priority", "Priority", "select", True, options=["Production stopped", "Urgent", "Normal", "When possible"]), F("photos", "Photos", "file")],
        "title": "[{priority}] {equipment}",
        "steps": [S("fix", "Maintenance fixes it", "act", MAINT, sla=8, actions=[A("fixed", "Fixed"), A("parts", "Waiting for parts — keep open", "back", "ghost", "required")],
                    fields=[F("work_done", "Work done", "textarea", True), F("downtime_min", "Downtime (minutes)", "number"), F("parts_used", "Parts used", "text")]),
                  S("ok", "Requester confirms", "confirm", sla=24, actions=[A("works", "Works now")])],
    },
    # ---------------------------------------------------------------- Transport
    "vehicle_trip": {
        "name": "Vehicle / trip request", "category": "Transport", "icon": "car", "prefix": "TRIP",
        "description": "A car, van, bus or truck with a driver — airport, client visit, staff transport, deliveries.",
        "fields": [F("purpose", "Purpose", "text", True), F("vehicle_kind", "Vehicle", "select", True, options=["Car", "Van", "Bus", "Pickup", "Truck"]),
                   F("origin", "Pick-up from", "text", True), F("destination", "Going to", "text", True), F("depart_at", "Pick-up time", "datetime", True), F("return_at", "Return time", "datetime"),
                   F("pax", "Passengers", "number", True, min=0, max=90), F("passengers", "Passenger names", "textarea"), F("notes", "Notes for the driver", "textarea")],
        "title": "{origin} → {destination} · {depart_at}",
        "steps": [S("mgr", "Manager approval (buses and trucks)", who=MGR, sla=8, when={"field": "vehicle_kind", "op": "in", "value": ["Bus", "Truck"]}),
                  S("desk", "Transport desk assigns", "act", DESK, sla=4,
                    actions=[A("assign", "Assign vehicle & driver", hook="fleet_trip"), A("none", "No vehicle available", "reject", "danger", "required")],
                    fields=[F("vehicle", "Vehicle", "vehicle", True), F("driver", "Driver", "driver", True)],
                    notify="The transport desk is assigning a vehicle and driver.")],
    },
    "fuel_request": {
        "name": "Fuel request / fuel receipt", "category": "Transport", "icon": "fuel", "prefix": "FUEL",
        "description": "Drivers: fuel for a company vehicle, or a receipt for fuel you paid.",
        "fields": [F("vehicle", "Vehicle", "vehicle", True), F("litres", "Litres", "number", True, min=1, max=2000), *money(), F("odometer", "Odometer (km)", "number", True, min=0),
                   F("station", "Station", "text"), F("receipt", "Receipt", "file")],
        "title": "{litres} L — {amount} {currency}", "amount": "amount", "viewers": ACCOUNTS,
        "on_complete": ["fleet_fuel"],
        "steps": [S("desk", "Transport desk approval", who=DESK, sla=8), S("pay", "Cashier pays (cash)", "act", CASHIER, when={"field": "receipt", "op": "empty"}, actions=[A("paid", "Paid")])],
    },
    "vehicle_defect": {
        "name": "Vehicle defect / accident", "category": "Transport", "icon": "car", "prefix": "VDF",
        "description": "Something wrong with a vehicle, or an accident. Critical problems take the vehicle off the road immediately.",
        "fields": [F("vehicle", "Vehicle", "vehicle", True), F("title", "What is wrong", "text", True), F("severity", "Severity", "select", True, options=["minor", "major", "critical"]),
                   F("detail", "Details (for accidents: where, when, police report number)", "textarea"), F("photos", "Photos", "file")],
        "title": "{title}", "on_create": ["fleet_defect"],
        "steps": [S("desk", "Transport desk arranges repair", "act", DESK, sla=24, actions=[A("arranged", "Repair arranged"), A("noaction", "No repair needed", "done", "ghost", "required")],
                    fields=[F("workshop", "Workshop", "text"), F("est_cost", "Estimated cost", "money")])],
    },
    "traffic_fine": {
        "name": "Traffic fine", "category": "Transport", "icon": "receipt", "prefix": "FINE",
        "description": "Register a traffic fine; the transport desk decides who pays.",
        "fields": [F("vehicle", "Vehicle", "vehicle", True), F("driver", "Driver at the time", "driver"), *money(), F("offence", "Offence", "text", True), F("when", "When", "datetime"), F("fine", "Fine notice", "file")],
        "title": "{offence} — {amount} {currency}", "amount": "amount",
        "steps": [S("desk", "Transport desk", "act", DESK, actions=[A("company", "Company pays"), A("driver", "Deduct from driver")], fields=[F("decision_note", "Note", "text")]),
                  S("acc", "Accounts", "act", ACCOUNTS, actions=[A("done", "Paid / deduction scheduled")])],
    },
    # ---------------------------------------------------------------- Facilities, IT & general
    "accommodation_issue": {
        "name": "Accommodation / facilities issue", "category": "Facilities", "icon": "building", "prefix": "FAC",
        "description": "Staff housing, camp, office or canteen problems: water, power, AC, plumbing, cleaning, pests.",
        "fields": [F("site", "Site", "select", True, options=SITES), F("place", "Building / room", "text", True), F("issue", "Issue", "select", True, options=["Water", "Power", "AC / fan", "Plumbing", "Cleaning", "Pests", "Furniture", "Security", "Canteen / food", "Other"]),
                   F("detail", "Details", "textarea", True), F("urgency", "Urgency", "select", True, options=["Urgent", "Normal"]), F("photos", "Photos", "file")],
        "title": "{issue} — {place}",
        "steps": [S("fix", "Facilities fixes it", "act", FACIL, sla=24, actions=[A("fixed", "Fixed")], fields=[F("work_done", "What was done", "textarea", True)]),
                  S("ok", "Confirm it's fixed", "confirm", sla=48, actions=[A("ok", "Confirmed")])],
    },
    "it_equipment": {
        "name": "IT equipment or software", "category": "IT", "icon": "laptop", "prefix": "IT",
        "description": "Laptop, phone, SIM, tablet, printer, software licence or system access.",
        "fields": [F("items", "I need", "multiselect", True, options=["Laptop", "Desktop", "Monitor", "Phone", "SIM / data", "Tablet", "Printer access", "Software licence", "ERP access", "Email / Teams", "VPN", "Other"]),
                   F("detail", "Details", "textarea", True), F("for_whom", "For (if not you)", "person"), F("needed_by", "Needed by", "date")],
        "title": "{items}",
        "steps": [S("mgr", "Manager approval", who=MGR, sla=24), S("it", "IT delivers", "act", IT, sla=72, actions=[A("done", "Delivered / set up"), REJECT], fields=[F("asset_tag", "Asset tag", "text")])],
    },
    "document_approval": {
        "name": "Document approval (choose approver)", "category": "General", "icon": "pen-square", "prefix": "DOC",
        "description": "Get any document approved or signed — contract, quotation, policy, letter. You choose who approves.",
        "fields": [F("subject", "Subject", "text", True), F("approver", "Approver", "person", True), F("second_approver", "Second approver (optional)", "person"),
                   F("doc", "Document", "file", True), F("notes", "Notes", "textarea"), F("amount", "Value (if any)", "money"), F("currency", "Currency", "select", options=CUR)],
        "title": "{subject}", "amount": "amount",
        "steps": [S("a1", "Approver", who={"fields": ["approver"]}, sla=48), S("a2", "Second approver", who={"fields": ["second_approver"]}, sla=48, when={"field": "second_approver", "op": "set"})],
    },
    "general_request": {
        "name": "Ask a department", "category": "General", "icon": "message-square", "prefix": "REQ",
        "description": "Anything else, routed to the right team.",
        "fields": [F("team", "Team", "select", True, options=["HR", "Accounts", "Transport", "Purchasing", "IT", "Facilities", "Management"]), F("subject", "Subject", "text", True), F("detail", "Details", "textarea", True), F("files", "Attachments", "file")],
        "title": "{team}: {subject}",
        "steps": [S("hr", "HR", "act", HR, when={"field": "team", "op": "==", "value": "HR"}, actions=[A("done", "Done"), REJECT], fields=[F("answer", "Answer", "textarea", True)]),
                  S("acc", "Accounts", "act", ACCOUNTS, when={"field": "team", "op": "==", "value": "Accounts"}, actions=[A("done", "Done"), REJECT], fields=[F("answer", "Answer", "textarea", True)]),
                  S("desk", "Transport", "act", DESK, when={"field": "team", "op": "==", "value": "Transport"}, actions=[A("done", "Done"), REJECT], fields=[F("answer", "Answer", "textarea", True)]),
                  S("pur", "Purchasing", "act", PURCH, when={"field": "team", "op": "==", "value": "Purchasing"}, actions=[A("done", "Done"), REJECT], fields=[F("answer", "Answer", "textarea", True)]),
                  S("it", "IT", "act", IT, when={"field": "team", "op": "==", "value": "IT"}, actions=[A("done", "Done"), REJECT], fields=[F("answer", "Answer", "textarea", True)]),
                  S("fac", "Facilities", "act", FACIL, when={"field": "team", "op": "==", "value": "Facilities"}, actions=[A("done", "Done"), REJECT], fields=[F("answer", "Answer", "textarea", True)]),
                  S("top", "Management", "act", TOP, when={"field": "team", "op": "==", "value": "Management"}, actions=[A("done", "Done"), REJECT], fields=[F("answer", "Answer", "textarea", True)])],
    },
}


def seed(db):
    from .workflows import WfDefinition, check_spec
    have = {k for (k,) in db.execute(select(WfDefinition.key))}
    for key, spec in DEFS.items():
        if key in have:
            continue
        check_spec(spec)
        db.add(WfDefinition(key=key, spec=spec, enabled=True, builtin=True, updated_by="system"))
    db.commit()
