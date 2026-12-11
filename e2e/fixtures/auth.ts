import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { loadCredentials } from "./credentials";

async function loginWithPassword(
  page: Page,
  email: string,
  password: string,
  expectPath: RegExp,
) {
  await page.goto("/login", { waitUntil: "domcontentloaded" });

  // Ensure Sign In tab (not Create Account).
  const signInTab = page.locator("button").filter({ hasText: /^Sign In$/ }).first();
  await signInTab.click();

  await page.getByPlaceholder("admin@company.lr").fill(email);
  await page.locator('input[type="password"]').fill(password);

  // Submit is the green full-width button (last "Sign In" on the card).
  await page
    .locator("button")
    .filter({ hasText: /^Sign In$/ })
    .last()
    .click();

  try {
    await page.waitForURL(expectPath, { timeout: 45_000 });
  } catch (err) {
    const msg = (
      await page.locator("p.text-xs.text-red-600").first().textContent().catch(() => null)
    )?.trim();
    throw new Error(msg || (err instanceof Error ? err.message : "Login failed"));
  }
}

export async function loginAsAdmin(page: Page) {
  const creds = loadCredentials();
  await loginWithPassword(
    page,
    creds.admin.email,
    creds.admin.password,
    /\/admin(\/|$|\?)/,
  );
  await expect(page).toHaveURL(/\/admin/);
}

export async function loginAsPartner(page: Page, email?: string) {
  const creds = loadCredentials();
  await loginWithPassword(
    page,
    email ?? creds.partner.email,
    creds.partner.password,
    /\/(partner|dashboard)(\/|$|\?)/,
  );
  if (!page.url().includes("/partner")) {
    await page.waitForURL(/\/partner(\/|$|\?)/, { timeout: 30_000 });
  }
  await expect(page).toHaveURL(/\/partner/);
}

export async function loginAsClient(page: Page, email?: string) {
  const creds = loadCredentials();
  await loginWithPassword(
    page,
    email ?? creds.client.email,
    creds.client.password,
    /\/(dashboard|employees|payroll|organization)(\/|$|\?)/,
  );
}
