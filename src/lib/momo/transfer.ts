import { randomUUID } from "crypto";
import { getMomoBaseUrl, type MomoCredentials } from "@/lib/momo/auth";

export type InitiateTransferInput = {
  credentials: MomoCredentials;
  accessToken: string;
  amount: number | string;
  currency: string;
  externalId: string;
  /** MSISDN without leading '+' */
  partyId: string;
};

function formatAmount(amount: number | string): string {
  const n = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid transfer amount: ${amount}`);
  }
  return n.toFixed(2);
}

function extractErrorMessage(status: number, bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) {
    return `MTN MoMo transfer failed (${status})`;
  }
  try {
    const json = JSON.parse(trimmed) as {
      message?: string;
      error?: string;
      error_description?: string;
    };
    const msg =
      json.message || json.error_description || json.error || trimmed.slice(0, 240);
    return `MTN MoMo transfer failed (${status}): ${msg}`;
  } catch {
    return `MTN MoMo transfer failed (${status}): ${trimmed.slice(0, 240)}`;
  }
}

/**
 * Initiate a MoMo disbursement transfer. Returns the X-Reference-Id UUID.
 * Caller should persist the id and set line status to processing.
 */
export async function initiateTransfer(
  input: InitiateTransferInput,
): Promise<string> {
  const { credentials, accessToken } = input;
  const subscriptionKey = String(credentials.subscription_key ?? "").trim();
  const targetEnvironment = String(credentials.target_environment ?? "").trim();
  const partyId = String(input.partyId ?? "").replace(/^\+/, "").trim();
  const externalId = String(input.externalId ?? "").trim();
  const currency = String(input.currency ?? "USD").trim().toUpperCase();

  if (!accessToken) throw new Error("Missing MoMo access token");
  if (!subscriptionKey || !targetEnvironment) {
    throw new Error("Incomplete MoMo credentials for transfer");
  }
  if (!partyId) throw new Error("Missing payee MSISDN");
  if (!externalId) throw new Error("Missing externalId");

  const referenceId = randomUUID();
  const baseUrl = getMomoBaseUrl(credentials.environment);
  const body = {
    amount: formatAmount(input.amount),
    currency,
    externalId,
    payee: {
      partyIdType: "MSISDN",
      partyId,
    },
    payerMessage: "Salary - SlipDesk",
    payeeNote: "Payroll Disbursement",
  };

  const res = await fetch(`${baseUrl}/disbursement/v1_0/transfer`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "X-Reference-Id": referenceId,
      "X-Target-Environment": targetEnvironment,
      "Ocp-Apim-Subscription-Key": subscriptionKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(extractErrorMessage(res.status, bodyText));
  }

  return referenceId;
}
