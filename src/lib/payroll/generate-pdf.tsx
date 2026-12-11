/**
 * Server-side payslip PDF generation for background email jobs.
 * Ports the layout from payroll/page.tsx generatePayslipBlob.
 */

import React from "react";
import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
  pdf,
  Image,
} from "@react-pdf/renderer";
import type { DeductionItem, PayRunLine } from "@/lib/mock-data";
import type { PayrollResult } from "@/lib/slipdesk-payroll-engine";
import {
  buildPayslipDeductionRows,
  buildPayslipEarningsRows,
  formatPayslipCurrencyLine,
  parseStoredDeductionItems,
} from "@/lib/payslip-content";

const DNA_NAVY = "#0A192F";
const DNA_EMERALD = "#50C878";
const PDF_SLATE = "#64748b";
const PDF_LIGHT = "#f8fafc";
const PDF_BORDER = "#e2e8f0";

export type PayslipCompanyInfo = {
  name: string;
  tin?: string;
  nasscorpRegNo?: string;
  address?: string;
  phone?: string;
  email?: string;
  logoUrl?: string | null;
  payslipFooter?: string;
  brandPrimaryColor?: string | null;
  brandSecondaryColor?: string | null;
};

export type GeneratePayslipPDFInput = {
  periodLabel: string;
  payDate: string;
  company: PayslipCompanyInfo;
  line: PayRunLine;
};

function fmtMoney(n: number, sym: string) {
  return `${sym}${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function numberToWords(amount: number): string {
  const ones = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
    "Seventeen", "Eighteen", "Nineteen",
  ];
  const tens = [
    "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety",
  ];
  function tw(n: number): string {
    if (n === 0) return "";
    if (n < 20) return ones[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? " " + ones[n % 10] : "");
    return ones[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " " + tw(n % 100) : "");
  }
  const d = Math.floor(amount);
  const c = Math.round((amount - d) * 100);
  let r =
    d >= 1000
      ? tw(Math.floor(d / 1000)) + " Thousand" + (d % 1000 ? " " + tw(d % 1000) : "")
      : tw(d);
  r = (r || "Zero") + " Dollar" + (d !== 1 ? "s" : "");
  if (c > 0) r += " and " + tw(c) + " Cent" + (c !== 1 ? "s" : "");
  return r;
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function buildDocument(
  input: GeneratePayslipPDFInput,
  logoSrc?: string,
): React.ReactElement {
  const { line, periodLabel, payDate, company } = input;
  const calc = line.calc;
  if (!calc) throw new Error("No calculation data");

  const currency = line.currency;
  const sym = currency === "USD" ? "$" : "L$";
  const NAVY = company.brandPrimaryColor?.trim() || DNA_NAVY;
  const EMERALD = company.brandSecondaryColor?.trim() || DNA_EMERALD;

  const S = StyleSheet.create({
    page: {
      fontFamily: "Helvetica",
      fontSize: 8.5,
      color: "#1e293b",
      backgroundColor: "#fff",
      paddingHorizontal: 28,
      paddingVertical: 22,
    },
    header: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      marginBottom: 12,
      paddingBottom: 10,
      borderBottomWidth: 2,
      borderBottomColor: NAVY,
    },
    coLeft: { flexDirection: "row", alignItems: "center", gap: 8 },
    logo: { width: 40, height: 40, objectFit: "contain" },
    coName: {
      fontSize: 14,
      fontFamily: "Helvetica-Bold",
      color: NAVY,
      marginBottom: 2,
    },
    coMeta: { fontSize: 7, color: PDF_SLATE, lineHeight: 1.35 },
    badge: {
      backgroundColor: NAVY,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 4,
    },
    badgeText: {
      fontSize: 10,
      fontFamily: "Helvetica-Bold",
      color: "#fff",
      letterSpacing: 1,
    },
    infoGrid: { flexDirection: "row", gap: 8, marginBottom: 10 },
    infoBox: {
      flex: 1,
      backgroundColor: PDF_LIGHT,
      borderRadius: 5,
      padding: 7,
      borderWidth: 1,
      borderColor: PDF_BORDER,
    },
    infoLbl: {
      fontSize: 7,
      fontFamily: "Helvetica-Bold",
      color: PDF_SLATE,
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 2,
    },
    infoVal: { fontSize: 9, color: NAVY, fontFamily: "Helvetica-Bold" },
    infoSub: { fontSize: 8, color: "#374151" },
    secTitle: {
      fontSize: 7.5,
      fontFamily: "Helvetica-Bold",
      color: PDF_SLATE,
      textTransform: "uppercase",
      letterSpacing: 0.6,
      marginBottom: 4,
      marginTop: 8,
    },
    table: {
      borderWidth: 1,
      borderColor: PDF_BORDER,
      borderRadius: 6,
      overflow: "hidden",
    },
    tHead: {
      flexDirection: "row",
      backgroundColor: NAVY,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    thDesc: {
      fontSize: 7.5,
      fontFamily: "Helvetica-Bold",
      color: "#fff",
      width: 140,
    },
    thNotes: {
      fontSize: 7.5,
      fontFamily: "Helvetica-Bold",
      color: "#fff",
      flex: 1,
    },
    thAmt: {
      fontSize: 7.5,
      fontFamily: "Helvetica-Bold",
      color: "#fff",
      textAlign: "right",
      width: 90,
    },
    tRow: {
      flexDirection: "row",
      paddingHorizontal: 8,
      paddingVertical: 5,
      borderTopWidth: 1,
      borderTopColor: PDF_BORDER,
      alignItems: "flex-start",
    },
    tAlt: { backgroundColor: PDF_LIGHT },
    tdDesc: {
      width: 140,
      fontSize: 8.5,
      fontFamily: "Helvetica-Bold",
      color: NAVY,
    },
    tdNotes: { flex: 1, fontSize: 8, color: "#374151", lineHeight: 1.6 },
    tdAmt: { width: 90, fontSize: 8.5, color: "#374151", textAlign: "right" },
    tdAmtBold: {
      width: 90,
      fontSize: 8.5,
      fontFamily: "Helvetica-Bold",
      color: NAVY,
      textAlign: "right",
    },
    tdRed: { width: 90, fontSize: 8.5, color: "#dc2626", textAlign: "right" },
    tdNote: { flex: 1, fontSize: 7.5, color: PDF_SLATE, lineHeight: 1.5 },
    erBox: {
      marginTop: 6,
      backgroundColor: PDF_LIGHT,
      borderRadius: 5,
      padding: 6,
      borderWidth: 1,
      borderColor: PDF_BORDER,
    },
    erLabel: {
      fontSize: 7,
      fontFamily: "Helvetica-Bold",
      color: PDF_SLATE,
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 4,
    },
    erRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    erText: { fontSize: 7.5, color: PDF_SLATE },
    erAmount: { fontSize: 8, fontFamily: "Helvetica-Bold", color: NAVY },
    netBox: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      backgroundColor: NAVY,
      borderRadius: 5,
      paddingHorizontal: 12,
      paddingVertical: 7,
      marginTop: 8,
    },
    netLabel: { fontSize: 9, fontFamily: "Helvetica-Bold", color: "#fff" },
    netValue: {
      fontSize: 14,
      fontFamily: "Helvetica-Bold",
      color: EMERALD,
      textAlign: "right",
    },
    netWords: {
      backgroundColor: PDF_LIGHT,
      borderRadius: 5,
      paddingHorizontal: 10,
      paddingVertical: 5,
      marginTop: 4,
      borderWidth: 1,
      borderColor: PDF_BORDER,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    netWordsLbl: {
      fontSize: 7,
      fontFamily: "Helvetica-Bold",
      color: PDF_SLATE,
      textTransform: "uppercase",
      letterSpacing: 0.4,
    },
    netWordsTxt: {
      fontSize: 8,
      color: NAVY,
      fontFamily: "Helvetica-Bold",
      flex: 1,
    },
    payBox: {
      marginTop: 6,
      backgroundColor: "#f0fdf4",
      borderRadius: 5,
      padding: 6,
      borderWidth: 1,
      borderColor: "#86efac",
    },
    payLbl: {
      fontSize: 7,
      fontFamily: "Helvetica-Bold",
      color: "#166534",
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 4,
    },
    payRow: { flexDirection: "row", gap: 20, flexWrap: "wrap" },
    payItem: { flex: 1, minWidth: 120 },
    payItemLbl: { fontSize: 7, color: "#166534", marginBottom: 1 },
    payItemVal: { fontSize: 8.5, fontFamily: "Helvetica-Bold", color: NAVY },
    compRow: { flexDirection: "row", gap: 6, marginTop: 6 },
    compBadge: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      backgroundColor: "#f0fdf4",
      borderWidth: 1,
      borderColor: "#86efac",
      borderRadius: 3,
      paddingHorizontal: 6,
      paddingVertical: 3,
    },
    compDot: {
      width: 5,
      height: 5,
      borderRadius: 3,
      backgroundColor: EMERALD,
    },
    compText: { fontSize: 7.5, color: "#166534", fontFamily: "Helvetica-Bold" },
    sigSection: {
      flexDirection: "row",
      gap: 16,
      marginTop: 10,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: PDF_BORDER,
    },
    sigBox: { flex: 1 },
    sigLine: {
      borderBottomWidth: 1,
      borderBottomColor: "#cbd5e1",
      marginBottom: 2,
      height: 14,
    },
    sigLabel: { fontSize: 7.5, color: PDF_SLATE, textAlign: "center" },
    footer: {
      marginTop: 8,
      paddingTop: 6,
      borderTopWidth: 1,
      borderTopColor: PDF_BORDER,
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    footerTxt: { fontSize: 7, color: "#94a3b8" },
    footerBrand: { fontSize: 7.5, fontFamily: "Helvetica-Bold", color: NAVY },
  });

  const earningsRows = buildPayslipEarningsRows(line, calc);
  const deductionRows = buildPayslipDeductionRows(line, calc);
  const generated = new Date().toLocaleDateString("en-LR", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const payDateFmt = new Date(payDate).toLocaleDateString("en-LR", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const methodLabel: Record<string, string> = {
    cash: "Cash",
    bank_transfer: "Bank Transfer",
    orange_money: "Orange Money",
    mtn_momo: "Mobile Money (MTN)",
  };
  const pm = line.paymentMethod as string | undefined;
  const footerText =
    company.payslipFooter?.trim() ||
    "This payslip is computer-generated and is valid without a physical signature.";

  return (
    <Document title={`Payslip - ${line.fullName} - ${periodLabel}`} author="Slipdesk">
      <Page size="A4" style={S.page}>
        <View style={S.header}>
          <View style={S.coLeft}>
            {logoSrc ? <Image src={logoSrc} style={S.logo} /> : null}
            <View>
              <Text style={S.coName}>{company.name || "Company Name"}</Text>
              {company.address ? <Text style={S.coMeta}>{company.address}</Text> : null}
              {company.tin ? <Text style={S.coMeta}>LRA TIN: {company.tin}</Text> : null}
              {company.nasscorpRegNo ? (
                <Text style={S.coMeta}>NASSCORP Reg: {company.nasscorpRegNo}</Text>
              ) : null}
              {company.phone ? <Text style={S.coMeta}>Tel: {company.phone}</Text> : null}
              {company.email ? <Text style={S.coMeta}>{company.email}</Text> : null}
            </View>
          </View>
          <View style={S.badge}>
            <Text style={S.badgeText}>PAYSLIP</Text>
          </View>
        </View>
        <View style={S.infoGrid}>
          <View style={S.infoBox}>
            <Text style={S.infoLbl}>Employee</Text>
            <Text style={S.infoVal}>{line.fullName}</Text>
            <Text style={S.infoSub}>{line.jobTitle}</Text>
            <Text style={S.infoSub}>{line.department}</Text>
          </View>
          <View style={S.infoBox}>
            <Text style={S.infoLbl}>Employee Number</Text>
            <Text style={S.infoVal}>{line.employeeNumber}</Text>
            <Text style={[S.infoLbl, { marginTop: 6 }]}>Pay Period</Text>
            <Text style={S.infoSub}>{periodLabel}</Text>
          </View>
          <View style={S.infoBox}>
            <Text style={S.infoLbl}>Pay Date</Text>
            <Text style={S.infoVal}>{payDateFmt}</Text>
            <Text style={[S.infoLbl, { marginTop: 6 }]}>Currency</Text>
            <Text style={S.infoSub}>
              {formatPayslipCurrencyLine(currency, line.exchangeRate)}
            </Text>
          </View>
        </View>
        <Text style={S.secTitle}>Earnings</Text>
        <View style={S.table}>
          <View style={S.tHead}>
            <Text style={S.thDesc}>Description</Text>
            <Text style={S.thNotes}>Notes</Text>
            <Text style={S.thAmt}>Amount ({currency})</Text>
          </View>
          {earningsRows.map((row, i) => (
            <View key={row.label} style={[S.tRow, i % 2 === 1 ? S.tAlt : {}]}>
              <Text style={S.tdDesc}>{row.label}</Text>
              <Text style={S.tdNotes}>{row.note}</Text>
              <Text style={S.tdAmt}>{fmtMoney(row.amount, sym)}</Text>
            </View>
          ))}
          <View style={[S.tRow, { backgroundColor: "#f0fdf4" }]}>
            <Text style={S.tdDesc}>GROSS PAY</Text>
            <Text style={S.tdNotes}> </Text>
            <Text style={S.tdAmtBold}>{fmtMoney(calc.grossPay, sym)}</Text>
          </View>
        </View>
        <Text style={S.secTitle}>Deductions</Text>
        <View style={S.table}>
          <View style={S.tHead}>
            <Text style={S.thDesc}>Description</Text>
            <Text style={S.thNotes}>Basis</Text>
            <Text style={S.thAmt}>Amount ({currency})</Text>
          </View>
          {deductionRows.map((row, i) => (
            <View key={`${row.label}-${i}`} style={[S.tRow, i % 2 === 1 ? S.tAlt : {}]}>
              <Text style={S.tdDesc}>{row.label}</Text>
              <Text style={S.tdNote}>{row.note}</Text>
              <Text style={S.tdRed}>({fmtMoney(row.amount, sym)})</Text>
            </View>
          ))}
          <View style={[S.tRow, { backgroundColor: "#fff7ed" }]}>
            <Text style={S.tdDesc}>TOTAL DEDUCTIONS</Text>
            <Text style={S.tdNotes}> </Text>
            <Text style={[S.tdRed, { fontFamily: "Helvetica-Bold" }]}>
              ({fmtMoney(calc.totalDeductions, sym)})
            </Text>
          </View>
        </View>
        <View style={S.erBox}>
          <Text style={S.erLabel}>Employer Contributions (not deducted from employee)</Text>
          <View style={S.erRow}>
            <Text style={S.erText}>
              NASSCORP Employer (6% of {sym}
              {calc.nasscorp.base.toFixed(2)} regular salary)
            </Text>
            <Text style={S.erAmount}>
              {fmtMoney(calc.nasscorp.employerContribution, sym)}
            </Text>
          </View>
        </View>
        {pm && methodLabel[pm] ? (
          <View style={S.payBox}>
            <Text style={S.payLbl}>Payment Method</Text>
            <View style={S.payRow}>
              <View style={S.payItem}>
                <Text style={S.payItemLbl}>Method</Text>
                <Text style={S.payItemVal}>{methodLabel[pm]}</Text>
              </View>
              {pm === "bank_transfer" && line.bankName ? (
                <View style={S.payItem}>
                  <Text style={S.payItemLbl}>Bank</Text>
                  <Text style={S.payItemVal}>{line.bankName}</Text>
                </View>
              ) : null}
              {pm === "bank_transfer" && line.accountNumber ? (
                <View style={S.payItem}>
                  <Text style={S.payItemLbl}>Account Number</Text>
                  <Text style={S.payItemVal}>{line.accountNumber}</Text>
                </View>
              ) : null}
              {(pm === "orange_money" || pm === "mtn_momo") && line.mobileNumber ? (
                <View style={S.payItem}>
                  <Text style={S.payItemLbl}>Mobile Number</Text>
                  <Text style={S.payItemVal}>{line.mobileNumber}</Text>
                </View>
              ) : null}
            </View>
          </View>
        ) : null}
        <View style={S.netBox}>
          <Text style={S.netLabel}>NET PAY</Text>
          <Text style={S.netValue}>{fmtMoney(calc.netPay, sym)}</Text>
        </View>
        <View style={S.netWords}>
          <Text style={S.netWordsLbl}>In Words: </Text>
          <Text style={S.netWordsTxt}>{numberToWords(calc.netPay)}</Text>
        </View>
        <View style={S.compRow}>
          <View style={S.compBadge}>
            <View style={S.compDot} />
            <Text style={S.compText}>LRA Compliant</Text>
          </View>
          <View style={S.compBadge}>
            <View style={S.compDot} />
            <Text style={S.compText}>NASSCORP Verified</Text>
          </View>
        </View>
        <View style={S.sigSection}>
          {["Authorised Signatory", "Employee Acknowledgement"].map((label) => (
            <View key={label} style={S.sigBox}>
              <View style={S.sigLine} />
              <Text style={S.sigLabel}>{label}</Text>
            </View>
          ))}
        </View>
        <View style={S.footer}>
          <Text style={S.footerTxt}>{footerText}</Text>
          <Text style={S.footerBrand}>Slipdesk · {generated}</Text>
        </View>
      </Page>
    </Document>
  );
}

/** Generate a payslip PDF buffer for one employee line. */
export async function generatePayslipPDF(
  input: GeneratePayslipPDFInput,
): Promise<Buffer> {
  if (!input.line.calc) throw new Error("No calculation data");

  const logo = input.company.logoUrl?.startsWith("http")
    ? input.company.logoUrl
    : undefined;

  try {
    // react-pdf's DocumentProps typing is stricter than ReactElement inference
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stream = await pdf(buildDocument(input, logo) as any).toBuffer();
    return streamToBuffer(stream as unknown as NodeJS.ReadableStream);
  } catch (err) {
    if (logo) {
      console.warn("[generate-pdf] failed with logo, retrying without:", err);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const stream = await pdf(buildDocument(input, undefined) as any).toBuffer();
      return streamToBuffer(stream as unknown as NodeJS.ReadableStream);
    }
    throw err;
  }
}

export function buildPayslipFilename(fullName: string, periodLabel: string): string {
  const safe = periodLabel.trim().replace(/\s+/g, "_");
  return `${fullName.trim().replace(/\s+/g, "_")}_Payslip_${safe}.pdf`;
}

/**
 * Rebuild a PayRunLine (+ calc) from persisted pay_run_lines + employee wallet/email.
 */
export function mapPayRunLineToPayslipInput(
  lineRow: Record<string, unknown>,
  employee: Record<string, unknown> | undefined,
  exchangeRateFallback: number,
): PayRunLine {
  const rate = Number(lineRow.rate ?? 0);
  const regularHours = Number(lineRow.regular_hours ?? 0);
  const overtimeHours = Number(lineRow.overtime_hours ?? 0);
  const holidayHours = Number(lineRow.holiday_hours ?? 0);
  const additionalEarnings = Number(lineRow.additional_earnings ?? 0);
  const deductions = Number(lineRow.deductions ?? 0);
  const deductionItems = parseStoredDeductionItems(lineRow.deduction_items) as DeductionItem[];

  const regularSalary = Number(
    (lineRow as { nasscorp_base?: number }).nasscorp_base ?? rate * regularHours,
  );
  const overtimePay = rate * 1.5 * overtimeHours;
  const holidayPay = rate * 2 * holidayHours;
  const grossPay = Number(lineRow.gross_pay ?? 0);
  const incomeTax = Number(lineRow.income_tax ?? 0);
  const nasscorpEe = Number(lineRow.nasscorp_ee ?? 0);
  const nasscorpEr = Number(lineRow.nasscorp_er ?? 0);
  const netPay = Number(lineRow.net_pay ?? 0);
  const nasscorpBase = Number(
    (lineRow as { nasscorp_base?: number }).nasscorp_base ?? regularSalary,
  );

  const currency = (String(lineRow.currency ?? "USD") === "LRD" ? "LRD" : "USD") as
    | "USD"
    | "LRD";
  const exchangeRate = Number(lineRow.exchange_rate ?? exchangeRateFallback);
  const employeeId = String(lineRow.employee_id ?? "");

  const calc: PayrollResult = {
    employeeId,
    currency,
    exchangeRate,
    regularSalary,
    overtimePay,
    holidayPay,
    additionalEarnings,
    grossPay,
    totalDeductions: nasscorpEe + incomeTax + deductions,
    netPay,
    totalEmployerCost: grossPay + nasscorpEr,
    nasscorp: {
      base: nasscorpBase,
      employeeContribution: nasscorpEe,
      employerContribution: nasscorpEr,
    },
    Paye: {
      grossInLRD: 0,
      annualGrossInLRD: 0,
      annualTaxInLRD: 0,
      taxInLRD: 0,
      taxInBase: incomeTax,
      effectiveRate: grossPay > 0 ? incomeTax / grossPay : 0,
    },
    warnings: [],
  };

  const pmRaw = String(employee?.payment_method ?? "cash");
  const paymentMethod = (
    ["bank_transfer", "mtn_momo", "orange_money", "cash"].includes(pmRaw)
      ? pmRaw
      : "cash"
  ) as PayRunLine["paymentMethod"];

  return {
    id: String(lineRow.id ?? employeeId),
    employeeId,
    employeeNumber: String(lineRow.employee_number ?? ""),
    fullName: String(lineRow.full_name ?? ""),
    jobTitle: String(lineRow.job_title ?? ""),
    department: String(lineRow.department ?? ""),
    currency,
    rate,
    regularHours,
    overtimeHours,
    holidayHours,
    additionalEarnings,
    deductions,
    deductionItems,
    exchangeRate,
    calc,
    paymentMethod,
    bankName: String(employee?.bank_name ?? ""),
    accountNumber: String(employee?.account_number ?? ""),
    mobileNumber: String(employee?.momo_number ?? ""),
    momoStatus: (["pending", "processing", "successful", "failed"].includes(
      String(lineRow.momo_status ?? ""),
    )
      ? (String(lineRow.momo_status) as PayRunLine["momoStatus"])
      : undefined),
    momoError: lineRow.momo_error != null ? String(lineRow.momo_error) : null,
    momoReferenceId:
      lineRow.momo_reference_id != null
        ? String(lineRow.momo_reference_id)
        : null,
  };
}
