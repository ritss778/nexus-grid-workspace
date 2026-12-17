"""Indexes for frequent filters (0.10.4). Idempotent; a failing one is skipped so start-up never stops."""
import logging

STATEMENTS = [
    'CREATE INDEX IF NOT EXISTS ix_announcements_expires_pinned ON announcements (expires_at, pinned, created_at)',
    'CREATE INDEX IF NOT EXISTS ix_asset_requests_status_created ON asset_requests (status, created_at)',
    'CREATE INDEX IF NOT EXISTS ix_att_corrections_at ON att_corrections (at)',
    'CREATE INDEX IF NOT EXISTS ix_bill_entries_line_id ON bill_entries (line_id)',
    'CREATE INDEX IF NOT EXISTS ix_bill_lines_active ON bill_lines (active)',
    'CREATE INDEX IF NOT EXISTS ix_bill_lines_username ON bill_lines (username)',
    'CREATE INDEX IF NOT EXISTS ix_bookings_status_window ON bookings (status, start, "end")',
    'CREATE INDEX IF NOT EXISTS ix_bookings_username ON bookings (username)',
    'CREATE INDEX IF NOT EXISTS ix_fleet_defects_status_at ON fleet_defects (status, at)',
    'CREATE INDEX IF NOT EXISTS ix_fleet_fuel_at ON fleet_fuel (at)',
    'CREATE INDEX IF NOT EXISTS ix_leave_status_dates ON leave_requests (status, start, "end")',
    'CREATE INDEX IF NOT EXISTS ix_meeting_actions_created_by ON meeting_actions (created_by)',
    'CREATE INDEX IF NOT EXISTS ix_meeting_actions_status_due ON meeting_actions (status, due)',
    'CREATE INDEX IF NOT EXISTS ix_notices_kind_read ON notices (kind, read_at)',
    'CREATE INDEX IF NOT EXISTS ix_notices_user_read ON notices (username, read_at)',
    'CREATE INDEX IF NOT EXISTS ix_offboard_cases_last_day ON offboard_cases (last_day)',
    'CREATE INDEX IF NOT EXISTS ix_profile_item_req_sub_status ON profile_item_requests (submitted_by, status)',
    'CREATE INDEX IF NOT EXISTS ix_sessions_last_seen ON sessions (last_seen)',
    'CREATE INDEX IF NOT EXISTS ix_stock_moves_kind_at ON stock_moves (kind, at)',
    'CREATE INDEX IF NOT EXISTS ix_stock_moves_person ON stock_moves (lower(person))',
    'CREATE INDEX IF NOT EXISTS ix_suggestions_status ON suggestions (status)',
    'CREATE INDEX IF NOT EXISTS ix_suggestions_username ON suggestions (username)',
    'CREATE INDEX IF NOT EXISTS ix_training_records_renewed_status ON training_records (renewed, status, due)',
    'CREATE INDEX IF NOT EXISTS ix_users_display_name ON users (display_name)',
    'CREATE INDEX IF NOT EXISTS ix_users_enabled_dept ON users (enabled, department_id)',
    'CREATE INDEX IF NOT EXISTS ix_visitors_created_at ON visitors (created_at)',
    'CREATE INDEX IF NOT EXISTS ix_visitors_expected_left ON visitors (expected, left_at)',
    'CREATE INDEX IF NOT EXISTS ix_wf_delegates_to_user ON wf_delegates (lower(to_user), until)',
    'CREATE INDEX IF NOT EXISTS ix_wf_events_actor ON wf_events (actor)',
]


def ensure(engine):
    for st in STATEMENTS:
        try:
            with engine.begin() as c:
                c.exec_driver_sql(st)
        except Exception as e:   # table from an optional module not present yet
            logging.getLogger(__name__).info("index skipped: %s (%s)", st[27:80], str(e).splitlines()[0][:120])
