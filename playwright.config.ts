import { defineConfig, devices } from "@playwright/test";
import {
  LOCAL_ANON_KEY,
  LOCAL_SERVICE_ROLE_KEY,
  LOCAL_SUPABASE_URL,
  resolveE2eEnv,
} from "./e2e/fixtures/env";

const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const e2eEnv = resolveE2eEnv();

// Always prefer the local Supabase stack for E2E (override production .env).
const supabaseUrl = process.env.E2E_SUPABASE_URL || LOCAL_SUPABASE_URL;
const anonKey = process.env.E2E_SUPABASE_ANON_KEY || LOCAL_ANON_KEY;
const serviceRole =
  process.env.E2E_SUPABASE_SERVICE_ROLE_KEY || LOCAL_SERVICE_ROLE_KEY;
const adminEmail = process.env.SLIPDESK_ADMIN_EMAIL || e2eEnv.adminEmail;

process.env.NEXT_PUBLIC_SUPABASE_URL = supabaseUrl;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = anonKey;
process.env.SUPABASE_SERVICE_ROLE_KEY = serviceRole;
process.env.SLIPDESK_ADMIN_EMAIL = adminEmail;
process.env.NEXT_PUBLIC_APP_URL = process.env.NEXT_PUBLIC_APP_URL || baseURL;

const webServerEnv = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
  SUPABASE_SERVICE_ROLE_KEY: serviceRole,
  SLIPDESK_ADMIN_EMAIL: adminEmail,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  E2E_BASE_URL: baseURL,
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [["list"]],
  timeout: 90_000,
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Honor PORT from E2E_BASE_URL when set (avoids clashing with a local `next dev`).
    command: (() => {
      try {
        const port = new URL(baseURL).port || "3000";
        return port === "3000" ? "npm run start" : `npx next start -p ${port}`;
      } catch {
        return "npm run start";
      }
    })(),
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: webServerEnv,
  },
});
