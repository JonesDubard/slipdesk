import type { CompanyMomoCredentialsRow } from "@/lib/supabase/types";

const SANDBOX_BASE_URL = "https://sandbox.momodeveloper.mtn.com";

export type MomoCredentials = Pick<
  CompanyMomoCredentialsRow,
  | "environment"
  | "user_id"
  | "credential_token"
  | "subscription_key"
  | "target_environment"
>;

/** Sandbox host vs production `MOMO_BASE_URL` for disbursement APIs. */
export function getMomoBaseUrl(
  environment: CompanyMomoCredentialsRow["environment"],
): string {
  if (environment === "sandbox") {
    return SANDBOX_BASE_URL;
  }
  const base = String(process.env.MOMO_BASE_URL ?? "").trim().replace(/\/$/, "");
  if (!base) {
    throw new Error(
      "MOMO_BASE_URL is not configured for production MoMo credentials",
    );
  }
  return base;
}

function extractErrorMessage(status: number, bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) {
    return `MTN MoMo token request failed (${status})`;
  }
  try {
    const json = JSON.parse(trimmed) as {
      message?: string;
      error?: string;
      error_description?: string;
    };
    const msg =
      json.message || json.error_description || json.error || trimmed.slice(0, 240);
    return `MTN MoMo token request failed (${status}): ${msg}`;
  } catch {
    return `MTN MoMo token request failed (${status}): ${trimmed.slice(0, 240)}`;
  }
}

/**
 * Obtain a disbursement OAuth access token using per-company MoMo credentials.
 * ONE API Basic auth (userId:credentialToken) — also works against the sandbox.
 */
export async function getMomoAccessToken(
  credentials: MomoCredentials,
): Promise<string> {
  const userId = String(credentials.user_id ?? "").trim();
  const credentialToken = String(credentials.credential_token ?? "").trim();
  const subscriptionKey = String(credentials.subscription_key ?? "").trim();
  const targetEnvironment = String(credentials.target_environment ?? "").trim();

  if (!userId || !credentialToken || !subscriptionKey || !targetEnvironment) {
    throw new Error("Incomplete MoMo credentials");
  }

  const baseUrl = getMomoBaseUrl(credentials.environment);
  const basic = Buffer.from(`${userId}:${credentialToken}`).toString("base64");

  const res = await fetch(`${baseUrl}/disbursement/token/`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Ocp-Apim-Subscription-Key": subscriptionKey,
      "X-Target-Environment": targetEnvironment,
      "Content-Length": "0",
    },
  });

  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(extractErrorMessage(res.status, bodyText));
  }

  let parsed: { access_token?: string };
  try {
    parsed = JSON.parse(bodyText) as { access_token?: string };
  } catch {
    throw new Error("MTN MoMo token response was not valid JSON");
  }

  const token = String(parsed.access_token ?? "").trim();
  if (!token) {
    throw new Error("MTN MoMo token response missing access_token");
  }
  return token;
}
