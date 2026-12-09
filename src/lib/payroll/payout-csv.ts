import { normalizeLiberianPhone } from "@/lib/employee-portal/phone";

export type PayoutProvider = "mtn_momo" | "orange_money";

export type PayoutCsvLineInput = {
  employeeNumber: string;
  fullName: string;
  paymentMethod: string;
  momoNumber: string;
  /** Optional fallback wallet / contact phone (E.164 or national). */
  phoneE164?: string | null;
  netPay: number;
  currency: string;
};

export type PayoutExcludeReason =
  | "wrong_provider"
  | "bank_or_cash"
  | "invalid_phone"
  | "zero_or_negative_net";

export type GeneratePayoutCsvResult = {
  csv: string;
  fileName: string;
  included: PayoutCsvLineInput[];
  excluded: Array<{
    employeeNumber: string;
    reason: PayoutExcludeReason;
  }>;
  totals: { count: number; amountByCurrency: Record<string, number> };
};

const CSV_HEADERS = [
  "Recipient Phone Number",
  "Amount",
  "Currency",
  "Reference",
] as const;

/** Normalize / validate wallet phone to E.164 (+231… or other +CC). */
export function normalizePayoutPhone(
  momoNumber: string,
  phoneE164?: string | null,
): string | null {
  const candidates = [momoNumber, phoneE164 ?? ""].map((s) =>
    String(s ?? "").trim(),
  );

  for (const raw of candidates) {
    if (!raw) continue;
    const stripped = raw.replace(/[\s\-().]/g, "");

    const liberian = normalizeLiberianPhone(stripped);
    if (liberian) return liberian;

    // Already E.164 with a country code (+ and 8–15 digits total)
    if (/^\+[1-9]\d{7,14}$/.test(stripped)) {
      return stripped;
    }

    // Digits-only international without +: 10–15 digits, not a bare national 0…
    const digits = stripped.replace(/\D/g, "");
    if (
      digits.length >= 10 &&
      digits.length <= 15 &&
      !digits.startsWith("0") &&
      /^[1-9]/.test(digits)
    ) {
      // Prefer Liberian when 231…
      if (digits.startsWith("231") && digits.length >= 11) {
        return `+${digits}`;
      }
      // Too short / ambiguous national forms already failed normalizeLiberianPhone
      if (digits.length >= 11) return `+${digits}`;
    }
  }

  return null;
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function shortRunId(payRunId: string): string {
  return payRunId.replace(/-/g, "").slice(0, 8).toUpperCase();
}

function buildReference(payRunId: string, employeeNumber: string): string {
  const emp = String(employeeNumber || "UNK").replace(/[^a-zA-Z0-9_-]/g, "");
  return `SD-${shortRunId(payRunId)}-${emp || "UNK"}`;
}

export function generatePayoutCSV(
  payRunId: string,
  provider: PayoutProvider,
  lines: PayoutCsvLineInput[],
): GeneratePayoutCsvResult {
  const included: PayoutCsvLineInput[] = [];
  const excluded: GeneratePayoutCsvResult["excluded"] = [];
  const amountByCurrency: Record<string, number> = {};
  const dataRows: string[] = [];

  for (const line of lines) {
    const pm = String(line.paymentMethod || "cash");

    if (pm === "bank_transfer" || pm === "cash") {
      excluded.push({ employeeNumber: line.employeeNumber, reason: "bank_or_cash" });
      continue;
    }

    if (pm !== provider) {
      if (pm === "mtn_momo" || pm === "orange_money") {
        excluded.push({ employeeNumber: line.employeeNumber, reason: "wrong_provider" });
      } else {
        excluded.push({ employeeNumber: line.employeeNumber, reason: "bank_or_cash" });
      }
      continue;
    }

    const net = Number(line.netPay);
    if (!Number.isFinite(net) || net <= 0) {
      excluded.push({
        employeeNumber: line.employeeNumber,
        reason: "zero_or_negative_net",
      });
      continue;
    }

    const phone = normalizePayoutPhone(line.momoNumber, line.phoneE164);
    if (!phone) {
      excluded.push({ employeeNumber: line.employeeNumber, reason: "invalid_phone" });
      continue;
    }

    const currency = String(line.currency || "LRD").toUpperCase();
    const amount = net.toFixed(2);
    const reference = buildReference(payRunId, line.employeeNumber);

    dataRows.push(
      [
        csvEscape(phone),
        csvEscape(amount),
        csvEscape(currency),
        csvEscape(reference),
      ].join(","),
    );

    included.push(line);
    amountByCurrency[currency] = (amountByCurrency[currency] ?? 0) + net;
  }

  const csv = `${CSV_HEADERS.join(",")}\r\n${dataRows.join("\r\n")}${dataRows.length ? "\r\n" : ""}`;
  const stamp = new Date().toISOString().slice(0, 10);
  const providerSlug = provider === "mtn_momo" ? "momo" : "orange";
  const fileName = `slipdesk-${providerSlug}-payrun-${shortRunId(payRunId)}-${stamp}.csv`;

  return {
    csv,
    fileName,
    included,
    excluded,
    totals: { count: included.length, amountByCurrency },
  };
}
