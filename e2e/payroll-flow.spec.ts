import { test, expect } from "@playwright/test";
import { loginAsClient } from "./fixtures/auth";
import { loadCredentials } from "./fixtures/credentials";
import { findPayslipEmailJob } from "./fixtures/db";

test.describe.configure({ mode: "serial" });

test.describe("Payroll execution", () => {
  test("add employee, run payroll, email payslips, enqueue job", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const creds = loadCredentials();
    await loginAsClient(page);

    // ── Add employee ─────────────────────────────────────────────────────
    await page.goto("/employees", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("button", { name: /Add Employee/i }).first(),
    ).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /Add Employee/i }).first().click();
    await expect(page.getByText("New Employee")).toBeVisible();

    const empFirst = `E2E${Date.now().toString().slice(-4)}`;
    await page.getByPlaceholder("Moses").fill(empFirst);
    await page.getByPlaceholder("Kollie").fill("Worker");

    await page.getByRole("button", { name: "Pay Settings" }).click();
    await page.getByPlaceholder("8.50").fill("10");
    await page.getByPlaceholder("173.33").fill("173.33");

    await page.getByRole("button", { name: "Payment" }).click();
    await page
      .locator("select")
      .filter({ has: page.locator('option[value="mtn_momo"]') })
      .selectOption("mtn_momo");
    await page.getByPlaceholder("0770000000").fill("0770000000");

    await page.getByRole("button", { name: "Add Employee" }).last().click();
    await expect(page.getByText(new RegExp(empFirst)).first()).toBeVisible({
      timeout: 20_000,
    });

    // ── Create pay run ───────────────────────────────────────────────────
    page.on("dialog", async (dialog) => {
      await dialog.accept();
    });

    await page.goto("/payroll", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Payroll" })).toBeVisible({
      timeout: 20_000,
    });

    // Leave any completed run and open the setup screen.
    const newRunBtn = page.getByRole("button", { name: /New Pay Run/i });
    if (await newRunBtn.isVisible().catch(() => false)) {
      await newRunBtn.click();
    }

    const startBtn = page.getByRole("button", { name: /Start Pay Run/i });
    await expect(startBtn).toBeVisible({ timeout: 30_000 });
    await expect(startBtn).toContainText(/[1-9]\d* employees/);
    await startBtn.click();

    await expect(page.getByText("Gross", { exact: true }).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText("Income Tax", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Net Pay", { exact: true }).first()).toBeVisible();

    // ── Advance workflow to Paid ─────────────────────────────────────────
    const submit = page.getByRole("button", { name: /Submit for Review/i });
    if (await submit.isVisible().catch(() => false)) {
      await submit.click();
      await expect(page.getByText("In Review").first()).toBeVisible({
        timeout: 15_000,
      });
    }

    const approve = page.getByRole("button", { name: /Approve Pay Run/i });
    if (await approve.isVisible().catch(() => false)) {
      await approve.click();
      await expect(page.getByText("Approved").first()).toBeVisible({
        timeout: 15_000,
      });
    }

    const markPaid = page.getByRole("button", { name: /Mark as Paid/i });
    if (await markPaid.isVisible().catch(() => false)) {
      await markPaid.click();
    }
    await expect(page.getByText(/^Paid$/).first()).toBeVisible({
      timeout: 60_000,
    });

    // ── Email payslips ───────────────────────────────────────────────────
    await page.getByTestId("email-payslips-btn").click();
    await expect(page.getByText(/Emailing process started/i)).toBeVisible({
      timeout: 20_000,
    });

    let job = null;
    for (let i = 0; i < 10; i++) {
      job = await findPayslipEmailJob(creds.company.id);
      if (job) break;
      await page.waitForTimeout(1000);
    }
    expect(job).toBeTruthy();
    expect(job?.type).toBe("send_payslip_emails");
  });
});
