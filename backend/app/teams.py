"""Teams used by requests & approvals, the registers, HR, training and stores — who HR, Accounts, IT … are.

Each team is an assignee spec ("who"): directory groups, group templates with {division}, job-title keywords, users or
permission areas. Defaults match on job titles only; an organisation sets its own in settings.json:

    "teams": {"HR": {"groups": ["HR staff"], "group_templates": ["HR {division}"], "titles": ["HR"]},
              "Accounts": {"groups": ["Finance"], "titles": ["Accountant", "CFO"]}, ...}

and, optionally, "roles": {"manager_group_prefix": "Managers-"} — groups named <prefix><Division>… mark a division's
managers (used when a person has no line manager on record).
"""
from collections.abc import Mapping
from zoneinfo import ZoneInfo

from nexus_settings import S

DEFAULTS = {
    "HR": {"titles": ["HR", "Human Resources"]},
    "Accounts": {"titles": ["Accounts", "Accountant", "Finance", "CFO"]},
    "Admin": {"titles": ["Admin", "Facilities"]},
    "IT": {"titles": ["IT ", "System Administrator", "Network"]},
    "Management": {"titles": ["CEO", "MD", "Managing Director", "General Manager", "Director"]},
    "Purchasing": {"titles": ["Purchase", "Procurement", "Buyer"]},
    "Stores": {"titles": ["Store", "Warehouse"]},
    "Operations": {"titles": ["Operations", "Plant Manager", "Production"]},
    "Safety": {"titles": ["Safety", "HSE"]},
    "Maintenance": {"titles": ["Maintenance", "Engineer"]},
    "Security": {"titles": ["Security", "Guard"]},
    "Transport": {"areas": ["feature:fleet_admin"]},
}


def team(name: str) -> dict:
    """The assignee spec of a team (settings.json "teams" overrides the default)."""
    over = (S.data.get("teams") or {}).get(name)
    return dict(over) if isinstance(over, dict) and over else dict(DEFAULTS.get(name, {}))


def teams(*names: str) -> dict:
    """Several teams merged into one spec (anyone in any of them)."""
    out = {}
    for n in names:
        for k, v in team(n).items():
            if isinstance(v, list):
                out[k] = sorted(set(out.get(k, [])) | set(v))
            else:
                out[k] = v
    return out


def division_title(key: str) -> str:
    """The division's display name, as used in group templates ({division})."""
    for d in S.structure.get("divisions", []):
        if str(d.get("key", "")).lower() == (key or "").lower():
            return d.get("name") or d.get("label") or d["key"]
    return ""


def manager_prefix() -> str:
    return (S.roles.get("manager_group_prefix") or "").lower()


def is_division_manager(groups: set, div: str) -> bool:
    pre = manager_prefix()
    if not pre or not div:
        return False
    return any(g.startswith(f"{pre}{division_title(div).lower()}") for g in groups)


def is_any_manager(groups: set) -> bool:
    pre = manager_prefix()
    return bool(pre) and any(g.startswith(pre) for g in groups)


def hr_all(groups: set) -> bool:
    """In the organisation-wide HR team (its plain groups)."""
    return bool(groups & {g.lower() for g in team("HR").get("groups") or []})


def hr_divisions(groups: set) -> set:
    """Division keys whose HR group (from HR's group templates) this person is in."""
    out = set()
    for t in team("HR").get("group_templates") or []:
        if "{division}" not in t:
            continue
        for d in S.structure.get("divisions", []):
            if t.replace("{division}", division_title(d["key"])).lower() in groups:
                out.add(d["key"])
    return out


def tz() -> ZoneInfo:
    try:
        return ZoneInfo((S.data.get("org") or {}).get("timezone") or "UTC")
    except Exception:
        return ZoneInfo("UTC")


# ------------------------------------------------------------------ divisions, read live from settings.json structure.divisions
class LiveMap(Mapping):
    """A dictionary that is worked out again on every use, so a change on the settings page applies without a restart."""

    def __init__(self, fn):
        self._fn = fn

    def __getitem__(self, k):
        return self._fn()[k]

    def __iter__(self):
        return iter(self._fn())

    def __len__(self):
        return len(self._fn())


def vpn() -> dict:
    """What a PC needs to join the VPN by itself. settings.json "vpn": {"server": "https://vpn.example.com" (Headscale),
    "office_dns": [addresses of the office DNS servers], "office_networks": ["192.168.1.0/24"]}: on those networks the VPN's routes are off."""
    v = S.data.get("vpn") or {}
    server = str(v.get("server") or "").rstrip("/")
    return {"server": server if server.startswith("https://") else "", "office_dns": [str(x) for x in v.get("office_dns") or []],
            "office_networks": [str(x) for x in v.get("office_networks") or []]}


def divisions() -> list[dict]:
    return [d for d in S.structure.get("divisions", []) if d.get("key")]


def division_keys() -> tuple:
    """"" (head office, the whole organisation) first, then every division."""
    return ("", *(str(d["key"]).lower() for d in divisions()))


def division_opt(option: str) -> dict:
    """division key -> an optional setting of it, for divisions that have it. Options: company_prefix (asset register company names start
    with it), phone_first (first extension), erp {id, name, address, host, probe}, signin_domains, server_names, owner_groups."""
    return {str(d["key"]).lower(): d[option] for d in divisions() if d.get(option)}


def in_it(groups: set) -> bool:
    """In the IT team (settings.json teams.IT.groups)."""
    return bool(groups & {g.lower() for g in team("IT").get("groups") or []})


def in_hr(groups: set) -> bool:
    return hr_all(groups) or bool(hr_divisions(groups))


def owner_of(groups: set) -> set:
    """Division keys this person owns (structure.divisions[].owner_groups)."""
    return {k for k, gs in division_opt("owner_groups").items() if groups & {g.lower() for g in gs}}
