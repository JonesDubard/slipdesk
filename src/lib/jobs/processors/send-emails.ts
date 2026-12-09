import { createAdminClient } from "@/lib/supabase/admin";
import {
  sendPayslipEmails,
  type PayslipAttachment,
} from "@/lib/email/send-payslips";
import {
  buildPayslipFilename,
  generatePayslipPDF,
  mapPayRunLineToPayslipInput,
} from "@/lib/payroll/generate-pdf";

export type SendPayslipEmailsPayload = {
  payRunId: string;
  requestedBy?: string;
};

/**
 * Background processor: load a paid pay run, generate PDFs, email via Resend.
 */
export async function processSendPayslipEmails(
  payload: SendPayslipEmailsPayload,
): Promise<{ sent: number; failed: number; skipped: number }> {
  const payRunId = payload?.payRunId?.trim();
  if (!payRunId) throw new Error("payRunId is required");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const { data: run, error: runErr } = await admin
    .from("pay_runs")
    .select("*")
    .eq("id", payRunId)
    .maybeSingle();

  if (runErr) throw new Error(runErr.message);
  if (!run) throw new Error("Pay run not found");
  if (run.status !== "paid") {
    throw new Error(`Pay run must be paid (status=${run.status})`);
  }

  const companyId = String(run.company_id);

  const { data: company, error: coErr } = await admin
    .from("companies")
    .select(
      "id, name, tin, nasscorp_reg_no, address, phone, email, logo_url, payslip_footer, brand_primary_color, brand_secondary_color, email_footer",
    )
    .eq("id", companyId)
    .maybeSingle();

  if (coErr) throw new Error(coErr.message);
  if (!company) throw new Error("Company not found");

  const { data: lineRows, error: lineErr } = await admin
    .from("pay_run_lines")
    .select("*")
    .eq("pay_run_id", payRunId)
    .order("full_name");

  if (lineErr) throw new Error(lineErr.message);
  if (!lineRows?.length) throw new Error("No pay run lines to email");

  const empIds = [
    ...new Set(
      (lineRows as { employee_id?: string }[])
        .map((l) => l.employee_id)
        .filter(Boolean) as string[],
    ),
  ];

  const { data: emps } = empIds.length
    ? await admin
        .from("employees")
        .select(
          "id, email, payment_method, bank_name, account_number, momo_number",
        )
        .in("id", empIds)
    : { data: [] };

  type EmpRow = {
    id: string;
    email?: string | null;
    payment_method?: string | null;
    bank_name?: string | null;
    account_number?: string | null;
    momo_number?: string | null;
  };
  const empById = new Map<string, EmpRow>(
    ((emps ?? []) as EmpRow[]).map((e) => [e.id, e]),
  );

  const exchangeRate = Number(run.exchange_rate ?? 185.44);
  const periodLabel = String(run.period_label ?? "Pay period");
  const payDate = String(run.pay_date ?? "").slice(0, 10);

  const attachments: PayslipAttachment[] = [];
  const employeeIdsByEmailIndex: string[] = [];
  let skippedNoEmail = 0;

  for (const row of lineRows as Record<string, unknown>[]) {
    const empId = String(row.employee_id ?? "");
    const emp = empId ? empById.get(empId) : undefined;
    const to = String(emp?.email ?? "")
      .trim()
      .toLowerCase();
    if (!to) {
      skippedNoEmail += 1;
      if (empId) {
        await admin
          .from("employees")
          .update({ last_email_status: "skipped" })
          .eq("id", empId);
      }
      continue;
    }

    const line = mapPayRunLineToPayslipInput(
      row,
      emp as Record<string, unknown> | undefined,
      exchangeRate,
    );
    const pdfBuf = await generatePayslipPDF({
      periodLabel,
      payDate,
      company: {
        name: String(company.name ?? ""),
        tin: String(company.tin ?? ""),
        nasscorpRegNo: String(company.nasscorp_reg_no ?? ""),
        address: String(company.address ?? ""),
        phone: String(company.phone ?? ""),
        email: String(company.email ?? ""),
        logoUrl: company.logo_url ?? null,
        payslipFooter: company.payslip_footer ?? undefined,
        brandPrimaryColor: company.brand_primary_color ?? null,
        brandSecondaryColor: company.brand_secondary_color ?? null,
      },
      line,
    });

    attachments.push({
      to,
      employeeName: line.fullName || "Employee",
      filename: buildPayslipFilename(line.fullName || "Employee", periodLabel),
      contentBase64: pdfBuf.toString("base64"),
    });
    employeeIdsByEmailIndex.push(empId);
  }

  if (!attachments.length) {
    throw new Error(
      skippedNoEmail
        ? "No employee emails on file for this pay run"
        : "No payslip attachments generated",
    );
  }

  const result = await sendPayslipEmails(attachments, {
    companyName: String(company.name ?? ""),
    periodLabel,
    emailFooter: company.email_footer ?? undefined,
  });

  // Best-effort per-employee status (sendPayslipEmails doesn't return per-row ids).
  for (const empId of employeeIdsByEmailIndex) {
    if (!empId) continue;
    const status =
      result.sent > 0 && result.failed === 0
        ? "sent"
        : result.sent > 0
          ? "sent"
          : "failed";
    await admin
      .from("employees")
      .update({ last_email_status: status })
      .eq("id", empId);
  }

  await admin.from("notifications").insert({
    company_id: companyId,
    user_id: payload.requestedBy ?? null,
    type: result.failed > 0 ? "general" : "payroll_completed",
    title:
      result.failed > 0
        ? "Payslip email completed with errors"
        : "Payslips emailed",
    body: `Sent ${result.sent} · failed ${result.failed} · skipped ${result.skipped + skippedNoEmail} for ${periodLabel}.`,
    severity: result.failed > 0 ? "warning" : "success",
    link: "/payroll",
    is_read: false,
  });

  if (result.sent === 0 && result.failed > 0) {
    throw new Error(
      result.errors?.[0] || "All payslip emails failed to send",
    );
  }

  return {
    sent: result.sent,
    failed: result.failed,
    skipped: result.skipped + skippedNoEmail,
  };
}
