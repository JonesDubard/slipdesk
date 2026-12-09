# CSV Payout Export (Phase 1) — Architecture

**Status:** Design only — no application code in this phase.  
**Goal:** Let HR/Finance download a MoMo- or Orange-portal-ready CSV from a finalized pay run, upload it themselves in the provider’s business portal, then mark the run paid and notify employees — without SlipDesk calling MTN/Orange APIs.

---

## Existing state (verified)

| Capability | Present? | Location |
|------------|----------|----------|
| Human-readable “Payroll Disbursement” CSV/Excel/PDF | Yes | [`src/app/(dashboard)/reports/page.tsx`](../src/app/(dashboard)/reports/page.tsx), [`src/lib/reports/disbursement.ts`](../src/lib/reports/disbursement.ts) |
| Placeholder MoMo/bank column builders | Lib only (not portal-validated, not UI-wired) | `mobileMoneyDisbursementRows` / `bankDisbursementRows` in `disbursement.ts` |
| Validated MTN/Orange **business portal** bulk upload CSV | **No** | — |
| Async MoMo API disbursement | Scaffold mention only | [`supabase/migrations/0030_async_jobs.sql`](../supabase/migrations/0030_async_jobs.sql) |

**Schema facts that drive this design:**

- `pay_runs.status`: `draft` \| `review` \| `approved` \| `locked` \| `archived` \| `paid`
- UI today advances `approved` → **Mark as Paid** (`payroll:release` / audit `payroll.release`) via [`finalize/route.ts`](../src/app/api/payroll/runs/[id]/finalize/route.ts), which writes `pay_run_lines` and sets `status = paid`.
- Payout destination lives on **`employees`**, not on `pay_run_lines`: `payment_method` (`bank_transfer` \| `mtn_momo` \| `orange_money` \| `cash`), `momo_number`. Lines are joined to employees at report time ([`map-finalized-line.ts`](../src/lib/payroll/map-finalized-line.ts)).

Phase 1 therefore builds a **new** portal-upload export path; it must not be confused with the existing Reports disbursement table export.

---

## 1. Database & State Changes

### Recommendation (Phase 1)

**Do not add a new status value** (`exported` / `disbursement_pending`). Keep the existing status machine and add soft state on `pay_runs`:

```sql
alter table public.pay_runs
  add column if not exists disbursement_exported_at timestamptz,
  add column if not exists disbursement_export_meta jsonb not null default '{}'::jsonb;
```

Suggested `disbursement_export_meta` shape (last successful export only):

```json
{
  "provider": "mtn_momo",
  "line_count": 42,
  "excluded_count": 7,
  "skipped_invalid_phone": 2,
  "total_amount": 18500.5,
  "currency_breakdown": { "LRD": 12000, "USD": 6500.5 },
  "exported_by": "<auth user uuid>",
  "file_name": "slipdesk-momo-payrun-<id>-2026-04-30.csv"
}
```

### Why columns, not a `disbursement_exports` table?

| Approach | Verdict |
|----------|---------|
| Columns on `pay_runs` | **Chosen for Phase 1.** Files are never stored; we only need “was an export generated, by whom, for which provider, how many lines.” One last-export snapshot is enough for the checklist UI and audit cross-check. |
| `disbursement_exports` history table | Defer to Phase 2 if product needs re-download history, multi-provider exports per run, or dispute trails. Audit log already records each export event. |

### Lifecycle (approved → paid)

```text
draft → review → approved
                    │
                    ├─[optional] Export MTN CSV / Export Orange CSV
                    │            sets disbursement_exported_at + meta
                    │            audit: payroll.export_disbursement_csv
                    │
                    └─ Mark as Paid (existing finalize)
                       status = paid; notify payslips
```

- **Bank/cash-only runs:** Export buttons remain available but show “0 MoMo lines”; Mark as Paid stays allowed without export.
- **Runs with MoMo/Orange lines:** UI **strongly encourages** export before Mark as Paid (checklist incomplete warning). Soft gate in Phase 1 (confirm dialog), not a hard DB constraint — Finance may pay cash/bank residual offline.
- **Re-export:** Allowed while `status = approved` (and optionally while `paid` for reconciliation). Each export refreshes `disbursement_exported_at` / meta and writes a new audit row.

### Linking file ↔ pay run

The CSV itself carries the link in the **Reference** column (e.g. `SD-{pay_run_id_short}-{employee_number}`). Server state is only the timestamp + meta on `pay_runs` plus `audit_log.entity_id = pay_run.id`. No blob storage, no signed URL.

---

## 2. CSV Formatting Logic

### Target columns (Phase 1 portal upload)

Both providers get the same logical columns (provider-specific header labels can differ if portal templates diverge later):

| Column | Source | Notes |
|--------|--------|--------|
| Recipient Phone Number | Normalized E.164 from `employees.momo_number` (fallback: `phone_e164` / `phone` only if clearly MoMo wallet) | Liberian mobiles: prefer `+231…` |
| Amount | `pay_run_lines.net_pay` | 2 decimal places; never recalculate payroll |
| Currency | `pay_run_lines.currency` | `LRD` or `USD` as stored on the line |
| Reference / Note | `SD-{shortRunId}-{employee_number}` | Stable, unique per line within the run |

**Split files by provider:** one CSV for `mtn_momo`, one for `orange_money`. Portals are separate; mixing recipients is rejected by operators.

### Utility API (proposed)

```ts
// src/lib/payroll/payout-csv.ts (Phase 1 implementation — not in this doc)

type PayoutProvider = "mtn_momo" | "orange_money";

type PayoutCsvLineInput = {
  employeeNumber: string;
  fullName: string;
  paymentMethod: string;
  momoNumber: string;
  netPay: number;
  currency: string;
};

type GeneratePayoutCsvResult = {
  csv: string;                 // full file body including header row
  fileName: string;
  included: PayoutCsvLineInput[];
  excluded: Array<{
    employeeNumber: string;
    reason: "wrong_provider" | "bank_or_cash" | "invalid_phone" | "zero_or_negative_net";
  }>;
  totals: { count: number; amountByCurrency: Record<string, number> };
};

function generatePayoutCSV(
  payRunId: string,
  provider: PayoutProvider,
  lines: PayoutCsvLineInput[],
): GeneratePayoutCsvResult;
```

Implementation rules:

1. **Include** only rows where `paymentMethod === provider`.
2. **Exclude** `bank_transfer`, `cash`, and the other MoMo provider from that file.
3. **Normalize phone** with the existing Liberian phone helper (same path as portal auth). Accept already-E.164 `+231…`; reject empty, non-numeric garbage, landlines if detectable, and numbers that cannot normalize to E.164.
4. **Invalid phones:** omit from CSV; list in `excluded` and surface in the UI as “N employees skipped — fix wallets before re-export.” Do not invent or pad numbers.
5. **Amounts:** use finalized `net_pay` only (same invariant as Reports: no recalc).
6. **Encoding:** UTF-8, comma-separated, CRLF or LF consistently; quote fields that contain commas. No BOM unless a provider template later requires it.

Reuse join pattern from [`mapFinalizedPayrollLine`](../src/lib/payroll/map-finalized-line.ts) / consolidated reports so export always reads **persisted** `pay_run_lines` + current employee wallet fields. **Caveat:** if HR changes `momo_number` after finalize but before export, the CSV reflects the **current** employee wallet (intent: pay the wallet on file at payout time). Document that in the checklist copy.

### Relation to existing `disbursement.ts`

Keep `disbursementReport*` as the human report. Replace or wrap the **placeholder** `mobileMoneyDisbursement*` builders with `generatePayoutCSV` when implementing — do not ship placeholder columns to production MoMo portals.

---

## 3. UI/UX Flow

### Where the button lives

Primary surface: **Payroll** page ([`src/app/(dashboard)/payroll/page.tsx`](../src/app/(dashboard)/payroll/page.tsx)) when the active run is `approved` (and still visible after `paid` as “Re-download payout CSV” for reconciliation).

Do **not** put the portal upload file only on Reports — Reports already has a different “Payroll Disbursement” human export. Optionally add a secondary link from Reports (“Portal upload CSV → open Payroll checklist”) later.

### Manual Disbursement Checklist (approved runs)

Show a single panel above or beside the existing **Mark as Paid** control:

1. **Review MoMo / Orange recipients** — counts by provider; link to fix employee wallets if `excluded` has invalid phones.
2. **Download MTN MoMo CSV** / **Download Orange Money CSV** — separate buttons; disabled with explanation when count is 0.
3. **Upload in provider portal** — static instructions (open MTN MoMo Business / Orange Money Business → bulk pay → upload file). SlipDesk does not deep-link into portals in Phase 1.
4. **Mark as Paid & notify** — existing finalize + payslip notify path. If MoMo/Orange lines exist and `disbursement_exported_at` is null, show confirm: “You have not exported a payout CSV yet. Continue anyway?”

Post-download microcopy (inline, not a modal that blocks):

> Upload this file in your MoMo / Orange business portal. When the portal confirms payment, return here and click **Mark as Paid** to release payslips.

### States

| Condition | UI |
|-----------|-----|
| `approved`, never exported | Checklist steps 1–4; step 2 emphasized |
| `approved`, exported | Step 2 shows check + timestamp + provider; Mark as Paid primary |
| `paid` | Checklist collapsed; “Re-download CSV” available; Mark as Paid hidden |

### Permissions in UI

Gate export buttons with `payroll:release` (same as Mark as Paid today): **`company_owner`** and **`finance_manager`** ([`rbac.ts`](../src/lib/rbac.ts)). Payroll officers can view counts but not download portal CSVs.

---

## 4. Security & Audit

### Authorization

- **Export API** (recommended: `GET` or `POST /api/payroll/runs/[id]/payout-csv?provider=mtn_momo|orange_money`):
  - Authenticated staff session.
  - Require `payroll:release` (owner / finance manager).
  - Tenant-scope: run’s `company_id` must match `my_company_id()` / existing payroll access helpers ([`resolve-payroll-access.ts`](../src/lib/payroll/resolve-payroll-access.ts)).
- Never expose export behind `report:export` alone — that permission is wider (includes payroll officers).

### Audit

Extend `AuditAction` with:

`payroll.export_disbursement_csv`

Write via server-side audit helper on every successful export:

- `entity_type`: `pay_run`
- `entity_id`: pay run UUID
- `new_value`: `{ provider, line_count, excluded_count, file_name, total_amount }` (no full phone list in audit payload)

Aligns with existing `domain.verb` naming (`payroll.release`, `payroll.approve`).

### No server-side file storage

- Generate CSV **in memory** in the route handler (or pure lib → `Response` body).
- Response headers: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="…"`.
- Do **not** write to disk, Supabase Storage, or the jobs table payload.
- Client may use blob download from the fetch response; either way the authoritative generation stays server-side so RBAC + audit cannot be bypassed by a pure client export of wallet data.

### Data minimization

- CSV contains phone, amount, currency, reference — not TIN, NASSCORP, or bank account numbers.
- Excluded-row details stay in the JSON API envelope / UI, not in the downloaded file.

---

## Implementation sketch (next phase — out of scope here)

1. Migration: `disbursement_exported_at` + `disbursement_export_meta` on `pay_runs`.
2. `src/lib/payroll/payout-csv.ts` — `generatePayoutCSV` + phone validation.
3. `POST/GET /api/payroll/runs/[id]/payout-csv` — auth, generate, audit, update meta, stream body.
4. Payroll UI checklist + dual download buttons + soft gate on Mark as Paid.
5. Tests: include/exclude by provider, invalid phone, zero net, audit action, RBAC denial for `payroll_officer`.
6. Optionally deprecate UI use of placeholder `mobileMoneyDisbursementRows` for anything labeled “portal upload.”

---

## Open product confirmations (non-blocking for Phase 1 build)

1. Final MTN vs Orange **exact header strings** from a sample portal template (columns above are the logical contract; labels may need a one-line tweak).
2. Whether USD lines are accepted in-portal or must be converted to LRD before upload (Phase 1 exports currency as stored on the line).
