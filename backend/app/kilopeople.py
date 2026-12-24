"""KILO knows the staff: who somebody is, how to reach them at work, which company equipment they hold, who drives which company car.

The answer is put together here, by fixed rules; the AI model has no part in it and never sees private data. Two rules:
  * WHO: only people of the reader's own division and the head office (divs.scope). Somebody of another division is "not known" here.
  * WHAT: only the WORK fields in _card(). Company numbers come from the phone system and from the SIM cards the company pays for.
    The mobile number kept in AD or HR may be a private one, so it is not used and not given. Passport, ID, visa, salary, bank, home address,
    birthday, health, leave and the like are never read by this module, for nobody, so they cannot be given either."""
import difflib
import re

from sqlalchemy import func, select

from nexus_settings import S

from . import assets, authz, divs, fleet, teams
from .models import BillLine, Notice, User, now

NOT_STAFF = re.compile(r"^(qa-|svc|krbtgt|guest|administrator)", re.I)
WORDS = re.compile(r"[a-zà-ÿ][a-zà-ÿ'.-]*", re.I)

PRIVATE = re.compile(r"\b(passports?|emirates id|national id|id card number|visa (?:number|status|expiry)|salary|salaries|wages?|payslips?|pay slips?|how much (?:does|do|is) .{0,40}(?:earn|paid|make)|bank|iban|account number|"
                     r"(?:home|house|personal|private|residential) (?:address|phone|number|mobile|e-?mail|contact)|(?:lives?|living)\b|address|date of birth|dob|birth ?day|born|how old|age|religion|married|wife|husband|children|"
                     r"blood group|medical|health|sick|leave balance|attendance|warning letters?|performance|reviews?|password|emergency contact)\b", re.I)
CONTACT = re.compile(r"\b(phone|mobile|cell|telephone|contact|numbers?|extension|ext|sim|e-?mail|reach|call|dial)\b", re.I)
ASSETS = re.compile(r"\b(assets?|equipment|laptops?|computers?|pc|tablets?|devices?|monitors?|holds?|company property)\b", re.I)
CAR = re.compile(r"\b(drives?|driving|drivers?|chauffeurs?|cars?|vehicles?|trucks?|bus(?:es)?|vans?|pick-?ups?)\b", re.I)
ASK = re.compile(r"^(?:kilo[,:]?\s+|hey\s+|hi\s+|please\s+|can you\s+|could you\s+|do you know\s+)*(?:tell me\s+)?(?:who(?:'s| is| are)|who|tell me about|about|find|show me|look ?up|what(?:'s| is| are)?|which|where is|how (?:can|do) i|give me|details? (?:of|for|about)|contact|call|number|phone|email|extension)\b", re.I)
SAY_NO = "I can't share that. Passport, salary, bank, home address, personal numbers and other private details are confidential, whoever asks. For something official, please go to HR. I can tell you a colleague's designation, department, company number and company equipment."
STOP = set("""a about all an and any are as assets asset assigned at bus by call called can car cars cell chauffeur company computer computers contact could department designation detail details device devices dial did do does drive driver drivers
drives driving email employee equipment ext extension find for from get give has have he her him his hold holds how i in info information is it job kilo know laptop laptops look me mobile mr mrs ms my name named number numbers of office on or our
own owned owns pc person phone please position reach role she show sim staff tablet tablets tell telephone that the their them there they this title to truck uses use used using van vehicle vehicles was what whats when where which who whom whos whose will
with work working works you your e-mail mail colleague sir madam now currently today hi hey hello thanks work-phone monitor monitors property up give details mail s""".split())


def _norm(s):
    return re.sub(r"[^a-zà-ÿ ]", " ", (s or "").lower().replace("'s ", " ").replace("’s ", " ")).split()


def staff(db, p) -> list[User]:
    """The people this reader may ask about."""
    skip = set(S.data.get("test_ous") or [])                    # top OUs with trial accounts only
    s = divs.scope(p)
    q = select(User).where(User.enabled.is_(True), User.in_ad.is_(True))
    if s is not None:
        q = q.where(func.lower(User.division).in_(sorted(s | {""})))
    return [u for u in db.scalars(q.order_by(User.display_name)).unique() if u.display_name and not authz.SERVICE_ACCOUNT.search(u.username) and not NOT_STAFF.match(u.username)
            and (u.ou_path or "").split(" / ")[0] not in skip]


def match(people, text) -> tuple[list[User], list[str]]:
    """(the people the words name, the words that are left). All the name words must fit; small spelling mistakes are forgiven."""
    words = [w for w in _norm(text) if w not in STOP and len(w) > 1]
    if not words:
        return [], []
    best, hits = 0, []
    for u in people:
        names = set(_norm(u.display_name)) | {u.username.lower()}
        n = sum(1.0 if w in names else 0.8 if len(w) > 4 and difflib.get_close_matches(w, names, 1, 0.84) else 0 for w in words)
        if n > best:
            best, hits = n, [u]
        elif n == best and n:
            hits.append(u)
    return (hits, words) if best >= len(words) * 0.8 else ([], words)


def named(people, text) -> list[User]:
    """People whose full name (two words or more) is written in the text."""
    low = " " + " ".join(_norm(text)) + " "
    return [u for u in people if len(_norm(u.display_name)) > 1 and f" {' '.join(_norm(u.display_name))} " in low]


# ------------------------------------------------------------------ what may be told
def _card(db, u: User) -> dict:
    from . import hr
    from .phone import PhoneLine
    boss = hr.lm_map(db).get(u.username.lower(), "")
    b = db.scalar(select(User).where(User.username == boss)) if boss else None
    return {"name": u.display_name, "title": u.title or "", "department": u.department.name if u.department else "", "division": (teams.division_title(u.division) or u.division) if u.division else "Head office", "email": u.email or "",
            "manager": b.display_name if b and (b.division or "") in ("", u.division or "") else "",
            "ext": db.scalar(select(PhoneLine.ext).where(PhoneLine.username == u.username.lower())) or "",
            "mobile": list(db.scalars(select(BillLine.number).where(func.lower(BillLine.username) == u.username.lower(), BillLine.active.is_(True)).execution_options(all_divisions=True)))}


def _assets(u: User) -> list[str] | None:
    from . import assets_io
    try:
        su = assets_io.snipe_user(u)
        if not su:
            return []
        return [f"{a['name'] or a['model']}" + (f" · {a['model']}" if a.get("model") and a["model"] != a["name"] else "") + (f" · {a['category']}" if a.get("category") else "") + (f" · tag {a['tag']}" if a.get("tag") else "")
                for a in assets._rows("hardware") if a["assigned_type"] == "user" and a["assigned_id"] == su["id"]]
    except Exception:                                              # noqa: BLE001  the asset register is away
        return None


def _cars(db, p, u: User | None = None) -> list[tuple]:
    """(vehicle, driver's username, on a trip now) for the vehicles of the reader's divisions."""
    s = divs.scope(p)
    vs = {v.id: v for v in db.scalars(select(fleet.Vehicle).where(fleet.Vehicle.status != "retired").order_by(fleet.Vehicle.plate)) if s is None or (v.division or "").lower() in s | {""}}
    out = [(v, v.default_driver.lower(), False) for v in vs.values() if v.default_driver]
    out += [(vs[t.vehicle_id], t.driver.lower(), True) for t in db.scalars(select(fleet.Trip).where(fleet.Trip.status == "started")) if t.vehicle_id in vs and t.driver]
    return [x for x in out if u is None or x[1] == u.username.lower()]


def _car(v):
    return f"{v.name or v.kind} ({v.plate})"


def about(db, p, u: User, q: str) -> str:
    c = _card(db, u)
    out = [f"**{c['name']}**"]
    wants_assets, wants_car, wants_contact = bool(ASSETS.search(q)), bool(CAR.search(q)), bool(CONTACT.search(q))
    if not (wants_assets or wants_car or wants_contact):
        out += [f"- Designation: {c['title'] or 'not filled in yet'}", f"- Department: {c['department'] or 'not filled in yet'}", f"- Division: {c['division']}"]
        if c["manager"]:
            out.append(f"- Reports to: {c['manager']}")
    elif c["title"] or c["department"]:
        out[0] += " · " + ", ".join(x for x in (c["title"], c["department"]) if x)
    if wants_contact or not (wants_assets or wants_car):
        out.append("- Company mobile / SIM: " + (", ".join(c["mobile"]) if c["mobile"] else "none registered"))
        out.append("- Office extension: " + (c["ext"] or "none"))
        if c["email"]:
            out.append(f"- Work e-mail: {c['email']}")
    if wants_assets:
        a = _assets(u)
        out.append("The asset register isn't answering right now." if a is None else "Company equipment:" if a else "No company equipment is registered to them.")
        out += [f"- {x}" for x in (a or [])[:15]]
        if a and len(a) > 15:
            out.append(f"- and {len(a) - 15} more")
    cars = _cars(db, p, u)
    if wants_car or cars:
        out += [f"- {'Driving now' if trip else 'Drives'}: {_car(v)}" for v, _, trip in cars] or ["No company vehicle is registered to them."]
    return "\n".join(out)


def _drivers(db, p, people, words) -> str:
    by = {u.username.lower(): u.display_name for u in people}
    rows = [(v, by.get(d), t) for v, d, t in _cars(db, p) if d in by]
    if words:
        hit = [r for r in rows if any(w in f"{r[0].plate} {r[0].name} {r[0].kind}".lower() for w in words)]
        if not hit:
            return f"I found no vehicle “{' '.join(words)}” with a driver in the fleet register."
        rows = hit
    if not rows:
        ds = [d.name or by.get(d.username, d.username) for d in db.scalars(select(fleet.Driver).where(fleet.Driver.active.is_(True)))]
        return ("The fleet register has no vehicle with a driver yet, so I can't say who drives which car." + (f"\nRegistered drivers: {', '.join(ds[:20])}." if ds else "") + "\nThe transport desk adds vehicles on [[/fleet]].")
    return "Who drives what:\n" + "\n".join(f"- {_car(v)}: {n}{' (on a trip now)' if t else ''}" for v, n, t in rows[:25])


def _team(people, q) -> str | None:
    """'Who is the HR manager?', 'who works in accounts?': by designation and department."""
    m = re.search(r"\bwho(?:'s| is| are)?\s+(?:the |our |a |an )?(.+?)\??$", q.strip(), re.I)
    if not m:
        return None
    t = re.sub(r"\b(people|person|guys?|staff|everyone|working|works?|in|of|for|the|our|department|team|at|company|dept)\b", " ", m[1].lower())
    ws = [w for w in re.findall(r"[a-zà-ÿ&]{2,}", t)]
    if not ws or len(ws) > 4:
        return None
    alt = {"hr": ("hr", "human"), "it": ("it",), "accountant": ("account",), "accounts": ("account",), "finance": ("finance",), "driver": ("driver",), "drivers": ("driver",)}

    def fits(u):
        hay = re.findall(r"[a-zà-ÿ&]+", f"{u.title or ''} {u.department.name if u.department else ''}".lower())
        return all(any(h == a or (len(a) > 3 and h.startswith(a)) for h in hay for a in alt.get(w, (w,))) for w in ws)
    hit = [u for u in people if fits(u)]
    if not hit:
        return None
    return f"I found {len(hit)}:\n" + "\n".join(f"- **{u.display_name}** · {', '.join(x for x in (u.title, u.department.name if u.department else '') if x)}" for u in hit[:15]) + (f"\n- and {len(hit) - 15} more" if len(hit) > 15 else "")


NEWS = re.compile(r"\b(?:my|any|new|unread|read|show|what(?:'s| are)?)\b.{0,30}\b(?:notifications?|notices?|alerts?|missed calls?)\b|\bdid (?:any(?:one|body)|somebody) call\b|\bwho called\b|\bwhat did i miss\b", re.I)


def news(db, p) -> str:
    """The person's own unread notices, and the open estate alerts for those who may see the bell."""
    rows = db.scalars(select(Notice).where(Notice.username == p.username.lower(), Notice.read_at.is_(None)).order_by(Notice.at.desc()).limit(8)).all()

    def ago(t):
        m = int((now() - t).total_seconds() / 60)
        return "just now" if m < 2 else f"{m} min ago" if m < 90 else f"{m // 60} h ago" if m < 2880 else f"{m // 1440} days ago"
    out = ["Your unread notices:"] + [f"- {n.title}" + (f": {' '.join(n.body.split())[:110]}" if n.body else "") + f" ({ago(n.at)})" for n in rows] if rows else ["You have no unread notices. 🎉"]
    if authz.can(p, "feature:alerts"):
        from . import live
        al = [a for a in live.alerts_data().get("items") or [] if a.get("sev") in ("critical", "warning")]
        if al:
            out += [f"\nOpen system alerts ({len(al)}):"] + [f"- {'🔴' if a['sev'] == 'critical' else '🟠'} {a['title']}" for a in sorted(al, key=lambda a: a["sev"] != "critical")[:6]]
    return "\n".join(out) + "\nEverything is on [[/inbox]]."


# ------------------------------------------------------------------ the entry point for kilo.chat
def answer(db, p, q: str, history: list) -> str | None:
    """The finished answer, or None when this is not a question about staff, equipment, drivers or notifications."""
    q = q.strip()
    if NEWS.search(q) and not re.search(r"\b(how|why|turn|switch|enable|settings?)\b", q, re.I):
        return news(db, p)
    people = staff(db, p)
    full = named(people, q)
    who = full
    asks = bool(ASK.match(q)) or bool(full)
    topic = CONTACT.search(q) or ASSETS.search(q) or CAR.search(q)
    if not who and re.search(r"\b(he|she|his|her|him|their|them|they)\b", q, re.I) and (topic or PRIVATE.search(q)):
        for h in reversed(history or []):                            # "and what is his extension?": the person we just talked about
            got = named(people, str(h.get("content") or "")[:2000]) if isinstance(h, dict) else []
            if got:
                who = got[:1]
                break
    if not who and (asks or topic or PRIVATE.search(q)) and not re.search(r"\b(my|i|me|mine)\b(?!.*\b(call|reach|contact|tell|show|give)\b)", re.sub(r"\b(tell|show|give|can|do|how can|how do) (me|i)\b", "", q), re.I):
        who = match(people, PRIVATE.sub(" ", q))[0]
    if PRIVATE.search(q) and who and not (len(who) == 1 and who[0].username.lower() == p.username.lower()):
        return SAY_NO
    if PRIVATE.search(q) and who:
        return "Your own personal details are on [[/my-hr]]. I don't read them out here."
    if len(who) == 1 and (asks or topic):
        return about(db, p, who[0], q)
    if len(who) > 1 and (asks or topic):
        return f"I know {len(who)} people with that name. Which one do you mean?\n" + "\n".join(f"- **{u.display_name}**" + (f" · {', '.join(x for x in (u.title, u.department.name if u.department else '') if x)}" if u.title or u.department else "") for u in who[:12])
    if re.search(r"\bwho\b.*\b(drives?|driving|driver of)\b|\b(drivers?)\b.*\b(cars?|vehicles?)\b|\bwhich (?:driver|car|vehicle)\b", q, re.I):
        return _drivers(db, p, people, [w for w in re.findall(r"[a-z0-9-]{2,}", q.lower()) if w not in STOP])
    m = re.match(r"^(?:kilo[,:]?\s+)?who (?:has|uses|is using|holds|owns|got)\s+(?:the |asset |tag |laptop |tablet |phone |computer |pc )*(.+?)\??$", q, re.I)
    if m and re.search(r"\d", m[1]):
        from . import kiloact
        r = kiloact.lookup(p, m[1].strip())
        rows = (r.get("card") or {}).get("items") or []
        return "\n".join(f"- {x['name'] or x['model']} · tag {x['tag']}: {x['assigned'] or 'not assigned to anybody'}" for x in rows) if rows else r["say"]
    t = _team(people, q)
    if t:
        return t
    m = re.match(r"^(?:kilo[,:]?\s+|do you know\s+)*who(?:'s| is)\s+([A-Za-zÀ-ÿ'.-]+(?:\s+[A-Za-zÀ-ÿ'.-]+){0,3})\??$", q)
    if m and not re.search(r"\b(the|a|an|our|you|your|kilo|my|on|in|chairman|founder|owner|ceo|he|she|this|that|here|nexus)\b", m[1], re.I):
        return f"I don't know a colleague called {m[1]} in the part of the company you can see. Check the spelling, or ask HR."
    return None


