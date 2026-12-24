"""Divisions don't see each other (settings.json structure.divisions; without divisions nothing is split). One guard for every table that says something about a person.

A module registers its table once: guard(Record, who=Record.username). From then on every SELECT on a signed-in request's session only
returns rows about people the reader may see, plus the reader's own rows, so no single query can forget it. auth.current() sets the
reader on the session; background jobs and the runner have no reader and see everything.

  scope(p)    whose records:   None = all (no divisions set up, dashboard admins, group HR, group owners); else the person's own divisions
  people(p)   whose names:     the same plus the company-wide people without a division (head office)"""
from contextlib import contextmanager

from fastapi import HTTPException
from sqlalchemy import and_, event, func, or_, select
from sqlalchemy.orm import Session as DB, with_loader_criteria

from .models import User

_GUARDS = []


def scope(p) -> set | None:
    from . import hr, inventory, teams
    if p.superadmin or p.role == "admin" or (p.role == "viewer" and not p.division) or not teams.divisions():
        return None
    h = hr.hr_scope(p)
    if h is None:
        return None
    return set(inventory.divisions_of(p) or ()) | set(h) | {(p.division or "").lower()}


def people(p) -> set | None:
    s = scope(p)
    if s is None or p.role == "siteadmin":          # IT site admins look up people of every division (their consoles are split)
        return None
    return s | {""}


def sees(p, division, names=False) -> bool:
    s = people(p) if names else scope(p)
    return s is None or (division or "").lower() in s


def pick(p, stmt):
    """Limit a select on User to the names this person may see."""
    s = people(p)
    return stmt if s is None else stmt.where(func.lower(User.division).in_(sorted(s)))


def check_people(db: DB, p, usernames):
    """Refuse to name, assign or invite somebody of another division."""
    s, want = people(p), {str(u).strip().lower() for u in usernames if str(u).strip()}
    if s is None or not want:
        return
    for name, div in db.execute(select(func.lower(User.username), User.division).where(func.lower(User.username).in_(want))):
        if (div or "").lower() not in s and name != p.username.lower():
            raise HTTPException(403, "You can only choose people of your own division.")


# ------------------------------------------------------------------ the guard
def guard(model, who=None, division=None, own=(), company=False, through=None):
    """who: the column with the username the row is about; or division: a column with the division itself.
    own: more columns that make a row the reader's own. company: rows about head-office people are visible to everybody.
    through: (this column, parent id, parent division) for a row that belongs to a guarded parent; without a parent (or with a head-office one)
    the person in `who` decides."""
    _GUARDS.append((model, who, division, tuple(own), company, through))


def enter(db: DB, p):
    db.info["divs"], db.info["divs_me"] = scope(p), p.username.lower()


@contextmanager
def as_person(db: DB, p):
    """Read as this person inside a job that otherwise sees everything (reports, reminders)."""
    old = {k: db.info.get(k) for k in ("divs", "divs_me")}
    enter(db, p)
    try:
        yield
    finally:
        db.info.update(old)


@event.listens_for(DB, "do_orm_execute")
def _split(st):
    s = st.session.info.get("divs")
    if s is None or not st.is_select or st.is_column_load or st.execution_options.get("all_divisions"):
        return
    me, opts, U = st.session.info.get("divs_me", ""), [], User.__table__.c
    for model, who, division, own, company, through in _GUARDS:
        ok = sorted(s | {""}) if company else sorted(s)
        rule = func.lower(division).in_(ok) if division is not None else func.lower(who).in_(select(func.lower(U.username)).where(func.lower(U.division).in_(ok)))
        if through is not None:
            col, pid, pdiv = through
            theirs = select(pid).where(func.lower(pdiv).in_(sorted(s - {""})))
            shared = or_(col.is_(None), col.in_(select(pid).where(func.lower(func.coalesce(pdiv, "")) == "")))
            rule = or_(col.in_(theirs), and_(shared, rule))
        mine = [func.lower(c) == me for c in ((who,) if who is not None else ()) + own]
        opts.append(with_loader_criteria(model, or_(rule, *mine), include_aliases=True))
    st.statement = st.statement.options(*opts)
