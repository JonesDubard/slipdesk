import { existsSync, readFileSync } from "fs";
import { resolve } from "path";

/** Well-known local Supabase demo keys (supabase start defaults). */
export const LOCAL_SUPABASE_URL = "http://127.0.0.1:54331";
export const LOCAL_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
export const LOCAL_SERVICE_ROLE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

export const E2E_ADMIN_EMAIL = "e2e-admin@slipdesk.test";
export const E2E_PARTNER_EMAIL = "e2e-partner@slipdesk.test";
export const E2E_CLIENT_EMAIL = "e2e-client@slipdesk.test";
export const E2E_PASSWORD = "E2eTestPass123!";
export const E2E_COMPANY_NAME = "Acme Corp";
export const E2E_PAYMENT_AMOUNT = 100;

export const E2E_COMPANY_ID = "b0000000-0000-4000-8000-0000000000e2";
export const E2E_PAYMENT_ID = "b0000000-0000-4000-8000-0000000000f1";

function loadDotEnvFile(filePath: string) {
  if (!existsSync(filePath)) return;
  const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = val;
  }
}

/** Prefer env; fall back to .env / .env.local; then local Supabase defaults. */
export function resolveE2eEnv() {
  const root = resolve(process.cwd());
  loadDotEnvFile(resolve(root, ".env"));
  loadDotEnvFile(resolve(root, ".env.local"));

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || LOCAL_SUPABASE_URL;
  const serviceRole =
    process.env.SUPABASE_SERVICE_ROLE_KEY || LOCAL_SERVICE_ROLE_KEY;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || LOCAL_ANON_KEY;
  const adminEmail =
    process.env.SLIPDESK_ADMIN_EMAIL?.trim() || E2E_ADMIN_EMAIL;

  // Ensure designated-admin bootstrap matches the seeded admin user.
  process.env.SLIPDESK_ADMIN_EMAIL = adminEmail;
  process.env.NEXT_PUBLIC_SUPABASE_URL = url;
  process.env.SUPABASE_SERVICE_ROLE_KEY = serviceRole;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = anon;

  return { url, serviceRole, anon, adminEmail };
}
