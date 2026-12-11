import { test, expect } from "@playwright/test";
import { loginAsPartner } from "./fixtures/auth";
import { loadCredentials } from "./fixtures/credentials";

test.describe.configure({ mode: "serial" });

test.describe("Partner workspace flow", () => {
  test("lands on partner dashboard with assigned client", async ({ page }) => {
    const creds = loadCredentials();
    await loginAsPartner(page);
    await expect(page).toHaveURL(/\/partner/);
    await expect(
      page.getByRole("heading", { name: "Partner Dashboard" }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("My Clients")).toBeVisible();
    await expect(page.getByText(creds.company.name).first()).toBeVisible();
  });

  test("enter workspace and return to partner dashboard", async ({ page }) => {
    const creds = loadCredentials();
    await loginAsPartner(page);

    await page.getByRole("button", { name: "Enter Workspace" }).first().click();
    await page.waitForURL(/\/payroll/, { timeout: 30_000 });
    await expect(page).toHaveURL(/\/payroll/);

    await expect(
      page.getByRole("button", { name: /Back to Partner Dashboard/i }),
    ).toBeVisible({ timeout: 15_000 });

    // Partner must not see platform admin nav.
    await expect(page.getByText("Admin: Overview")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Admin:/i })).toHaveCount(0);

    // Billing is blocked for payroll_officer / partner shell.
    await page.goto("/billing", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    const onBilling = page.url().includes("/billing");
    if (onBilling) {
      await expect(
        page.getByText(/managed by the company owner|cannot view or change/i),
      ).toBeVisible({ timeout: 10_000 });
    } else {
      await expect(page).toHaveURL(/\/(partner|payroll|dashboard)/);
    }

    // Re-enter payroll shell if bounced, then leave.
    if (!page.url().includes("/payroll")) {
      await page.goto("/partner", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Enter Workspace" }).first().click();
      await page.waitForURL(/\/payroll/, { timeout: 30_000 });
    }

    await page
      .getByRole("button", { name: /Back to Partner Dashboard/i })
      .click();
    await page.waitForURL(/\/partner/, { timeout: 30_000 });
    await expect(page).toHaveURL(/\/partner/);
    await expect(page.getByText(creds.company.name).first()).toBeVisible();
  });

  test("cannot open /admin as partner", async ({ page }) => {
    await loginAsPartner(page);
    await page.goto("/admin", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2000);
    await expect(page).not.toHaveURL(/\/admin(\/|$)/);
    await expect(page).toHaveURL(/\/partner/);
  });
});
