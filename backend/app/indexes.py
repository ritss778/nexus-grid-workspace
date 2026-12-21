"""Extra indexes the ORM models don't declare: fuzzy (trigram) search and reverse lookups. Idempotent; run at start-up.

The tables are small today (hundreds of rows), so these mainly keep search and permission checks instant as they grow."""
import logging

from sqlalchemy import text

log = logging.getLogger("nexus.indexes")

SQL = [
    "CREATE EXTENSION IF NOT EXISTS pg_trgm",
    # people search (Ctrl K, Directory, task assignment, permissions "who")
    "CREATE INDEX IF NOT EXISTS ix_users_name_trgm2 ON users USING gin (display_name gin_trgm_ops)",
    "CREATE INDEX IF NOT EXISTS ix_users_username_trgm2 ON users USING gin (username gin_trgm_ops)",
    "CREATE INDEX IF NOT EXISTS ix_users_email_trgm2 ON users USING gin (email gin_trgm_ops)",
    "CREATE INDEX IF NOT EXISTS ix_groups_name_trgm2 ON groups USING gin (name gin_trgm_ops)",
    # permission evaluation: members of a group, rules of one console/page
    "CREATE INDEX IF NOT EXISTS ix_user_groups_group ON user_groups (group_id)",
    "CREATE INDEX IF NOT EXISTS ix_permission_rules_area ON permission_rules (area, subject_kind)",
    # audit log filters (Sessions & audit, rule history)
    "CREATE INDEX IF NOT EXISTS ix_audit_actor_at ON audit (actor, at DESC)",
    "CREATE INDEX IF NOT EXISTS ix_audit_action_at ON audit (action, at DESC)",
    # news and stock search
    "CREATE INDEX IF NOT EXISTS ix_announcements_title_trgm2 ON announcements USING gin (title gin_trgm_ops)",
    "CREATE INDEX IF NOT EXISTS ix_stock_items_name_trgm2 ON stock_items USING gin (name gin_trgm_ops)",
    # device location history: newest fix per device
    "CREATE INDEX IF NOT EXISTS ix_device_points_dev_t_desc ON device_points (device_id, t DESC)",
]


def ensure(engine) -> None:
    with engine.connect() as c:
        for q in SQL:
            try:
                c.execute(text(q)); c.commit()
            except Exception as ex:   # a missing table on a fresh install must not stop the app
                c.rollback(); log.warning("index skipped: %s (%s)", q[:70], str(ex).splitlines()[0][:120])
