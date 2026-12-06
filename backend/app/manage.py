"""NEXUS-GRID WORKSPACE — administration commands for the installer and for support.

  python -m app.manage init                                   create / upgrade the database tables
  python -m app.manage create-admin USER "Full Name" EMAIL     built-in superadmin; password read from stdin
  python -m app.manage set-password USER                       new password for a built-in account (stdin)
  python -m app.manage check                                   database reachable? prints counts

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import sys

from sqlalchemy import select, text

from .auth import hash_password
from .db import Base, engine, session_scope
from .models import User


def init():
    Base.metadata.create_all(engine)
    with engine.begin() as c:   # columns added after the first release (upgrades of existing installations)
        for table, col, typ in (("sessions", "unlock_blob", "BYTEA"), ("sessions", "unlock_at", "TIMESTAMPTZ"), ("sessions", "unlock_t0", "TIMESTAMPTZ"),
                                ("users", "local", "BOOLEAN DEFAULT FALSE"), ("users", "password_hash", "VARCHAR(256) DEFAULT ''"),
                                ("users", "local_role", "VARCHAR(32) DEFAULT ''"), ("users", "local_superadmin", "BOOLEAN DEFAULT FALSE")):
            c.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col} {typ}")
    print("database ready")


def _password():
    pw = sys.stdin.readline().rstrip("\n")
    if len(pw) < 10:
        sys.exit("The password must be at least 10 characters.")
    return pw


def create_admin(username, name, email):
    username = username.strip().lower()
    if not username.replace(".", "").replace("-", "").replace("_", "").isalnum():
        sys.exit("User name: letters, digits, dot, dash and underscore only.")
    pw = _password()
    with session_scope() as db:
        u = db.scalar(select(User).where(User.username == username))
        if u and not u.local:
            sys.exit(f"{username} already exists (from the directory or single sign-on); choose another user name.")
        u = u or User(username=username)
        u.display_name, u.first_name, u.email = name, name.split(" ")[0], email
        u.local, u.local_role, u.local_superadmin, u.enabled, u.in_ad = True, "admin", True, True, False
        u.password_hash = hash_password(pw)
        db.add(u)
    print(f"administrator {username} ready")


def set_password(username):
    pw = _password()
    with session_scope() as db:
        u = db.scalar(select(User).where(User.username == username.lower(), User.local.is_(True)))
        if not u:
            sys.exit(f"No built-in account called {username}.")
        u.password_hash = hash_password(pw)
    print("password changed")


def check():
    with engine.connect() as c:
        n = c.execute(text("SELECT count(*) FROM users")).scalar()
    print(f"database ok: {n} people")


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["init"]:
        init()
    elif a[:1] == ["create-admin"] and len(a) == 4:
        create_admin(*a[1:])
    elif a[:1] == ["set-password"] and len(a) == 2:
        set_password(a[1])
    elif a[:1] == ["check"]:
        check()
    else:
        sys.exit(__doc__)
