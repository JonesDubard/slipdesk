


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE TYPE "public"."emp_currency" AS ENUM (
    'USD',
    'LRD'
);


ALTER TYPE "public"."emp_currency" OWNER TO "postgres";


CREATE TYPE "public"."employment_type" AS ENUM (
    'full_time',
    'part_time',
    'contractor',
    'casual'
);


ALTER TYPE "public"."employment_type" OWNER TO "postgres";


CREATE TYPE "public"."pay_basis" AS ENUM (
    'hourly',
    'salary'
);


ALTER TYPE "public"."pay_basis" OWNER TO "postgres";


CREATE TYPE "public"."pay_run_status" AS ENUM (
    'draft',
    'processing',
    'review',
    'approved',
    'paid',
    'cancelled'
);


ALTER TYPE "public"."pay_run_status" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."company_is_demo"("p_company_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select coalesce((select is_demo from public.companies where id = p_company_id), false);
$$;


ALTER FUNCTION "public"."company_is_demo"("p_company_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."employees_branch_same_company"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if new.branch_id is null then
    return new;
  end if;
  if not exists (
    select 1
    from public.branches b
    where b.id = new.branch_id
      and b.company_id = new.company_id
  ) then
    raise exception 'branch_id % does not belong to company %', new.branch_id, new.company_id
      using errcode = '23514';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."employees_branch_same_company"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
begin
  insert into public.companies (owner_id, name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'company_name', ''),
    coalesce(new.email, '')
  );
  return new;
end;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_company_staff"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    exists (
      select 1 from public.companies c where c.owner_id = auth.uid()
    )
    or exists (
      select 1 from public.company_members m
      where m.user_id = auth.uid()
        and m.status = 'active'
        and m.role <> 'employee'
    )
    or (
      -- Legacy profiles.role admin/owner without company_members row
      exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.role in ('admin', 'owner', 'super_admin', 'company_owner')
      )
      and not public.is_employee_portal_user()
    );
$$;


ALTER FUNCTION "public"."is_company_staff"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_employee_portal_user"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1 from public.employees e
    where e.user_id = auth.uid()
  );
$$;


ALTER FUNCTION "public"."is_employee_portal_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."lock_expired_subscriptions"() RETURNS "void"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  UPDATE companies
  SET
    is_locked     = true,
    locked_reason = 'Subscription expired. Please renew via the Billing page.'
  WHERE
    subscription_status     = 'active'
    AND billing_bypass      = false
    AND subscription_expires_at IS NOT NULL
    AND subscription_expires_at < now()
    AND is_locked = false;
END;
$$;


ALTER FUNCTION "public"."lock_expired_subscriptions"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."my_company_id"() RETURNS "uuid"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  owned_ids uuid[];
  competing_owned_ids uuid[];
  member_ids uuid[];
  allowed_ids uuid[];
  profile_id uuid;
begin
  if auth.uid() is null then
    return null;
  end if;

  select coalesce(array_agg(distinct m.company_id), array[]::uuid[])
    into member_ids
  from public.company_members m
  where m.user_id = auth.uid()
    and m.status = 'active'
    and m.company_id is not null;

  select coalesce(array_agg(owned.id), array[]::uuid[])
    into owned_ids
  from (
    select c.id
    from public.companies c
    where c.owner_id = auth.uid()
    limit 10
  ) owned;

  select p.company_id
    into profile_id
  from public.profiles p
  where p.id = auth.uid();

  if cardinality(owned_ids) >= 10 then
    return null;
  end if;

  select coalesce(array_agg(c.id), array[]::uuid[])
    into competing_owned_ids
  from public.companies c
  where c.id = any(owned_ids)
    and (
      cardinality(member_ids) = 0
      or btrim(coalesce(c.name, '')) <> ''
    );

  select coalesce(array_agg(distinct candidate.id), array[]::uuid[])
    into allowed_ids
  from (
    select unnest(competing_owned_ids) as id
    union
    select unnest(member_ids) as id
  ) candidate
  where candidate.id is not null;

  if cardinality(allowed_ids) = 1 then
    return allowed_ids[1];
  end if;

  if cardinality(allowed_ids) > 1 then
    if profile_id is not null and profile_id = any(allowed_ids) then
      return profile_id;
    end if;
    return null;
  end if;

  return profile_id;
end;
$$;


ALTER FUNCTION "public"."my_company_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."my_employee_id"() RETURNS "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select id from public.employees where user_id = auth.uid() limit 1;
$$;


ALTER FUNCTION "public"."my_employee_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."refresh_pay_run_totals"("p_pay_run_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
begin
  update public.pay_runs pr
  set
    total_gross         = agg.total_gross,
    total_net           = agg.total_net,
    total_ee_nasscorp   = agg.total_ee_nasscorp,
    total_er_nasscorp   = agg.total_er_nasscorp,
    total_paye          = agg.total_paye,
    total_employer_cost = agg.total_employer_cost,
    employee_count      = agg.employee_count,
    updated_at          = now()
  from (
    select
      sum(gross_pay)     as total_gross,
      sum(net_pay)       as total_net,
      sum(ee_nasscorp)   as total_ee_nasscorp,
      sum(er_nasscorp)   as total_er_nasscorp,
      sum(paye_base)     as total_paye,
      sum(employer_cost) as total_employer_cost,
      count(*)           as employee_count
    from public.pay_run_lines
    where pay_run_id = p_pay_run_id
  ) agg
  where pr.id = p_pay_run_id;
end; $$;


ALTER FUNCTION "public"."refresh_pay_run_totals"("p_pay_run_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."remove_invitee_signup_company"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  company_ids uuid[];
  company_id_nullable text;
begin
  if new.email is null or btrim(new.email) = '' then
    return new;
  end if;

  if not exists (
    select 1
    from public.company_members m
    where lower(btrim(m.invited_email)) = lower(btrim(new.email))
      and m.status = 'pending'
      and m.invite_expires_at is not null
      and m.invite_expires_at > now()
  ) then
    return new;
  end if;

  select coalesce(array_agg(c.id), array[]::uuid[])
    into company_ids
  from public.companies c
  where c.owner_id = new.id;

  if cardinality(company_ids) = 0 then
    return new;
  end if;

  select c.is_nullable
    into company_id_nullable
  from information_schema.columns c
  where c.table_schema = 'public'
    and c.table_name = 'profiles'
    and c.column_name = 'company_id';

  if company_id_nullable is distinct from 'YES' then
    raise warning 'remove_invitee_signup_company left the signup company because profiles.company_id is not nullable';
    return new;
  end if;

  begin
    update public.profiles
      set company_id = null
    where id = new.id
      and company_id = any(company_ids);

    delete from public.companies
    where id = any(company_ids);
  exception
    when foreign_key_violation or not_null_violation then
      raise warning 'remove_invitee_signup_company could not remove signup company %', sqlerrm;
  end;

  return new;
end;
$$;


ALTER FUNCTION "public"."remove_invitee_signup_company"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "public"."set_updated_at"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."api_keys" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" DEFAULT 'Default'::"text" NOT NULL,
    "key_prefix" "text" NOT NULL,
    "key_hash" "text" NOT NULL,
    "last_used_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."api_keys" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."attendance_records" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "work_date" "date" NOT NULL,
    "clock_in_at" timestamp with time zone,
    "clock_out_at" timestamp with time zone,
    "hours_worked" numeric(6,2) DEFAULT 0 NOT NULL,
    "source" "text" DEFAULT 'manual'::"text" NOT NULL,
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "notes" "text",
    "corrected_by" "uuid",
    "pay_period_label" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "attendance_records_source_check" CHECK (("source" = ANY (ARRAY['clock'::"text", 'manual'::"text", 'correction'::"text"]))),
    CONSTRAINT "attendance_records_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'complete'::"text", 'corrected'::"text", 'missing_clock_out'::"text"])))
);


ALTER TABLE "public"."attendance_records" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."attendance_reminder_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "attendance_id" "uuid",
    "work_date" "date" NOT NULL,
    "reminder_key" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."attendance_reminder_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."attendance_scheduler_runs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "ran_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "local_date" "date" NOT NULL,
    "local_hour" integer NOT NULL,
    "flagged_count" integer DEFAULT 0 NOT NULL,
    "skipped_leave" integer DEFAULT 0 NOT NULL,
    "meta" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);


ALTER TABLE "public"."attendance_scheduler_runs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."audit_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "actor_id" "uuid",
    "actor_email" "text",
    "action" "text" NOT NULL,
    "entity_type" "text",
    "entity_id" "text",
    "old_value" "jsonb",
    "new_value" "jsonb",
    "ip_address" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."audit_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."billing_events" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "period_label" "text" NOT NULL,
    "employee_count" integer DEFAULT 0 NOT NULL,
    "amount_usd" numeric(10,4) DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "flw_reference" "text",
    "flw_tx_id" "text",
    "payment_method" "text",
    "paid_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "billing_events_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'success'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."billing_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."branches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "code" "text",
    "is_hq" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."branches" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."companies" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "owner_id" "uuid" NOT NULL,
    "name" "text" DEFAULT ''::"text" NOT NULL,
    "tin" "text" DEFAULT ''::"text" NOT NULL,
    "nasscorp_reg_no" "text" DEFAULT ''::"text" NOT NULL,
    "address" "text" DEFAULT ''::"text" NOT NULL,
    "phone" "text" DEFAULT ''::"text" NOT NULL,
    "email" "text" DEFAULT ''::"text" NOT NULL,
    "logo_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "billing_bypass" boolean DEFAULT false,
    "subscription_status" "text" DEFAULT 'trial'::"text",
    "trial_expires_at" timestamp with time zone DEFAULT ("now"() + '30 days'::interval),
    "pricing_model" "text" DEFAULT 'tiered_flat'::"text",
    "mtn_momo_phone" "text",
    "admin_email" "text",
    "subscription_tier" "text" DEFAULT 'basic'::"text" NOT NULL,
    "is_locked" boolean DEFAULT false NOT NULL,
    "locked_reason" "text",
    "subscription_expires_at" timestamp with time zone,
    "brand_primary_color" "text" DEFAULT '#002147'::"text" NOT NULL,
    "brand_secondary_color" "text" DEFAULT '#50C878'::"text" NOT NULL,
    "email_footer" "text" DEFAULT ''::"text" NOT NULL,
    "payslip_footer" "text" DEFAULT ''::"text" NOT NULL,
    "is_demo" boolean DEFAULT false NOT NULL,
    CONSTRAINT "companies_subscription_tier_check" CHECK (("subscription_tier" = ANY (ARRAY['basic'::"text", 'standard'::"text", 'premium'::"text"])))
);


ALTER TABLE "public"."companies" OWNER TO "postgres";


COMMENT ON COLUMN "public"."companies"."is_demo" IS 'When true, this company is the shared Interactive Demo tenant (read-only).';



CREATE TABLE IF NOT EXISTS "public"."company_attendance_config" (
    "company_id" "uuid" NOT NULL,
    "timezone" "text" DEFAULT 'Africa/Monrovia'::"text" NOT NULL,
    "daily_ot_enabled" boolean DEFAULT true NOT NULL,
    "weekly_ot_enabled" boolean DEFAULT false NOT NULL,
    "daily_hours_threshold" numeric(6,2) DEFAULT 8 NOT NULL,
    "weekly_hours_threshold" numeric(6,2) DEFAULT 48 NOT NULL,
    "ot_multiplier" numeric(4,2) DEFAULT 1.5 NOT NULL,
    "max_shift_hours" numeric(6,2) DEFAULT 12 NOT NULL,
    "grace_period_minutes" integer DEFAULT 15 NOT NULL,
    "missing_clockout_cutoff_hour" integer DEFAULT 2 NOT NULL,
    "scheduler_enabled" boolean DEFAULT true NOT NULL,
    "scheduler_hour_local" integer DEFAULT 2 NOT NULL,
    "leave_approval_timeout_days" integer DEFAULT 7 NOT NULL,
    "low_balance_notify" boolean DEFAULT true NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "company_attendance_config_scheduler_hour_local_check" CHECK ((("scheduler_hour_local" >= 0) AND ("scheduler_hour_local" <= 23)))
);


ALTER TABLE "public"."company_attendance_config" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."company_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "role" "text" DEFAULT 'payroll_officer'::"text" NOT NULL,
    "invited_email" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "invited_name" "text",
    "invite_token_hash" "text",
    "invite_expires_at" timestamp with time zone,
    "accepted_at" timestamp with time zone,
    "invited_by" "uuid",
    CONSTRAINT "company_members_role_check" CHECK (("role" = ANY (ARRAY['super_admin'::"text", 'company_owner'::"text", 'payroll_officer'::"text", 'finance_manager'::"text", 'hr_manager'::"text", 'auditor'::"text", 'executive'::"text", 'employee'::"text"]))),
    CONSTRAINT "company_members_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'active'::"text"])))
);


ALTER TABLE "public"."company_members" OWNER TO "postgres";


COMMENT ON COLUMN "public"."company_members"."invite_token_hash" IS 'SHA-256 hex of the invitation token. The raw token is emailed once and is not stored.';



COMMENT ON COLUMN "public"."company_members"."invite_expires_at" IS 'When a pending invitation stops being acceptable.';



CREATE TABLE IF NOT EXISTS "public"."compliance_snapshots" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "period_label" "text" NOT NULL,
    "score" integer DEFAULT 0 NOT NULL,
    "critical_count" integer DEFAULT 0 NOT NULL,
    "warning_count" integer DEFAULT 0 NOT NULL,
    "payroll_ready" boolean DEFAULT false NOT NULL,
    "lra_ready" boolean DEFAULT false NOT NULL,
    "nasscorp_ready" boolean DEFAULT false NOT NULL,
    "details" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."compliance_snapshots" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."departments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."departments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_auth_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "employee_id" "uuid",
    "company_id" "uuid",
    "event_type" "text" NOT NULL,
    "actor_id" "uuid",
    "meta" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "employee_auth_events_event_type_check" CHECK (("event_type" = ANY (ARRAY['login_ok'::"text", 'login_fail'::"text", 'login_lockout'::"text", 'password_changed'::"text", 'password_assigned'::"text", 'password_reset'::"text", 'portal_disabled'::"text"])))
);


ALTER TABLE "public"."employee_auth_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_change_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "requested_by" "uuid",
    "field_type" "text" NOT NULL,
    "old_value" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "new_value" "jsonb" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "reviewed_by" "uuid",
    "reviewed_at" timestamp with time zone,
    "rejection_reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "employee_change_requests_field_type_check" CHECK (("field_type" = ANY (ARRAY['address'::"text", 'bank_details'::"text", 'phone'::"text"]))),
    CONSTRAINT "employee_change_requests_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'rejected'::"text"])))
);


ALTER TABLE "public"."employee_change_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_credentials" (
    "employee_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "password_hash" "text" NOT NULL,
    "must_change_password" boolean DEFAULT true NOT NULL,
    "failed_attempts" integer DEFAULT 0 NOT NULL,
    "locked_until" timestamp with time zone,
    "last_login_at" timestamp with time zone,
    "password_changed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."employee_credentials" OWNER TO "postgres";


COMMENT ON TABLE "public"."employee_credentials" IS 'Portal password/PIN hashes (scrypt). Plaintext never stored.';



COMMENT ON COLUMN "public"."employee_credentials"."must_change_password" IS 'True after HR assign/reset until employee sets their own password';



CREATE TABLE IF NOT EXISTS "public"."employee_otp_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "phone_e164" "text" NOT NULL,
    "employee_id" "uuid",
    "company_id" "uuid",
    "event_type" "text" NOT NULL,
    "meta" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "employee_otp_events_event_type_check" CHECK (("event_type" = ANY (ARRAY['request'::"text", 'request_denied_rate'::"text", 'request_denied_cooldown'::"text", 'request_denied_lockout'::"text", 'request_denied_disabled'::"text", 'verify_ok'::"text", 'verify_fail'::"text", 'verify_lockout'::"text"])))
);


ALTER TABLE "public"."employee_otp_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_otps" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "phone_e164" "text" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "code_hash" "text" NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "max_attempts" integer DEFAULT 5 NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "consumed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "locked_until" timestamp with time zone
);


ALTER TABLE "public"."employee_otps" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_salary_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "old_rate" numeric,
    "new_rate" numeric NOT NULL,
    "effective_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "changed_by" "uuid",
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."employee_salary_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employees" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_number" "text" NOT NULL,
    "first_name" "text" DEFAULT ''::"text" NOT NULL,
    "last_name" "text" DEFAULT ''::"text" NOT NULL,
    "job_title" "text" DEFAULT ''::"text" NOT NULL,
    "department" "text" DEFAULT ''::"text" NOT NULL,
    "email" "text" DEFAULT ''::"text" NOT NULL,
    "phone" "text" DEFAULT ''::"text" NOT NULL,
    "county" "text" DEFAULT ''::"text" NOT NULL,
    "start_date" "date",
    "employment_type" "text" DEFAULT 'full_time'::"text" NOT NULL,
    "currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "rate" numeric(12,4) DEFAULT 0 NOT NULL,
    "standard_hours" numeric(8,2) DEFAULT 173.33 NOT NULL,
    "allowances" numeric(12,4) DEFAULT 0 NOT NULL,
    "nasscorp_number" "text" DEFAULT ''::"text" NOT NULL,
    "payment_method" "text" DEFAULT 'bank_transfer'::"text" NOT NULL,
    "bank_name" "text" DEFAULT ''::"text" NOT NULL,
    "account_number" "text" DEFAULT ''::"text" NOT NULL,
    "momo_number" "text" DEFAULT ''::"text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "is_archived" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "pending_regular_hours" numeric(10,2) DEFAULT NULL::numeric,
    "pending_overtime_hours" numeric(10,2) DEFAULT NULL::numeric,
    "pending_holiday_hours" numeric(10,2) DEFAULT NULL::numeric,
    "pending_deductions" numeric(12,2) DEFAULT NULL::numeric,
    "branch" "text" DEFAULT ''::"text" NOT NULL,
    "position" "text" DEFAULT ''::"text" NOT NULL,
    "tax_id" "text" DEFAULT ''::"text" NOT NULL,
    "employment_status" "text" DEFAULT 'active'::"text" NOT NULL,
    "bank_branch" "text" DEFAULT ''::"text" NOT NULL,
    "date_terminated" "date",
    "user_id" "uuid",
    "phone_e164" "text",
    "address" "text" DEFAULT ''::"text" NOT NULL,
    "portal_enabled" boolean DEFAULT false NOT NULL,
    "email_verified" boolean DEFAULT false NOT NULL,
    "last_email_at" timestamp with time zone,
    "last_email_status" "text",
    "middle_name" "text" DEFAULT ''::"text" NOT NULL,
    "full_name" "text" GENERATED ALWAYS AS (TRIM(BOTH ' '::"text" FROM ((COALESCE("first_name", ''::"text") ||
CASE
    WHEN (COALESCE("middle_name", ''::"text") = ''::"text") THEN ' '::"text"
    ELSE ((' '::"text" || "middle_name") || ' '::"text")
END) || COALESCE("last_name", ''::"text")))) STORED,
    "gender" "text",
    "branch_id" "uuid",
    CONSTRAINT "employees_currency_check" CHECK (("currency" = ANY (ARRAY['USD'::"text", 'LRD'::"text"]))),
    CONSTRAINT "employees_employment_type_check" CHECK (("employment_type" = ANY (ARRAY['full_time'::"text", 'part_time'::"text", 'contractor'::"text", 'casual'::"text"]))),
    CONSTRAINT "employees_payment_method_check" CHECK (("payment_method" = ANY (ARRAY['bank_transfer'::"text", 'mtn_momo'::"text", 'orange_money'::"text", 'cash'::"text"])))
);


ALTER TABLE "public"."employees" OWNER TO "postgres";


COMMENT ON COLUMN "public"."employees"."employment_status" IS 'active | on_leave | suspended | terminated';



COMMENT ON COLUMN "public"."employees"."user_id" IS 'Linked auth.users id for employee portal login';



COMMENT ON COLUMN "public"."employees"."phone_e164" IS 'Normalized E.164 phone used for OTP auth';



COMMENT ON COLUMN "public"."employees"."address" IS 'Residential / mailing address (change-requestable)';



COMMENT ON COLUMN "public"."employees"."portal_enabled" IS 'HR must enable before employee can request OTP / use the self-service portal';



COMMENT ON COLUMN "public"."employees"."email_verified" IS 'True when employee confirmed ownership of email';



COMMENT ON COLUMN "public"."employees"."last_email_status" IS 'Last outbound email status: sent|delivered|failed|pending|skipped';



COMMENT ON COLUMN "public"."employees"."middle_name" IS 'Optional middle name; included in full_name when set.';



COMMENT ON COLUMN "public"."employees"."gender" IS 'Optional: male | female | other | prefer_not_to_say (normalized on import).';



COMMENT ON COLUMN "public"."employees"."branch_id" IS 'FK to public.branches.id within the same company. NULL = Unassigned. employees.branch stays as the canonical name for backward compatibility.';



CREATE TABLE IF NOT EXISTS "public"."faqs" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "question" "text" NOT NULL,
    "answer" "text" NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."faqs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."leave_approval_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "leave_request_id" "uuid" NOT NULL,
    "actor_id" "uuid",
    "action" "text" NOT NULL,
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "leave_approval_events_action_check" CHECK (("action" = ANY (ARRAY['submitted'::"text", 'approved'::"text", 'rejected'::"text", 'info_requested'::"text", 'cancelled'::"text", 'info_provided'::"text"])))
);


ALTER TABLE "public"."leave_approval_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."leave_balance_ledger" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "leave_type" "text" NOT NULL,
    "year" integer NOT NULL,
    "delta_allocated" numeric(8,2) DEFAULT 0 NOT NULL,
    "delta_used" numeric(8,2) DEFAULT 0 NOT NULL,
    "delta_pending" numeric(8,2) DEFAULT 0 NOT NULL,
    "reason" "text" NOT NULL,
    "leave_request_id" "uuid",
    "actor_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."leave_balance_ledger" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."leave_balances" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "leave_type" "text" NOT NULL,
    "year" integer NOT NULL,
    "allocated" numeric(8,2) DEFAULT 0 NOT NULL,
    "used" numeric(8,2) DEFAULT 0 NOT NULL,
    "pending" numeric(8,2) DEFAULT 0 NOT NULL,
    "remaining" numeric(8,2) DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "leave_balances_leave_type_check" CHECK (("leave_type" = ANY (ARRAY['annual'::"text", 'sick'::"text", 'unpaid'::"text", 'compassionate'::"text", 'maternity'::"text", 'other'::"text"])))
);


ALTER TABLE "public"."leave_balances" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."leave_policies" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "leave_type" "text" NOT NULL,
    "annual_allocation" numeric(8,2),
    "tracks_balance" boolean DEFAULT true NOT NULL,
    "low_balance_threshold" numeric(8,2) DEFAULT 2 NOT NULL,
    "allow_negative" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "leave_policies_leave_type_check" CHECK (("leave_type" = ANY (ARRAY['annual'::"text", 'sick'::"text", 'unpaid'::"text", 'compassionate'::"text", 'maternity'::"text", 'other'::"text"])))
);


ALTER TABLE "public"."leave_policies" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."leave_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "leave_type" "text" NOT NULL,
    "start_date" "date" NOT NULL,
    "end_date" "date" NOT NULL,
    "days" numeric(6,2) NOT NULL,
    "reason" "text",
    "is_unpaid" boolean DEFAULT false NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "hr_note" "text",
    "pay_period_label" "text",
    "payroll_applied" boolean DEFAULT false NOT NULL,
    "reviewed_by" "uuid",
    "reviewed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "leave_requests_check" CHECK (("end_date" >= "start_date")),
    CONSTRAINT "leave_requests_days_check" CHECK (("days" > (0)::numeric)),
    CONSTRAINT "leave_requests_leave_type_check" CHECK (("leave_type" = ANY (ARRAY['annual'::"text", 'sick'::"text", 'unpaid'::"text", 'compassionate'::"text", 'maternity'::"text", 'other'::"text"]))),
    CONSTRAINT "leave_requests_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'info_requested'::"text", 'approved'::"text", 'rejected'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."leave_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."notification_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid",
    "employee_id" "uuid",
    "channel" "text" NOT NULL,
    "provider" "text" DEFAULT 'resend'::"text" NOT NULL,
    "template_key" "text" NOT NULL,
    "event_type" "text" NOT NULL,
    "recipient" "text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "attempt" integer DEFAULT 1 NOT NULL,
    "provider_message_id" "text",
    "error_reason" "text",
    "meta" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "workflow_ref" "text",
    CONSTRAINT "notification_logs_channel_check" CHECK (("channel" = ANY (ARRAY['email'::"text", 'whatsapp'::"text", 'sms'::"text", 'push'::"text"]))),
    CONSTRAINT "notification_logs_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'sent'::"text", 'delivered'::"text", 'failed'::"text", 'skipped'::"text"])))
);


ALTER TABLE "public"."notification_logs" OWNER TO "postgres";


COMMENT ON COLUMN "public"."notification_logs"."workflow_ref" IS 'Optional leave_request_id / attendance_id for correlation; never secrets';



CREATE TABLE IF NOT EXISTS "public"."notification_preferences" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "channel" "text" NOT NULL,
    "event_type" "text" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "available" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "notification_preferences_channel_check" CHECK (("channel" = ANY (ARRAY['email'::"text", 'whatsapp'::"text", 'sms'::"text", 'push'::"text"]))),
    CONSTRAINT "notification_preferences_event_type_check" CHECK (("event_type" = ANY (ARRAY['payslip_ready'::"text", 'password_reset'::"text", 'password_changed'::"text", 'welcome'::"text", 'leave_submitted'::"text", 'leave_approved'::"text", 'leave_rejected'::"text", 'leave_info_requested'::"text", 'attendance_missing_clockout'::"text", 'attendance_corrected'::"text", 'leave_balance_low'::"text", 'leave_balance_exhausted'::"text", 'attendance_auto_missing_clockout'::"text", 'payroll_validation_warning'::"text"])))
);


ALTER TABLE "public"."notification_preferences" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "type" "text" NOT NULL,
    "title" "text" NOT NULL,
    "body" "text",
    "severity" "text" DEFAULT 'info'::"text" NOT NULL,
    "link" "text",
    "is_read" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "notifications_severity_check" CHECK (("severity" = ANY (ARRAY['info'::"text", 'success'::"text", 'warning'::"text", 'critical'::"text"])))
);


ALTER TABLE "public"."notifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."overtime_records" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "attendance_id" "uuid",
    "work_date" "date" NOT NULL,
    "regular_hours" numeric(6,2) DEFAULT 0 NOT NULL,
    "overtime_hours" numeric(6,2) DEFAULT 0 NOT NULL,
    "daily_threshold" numeric(6,2) DEFAULT 8 NOT NULL,
    "ot_multiplier" numeric(4,2) DEFAULT 1.5 NOT NULL,
    "pay_period_label" "text",
    "applied_to_payroll" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "daily_ot_hours" numeric(6,2) DEFAULT 0 NOT NULL,
    "weekly_ot_extra" numeric(6,2) DEFAULT 0 NOT NULL,
    "iso_week" "text",
    "ot_mode" "text"
);


ALTER TABLE "public"."overtime_records" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."pay_run_lines" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "pay_run_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "employee_number" "text" NOT NULL,
    "full_name" "text" NOT NULL,
    "job_title" "text" DEFAULT ''::"text" NOT NULL,
    "department" "text" DEFAULT ''::"text" NOT NULL,
    "currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "rate" numeric(12,4) DEFAULT 0 NOT NULL,
    "regular_hours" numeric(8,2) DEFAULT 0 NOT NULL,
    "overtime_hours" numeric(8,2) DEFAULT 0 NOT NULL,
    "holiday_hours" numeric(8,2) DEFAULT 0 NOT NULL,
    "additional_earnings" numeric(12,4) DEFAULT 0 NOT NULL,
    "exchange_rate" numeric(10,4) DEFAULT 185.44 NOT NULL,
    "gross_pay" numeric(14,4) DEFAULT 0 NOT NULL,
    "income_tax" numeric(14,4) DEFAULT 0 NOT NULL,
    "nasscorp_ee" numeric(14,4) DEFAULT 0 NOT NULL,
    "nasscorp_er" numeric(14,4) DEFAULT 0 NOT NULL,
    "net_pay" numeric(14,4) DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deductions" numeric(12,2) DEFAULT 0 NOT NULL,
    "deduction_items" "jsonb",
    "taxable_pay" numeric,
    "nasscorp_base" numeric
);


ALTER TABLE "public"."pay_run_lines" OWNER TO "postgres";


COMMENT ON COLUMN "public"."pay_run_lines"."taxable_pay" IS 'PAYE base used at finalization: regularSalary + overtimePay + holidayPay (additional_earnings excluded). Null on pre-0021 rows.';



COMMENT ON COLUMN "public"."pay_run_lines"."nasscorp_base" IS 'NASSCORP contribution base used at finalization: regularSalary (rate × regular_hours). Null on pre-0021 rows.';



CREATE TABLE IF NOT EXISTS "public"."pay_runs" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "period_label" "text" NOT NULL,
    "pay_period_start" "date" NOT NULL,
    "pay_period_end" "date" NOT NULL,
    "pay_date" "date" NOT NULL,
    "exchange_rate" numeric(10,4) DEFAULT 185.44 NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "employee_count" integer DEFAULT 0 NOT NULL,
    "total_gross" numeric(14,4) DEFAULT 0 NOT NULL,
    "total_net" numeric(14,4) DEFAULT 0 NOT NULL,
    "total_income_tax" numeric(14,4) DEFAULT 0 NOT NULL,
    "total_nasscorp" numeric(14,4) DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "run_type" "text" DEFAULT 'monthly'::"text" NOT NULL,
    "workflow_stage" "text" DEFAULT 'payroll_officer'::"text" NOT NULL,
    "locked_at" timestamp with time zone,
    "archived_at" timestamp with time zone,
    "approved_by" "uuid",
    "reopened_by" "uuid",
    "reopened_at" timestamp with time zone,
    "draft_payload" "jsonb",
    "branch_id" "uuid",
    CONSTRAINT "pay_runs_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'review'::"text", 'approved'::"text", 'locked'::"text", 'archived'::"text", 'paid'::"text"])))
);


ALTER TABLE "public"."pay_runs" OWNER TO "postgres";


COMMENT ON COLUMN "public"."pay_runs"."run_type" IS 'monthly | weekly | bi_weekly | bonus | off_cycle';



COMMENT ON COLUMN "public"."pay_runs"."workflow_stage" IS 'payroll_officer | finance_manager | hr_manager | managing_director | approved | locked | released';



COMMENT ON COLUMN "public"."pay_runs"."draft_payload" IS 'Serialized in-progress payroll grid (lines, flags). Cleared when status becomes paid/locked/archived.';



COMMENT ON COLUMN "public"."pay_runs"."branch_id" IS 'NULL = organization-wide payroll run (all branches). Non-null = branch-scoped run.';



CREATE TABLE IF NOT EXISTS "public"."payments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "amount" numeric(10,2) NOT NULL,
    "reference_id" "text",
    "status" "text" DEFAULT 'pending'::"text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "month" "text" DEFAULT ''::"text" NOT NULL,
    "tier_requested" "text" DEFAULT 'basic'::"text" NOT NULL,
    "receipt_note" "text",
    "confirmed_by" "uuid",
    "confirmed_at" timestamp with time zone,
    "rejected_reason" "text",
    "receipt_url" "text",
    CONSTRAINT "payments_tier_requested_check" CHECK (("tier_requested" = ANY (ARRAY['basic'::"text", 'standard'::"text", 'premium'::"text"])))
);


ALTER TABLE "public"."payments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payroll_validation_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "period_label" "text",
    "period_start" "date",
    "period_end" "date",
    "severity" "text" NOT NULL,
    "code" "text" NOT NULL,
    "message" "text" NOT NULL,
    "employee_id" "uuid",
    "meta" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "actor_id" "uuid",
    CONSTRAINT "payroll_validation_logs_severity_check" CHECK (("severity" = ANY (ARRAY['warning'::"text", 'error'::"text", 'info'::"text"])))
);


ALTER TABLE "public"."payroll_validation_logs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payslip_generations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "text" NOT NULL,
    "billing_period_start" "date" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."payslip_generations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "company_name" "text" NOT NULL,
    "company_reg_no" "text",
    "tin" "text",
    "nasscorp_reg_no" "text",
    "address" "text",
    "phone" "text",
    "email" "text" NOT NULL,
    "logo_url" "text",
    "default_currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "exchange_rate" numeric(12,4) DEFAULT 193.5 NOT NULL,
    "subscription_status" "text" DEFAULT 'trial'::"text" NOT NULL,
    "billing_anchor_day" integer DEFAULT 1 NOT NULL,
    "pepm_rate_usd" numeric(6,4) DEFAULT 1.50 NOT NULL,
    "stripe_customer_id" "text",
    "stripe_subscription_id" "text",
    "billing_bypass" boolean DEFAULT false,
    "company_id" "uuid",
    "role" "text" DEFAULT 'member'::"text",
    CONSTRAINT "profiles_billing_anchor_day_check" CHECK ((("billing_anchor_day" >= 1) AND ("billing_anchor_day" <= 28))),
    CONSTRAINT "profiles_default_currency_check" CHECK (("default_currency" = ANY (ARRAY['USD'::"text", 'LRD'::"text"]))),
    CONSTRAINT "profiles_subscription_status_check" CHECK (("subscription_status" = ANY (ARRAY['trial'::"text", 'active'::"text", 'past_due'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."secure_tokens" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "purpose" "text" NOT NULL,
    "token_hash" "text" NOT NULL,
    "payslip_id" "uuid",
    "expires_at" timestamp with time zone NOT NULL,
    "used_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "meta" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    CONSTRAINT "secure_tokens_purpose_check" CHECK (("purpose" = ANY (ARRAY['password_reset'::"text", 'payslip_access'::"text", 'email_verify'::"text"])))
);


ALTER TABLE "public"."secure_tokens" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."weekly_overtime_records" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "iso_week" "text" NOT NULL,
    "week_start" "date" NOT NULL,
    "week_end" "date" NOT NULL,
    "total_hours" numeric(8,2) DEFAULT 0 NOT NULL,
    "daily_ot_sum" numeric(8,2) DEFAULT 0 NOT NULL,
    "weekly_ot_raw" numeric(8,2) DEFAULT 0 NOT NULL,
    "payable_ot_hours" numeric(8,2) DEFAULT 0 NOT NULL,
    "weekly_threshold" numeric(6,2) DEFAULT 48 NOT NULL,
    "ot_mode" "text" DEFAULT 'daily_only'::"text" NOT NULL,
    "applied_to_payroll" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."weekly_overtime_records" OWNER TO "postgres";


ALTER TABLE ONLY "public"."api_keys"
    ADD CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."attendance_records"
    ADD CONSTRAINT "attendance_records_employee_work_date_unique" UNIQUE ("employee_id", "work_date");



ALTER TABLE ONLY "public"."attendance_records"
    ADD CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."attendance_reminder_log"
    ADD CONSTRAINT "attendance_reminder_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."attendance_reminder_log"
    ADD CONSTRAINT "attendance_reminder_log_reminder_key_key" UNIQUE ("reminder_key");



ALTER TABLE ONLY "public"."attendance_scheduler_runs"
    ADD CONSTRAINT "attendance_scheduler_runs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."audit_log"
    ADD CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."billing_events"
    ADD CONSTRAINT "billing_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."branches"
    ADD CONSTRAINT "branches_company_id_name_key" UNIQUE ("company_id", "name");



ALTER TABLE ONLY "public"."branches"
    ADD CONSTRAINT "branches_id_company_id_key" UNIQUE ("id", "company_id");



ALTER TABLE ONLY "public"."branches"
    ADD CONSTRAINT "branches_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."companies"
    ADD CONSTRAINT "companies_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."company_attendance_config"
    ADD CONSTRAINT "company_attendance_config_pkey" PRIMARY KEY ("company_id");



ALTER TABLE ONLY "public"."company_members"
    ADD CONSTRAINT "company_members_company_id_user_id_key" UNIQUE ("company_id", "user_id");



ALTER TABLE ONLY "public"."company_members"
    ADD CONSTRAINT "company_members_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."compliance_snapshots"
    ADD CONSTRAINT "compliance_snapshots_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."departments"
    ADD CONSTRAINT "departments_company_id_name_key" UNIQUE ("company_id", "name");



ALTER TABLE ONLY "public"."departments"
    ADD CONSTRAINT "departments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_auth_events"
    ADD CONSTRAINT "employee_auth_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_change_requests"
    ADD CONSTRAINT "employee_change_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_credentials"
    ADD CONSTRAINT "employee_credentials_pkey" PRIMARY KEY ("employee_id");



ALTER TABLE ONLY "public"."employee_otp_events"
    ADD CONSTRAINT "employee_otp_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_otps"
    ADD CONSTRAINT "employee_otps_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_salary_history"
    ADD CONSTRAINT "employee_salary_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_company_id_employee_number_key" UNIQUE ("company_id", "employee_number");



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."faqs"
    ADD CONSTRAINT "faqs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."leave_approval_events"
    ADD CONSTRAINT "leave_approval_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."leave_balance_ledger"
    ADD CONSTRAINT "leave_balance_ledger_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."leave_balances"
    ADD CONSTRAINT "leave_balances_employee_id_leave_type_year_key" UNIQUE ("employee_id", "leave_type", "year");



ALTER TABLE ONLY "public"."leave_balances"
    ADD CONSTRAINT "leave_balances_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."leave_policies"
    ADD CONSTRAINT "leave_policies_company_id_leave_type_key" UNIQUE ("company_id", "leave_type");



ALTER TABLE ONLY "public"."leave_policies"
    ADD CONSTRAINT "leave_policies_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."leave_requests"
    ADD CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notification_logs"
    ADD CONSTRAINT "notification_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notification_preferences"
    ADD CONSTRAINT "notification_preferences_employee_id_channel_event_type_key" UNIQUE ("employee_id", "channel", "event_type");



ALTER TABLE ONLY "public"."notification_preferences"
    ADD CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."overtime_records"
    ADD CONSTRAINT "overtime_records_employee_id_work_date_key" UNIQUE ("employee_id", "work_date");



ALTER TABLE ONLY "public"."overtime_records"
    ADD CONSTRAINT "overtime_records_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."pay_run_lines"
    ADD CONSTRAINT "pay_run_lines_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."pay_runs"
    ADD CONSTRAINT "pay_runs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_reference_id_key" UNIQUE ("reference_id");



ALTER TABLE ONLY "public"."payroll_validation_logs"
    ADD CONSTRAINT "payroll_validation_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payslip_generations"
    ADD CONSTRAINT "payslip_generations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_stripe_customer_id_key" UNIQUE ("stripe_customer_id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_stripe_subscription_id_key" UNIQUE ("stripe_subscription_id");



ALTER TABLE ONLY "public"."secure_tokens"
    ADD CONSTRAINT "secure_tokens_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."secure_tokens"
    ADD CONSTRAINT "secure_tokens_token_hash_key" UNIQUE ("token_hash");



ALTER TABLE ONLY "public"."payslip_generations"
    ADD CONSTRAINT "unique_generation" UNIQUE ("company_id", "employee_id", "billing_period_start");



ALTER TABLE ONLY "public"."weekly_overtime_records"
    ADD CONSTRAINT "weekly_overtime_records_employee_id_iso_week_key" UNIQUE ("employee_id", "iso_week");



ALTER TABLE ONLY "public"."weekly_overtime_records"
    ADD CONSTRAINT "weekly_overtime_records_pkey" PRIMARY KEY ("id");



CREATE INDEX "billing_events_company_id_idx" ON "public"."billing_events" USING "btree" ("company_id");



CREATE INDEX "employees_company_id_idx" ON "public"."employees" USING "btree" ("company_id");



CREATE INDEX "employees_is_active_idx" ON "public"."employees" USING "btree" ("company_id", "is_active", "is_archived");



CREATE INDEX "faqs_sort_order_idx" ON "public"."faqs" USING "btree" ("sort_order");



CREATE INDEX "idx_api_keys_company" ON "public"."api_keys" USING "btree" ("company_id");



CREATE INDEX "idx_api_keys_hash" ON "public"."api_keys" USING "btree" ("key_hash");



CREATE INDEX "idx_attendance_company_date" ON "public"."attendance_records" USING "btree" ("company_id", "work_date" DESC);



CREATE INDEX "idx_attendance_employee_date" ON "public"."attendance_records" USING "btree" ("employee_id", "work_date" DESC);



CREATE INDEX "idx_attendance_missing" ON "public"."attendance_records" USING "btree" ("company_id", "status") WHERE ("status" = 'missing_clock_out'::"text");



CREATE INDEX "idx_audit_company" ON "public"."audit_log" USING "btree" ("company_id", "created_at" DESC);



CREATE INDEX "idx_audit_entity" ON "public"."audit_log" USING "btree" ("entity_type", "entity_id");



CREATE INDEX "idx_branches_company" ON "public"."branches" USING "btree" ("company_id");



CREATE INDEX "idx_change_requests_company_status" ON "public"."employee_change_requests" USING "btree" ("company_id", "status", "created_at" DESC);



CREATE INDEX "idx_change_requests_employee" ON "public"."employee_change_requests" USING "btree" ("employee_id", "created_at" DESC);



CREATE INDEX "idx_companies_is_demo" ON "public"."companies" USING "btree" ("is_demo") WHERE ("is_demo" = true);



CREATE INDEX "idx_company_members_company" ON "public"."company_members" USING "btree" ("company_id");



CREATE INDEX "idx_company_members_user" ON "public"."company_members" USING "btree" ("user_id");



CREATE INDEX "idx_compliance_company" ON "public"."compliance_snapshots" USING "btree" ("company_id", "created_at" DESC);



CREATE INDEX "idx_departments_company" ON "public"."departments" USING "btree" ("company_id");



CREATE INDEX "idx_employee_auth_events_employee" ON "public"."employee_auth_events" USING "btree" ("employee_id", "created_at" DESC);



CREATE INDEX "idx_employee_credentials_company" ON "public"."employee_credentials" USING "btree" ("company_id");



CREATE INDEX "idx_employee_otps_employee" ON "public"."employee_otps" USING "btree" ("employee_id");



CREATE INDEX "idx_employee_otps_phone" ON "public"."employee_otps" USING "btree" ("phone_e164", "created_at" DESC);



CREATE INDEX "idx_employees_company_branch_id" ON "public"."employees" USING "btree" ("company_id", "branch_id");



CREATE INDEX "idx_employees_phone_e164" ON "public"."employees" USING "btree" ("phone_e164") WHERE ("phone_e164" IS NOT NULL);



CREATE INDEX "idx_employees_portal_enabled" ON "public"."employees" USING "btree" ("company_id", "portal_enabled") WHERE ("portal_enabled" = true);



CREATE INDEX "idx_employees_user_id" ON "public"."employees" USING "btree" ("user_id") WHERE ("user_id" IS NOT NULL);



CREATE INDEX "idx_gen_company_period" ON "public"."payslip_generations" USING "btree" ("company_id", "billing_period_start");



CREATE INDEX "idx_leave_balance_ledger_emp" ON "public"."leave_balance_ledger" USING "btree" ("employee_id", "created_at" DESC);



CREATE INDEX "idx_leave_balances_company" ON "public"."leave_balances" USING "btree" ("company_id", "year");



CREATE INDEX "idx_leave_events_request" ON "public"."leave_approval_events" USING "btree" ("leave_request_id", "created_at");



CREATE INDEX "idx_leave_requests_company_status" ON "public"."leave_requests" USING "btree" ("company_id", "status", "created_at" DESC);



CREATE INDEX "idx_leave_requests_dates" ON "public"."leave_requests" USING "btree" ("company_id", "start_date", "end_date");



CREATE INDEX "idx_leave_requests_employee" ON "public"."leave_requests" USING "btree" ("employee_id", "created_at" DESC);



CREATE INDEX "idx_notif_logs_company_created" ON "public"."notification_logs" USING "btree" ("company_id", "created_at" DESC);



CREATE INDEX "idx_notif_logs_employee" ON "public"."notification_logs" USING "btree" ("employee_id", "created_at" DESC);



CREATE INDEX "idx_notif_logs_recipient" ON "public"."notification_logs" USING "btree" ("lower"("recipient"));



CREATE INDEX "idx_notif_logs_status" ON "public"."notification_logs" USING "btree" ("status", "created_at" DESC);



CREATE INDEX "idx_notif_prefs_employee" ON "public"."notification_preferences" USING "btree" ("employee_id");



CREATE INDEX "idx_notifications_company" ON "public"."notifications" USING "btree" ("company_id", "created_at" DESC);



CREATE INDEX "idx_notifications_user" ON "public"."notifications" USING "btree" ("user_id", "is_read");



CREATE INDEX "idx_ot_company_period" ON "public"."overtime_records" USING "btree" ("company_id", "pay_period_label", "applied_to_payroll");



CREATE INDEX "idx_ot_employee" ON "public"."overtime_records" USING "btree" ("employee_id", "work_date" DESC);



CREATE INDEX "idx_otp_events_phone_created" ON "public"."employee_otp_events" USING "btree" ("phone_e164", "created_at" DESC);



CREATE INDEX "idx_otp_events_type_created" ON "public"."employee_otp_events" USING "btree" ("event_type", "created_at" DESC);



CREATE INDEX "idx_pay_runs_company_branch_status" ON "public"."pay_runs" USING "btree" ("company_id", "branch_id", "status", "updated_at" DESC);



CREATE INDEX "idx_pay_runs_company_status" ON "public"."pay_runs" USING "btree" ("company_id", "status", "updated_at" DESC);



CREATE INDEX "idx_payroll_validation_company" ON "public"."payroll_validation_logs" USING "btree" ("company_id", "created_at" DESC);



CREATE INDEX "idx_salary_history_company" ON "public"."employee_salary_history" USING "btree" ("company_id");



CREATE INDEX "idx_salary_history_employee" ON "public"."employee_salary_history" USING "btree" ("employee_id");



CREATE INDEX "idx_secure_tokens_employee" ON "public"."secure_tokens" USING "btree" ("employee_id", "purpose", "created_at" DESC);



CREATE INDEX "idx_secure_tokens_expires" ON "public"."secure_tokens" USING "btree" ("expires_at") WHERE ("used_at" IS NULL);



CREATE INDEX "pay_run_lines_pay_run_id_idx" ON "public"."pay_run_lines" USING "btree" ("pay_run_id");



CREATE INDEX "pay_runs_company_id_idx" ON "public"."pay_runs" USING "btree" ("company_id");



CREATE INDEX "payments_company_id_idx" ON "public"."payments" USING "btree" ("company_id");



CREATE INDEX "payments_status_idx" ON "public"."payments" USING "btree" ("status");



CREATE UNIQUE INDEX "uq_company_members_email" ON "public"."company_members" USING "btree" ("company_id", "lower"("invited_email")) WHERE ("invited_email" IS NOT NULL);



CREATE UNIQUE INDEX "uq_company_members_invite_token" ON "public"."company_members" USING "btree" ("invite_token_hash") WHERE ("invite_token_hash" IS NOT NULL);



CREATE UNIQUE INDEX "uq_employees_company_email_ci" ON "public"."employees" USING "btree" ("company_id", "lower"(TRIM(BOTH FROM "email"))) WHERE (TRIM(BOTH FROM "email") <> ''::"text");



CREATE UNIQUE INDEX "uq_employees_company_phone_e164" ON "public"."employees" USING "btree" ("company_id", "phone_e164") WHERE (("phone_e164" IS NOT NULL) AND ("phone_e164" <> ''::"text"));



CREATE OR REPLACE TRIGGER "companies_updated_at" BEFORE UPDATE ON "public"."companies" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "employees_updated_at" BEFORE UPDATE ON "public"."employees" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "pay_runs_updated_at" BEFORE UPDATE ON "public"."pay_runs" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_employees_branch_same_company" BEFORE INSERT OR UPDATE OF "branch_id", "company_id" ON "public"."employees" FOR EACH ROW EXECUTE FUNCTION "public"."employees_branch_same_company"();



ALTER TABLE ONLY "public"."api_keys"
    ADD CONSTRAINT "api_keys_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."attendance_records"
    ADD CONSTRAINT "attendance_records_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."attendance_records"
    ADD CONSTRAINT "attendance_records_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."attendance_reminder_log"
    ADD CONSTRAINT "attendance_reminder_log_attendance_id_fkey" FOREIGN KEY ("attendance_id") REFERENCES "public"."attendance_records"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."attendance_reminder_log"
    ADD CONSTRAINT "attendance_reminder_log_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."attendance_reminder_log"
    ADD CONSTRAINT "attendance_reminder_log_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."attendance_scheduler_runs"
    ADD CONSTRAINT "attendance_scheduler_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."audit_log"
    ADD CONSTRAINT "audit_log_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."billing_events"
    ADD CONSTRAINT "billing_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."branches"
    ADD CONSTRAINT "branches_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."companies"
    ADD CONSTRAINT "companies_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."company_attendance_config"
    ADD CONSTRAINT "company_attendance_config_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."company_members"
    ADD CONSTRAINT "company_members_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."compliance_snapshots"
    ADD CONSTRAINT "compliance_snapshots_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."departments"
    ADD CONSTRAINT "departments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_auth_events"
    ADD CONSTRAINT "employee_auth_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employee_auth_events"
    ADD CONSTRAINT "employee_auth_events_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employee_change_requests"
    ADD CONSTRAINT "employee_change_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_change_requests"
    ADD CONSTRAINT "employee_change_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_credentials"
    ADD CONSTRAINT "employee_credentials_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_credentials"
    ADD CONSTRAINT "employee_credentials_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_otp_events"
    ADD CONSTRAINT "employee_otp_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employee_otp_events"
    ADD CONSTRAINT "employee_otp_events_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employee_otps"
    ADD CONSTRAINT "employee_otps_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_otps"
    ADD CONSTRAINT "employee_otps_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_salary_history"
    ADD CONSTRAINT "employee_salary_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_salary_history"
    ADD CONSTRAINT "employee_salary_history_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payslip_generations"
    ADD CONSTRAINT "fk_company" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."leave_approval_events"
    ADD CONSTRAINT "leave_approval_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."leave_approval_events"
    ADD CONSTRAINT "leave_approval_events_leave_request_id_fkey" FOREIGN KEY ("leave_request_id") REFERENCES "public"."leave_requests"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."leave_balance_ledger"
    ADD CONSTRAINT "leave_balance_ledger_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."leave_balance_ledger"
    ADD CONSTRAINT "leave_balance_ledger_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."leave_balance_ledger"
    ADD CONSTRAINT "leave_balance_ledger_leave_request_id_fkey" FOREIGN KEY ("leave_request_id") REFERENCES "public"."leave_requests"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."leave_balances"
    ADD CONSTRAINT "leave_balances_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."leave_balances"
    ADD CONSTRAINT "leave_balances_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."leave_policies"
    ADD CONSTRAINT "leave_policies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."leave_requests"
    ADD CONSTRAINT "leave_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."leave_requests"
    ADD CONSTRAINT "leave_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notification_logs"
    ADD CONSTRAINT "notification_logs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."notification_logs"
    ADD CONSTRAINT "notification_logs_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."notification_preferences"
    ADD CONSTRAINT "notification_preferences_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notification_preferences"
    ADD CONSTRAINT "notification_preferences_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."overtime_records"
    ADD CONSTRAINT "overtime_records_attendance_id_fkey" FOREIGN KEY ("attendance_id") REFERENCES "public"."attendance_records"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."overtime_records"
    ADD CONSTRAINT "overtime_records_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."overtime_records"
    ADD CONSTRAINT "overtime_records_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."pay_run_lines"
    ADD CONSTRAINT "pay_run_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."pay_run_lines"
    ADD CONSTRAINT "pay_run_lines_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."pay_run_lines"
    ADD CONSTRAINT "pay_run_lines_pay_run_id_fkey" FOREIGN KEY ("pay_run_id") REFERENCES "public"."pay_runs"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."pay_runs"
    ADD CONSTRAINT "pay_runs_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."pay_runs"
    ADD CONSTRAINT "pay_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id");



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_confirmed_by_fkey" FOREIGN KEY ("confirmed_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."payroll_validation_logs"
    ADD CONSTRAINT "payroll_validation_logs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payroll_validation_logs"
    ADD CONSTRAINT "payroll_validation_logs_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."secure_tokens"
    ADD CONSTRAINT "secure_tokens_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."secure_tokens"
    ADD CONSTRAINT "secure_tokens_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."weekly_overtime_records"
    ADD CONSTRAINT "weekly_overtime_records_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."weekly_overtime_records"
    ADD CONSTRAINT "weekly_overtime_records_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



CREATE POLICY "Owners insert" ON "public"."profiles" FOR INSERT WITH CHECK (("auth"."uid"() = "id"));



CREATE POLICY "Owners select" ON "public"."profiles" FOR SELECT USING (("auth"."uid"() = "id"));



CREATE POLICY "Owners update" ON "public"."profiles" FOR UPDATE USING (("auth"."uid"() = "id"));



CREATE POLICY "Users can delete own company generations" ON "public"."payslip_generations" FOR DELETE TO "authenticated" USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "Users can insert for own company" ON "public"."payslip_generations" FOR INSERT TO "authenticated" WITH CHECK (("company_id" = "public"."my_company_id"()));



CREATE POLICY "Users can insert payments for own company" ON "public"."payments" FOR INSERT WITH CHECK (("company_id" = ( SELECT "profiles"."company_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))));



CREATE POLICY "Users can update own company generations" ON "public"."payslip_generations" FOR UPDATE TO "authenticated" USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "Users can update own profile" ON "public"."profiles" FOR UPDATE USING (("auth"."uid"() = "id"));



CREATE POLICY "Users can view own company generations" ON "public"."payslip_generations" FOR SELECT TO "authenticated" USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "Users can view own company payments" ON "public"."payments" FOR SELECT USING (("company_id" = ( SELECT "profiles"."company_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))));



CREATE POLICY "Users can view own profile" ON "public"."profiles" FOR SELECT USING (("auth"."uid"() = "id"));



ALTER TABLE "public"."api_keys" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "api_keys_select" ON "public"."api_keys" FOR SELECT USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "api_keys_write" ON "public"."api_keys" USING (("company_id" = "public"."my_company_id"())) WITH CHECK (("company_id" = "public"."my_company_id"()));



CREATE POLICY "att_config_no_client_write" ON "public"."company_attendance_config" USING (false) WITH CHECK (false);



CREATE POLICY "att_config_select" ON "public"."company_attendance_config" FOR SELECT USING (("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"())));



CREATE POLICY "attendance_no_client_update" ON "public"."attendance_records" FOR UPDATE USING (false);



CREATE POLICY "attendance_no_client_write" ON "public"."attendance_records" FOR INSERT WITH CHECK (false);



ALTER TABLE "public"."attendance_records" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."attendance_reminder_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."attendance_scheduler_runs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "attendance_select" ON "public"."attendance_records" FOR SELECT USING ((("employee_id" = "public"."my_employee_id"()) OR ("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"()))));



ALTER TABLE "public"."audit_log" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "audit_log_insert" ON "public"."audit_log" FOR INSERT WITH CHECK (("company_id" = "public"."my_company_id"()));



CREATE POLICY "audit_log_select" ON "public"."audit_log" FOR SELECT USING (("company_id" = "public"."my_company_id"()));



ALTER TABLE "public"."billing_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."branches" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "branches_select" ON "public"."branches" FOR SELECT USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "branches_write" ON "public"."branches" USING (("company_id" = "public"."my_company_id"())) WITH CHECK (("company_id" = "public"."my_company_id"()));



CREATE POLICY "change_requests_insert_own" ON "public"."employee_change_requests" FOR INSERT WITH CHECK ((("company_id" = "public"."my_company_id"()) AND ("employee_id" = "public"."my_employee_id"()) AND ("status" = 'pending'::"text")));



CREATE POLICY "change_requests_no_delete" ON "public"."employee_change_requests" FOR DELETE USING (false);



CREATE POLICY "change_requests_no_update" ON "public"."employee_change_requests" FOR UPDATE USING (false);



CREATE POLICY "change_requests_select" ON "public"."employee_change_requests" FOR SELECT USING ((("company_id" = "public"."my_company_id"()) AND (("employee_id" = "public"."my_employee_id"()) OR "public"."is_company_staff"())));



ALTER TABLE "public"."companies" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "companies_select_authorized" ON "public"."companies" FOR SELECT TO "authenticated" USING (("id" = "public"."my_company_id"()));



CREATE POLICY "company members can manage billing" ON "public"."billing_events" USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "company members can manage employees" ON "public"."employees" USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "company members can manage pay run lines" ON "public"."pay_run_lines" USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "company members can manage pay runs" ON "public"."pay_runs" USING (("company_id" = "public"."my_company_id"()));



ALTER TABLE "public"."company_attendance_config" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."company_members" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "company_members_delete" ON "public"."company_members" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "company_members"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "company_members_insert" ON "public"."company_members" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "company_members"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "company_members_select" ON "public"."company_members" FOR SELECT USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "company_members_update" ON "public"."company_members" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "company_members"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "company_members"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "company_payments_insert" ON "public"."payments" FOR INSERT WITH CHECK (("company_id" IN ( SELECT "companies"."id"
   FROM "public"."companies"
  WHERE ("companies"."owner_id" = "auth"."uid"()))));



CREATE POLICY "company_payments_select" ON "public"."payments" FOR SELECT USING (("company_id" IN ( SELECT "companies"."id"
   FROM "public"."companies"
  WHERE ("companies"."owner_id" = "auth"."uid"()))));



ALTER TABLE "public"."compliance_snapshots" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "compliance_snapshots_insert" ON "public"."compliance_snapshots" FOR INSERT WITH CHECK (("company_id" = "public"."my_company_id"()));



CREATE POLICY "compliance_snapshots_select" ON "public"."compliance_snapshots" FOR SELECT USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "compliance_snapshots_update" ON "public"."compliance_snapshots" FOR UPDATE USING (("company_id" = "public"."my_company_id"())) WITH CHECK (("company_id" = "public"."my_company_id"()));



ALTER TABLE "public"."departments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "departments_select" ON "public"."departments" FOR SELECT USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "departments_write" ON "public"."departments" USING (("company_id" = "public"."my_company_id"())) WITH CHECK (("company_id" = "public"."my_company_id"()));



ALTER TABLE "public"."employee_auth_events" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employee_auth_events_deny_all" ON "public"."employee_auth_events" USING (false) WITH CHECK (false);



ALTER TABLE "public"."employee_change_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."employee_credentials" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employee_credentials_deny_all" ON "public"."employee_credentials" USING (false) WITH CHECK (false);



ALTER TABLE "public"."employee_otp_events" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employee_otp_events_deny_all" ON "public"."employee_otp_events" USING (false) WITH CHECK (false);



ALTER TABLE "public"."employee_otps" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employee_otps_deny_all" ON "public"."employee_otps" USING (false) WITH CHECK (false);



ALTER TABLE "public"."employee_salary_history" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employee_salary_history_insert" ON "public"."employee_salary_history" FOR INSERT WITH CHECK (("company_id" = "public"."my_company_id"()));



CREATE POLICY "employee_salary_history_select" ON "public"."employee_salary_history" FOR SELECT USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "employee_salary_history_update" ON "public"."employee_salary_history" FOR UPDATE USING (("company_id" = "public"."my_company_id"())) WITH CHECK (("company_id" = "public"."my_company_id"()));



ALTER TABLE "public"."employees" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employees_select_own" ON "public"."employees" FOR SELECT USING (("user_id" = "auth"."uid"()));



CREATE POLICY "employees_select_staff" ON "public"."employees" FOR SELECT USING ((("company_id" = "public"."my_company_id"()) AND "public"."is_company_staff"()));



CREATE POLICY "employees_update_deny_portal" ON "public"."employees" FOR UPDATE USING (("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"()))) WITH CHECK (("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"())));



ALTER TABLE "public"."faqs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "faqs_public_read" ON "public"."faqs" FOR SELECT USING (("is_active" = true));



ALTER TABLE "public"."leave_approval_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."leave_balance_ledger" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."leave_balances" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "leave_balances_no_client_write" ON "public"."leave_balances" USING (false) WITH CHECK (false);



CREATE POLICY "leave_balances_select" ON "public"."leave_balances" FOR SELECT USING ((("employee_id" = "public"."my_employee_id"()) OR ("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"()))));



CREATE POLICY "leave_events_no_client_write" ON "public"."leave_approval_events" FOR INSERT WITH CHECK (false);



CREATE POLICY "leave_events_select" ON "public"."leave_approval_events" FOR SELECT USING ((("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"())) OR (EXISTS ( SELECT 1
   FROM "public"."leave_requests" "lr"
  WHERE (("lr"."id" = "leave_approval_events"."leave_request_id") AND ("lr"."employee_id" = "public"."my_employee_id"()))))));



CREATE POLICY "leave_ledger_no_client_write" ON "public"."leave_balance_ledger" FOR INSERT WITH CHECK (false);



CREATE POLICY "leave_ledger_select" ON "public"."leave_balance_ledger" FOR SELECT USING ((("employee_id" = "public"."my_employee_id"()) OR ("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"()))));



ALTER TABLE "public"."leave_policies" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "leave_policies_no_client_write" ON "public"."leave_policies" USING (false) WITH CHECK (false);



CREATE POLICY "leave_policies_select" ON "public"."leave_policies" FOR SELECT USING ((("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"())) OR ("company_id" = ( SELECT "e"."company_id"
   FROM "public"."employees" "e"
  WHERE ("e"."id" = "public"."my_employee_id"())))));



ALTER TABLE "public"."leave_requests" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "leave_requests_no_client_update" ON "public"."leave_requests" FOR UPDATE USING (false);



CREATE POLICY "leave_requests_no_client_write" ON "public"."leave_requests" FOR INSERT WITH CHECK (false);



CREATE POLICY "leave_requests_select" ON "public"."leave_requests" FOR SELECT USING ((("employee_id" = "public"."my_employee_id"()) OR ("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"()))));



CREATE POLICY "notif_logs_no_client_update" ON "public"."notification_logs" FOR UPDATE USING (false);



CREATE POLICY "notif_logs_no_client_write" ON "public"."notification_logs" FOR INSERT WITH CHECK (false);



CREATE POLICY "notif_logs_select_staff" ON "public"."notification_logs" FOR SELECT USING (("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"())));



CREATE POLICY "notif_prefs_insert_deny" ON "public"."notification_preferences" FOR INSERT WITH CHECK (false);



CREATE POLICY "notif_prefs_select_own" ON "public"."notification_preferences" FOR SELECT USING ((("employee_id" = "public"."my_employee_id"()) OR ("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"()))));



CREATE POLICY "notif_prefs_update_own" ON "public"."notification_preferences" FOR UPDATE USING ((("employee_id" = "public"."my_employee_id"()) AND ("channel" = 'email'::"text") AND ("event_type" <> 'password_reset'::"text")));



ALTER TABLE "public"."notification_logs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."notification_preferences" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "notifications_insert" ON "public"."notifications" FOR INSERT WITH CHECK (("company_id" = "public"."my_company_id"()));



CREATE POLICY "notifications_select" ON "public"."notifications" FOR SELECT USING (("company_id" = "public"."my_company_id"()));



CREATE POLICY "notifications_update" ON "public"."notifications" FOR UPDATE USING (("company_id" = "public"."my_company_id"())) WITH CHECK (("company_id" = "public"."my_company_id"()));



CREATE POLICY "ot_no_client_update" ON "public"."overtime_records" FOR UPDATE USING (false);



CREATE POLICY "ot_no_client_write" ON "public"."overtime_records" FOR INSERT WITH CHECK (false);



CREATE POLICY "ot_select" ON "public"."overtime_records" FOR SELECT USING ((("employee_id" = "public"."my_employee_id"()) OR ("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"()))));



ALTER TABLE "public"."overtime_records" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "owner can manage company" ON "public"."companies" USING (("owner_id" = "auth"."uid"()));



ALTER TABLE "public"."pay_run_lines" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "pay_run_lines_select_own" ON "public"."pay_run_lines" FOR SELECT USING (("employee_id" = "public"."my_employee_id"()));



CREATE POLICY "pay_run_lines_select_staff" ON "public"."pay_run_lines" FOR SELECT USING ((("company_id" = "public"."my_company_id"()) AND "public"."is_company_staff"()));



ALTER TABLE "public"."pay_runs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."payments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "payroll_val_no_client_write" ON "public"."payroll_validation_logs" FOR INSERT WITH CHECK (false);



CREATE POLICY "payroll_val_select" ON "public"."payroll_validation_logs" FOR SELECT USING (("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"())));



ALTER TABLE "public"."payroll_validation_logs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."payslip_generations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "reminder_log_no_client_write" ON "public"."attendance_reminder_log" FOR INSERT WITH CHECK (false);



CREATE POLICY "reminder_log_select" ON "public"."attendance_reminder_log" FOR SELECT USING (("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"())));



CREATE POLICY "scheduler_runs_no_client_write" ON "public"."attendance_scheduler_runs" FOR INSERT WITH CHECK (false);



CREATE POLICY "scheduler_runs_select" ON "public"."attendance_scheduler_runs" FOR SELECT USING (("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"())));



ALTER TABLE "public"."secure_tokens" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "secure_tokens_deny_all" ON "public"."secure_tokens" USING (false) WITH CHECK (false);



CREATE POLICY "weekly_ot_no_client_write" ON "public"."weekly_overtime_records" USING (false) WITH CHECK (false);



CREATE POLICY "weekly_ot_select" ON "public"."weekly_overtime_records" FOR SELECT USING ((("employee_id" = "public"."my_employee_id"()) OR ("public"."is_company_staff"() AND ("company_id" = "public"."my_company_id"()))));



ALTER TABLE "public"."weekly_overtime_records" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "public"."company_is_demo"("p_company_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."company_is_demo"("p_company_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."company_is_demo"("p_company_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."company_is_demo"("p_company_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."employees_branch_same_company"() TO "anon";
GRANT ALL ON FUNCTION "public"."employees_branch_same_company"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."employees_branch_same_company"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



GRANT ALL ON FUNCTION "public"."is_company_staff"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_company_staff"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_company_staff"() TO "service_role";



GRANT ALL ON FUNCTION "public"."is_employee_portal_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_employee_portal_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_employee_portal_user"() TO "service_role";



GRANT ALL ON FUNCTION "public"."lock_expired_subscriptions"() TO "anon";
GRANT ALL ON FUNCTION "public"."lock_expired_subscriptions"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."lock_expired_subscriptions"() TO "service_role";



GRANT ALL ON FUNCTION "public"."my_company_id"() TO "anon";
GRANT ALL ON FUNCTION "public"."my_company_id"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."my_company_id"() TO "service_role";



GRANT ALL ON FUNCTION "public"."my_employee_id"() TO "anon";
GRANT ALL ON FUNCTION "public"."my_employee_id"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."my_employee_id"() TO "service_role";



GRANT ALL ON FUNCTION "public"."refresh_pay_run_totals"("p_pay_run_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."refresh_pay_run_totals"("p_pay_run_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."refresh_pay_run_totals"("p_pay_run_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."remove_invitee_signup_company"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."remove_invitee_signup_company"() TO "anon";
GRANT ALL ON FUNCTION "public"."remove_invitee_signup_company"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."remove_invitee_signup_company"() TO "service_role";



GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "service_role";



GRANT ALL ON TABLE "public"."api_keys" TO "anon";
GRANT ALL ON TABLE "public"."api_keys" TO "authenticated";
GRANT ALL ON TABLE "public"."api_keys" TO "service_role";



GRANT ALL ON TABLE "public"."attendance_records" TO "anon";
GRANT ALL ON TABLE "public"."attendance_records" TO "authenticated";
GRANT ALL ON TABLE "public"."attendance_records" TO "service_role";



GRANT ALL ON TABLE "public"."attendance_reminder_log" TO "anon";
GRANT ALL ON TABLE "public"."attendance_reminder_log" TO "authenticated";
GRANT ALL ON TABLE "public"."attendance_reminder_log" TO "service_role";



GRANT ALL ON TABLE "public"."attendance_scheduler_runs" TO "anon";
GRANT ALL ON TABLE "public"."attendance_scheduler_runs" TO "authenticated";
GRANT ALL ON TABLE "public"."attendance_scheduler_runs" TO "service_role";



GRANT ALL ON TABLE "public"."audit_log" TO "anon";
GRANT ALL ON TABLE "public"."audit_log" TO "authenticated";
GRANT ALL ON TABLE "public"."audit_log" TO "service_role";



GRANT ALL ON TABLE "public"."billing_events" TO "anon";
GRANT ALL ON TABLE "public"."billing_events" TO "authenticated";
GRANT ALL ON TABLE "public"."billing_events" TO "service_role";



GRANT ALL ON TABLE "public"."branches" TO "anon";
GRANT ALL ON TABLE "public"."branches" TO "authenticated";
GRANT ALL ON TABLE "public"."branches" TO "service_role";



GRANT ALL ON TABLE "public"."companies" TO "anon";
GRANT ALL ON TABLE "public"."companies" TO "authenticated";
GRANT ALL ON TABLE "public"."companies" TO "service_role";



GRANT ALL ON TABLE "public"."company_attendance_config" TO "anon";
GRANT ALL ON TABLE "public"."company_attendance_config" TO "authenticated";
GRANT ALL ON TABLE "public"."company_attendance_config" TO "service_role";



GRANT ALL ON TABLE "public"."company_members" TO "anon";
GRANT ALL ON TABLE "public"."company_members" TO "authenticated";
GRANT ALL ON TABLE "public"."company_members" TO "service_role";



GRANT ALL ON TABLE "public"."compliance_snapshots" TO "anon";
GRANT ALL ON TABLE "public"."compliance_snapshots" TO "authenticated";
GRANT ALL ON TABLE "public"."compliance_snapshots" TO "service_role";



GRANT ALL ON TABLE "public"."departments" TO "anon";
GRANT ALL ON TABLE "public"."departments" TO "authenticated";
GRANT ALL ON TABLE "public"."departments" TO "service_role";



GRANT ALL ON TABLE "public"."employee_auth_events" TO "anon";
GRANT ALL ON TABLE "public"."employee_auth_events" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_auth_events" TO "service_role";



GRANT ALL ON TABLE "public"."employee_change_requests" TO "anon";
GRANT ALL ON TABLE "public"."employee_change_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_change_requests" TO "service_role";



GRANT ALL ON TABLE "public"."employee_credentials" TO "anon";
GRANT ALL ON TABLE "public"."employee_credentials" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_credentials" TO "service_role";



GRANT ALL ON TABLE "public"."employee_otp_events" TO "anon";
GRANT ALL ON TABLE "public"."employee_otp_events" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_otp_events" TO "service_role";



GRANT ALL ON TABLE "public"."employee_otps" TO "anon";
GRANT ALL ON TABLE "public"."employee_otps" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_otps" TO "service_role";



GRANT ALL ON TABLE "public"."employee_salary_history" TO "anon";
GRANT ALL ON TABLE "public"."employee_salary_history" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_salary_history" TO "service_role";



GRANT ALL ON TABLE "public"."employees" TO "anon";
GRANT ALL ON TABLE "public"."employees" TO "authenticated";
GRANT ALL ON TABLE "public"."employees" TO "service_role";



GRANT ALL ON TABLE "public"."faqs" TO "anon";
GRANT ALL ON TABLE "public"."faqs" TO "authenticated";
GRANT ALL ON TABLE "public"."faqs" TO "service_role";



GRANT ALL ON TABLE "public"."leave_approval_events" TO "anon";
GRANT ALL ON TABLE "public"."leave_approval_events" TO "authenticated";
GRANT ALL ON TABLE "public"."leave_approval_events" TO "service_role";



GRANT ALL ON TABLE "public"."leave_balance_ledger" TO "anon";
GRANT ALL ON TABLE "public"."leave_balance_ledger" TO "authenticated";
GRANT ALL ON TABLE "public"."leave_balance_ledger" TO "service_role";



GRANT ALL ON TABLE "public"."leave_balances" TO "anon";
GRANT ALL ON TABLE "public"."leave_balances" TO "authenticated";
GRANT ALL ON TABLE "public"."leave_balances" TO "service_role";



GRANT ALL ON TABLE "public"."leave_policies" TO "anon";
GRANT ALL ON TABLE "public"."leave_policies" TO "authenticated";
GRANT ALL ON TABLE "public"."leave_policies" TO "service_role";



GRANT ALL ON TABLE "public"."leave_requests" TO "anon";
GRANT ALL ON TABLE "public"."leave_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."leave_requests" TO "service_role";



GRANT ALL ON TABLE "public"."notification_logs" TO "anon";
GRANT ALL ON TABLE "public"."notification_logs" TO "authenticated";
GRANT ALL ON TABLE "public"."notification_logs" TO "service_role";



GRANT ALL ON TABLE "public"."notification_preferences" TO "anon";
GRANT ALL ON TABLE "public"."notification_preferences" TO "authenticated";
GRANT ALL ON TABLE "public"."notification_preferences" TO "service_role";



GRANT ALL ON TABLE "public"."notifications" TO "anon";
GRANT ALL ON TABLE "public"."notifications" TO "authenticated";
GRANT ALL ON TABLE "public"."notifications" TO "service_role";



GRANT ALL ON TABLE "public"."overtime_records" TO "anon";
GRANT ALL ON TABLE "public"."overtime_records" TO "authenticated";
GRANT ALL ON TABLE "public"."overtime_records" TO "service_role";



GRANT ALL ON TABLE "public"."pay_run_lines" TO "anon";
GRANT ALL ON TABLE "public"."pay_run_lines" TO "authenticated";
GRANT ALL ON TABLE "public"."pay_run_lines" TO "service_role";



GRANT ALL ON TABLE "public"."pay_runs" TO "anon";
GRANT ALL ON TABLE "public"."pay_runs" TO "authenticated";
GRANT ALL ON TABLE "public"."pay_runs" TO "service_role";



GRANT ALL ON TABLE "public"."payments" TO "anon";
GRANT ALL ON TABLE "public"."payments" TO "authenticated";
GRANT ALL ON TABLE "public"."payments" TO "service_role";



GRANT ALL ON TABLE "public"."payroll_validation_logs" TO "anon";
GRANT ALL ON TABLE "public"."payroll_validation_logs" TO "authenticated";
GRANT ALL ON TABLE "public"."payroll_validation_logs" TO "service_role";



GRANT ALL ON TABLE "public"."payslip_generations" TO "anon";
GRANT ALL ON TABLE "public"."payslip_generations" TO "authenticated";
GRANT ALL ON TABLE "public"."payslip_generations" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."secure_tokens" TO "anon";
GRANT ALL ON TABLE "public"."secure_tokens" TO "authenticated";
GRANT ALL ON TABLE "public"."secure_tokens" TO "service_role";



GRANT ALL ON TABLE "public"."weekly_overtime_records" TO "anon";
GRANT ALL ON TABLE "public"."weekly_overtime_records" TO "authenticated";
GRANT ALL ON TABLE "public"."weekly_overtime_records" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







