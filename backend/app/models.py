"""Database schema. One database for every user, session, rule and layout — nothing is kept only in memory or in a browser."""
from datetime import datetime, timezone

from sqlalchemy import (JSON, Boolean, Date, Float, LargeBinary, Column, DateTime, ForeignKey, Integer, String, Table, Text, UniqueConstraint, Index)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base
from .crypt import EncBytes


def now():
    return datetime.now(timezone.utc)


user_groups = Table(
    "user_groups", Base.metadata,
    Column("user_id", ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Column("group_id", ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
)


class Department(Base):
    """A department as the company sees it: one SG-Dept-* AD group (kept in step with the OUs by ga-dept-groups)."""
    __tablename__ = "departments"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(64), unique=True)          # e.g. "hr", "internal-audit"
    name: Mapped[str] = mapped_column(String(128))
    ad_group: Mapped[str] = mapped_column(String(128), default="")
    sort: Mapped[int] = mapped_column(Integer, default=100)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), unique=True, index=True)   # sAMAccountName, lower case
    display_name: Mapped[str] = mapped_column(String(256), default="")
    first_name: Mapped[str] = mapped_column(String(128), default="")
    email: Mapped[str] = mapped_column(String(256), default="")
    title: Mapped[str] = mapped_column(String(256), default="")
    dn: Mapped[str] = mapped_column(Text, default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    division: Mapped[str] = mapped_column(String(64), default="")       # a division key from settings.json, "" = organisation-wide
    department_id: Mapped[int | None] = mapped_column(ForeignKey("departments.id", ondelete="SET NULL"), nullable=True)
    ou_path: Mapped[str] = mapped_column(String(512), default="")        # e.g. "Staff / Sales / HR"
    in_ad: Mapped[bool] = mapped_column(Boolean, default=True)
    synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_login: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # built-in accounts (no directory needed): password hash (scrypt), role and superadmin flag stored here
    local: Mapped[bool] = mapped_column(Boolean, default=False)
    password_hash: Mapped[str] = mapped_column(String(256), default="")
    local_role: Mapped[str] = mapped_column(String(32), default="")
    local_superadmin: Mapped[bool] = mapped_column(Boolean, default=False)
    department = relationship("Department", lazy="joined")
    groups = relationship("Group", secondary=user_groups, lazy="selectin")


class Group(Base):
    __tablename__ = "groups"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(256), unique=True, index=True)
    dn: Mapped[str] = mapped_column(Text, default="")
    description: Mapped[str] = mapped_column(Text, default="")


class Session(Base):
    __tablename__ = "sessions"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)        # sha256 of the cookie value
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    csrf: Mapped[str] = mapped_column(String(64))
    created: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    ip: Mapped[str] = mapped_column(String(64), default="")
    user_agent: Mapped[str] = mapped_column(String(512), default="")
    method: Mapped[str] = mapped_column(String(32), default="sso")
    admin_unlocked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    unlock_blob: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    unlock_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    unlock_t0: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    user = relationship("User", lazy="joined")


class PermissionRule(Base):
    """subject_kind: user | group | department | division | role. level: none | read | modify | full."""
    __tablename__ = "permission_rules"
    __table_args__ = (UniqueConstraint("subject_kind", "subject", "area"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    subject_kind: Mapped[str] = mapped_column(String(16))
    subject: Mapped[str] = mapped_column(String(256))                     # stored lower case
    area: Mapped[str] = mapped_column(String(128))
    level: Mapped[str] = mapped_column(String(16))
    note: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Card(Base):
    """One dashboard card (link + optional live numbers). Imported from the old Homepage configs, editable here."""
    __tablename__ = "cards"
    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    name: Mapped[str] = mapped_column(String(256))
    icon: Mapped[str] = mapped_column(String(256), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    href: Mapped[str] = mapped_column(Text, default="")
    widget: Mapped[dict] = mapped_column(JSON, default=dict)
    area: Mapped[str] = mapped_column(String(128), default="")            # permission area that must be >= read to see it


class Layout(Base):
    """What a person sees: tabs (each with groups of cards), Home panels, sidebar, theme.
    scope_kind: default | role | division | department | group | user. The most specific one wins, field by field."""
    __tablename__ = "layouts"
    __table_args__ = (UniqueConstraint("scope_kind", "scope"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    scope_kind: Mapped[str] = mapped_column(String(16))
    scope: Mapped[str] = mapped_column(String(256), default="")
    name: Mapped[str] = mapped_column(String(256), default="")
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    updated_by: Mapped[str] = mapped_column(String(128), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class UserPrefs(Base):
    """Personal look (theme, colour, wallpaper, hidden/reordered Home panels). Stored on the server so it follows the person."""
    __tablename__ = "user_prefs"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class Setting(Base):
    __tablename__ = "settings"
    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    value: Mapped[dict] = mapped_column(JSON, default=dict)


class Audit(Base):
    __tablename__ = "audit"
    __table_args__ = (Index("ix_audit_at", "at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    actor: Mapped[str] = mapped_column(String(128), default="")
    action: Mapped[str] = mapped_column(String(128))
    target: Mapped[str] = mapped_column(String(512), default="")
    detail: Mapped[dict] = mapped_column(JSON, default=dict)
    ip: Mapped[str] = mapped_column(String(64), default="")


class Notice(Base):
    """A personal notification for one person (their phone bill, an asset confirmation to fill in, a form to review)."""
    __tablename__ = "notices"
    __table_args__ = (Index("ix_notices_user", "username", "at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    kind: Mapped[str] = mapped_column(String(32), default="info")          # bill | assets | review | info
    title: Mapped[str] = mapped_column(String(256))
    body: Mapped[str] = mapped_column(Text, default="")
    link: Mapped[str] = mapped_column(String(512), default="")
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    data: Mapped[dict] = mapped_column(JSON, default=dict)


class BillLine(Base):
    """One SIM / mobile line the company pays for."""
    __tablename__ = "bill_lines"
    id: Mapped[int] = mapped_column(primary_key=True)
    number: Mapped[str] = mapped_column(String(32), unique=True)
    operator: Mapped[str] = mapped_column(String(16), default="e&")         # e& | du
    label: Mapped[str] = mapped_column(String(128), default="")             # name as on the bill sheet
    username: Mapped[str] = mapped_column(String(128), default="")          # who it is assigned to (gets the notifications)
    plan: Mapped[str] = mapped_column(String(128), default="")
    price: Mapped[float] = mapped_column(default=0.0)                        # monthly plan price, excluding 5% VAT
    data_pack: Mapped[str] = mapped_column(String(64), default="")
    local_mins: Mapped[str] = mapped_column(String(64), default="")
    intl_mins: Mapped[str] = mapped_column(String(64), default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    sort: Mapped[int] = mapped_column(Integer, default=100)


class BillMonth(Base):
    __tablename__ = "bill_months"
    month: Mapped[str] = mapped_column(String(7), primary_key=True)         # 2026-06
    status: Mapped[str] = mapped_column(String(16), default="draft")        # draft | published
    notes: Mapped[str] = mapped_column(Text, default="")
    files: Mapped[dict] = mapped_column(JSON, default=dict)                 # {operator: {name, size, at, by}}
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    published_by: Mapped[str] = mapped_column(String(128), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class BillFile(Base):
    __tablename__ = "bill_files"
    id: Mapped[int] = mapped_column(primary_key=True)
    month: Mapped[str] = mapped_column(String(7), index=True)
    operator: Mapped[str] = mapped_column(String(16), default="")
    name: Mapped[str] = mapped_column(String(256))
    content: Mapped[bytes] = mapped_column(EncBytes)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    by: Mapped[str] = mapped_column(String(128), default="")


class BillEntry(Base):
    __tablename__ = "bill_entries"
    __table_args__ = (UniqueConstraint("month", "line_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    month: Mapped[str] = mapped_column(String(7), index=True)
    line_id: Mapped[int] = mapped_column(ForeignKey("bill_lines.id", ondelete="CASCADE"))
    amount: Mapped[float | None] = mapped_column(nullable=True)              # billed this month, including 5% VAT
    usage: Mapped[str] = mapped_column(String(256), default="")              # what the extra was (international call, roaming…)
    remark: Mapped[str] = mapped_column(String(256), default="")
    snapshot: Mapped[dict] = mapped_column(JSON, default=dict)               # plan / price / person at the time


class AssetRequest(Base):
    """An asset confirmation form sent to one person."""
    __tablename__ = "asset_requests"
    id: Mapped[int] = mapped_column(primary_key=True)
    batch: Mapped[str] = mapped_column(String(64), index=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(256), default="")
    message: Mapped[str] = mapped_column(Text, default="")
    due: Mapped[str] = mapped_column(String(10), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    created_by: Mapped[str] = mapped_column(String(128), default="")
    status: Mapped[str] = mapped_column(String(16), default="sent")          # sent | submitted | reviewed | cancelled
    expected: Mapped[dict] = mapped_column(JSON, default=dict)               # {snipe_id, items:[...]} from Snipe-IT when sent
    response: Mapped[dict] = mapped_column(JSON, default=dict)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewed_by: Mapped[str] = mapped_column(String(128), default="")
    review: Mapped[dict] = mapped_column(JSON, default=dict)


class ProfileItemRequest(Base):
    """Employee-submitted addition or modification of equipment, SIM, software, etc. on their profile, awaiting IT approval."""
    __tablename__ = "profile_item_requests"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(256), default="")
    submitted_by: Mapped[str] = mapped_column(String(128), default="")
    action: Mapped[str] = mapped_column(String(16), default="add")            # add | modify | remove
    category: Mapped[str] = mapped_column(String(32), default="equipment")    # equipment | sim | software | phone | tablet | other
    item_id: Mapped[str] = mapped_column(String(128), default="")
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)  # pending | approved | rejected
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewed_by: Mapped[str] = mapped_column(String(128), default="")
    review_note: Mapped[str] = mapped_column(Text, default="")


class Birthday(Base):
    """A person's birthday (day and month; the year only if they want their age shown)."""
    __tablename__ = "birthdays"
    username: Mapped[str] = mapped_column(String(128), primary_key=True)
    month: Mapped[int] = mapped_column(Integer)
    day: Mapped[int] = mapped_column(Integer)
    year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    show_age: Mapped[bool] = mapped_column(Boolean, default=False)
    hidden: Mapped[bool] = mapped_column(Boolean, default=False)          # the person asked not to be celebrated
    source: Mapped[str] = mapped_column(String(32), default="manual")      # manual | self | onboarding
    updated_by: Mapped[str] = mapped_column(String(128), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class Wish(Base):
    __tablename__ = "birthday_wishes"
    __table_args__ = (Index("ix_wish_to", "to_user", "year"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    to_user: Mapped[str] = mapped_column(String(128))
    from_user: Mapped[str] = mapped_column(String(128))
    from_name: Mapped[str] = mapped_column(String(256), default="")
    year: Mapped[int] = mapped_column(Integer)
    message: Mapped[str] = mapped_column(Text, default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class BookResource(Base):
    """Something people book: a meeting room, a projector, a pool car."""
    __tablename__ = "book_resources"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    kind: Mapped[str] = mapped_column(String(32), default="room")          # room | equipment | vehicle
    site: Mapped[str] = mapped_column(String(64), default="Main office")
    capacity: Mapped[int] = mapped_column(Integer, default=0)
    features: Mapped[str] = mapped_column(String(256), default="")          # "TV, whiteboard, video call"
    color: Mapped[str] = mapped_column(String(16), default="#0a84ff")
    needs_approval: Mapped[bool] = mapped_column(Boolean, default=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class Booking(Base):
    __tablename__ = "bookings"
    __table_args__ = (Index("ix_bookings_res_time", "resource_id", "start"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    resource_id: Mapped[int] = mapped_column(ForeignKey("book_resources.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(200))
    username: Mapped[str] = mapped_column(String(128))
    name: Mapped[str] = mapped_column(String(256), default="")
    start: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    end: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    attendees: Mapped[list] = mapped_column(JSON, default=list)             # usernames to notify
    note: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(16), default="booked")       # booked | pending | cancelled
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class LeaveRequest(Base):
    """Leave planner: a request by a person, decided by HR / the department managers / the superadmins."""
    __tablename__ = "leave_requests"
    __table_args__ = (Index("ix_leave_user_start", "username", "start"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(256), default="")
    kind: Mapped[str] = mapped_column(String(16), default="annual")          # annual | sick | unpaid | other
    start: Mapped[datetime] = mapped_column(Date)
    end: Mapped[datetime] = mapped_column(Date)
    days: Mapped[float] = mapped_column(Float, default=1)                    # working days (Mon-Fri), half days allowed
    half: Mapped[bool] = mapped_column(Boolean, default=False)
    note: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(16), default="pending")       # pending | approved | rejected | cancelled
    decided_by: Mapped[str] = mapped_column(String(128), default="")
    decided_note: Mapped[str] = mapped_column(Text, default="")
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Visitor(Base):
    """Visitor log: reception checks visitors in and out; the host gets a notice."""
    __tablename__ = "visitors"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    company: Mapped[str] = mapped_column(String(200), default="")
    phone: Mapped[str] = mapped_column(String(64), default="")
    purpose: Mapped[str] = mapped_column(String(200), default="")
    host_username: Mapped[str] = mapped_column(String(128), default="", index=True)
    host_name: Mapped[str] = mapped_column(String(256), default="")
    badge: Mapped[str] = mapped_column(String(32), default="")
    site: Mapped[str] = mapped_column(String(64), default="Main office")
    note: Mapped[str] = mapped_column(Text, default="")
    expected: Mapped[bool] = mapped_column(Boolean, default=False)           # pre-registered by the host, not yet arrived
    arrived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    left_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Note(Base):
    """Personal sticky notes (the Notes page). Each person sees only their own."""
    __tablename__ = "notes"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    title: Mapped[str] = mapped_column(String(200), default="")
    body: Mapped[str] = mapped_column(Text, default="")
    color: Mapped[str] = mapped_column(String(16), default="")
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Announcement(Base):
    """Company announcements (Announcements page): posted by people with the 'announce' feature, read by everyone."""
    __tablename__ = "announcements"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text, default="")
    level: Mapped[str] = mapped_column(String(16), default="info")        # info | important | urgent
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_name: Mapped[str] = mapped_column(String(256), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class AnnouncementRead(Base):
    __tablename__ = "announcement_reads"
    __table_args__ = (UniqueConstraint("ann_id", "username", name="uq_ann_read"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    ann_id: Mapped[int] = mapped_column(Integer, index=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class LinkItem(Base):
    """Company links board: the handful of websites everyone needs, grouped by category."""
    __tablename__ = "company_links"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(120))
    url: Mapped[str] = mapped_column(String(600))
    category: Mapped[str] = mapped_column(String(80), default="General")
    note: Mapped[str] = mapped_column(String(240), default="")
    emoji: Mapped[str] = mapped_column(String(8), default="")
    sort: Mapped[int] = mapped_column(Integer, default=100)
    created_by: Mapped[str] = mapped_column(String(128), default="")


class OffboardCase(Base):
    """A person leaving (the Leaving page): HR opens it, schedules the last day, and on that day (or at once) the access is switched off everywhere."""
    __tablename__ = "offboard_cases"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(256), default="")
    division: Mapped[str] = mapped_column(String(32), default="")
    department: Mapped[str] = mapped_column(String(128), default="")
    title: Mapped[str] = mapped_column(String(128), default="")
    email: Mapped[str] = mapped_column(String(256), default="")
    manager: Mapped[str] = mapped_column(String(128), default="")          # username who gets the hand-over task
    reason: Mapped[str] = mapped_column(String(32), default="resignation")
    last_day: Mapped[datetime | None] = mapped_column(Date, nullable=True)
    disable_now: Mapped[bool] = mapped_column(Boolean, default=False)       # terminations: switch everything off immediately
    notes: Mapped[str] = mapped_column(Text, default="")
    checklist: Mapped[list] = mapped_column(JSON, default=list)             # [{"t": "...", "done": bool}]
    status: Mapped[str] = mapped_column(String(16), default="draft", index=True)   # draft | scheduled | running | done | issues | failed | cancelled
    requested_by: Mapped[str] = mapped_column(String(128), default="")
    job_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class LifecycleJob(Base):
    """Work for ga-lifecycle-runner (root): leaver / joiner / mover / audit. The runner claims queued jobs over localhost."""
    __tablename__ = "lifecycle_jobs"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), index=True)               # leaver | joiner | mover | audit
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(256), default="")
    source: Mapped[str] = mapped_column(String(16), default="auto")         # auto (seen in AD) | hr | manual
    case_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    dry_run: Mapped[bool] = mapped_column(Boolean, default=False)
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(16), default="queued", index=True)  # queued | running | done | issues | failed
    steps: Mapped[list] = mapped_column(JSON, default=list)
    extra: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Poll(Base):
    """Quick polls: anyone with the 'announce' feature creates one, everybody votes once; results are anonymous."""
    __tablename__ = "polls"
    id: Mapped[int] = mapped_column(primary_key=True)
    question: Mapped[str] = mapped_column(String(300))
    options: Mapped[list] = mapped_column(JSON, default=list)               # ["Yes", "No", ...]
    multi: Mapped[bool] = mapped_column(Boolean, default=False)
    closes_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    closed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_name: Mapped[str] = mapped_column(String(256), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class PollVote(Base):
    __tablename__ = "poll_votes"
    __table_args__ = (UniqueConstraint("poll_id", "username", "opt", name="uq_poll_vote"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    poll_id: Mapped[int] = mapped_column(Integer, index=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    opt: Mapped[int] = mapped_column(Integer)


class Kudos(Base):
    """Shout-outs: one colleague thanks another (the recipient gets a notice; the board is visible to everyone)."""
    __tablename__ = "kudos"
    id: Mapped[int] = mapped_column(primary_key=True)
    from_user: Mapped[str] = mapped_column(String(128), index=True)
    from_name: Mapped[str] = mapped_column(String(256), default="")
    to_user: Mapped[str] = mapped_column(String(128), index=True)
    to_name: Mapped[str] = mapped_column(String(256), default="")
    badge: Mapped[str] = mapped_column(String(24), default="thanks")
    message: Mapped[str] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class CalEvent(Base):
    """Company calendar: public holidays per country, company events and deadlines. Posted by people with the 'announce' feature."""
    __tablename__ = "cal_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    day: Mapped[datetime] = mapped_column(Date, index=True)
    end_day: Mapped[datetime | None] = mapped_column(Date, nullable=True)
    kind: Mapped[str] = mapped_column(String(16), default="event")           # holiday | event | deadline
    site: Mapped[str] = mapped_column(String(32), default="All")             # "All" or one of the locations in settings.json structure.locations
    note: Mapped[str] = mapped_column(String(400), default="")
    seeded: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[str] = mapped_column(String(128), default="")


class ProfilePhoto(Base):
    """A person's picture: uploaded in the dashboard (wins) or imported from AD's thumbnailPhoto."""
    __tablename__ = "profile_photos"
    username: Mapped[str] = mapped_column(String(128), primary_key=True)
    data: Mapped[bytes] = mapped_column(LargeBinary)
    mime: Mapped[str] = mapped_column(String(32), default="image/jpeg")
    sha: Mapped[str] = mapped_column(String(40), default="")
    source: Mapped[str] = mapped_column(String(8), default="upload")          # upload | ad
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Policy(Base):
    """Company policies and procedures; people confirm they have read the current version."""
    __tablename__ = "policies"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    category: Mapped[str] = mapped_column(String(64), default="General")
    summary: Mapped[str] = mapped_column(String(400), default="")
    body: Mapped[str] = mapped_column(Text, default="")
    url: Mapped[str] = mapped_column(String(600), default="")               # optional link to the full document (wiki, Paperless, OneDrive)
    version: Mapped[int] = mapped_column(Integer, default=1)
    requires_ack: Mapped[bool] = mapped_column(Boolean, default=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[str] = mapped_column(String(128), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class PolicyAck(Base):
    __tablename__ = "policy_acks"
    __table_args__ = (UniqueConstraint("policy_id", "username", "version", name="uq_policy_ack"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    policy_id: Mapped[int] = mapped_column(Integer, index=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    version: Mapped[int] = mapped_column(Integer)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Suggestion(Base):
    """Suggestion box: anyone may write to management, optionally without their name."""
    __tablename__ = "suggestions"
    id: Mapped[int] = mapped_column(primary_key=True)
    text: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(32), default="idea")      # idea | problem | praise | other
    username: Mapped[str] = mapped_column(String(128), default="")        # empty when anonymous
    name: Mapped[str] = mapped_column(String(256), default="")
    status: Mapped[str] = mapped_column(String(16), default="new")        # new | seen | planned | done | declined
    reply: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class DevicePoint(Base):
    """One location fix from a NEXUS-GRID launcher phone (Traccar-style history). Forwarded to Traccar for routes, stops and trips (fwd)."""
    __tablename__ = "device_points"
    __table_args__ = (Index("ix_device_points_dev_t", "device_id", "t"), Index("ix_device_points_fwd", "fwd"))
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_id: Mapped[str] = mapped_column(String(120))
    t: Mapped[int] = mapped_column(Integer)                       # fix time, epoch seconds
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    acc: Mapped[float | None] = mapped_column(Float, nullable=True)   # metres
    spd: Mapped[float | None] = mapped_column(Float, nullable=True)   # km/h
    brg: Mapped[float | None] = mapped_column(Float, nullable=True)   # degrees
    alt: Mapped[float | None] = mapped_column(Float, nullable=True)   # metres
    batt: Mapped[int | None] = mapped_column(Integer, nullable=True)
    chg: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    prov: Mapped[str] = mapped_column(String(12), default="")
    mock: Mapped[bool] = mapped_column(Boolean, default=False)
    fwd: Mapped[bool] = mapped_column(Boolean, default=False)


class Geofence(Base):
    """A circle on the map; NEXUS-GRID phones entering or leaving it raise an alert (dashboard notice + phone push)."""
    __tablename__ = "geofences"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(120))
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    radius_m: Mapped[int] = mapped_column(Integer, default=200)
    devices: Mapped[list] = mapped_column(JSON, default=list)        # device ids; empty = every NEXUS-GRID device
    notify: Mapped[list] = mapped_column(JSON, default=list)         # usernames that get the alert
    on_enter: Mapped[bool] = mapped_column(Boolean, default=True)
    on_exit: Mapped[bool] = mapped_column(Boolean, default=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class GeoEvent(Base):
    __tablename__ = "geo_events"
    __table_args__ = (Index("ix_geo_events_t", "t"), Index("ix_geo_events_dev", "device_id", "t"))
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_id: Mapped[str] = mapped_column(String(120))
    fence_id: Mapped[int] = mapped_column(Integer)
    fence_name: Mapped[str] = mapped_column(String(120), default="")
    kind: Mapped[str] = mapped_column(String(8))                      # enter | exit
    t: Mapped[int] = mapped_column(Integer)
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)


class GeoState(Base):
    """Whether a device is inside a fence right now (so only changes raise alerts)."""
    __tablename__ = "geo_state"
    device_id: Mapped[str] = mapped_column(String(120), primary_key=True)
    fence_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    inside: Mapped[bool] = mapped_column(Boolean, default=False)
    since: Mapped[int] = mapped_column(Integer, default=0)


class EnrolCode(Base):
    """A QR code that turns a factory-reset phone into a managed NEXUS-GRID device (device owner) with no typing."""
    __tablename__ = "enrol_codes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    token: Mapped[str] = mapped_column(String(64), default="")       # kept so the QR can be shown again; revoke = delete
    name: Mapped[str] = mapped_column(String(120))
    profile: Mapped[dict] = mapped_column(JSON, default=dict)
    uses: Mapped[int] = mapped_column(Integer, default=0)
    max_uses: Mapped[int] = mapped_column(Integer, default=0)        # 0 = no limit
    expires: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
