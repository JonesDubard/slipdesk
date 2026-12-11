import { existsSync, readFileSync } from "fs";
import { resolve } from "path";

export type E2eCredentials = {
  admin: { email: string; password: string; userId: string };
  partner: {
    email: string;
    password: string;
    userId: string;
    accountManagerId: string;
    name: string;
  };
  client: { email: string; password: string; userId: string };
  company: { id: string; name: string };
  payment: { id: string; amount: number };
};

export const CREDENTIALS_PATH = resolve(
  process.cwd(),
  "e2e/.auth/credentials.json",
);

export function loadCredentials(): E2eCredentials {
  if (!existsSync(CREDENTIALS_PATH)) {
    throw new Error(
      `Missing ${CREDENTIALS_PATH}. Run Playwright globalSetup (local Supabase must be up).`,
    );
  }
  return JSON.parse(readFileSync(CREDENTIALS_PATH, "utf8")) as E2eCredentials;
}
