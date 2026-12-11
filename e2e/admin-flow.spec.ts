import { test, expect } from "@playwright/test";
import { loginAsAdmin } from "./fixtures/auth";
import { loadCredentials } from "./fixtures/credentials";
import { getPartnerEstBonus } from "./fixtures/db";

test.describe.configure({ mode: "serial" });

test.describe("Admin CRM & manual payments", () => {
  test("platform overview metrics are visible", async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/admin", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Platform Overview")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("Total Platform Revenue")).toBeVisible();
    await expect(page.getByText("Total Companies")).toBeVisible();
    await expect(page.getByText("Total Employees Processed")).toBeVisible();
    await expect(page.getByText("Total Payroll Volume")).toBeVisible();
    await expect(page.getByText("Pending Payments", { exact: true })).toBeVisible();
  });

  test("invite Account Manager appears in partners table", async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/admin/partners", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: "Account Managers" }),
    ).toBeVisible({ timeout: 20_000 });

    const inviteEmail = `e2e-invite-${Date.now()}@slipdesk.test`;
    await page.getByRole("button", { name: /Invite Account Manager/i }).click();
    await expect(page.getByPlaceholder("Full name")).toBeVisible();
    await page.getByPlaceholder("Full name").fill("Invited Partner");
    await page.getByPlaceholder("Email").fill(inviteEmail);
    await page.getByRole("button", { name: "Send invite" }).click();

    // Invite email may be skipped on CI (no SMTP) — API falls back to createUser.
    await expect(
      page.getByText(/Invitation sent|Account Manager added|Linked existing user/i),
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      page.locator("table").getByText(inviteEmail),
    ).toBeVisible({ timeout: 15_000 });
  });

  test("confirm pending payment and update partner Est. Bonus", async ({
    page,
  }) => {
    const creds = loadCredentials();
    await loginAsAdmin(page);

    await page.goto("/admin/payments", { waitUntil: "domcontentloaded" });
    await expect(page.getByText(/Pending \(/)).toBeVisible({ timeout: 20_000 });

    const acmeCard = page
      .locator("div")
      .filter({ hasText: creds.company.name })
      .filter({ has: page.getByRole("button", { name: "Confirm" }) })
      .first();
    await expect(acmeCard).toBeVisible({ timeout: 15_000 });
    await acmeCard.getByRole("button", { name: "Confirm" }).click();

    await expect(
      page.getByText(/Payment confirmed/i),
    ).toBeVisible({ timeout: 20_000 });

    await page.goto("/admin/partners", { waitUntil: "domcontentloaded" });
    await expect(page.getByText(creds.partner.name)).toBeVisible({
      timeout: 20_000,
    });

    const expectedBonus = await getPartnerEstBonus(creds.partner.accountManagerId);
    const fmt = `$${expectedBonus.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

    // Seeded payment amount * 10% should be reflected for the partner row.
    expect(expectedBonus).toBeGreaterThanOrEqual(creds.payment.amount * 0.1);
    const partnerRow = page
      .locator("tr")
      .filter({ hasText: creds.partner.email })
      .first();
    await expect(partnerRow).toBeVisible();
    await expect(partnerRow.getByText(fmt)).toBeVisible();
  });
});
