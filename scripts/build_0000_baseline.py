#!/usr/bin/env python3
"""One-shot transform: baseline.sql → supabase/migrations/0000_baseline.sql"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DUMP = ROOT / "baseline.sql"
OUT = ROOT / "supabase" / "migrations" / "0000_baseline.sql"

HEADER = """-- ============================================================================
-- SlipDesk — Baseline schema (0000)
-- ----------------------------------------------------------------------------
-- Captured from production on 2026-12-09. These objects were previously
-- created ad-hoc via the Supabase SQL editor and were never captured in a
-- migration. 0001..0026 ALTER/ADD to these objects but do not create them.
--
-- This baseline is the minimal set required for `supabase db reset --local`
-- to build a working DB from migrations alone. It is NOT a general backup —
-- it must exactly match production for the objects it contains, and nothing
-- else.
--
-- If this file needs to change, add a new numbered migration — do not edit
-- this file. Editing this file after it has been applied to a production
-- project causes silent divergence between fresh environments and prod.
--
-- The auth.users triggers (handle_new_user, remove_invitee_signup_company)
-- are created here because pg_dump --schema public does not capture triggers
-- on the auth schema. Names may differ from production; logic is identical.
-- ============================================================================

"""

TABLE_ORDER = [
    "companies",
    "profiles",
    "employees",
    "departments",
    "branches",
    "pay_runs",
    "pay_run_lines",
    "payments",
    "billing_events",
    "faqs",
    "employee_salary_history",
    "company_members",
    "audit_log",
    "notifications",
    "compliance_snapshots",
    "employee_otps",
    "employee_change_requests",
    "employee_credentials",
    "employee_auth_events",
    "employee_otp_events",
    "notification_preferences",
    "notification_logs",
    "secure_tokens",
    "leave_requests",
    "leave_approval_events",
    "leave_balances",
    "leave_balance_ledger",
    "leave_policies",
    "attendance_records",
    "overtime_records",
    "weekly_overtime_records",
    "attendance_reminder_log",
    "attendance_scheduler_runs",
    "company_attendance_config",
    "payroll_validation_logs",
    "api_keys",
    "payslip_generations",
]

FUNC_ORDER = [
    "set_updated_at",
    "company_is_demo",
    "is_employee_portal_user",
    "is_company_staff",
    "my_company_id",
    "my_employee_id",
    "employees_branch_same_company",
    "handle_new_user",
    "remove_invitee_signup_company",
    "refresh_pay_run_totals",
    "lock_expired_subscriptions",
]

AUTH_TRIGGERS = """
-- ----------------------------------------------------------------------------
-- Auth.users triggers (not captured by pg_dump --schema public)
-- ----------------------------------------------------------------------------
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

drop trigger if exists on_auth_user_signup_cleanup on auth.users;
create trigger on_auth_user_signup_cleanup
  after insert on auth.users
  for each row execute function public.remove_invitee_signup_company();
"""


def split_statements(text: str) -> list[str]:
    """Split SQL dump into statements terminated by ';' outside quotes/dollar-quotes."""
    stmts: list[str] = []
    buf: list[str] = []
    i = 0
    n = len(text)
    in_dollar = False
    dollar_tag = ""
    in_single = False

    while i < n:
        ch = text[i]

        if in_dollar:
            if text.startswith(dollar_tag, i):
                buf.append(dollar_tag)
                i += len(dollar_tag)
                in_dollar = False
                dollar_tag = ""
                continue
            buf.append(ch)
            i += 1
            continue

        if in_single:
            buf.append(ch)
            if ch == "'":
                # SQL escaped quote: ''
                if i + 1 < n and text[i + 1] == "'":
                    buf.append("'")
                    i += 2
                    continue
                in_single = False
            i += 1
            continue

        if ch == "$":
            m = re.match(r"\$([A-Za-z_]*)\$", text[i:])
            if m:
                in_dollar = True
                dollar_tag = m.group(0)
                buf.append(dollar_tag)
                i += len(dollar_tag)
                continue

        if ch == "'":
            in_single = True
            buf.append(ch)
            i += 1
            continue

        if ch == ";":
            buf.append(";")
            stmt = "".join(buf).strip()
            if stmt and stmt != ";":
                stmts.append(stmt)
            buf = []
            i += 1
            continue

        buf.append(ch)
        i += 1

    tail = "".join(buf).strip()
    if tail:
        stmts.append(tail if tail.endswith(";") else tail + ";")
    return stmts


def normalize_ws(s: str) -> str:
    return re.sub(r"\n{3,}", "\n\n", s.strip()) + "\n"


def should_skip(stmt: str) -> bool:
    s = stmt.lstrip()
    upper = s.upper()
    if upper.startswith("SET "):
        return True
    if upper.startswith("SELECT "):
        return True
    if re.match(r'CREATE\s+SCHEMA\b', s, re.I):
        return True
    if re.match(r'ALTER\s+SCHEMA\b', s, re.I):
        return True
    if re.match(r'COMMENT\s+ON\s+SCHEMA\b', s, re.I):
        return True
    if re.search(r'\bOWNER\s+TO\b', s, re.I):
        return True
    if re.match(r'GRANT\b', s, re.I) or re.match(r'REVOKE\b', s, re.I):
        return True
    if re.match(r'ALTER\s+DEFAULT\s+PRIVILEGES\b', s, re.I):
        return True
    return False


def classify(stmt: str) -> tuple[str, str | None]:
    """Return (kind, name_or_none)."""
    s = stmt.lstrip()

    m = re.match(
        r'CREATE\s+TYPE\s+"public"\."([^"]+)"',
        s,
        re.I,
    )
    if m:
        return ("type", m.group(1))

    m = re.match(
        r'CREATE\s+OR\s+REPLACE\s+FUNCTION\s+"public"\."([^"]+)"',
        s,
        re.I,
    )
    if m:
        return ("function", m.group(1))

    m = re.match(
        r'CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"public"\."([^"]+)"',
        s,
        re.I,
    )
    if m:
        return ("table", m.group(1))

    m = re.match(
        r'COMMENT\s+ON\s+(?:TABLE|COLUMN)\s+"public"\."([^"]+)"',
        s,
        re.I,
    )
    if m:
        return ("comment", m.group(1))

    # PK / UNIQUE / CHECK via ALTER TABLE ONLY ... ADD CONSTRAINT (not FK)
    m = re.match(
        r'ALTER\s+TABLE\s+ONLY\s+"public"\."([^"]+)"\s+ADD\s+CONSTRAINT',
        s,
        re.I,
    )
    if m:
        if re.search(r'\bFOREIGN\s+KEY\b', s, re.I):
            return ("fk", m.group(1))
        return ("constraint", m.group(1))

    m = re.match(
        r'ALTER\s+TABLE\s+"public"\."([^"]+)"\s+ADD\s+CONSTRAINT',
        s,
        re.I,
    )
    if m:
        if re.search(r'\bFOREIGN\s+KEY\b', s, re.I):
            return ("fk", m.group(1))
        return ("constraint", m.group(1))

    m = re.match(
        r'CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([^"\s]+)"?\s+ON\s+"public"\."([^"]+)"',
        s,
        re.I,
    )
    if m:
        return ("index", m.group(2))

    m = re.match(
        r'CREATE\s+OR\s+REPLACE\s+TRIGGER\s+"([^"]+)"',
        s,
        re.I,
    )
    if m:
        tm = re.search(r'\bON\s+"public"\."([^"]+)"', s, re.I)
        return ("trigger", tm.group(1) if tm else m.group(1))

    m = re.match(
        r'ALTER\s+TABLE\s+"public"\."([^"]+)"\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY',
        s,
        re.I,
    )
    if m:
        return ("rls", m.group(1))

    m = re.match(
        r'CREATE\s+POLICY\s+"([^"]+)"\s+ON\s+"public"\."([^"]+)"',
        s,
        re.I,
    )
    if m:
        return ("policy", m.group(2))

    return ("other", None)


def wrap_type(stmt: str, name: str) -> str:
    # Strip trailing semicolon for embedding
    body = stmt.rstrip().rstrip(";")
    return (
        f"-- enum: {name}\n"
        f"DO $$\n"
        f"BEGIN\n"
        f"  {body};\n"
        f"EXCEPTION\n"
        f"  WHEN duplicate_object THEN NULL;\n"
        f"END $$;\n"
    )


def emit_block(title: str, stmts: list[str]) -> str:
    if not stmts:
        return ""
    parts = [f"\n-- ----------------------------------------------------------------------------\n-- {title}\n-- ----------------------------------------------------------------------------\n"]
    for st in stmts:
        parts.append(st.rstrip() + "\n\n")
    return "".join(parts)


def main() -> None:
    text = DUMP.read_text()
    raw = split_statements(text)

    types: dict[str, str] = {}
    functions: dict[str, str] = {}
    tables: dict[str, str] = {}
    comments: dict[str, list[str]] = {}
    constraints: dict[str, list[str]] = {}
    indexes: dict[str, list[str]] = {}
    fks: list[str] = []
    triggers: list[str] = []
    rls: list[str] = []
    policies: list[str] = []
    other: list[str] = []

    for stmt in raw:
        if should_skip(stmt):
            continue
        kind, name = classify(stmt)
        if kind == "type" and name:
            types[name] = stmt
        elif kind == "function" and name:
            functions[name] = stmt
        elif kind == "table" and name:
            tables[name] = stmt
        elif kind == "comment" and name:
            comments.setdefault(name, []).append(stmt)
        elif kind == "constraint" and name:
            constraints.setdefault(name, []).append(stmt)
        elif kind == "index" and name:
            indexes.setdefault(name, []).append(stmt)
        elif kind == "fk":
            fks.append(stmt)
        elif kind == "trigger":
            triggers.append(stmt)
        elif kind == "rls":
            rls.append(stmt)
        elif kind == "policy":
            policies.append(stmt)
        else:
            other.append(stmt)

    missing_tables = [t for t in TABLE_ORDER if t not in tables]
    extra_tables = sorted(set(tables) - set(TABLE_ORDER))
    if missing_tables or extra_tables:
        raise SystemExit(
            f"Table order mismatch.\nmissing={missing_tables}\nextra={extra_tables}"
        )

    missing_funcs = [f for f in FUNC_ORDER if f not in functions]
    extra_funcs = sorted(set(functions) - set(FUNC_ORDER))
    if missing_funcs or extra_funcs:
        raise SystemExit(
            f"Function order mismatch.\nmissing={missing_funcs}\nextra={extra_funcs}"
        )

    out: list[str] = [HEADER]

    out.append(
        "-- ----------------------------------------------------------------------------\n"
        "-- (a) Extensions\n"
        "-- ----------------------------------------------------------------------------\n"
        'create extension if not exists "uuid-ossp" with schema extensions;\n'
        "-- gen_random_uuid() is built-in in PG13+, no extension needed\n\n"
    )

    out.append(
        "-- ----------------------------------------------------------------------------\n"
        "-- (b) Types (ENUMs)\n"
        "-- ----------------------------------------------------------------------------\n"
    )
    for tname in ["emp_currency", "employment_type", "pay_basis", "pay_run_status"]:
        out.append(wrap_type(types[tname], tname))
        out.append("\n")

    out.append(
        "-- ----------------------------------------------------------------------------\n"
        "-- (c) Functions\n"
        "-- Bodies reference tables created in (d). pg_dump disables body checks so\n"
        "-- functions can be created before tables; we do the same here.\n"
        "-- ----------------------------------------------------------------------------\n"
        "SET check_function_bodies = false;\n\n"
    )
    for fname in FUNC_ORDER:
        out.append(functions[fname].rstrip() + "\n\n")
    out.append("SET check_function_bodies = true;\n\n")

    out.append(
        "-- ----------------------------------------------------------------------------\n"
        "-- (d) Tables + PKs + unique constraints + indexes + comments\n"
        "-- ----------------------------------------------------------------------------\n"
    )
    for tname in TABLE_ORDER:
        out.append(tables[tname].rstrip() + "\n\n")
        for c in comments.get(tname, []):
            out.append(c.rstrip() + "\n\n")
        for c in constraints.get(tname, []):
            out.append(c.rstrip() + "\n\n")
        for ix in indexes.get(tname, []):
            out.append(ix.rstrip() + "\n\n")

    # Any leftover comments/constraints/indexes for tables not in order (shouldn't happen)
    for tname in sorted(set(comments) | set(constraints) | set(indexes)):
        if tname in TABLE_ORDER:
            continue
        for c in comments.get(tname, []):
            out.append(c.rstrip() + "\n\n")
        for c in constraints.get(tname, []):
            out.append(c.rstrip() + "\n\n")
        for ix in indexes.get(tname, []):
            out.append(ix.rstrip() + "\n\n")

    out.append(
        "-- ----------------------------------------------------------------------------\n"
        "-- (e) Foreign keys\n"
        "-- ----------------------------------------------------------------------------\n"
    )
    for fk in fks:
        out.append(fk.rstrip() + "\n\n")

    out.append(
        "-- ----------------------------------------------------------------------------\n"
        "-- (f) Triggers on public tables\n"
        "-- ----------------------------------------------------------------------------\n"
    )
    for tr in triggers:
        out.append(tr.rstrip() + "\n\n")

    out.append(AUTH_TRIGGERS.strip() + "\n\n")

    out.append(
        "-- ----------------------------------------------------------------------------\n"
        "-- (h) RLS enable\n"
        "-- ----------------------------------------------------------------------------\n"
    )
    for st in rls:
        out.append(st.rstrip() + "\n\n")

    out.append(
        "-- ----------------------------------------------------------------------------\n"
        "-- (i) RLS policies\n"
        "-- ----------------------------------------------------------------------------\n"
    )
    for st in policies:
        out.append(st.rstrip() + "\n\n")

    if other:
        out.append(
            "-- ----------------------------------------------------------------------------\n"
            "-- Unclassified (review)\n"
            "-- ----------------------------------------------------------------------------\n"
        )
        for st in other:
            out.append(st.rstrip() + "\n\n")

    OUT.write_text(normalize_ws("".join(out)))
    print(f"Wrote {OUT}")
    print(f"  tables={len(tables)} functions={len(functions)} types={len(types)}")
    print(f"  fks={len(fks)} triggers={len(triggers)} rls={len(rls)} policies={len(policies)}")
    print(f"  other={len(other)}")


if __name__ == "__main__":
    main()
