"use client";

import {
  useReducer, useMemo, useState, useCallback, useEffect, useRef,
} from "react";
import { formatEmployeeFullName } from "@/lib/employee-name";
import {
  createColumnHelper, flexRender,
  getCoreRowModel, useReactTable,
} from "@tanstack/react-table";
import {
  AlertTriangle, CheckCircle2, Upload, ChevronRight,
  FileText, Lock, Play, Clock, Download, FileDown,
  Loader, Plus, Calendar, RefreshCw, DollarSign, Users,
  TrendingUp, Zap, Shield, Mail, Search, ChevronDown, ArrowUpDown, Trash2,
} from "lucide-react";
import type { PayRunLine } from "@/lib/mock-data";
import {
  buildPayslipDeductionRows,
  buildPayslipEarningsRows,
  formatPayslipCurrencyLine,
} from "@/lib/payslip-content";
import BulkUpload, { type BulkRow } from "@/components/BulkUpload";
import { PayslipPreviewModal } from "@/components/payslip/PayslipPreviewModal";
import { findEmployeeByNumber } from "@/lib/csv/match-employee";
import {
  applyEnsuredBranch,
  createOrgBranchApi,
  ensureOrgBranchesForImport,
} from "@/lib/csv/resolve-branch";
import { gridReducer, recalcLine, type GridAction } from "@/lib/payroll/grid-reducer";
import { useApp } from "@/context/AppContext";
import PageSkeleton from "@/components/PageSkeleton";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/components/Toast";
import {
  canGeneratePayslips,
  getDistinctEmployeeIdsGeneratedThisMonth,
  recordPayslipGeneration,
} from "@/lib/billing";
import { canUse, getEffectiveTier } from "@/lib/plan-features";
import { usePayrollDraftAutosave, createPayrollDraft, loadActivePayrollDraft, finalizePayrollRun, patchPayrollRunStatus, abandonPayrollDraft } from "@/hooks/usePayrollDraft";
import { filterEmployeesForBranchScope } from "@/lib/payroll/branch-scope";
import {
  filterPayRunView,
  uniqueDepartmentsFromLines,
  uniquePaymentMethodsFromLines,
  PAYMENT_METHOD_FILTER_LABELS,
  PAYROLL_VIEW_ALL,
  type PayRunViewSortBy,
} from "@/lib/payroll/grid-view-filter";
import { can, type Permission } from "@/lib/rbac";
import { logAudit, type AuditAction } from "@/lib/audit";
import { createNotification, sendEmailNotification, type NotificationType, type NotificationSeverity } from "@/lib/notifications";
import { useDemoGuard } from "@/components/demo/DemoGuard";

const PDF_NAVY    = "#002147";
const PDF_EMERALD = "#50C878";
const PDF_SLATE   = "#64748b";
const PDF_LIGHT   = "#f8fafc";
const PDF_BORDER  = "#e2e8f0";


// ─── Types ────────────────────────────────────────────────────────────────────

type RunStatus = "draft"|"review"|"approved"|"paid";

type RunType = "monthly"|"weekly"|"bi_weekly"|"bonus"|"off_cycle";
const RUN_TYPE_LABELS: Record<RunType, string> = {
  monthly: "Monthly", weekly: "Weekly", bi_weekly: "Bi-Weekly", bonus: "Bonus", off_cycle: "Off-Cycle",
};

interface SavedRun {
  id:string; periodLabel:string; payDate:string; status:RunStatus;
  employeeCount:number; totalGross:number; totalNet:number;
  totalTax:number; totalNasscorp:number; exchangeRate:number;
  lines:PayRunLine[]; createdAt:string;
  approvedBy?: string | null;
  approvedAt?: string | null;
  approvedByLabel?: string;
}

function formatApprovalAttribution(label: string, approvedAt?: string | null): string {
  if (approvedAt) {
    const d = new Date(approvedAt);
    if (!Number.isNaN(d.getTime())) {
      return `Approved by ${label} on ${d.toLocaleString("en-LR", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })}`;
    }
  }
  return `Approved by ${label}`;
}

interface PdfCompany {
  name:string; tin:string; nasscorpRegNo:string;
  address:string; phone:string; email:string; logoUrl:string|null;
  payslipFooter?:string;
  brandPrimaryColor?:string;
  brandSecondaryColor?:string;
}


// ─── Number → words ───────────────────────────────────────────────────────────

function numberToWords(amount:number):string{
  const ones=["","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"];
  const tens=["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
  function tw(n:number):string{
    if(n===0) return "";
    if(n<20)  return ones[n];
    if(n<100) return tens[Math.floor(n/10)]+(n%10?" "+ones[n%10]:"");
    return ones[Math.floor(n/100)]+" Hundred"+(n%100?" "+tw(n%100):"");
  }
  const d=Math.floor(amount),c=Math.round((amount-d)*100);
  let r=d>=1000?tw(Math.floor(d/1000))+" Thousand"+(d%1000?" "+tw(d%1000):""):tw(d);
  r=(r||"Zero")+" Dollar"+(d!==1?"s":"");
  if(c>0) r+=" and "+tw(c)+" Cent"+(c!==1?"s":"");
  return r;
}

// ─── BulkRow → PayRunLine ─────────────────────────────────────────────────────

function bulkRowToPayRunLine(r: BulkRow, exchangeRate: number, realId?: string): PayRunLine {
  const emp = r.employee;
  const id  = realId ?? `BULK-${emp.employeeNumber||Date.now()}-${Math.random().toString(36).slice(2,7)}`;
  return {
    id, employeeId: id, employeeNumber: emp.employeeNumber,
    fullName: formatEmployeeFullName(emp.firstName, emp.lastName, emp.middleName),
    jobTitle: emp.jobTitle, department: emp.department,
    currency: emp.currency, rate: emp.rate,
    regularHours: r.regularHours, overtimeHours: r.overtimeHours, holidayHours: r.holidayHours,
    additionalEarnings: emp.allowances ?? 0,
    deductions:     r.deductions ?? 0,
    deductionItems: r.deductionItems ?? [],
    exchangeRate, calc: null,
    paymentMethod: emp.paymentMethod,
    bankName: emp.bankName, accountNumber: emp.accountNumber, mobileNumber: emp.momoNumber,
  };
}

function fmtMoney(n:number,sym:string){return `${sym}${n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}`;}
function getCurrentPeriod(){
  const now=new Date();
  const label=now.toLocaleDateString("en-LR",{year:"numeric",month:"long"});
  const last=new Date(now.getFullYear(),now.getMonth()+1,0);
  return {label,payDate:last.toISOString().split("T")[0]};
}
function safePeriod(label:string){return label.trim().replace(/\s+/g,"_");}

// ─── PDF generation ───────────────────────────────────────────────────────────

let pdfLib:typeof import("@react-pdf/renderer")|null=null;
async function getPdfLib(){if(!pdfLib) pdfLib=await import("@react-pdf/renderer");return pdfLib;}

interface PdfOptions{line:PayRunLine;periodLabel:string;payDate:string;company:PdfCompany;}

async function generatePayslipBlob({line,periodLabel,payDate,company}:PdfOptions):Promise<Blob>{
  const {Document,Page,Text,View,StyleSheet,pdf,Image}=await getPdfLib()!;
  const {calc,currency}=line;
  if(!calc) throw new Error("No calculation data");
  const sym=currency==="USD"?"$":"L$";
  const NAVY = company.brandPrimaryColor?.trim() || PDF_NAVY;
  const EMERALD = company.brandSecondaryColor?.trim() || PDF_EMERALD;

  const buildDoc = (logoSrc?: string) => {
  const S=StyleSheet.create({
    page:{fontFamily:"Helvetica",fontSize:8.5,color:"#1e293b",backgroundColor:"#fff",paddingHorizontal:28,paddingVertical:22},
    header:{flexDirection:"row",justifyContent:"space-between",alignItems:"flex-start",marginBottom:12,paddingBottom:10,borderBottomWidth:2,borderBottomColor:NAVY},
    coLeft:{flexDirection:"row",alignItems:"center",gap:8},logo:{width:40,height:40,objectFit:"contain"},
    coName:{fontSize:14,fontFamily:"Helvetica-Bold",color:NAVY,marginBottom:2},
    coMeta:{fontSize:7,color:PDF_SLATE,lineHeight:1.35},
    badge:{backgroundColor:NAVY,paddingHorizontal:12,paddingVertical:6,borderRadius:4},
    badgeText:{fontSize:10,fontFamily:"Helvetica-Bold",color:"#fff",letterSpacing:1},
    infoGrid:{flexDirection:"row",gap:8,marginBottom:10},
    infoBox:{flex:1,backgroundColor:PDF_LIGHT,borderRadius:5,padding:7,borderWidth:1,borderColor:PDF_BORDER},
    infoLbl:{fontSize:7,fontFamily:"Helvetica-Bold",color:PDF_SLATE,textTransform:"uppercase",letterSpacing:0.5,marginBottom:2},
    infoVal:{fontSize:9,color:NAVY,fontFamily:"Helvetica-Bold"},infoSub:{fontSize:8,color:"#374151"},
    secTitle:{fontSize:7.5,fontFamily:"Helvetica-Bold",color:PDF_SLATE,textTransform:"uppercase",letterSpacing:0.6,marginBottom:4,marginTop:8},
    table:{borderWidth:1,borderColor:PDF_BORDER,borderRadius:6,overflow:"hidden"},
    tHead:{flexDirection:"row",backgroundColor:NAVY,paddingHorizontal:10,paddingVertical:6},
    thDesc:{fontSize:7.5,fontFamily:"Helvetica-Bold",color:"#fff",width:140},
    thNotes:{fontSize:7.5,fontFamily:"Helvetica-Bold",color:"#fff",flex:1},
    thAmt:{fontSize:7.5,fontFamily:"Helvetica-Bold",color:"#fff",textAlign:"right",width:90},
    tRow:{flexDirection:"row",paddingHorizontal:8,paddingVertical:5,borderTopWidth:1,borderTopColor:PDF_BORDER,alignItems:"flex-start"},
    tAlt:{backgroundColor:PDF_LIGHT},
    tdDesc:{width:140,fontSize:8.5,fontFamily:"Helvetica-Bold",color:NAVY},
    tdNotes:{flex:1,fontSize:8,color:"#374151",lineHeight:1.6},
    tdAmt:{width:90,fontSize:8.5,color:"#374151",textAlign:"right"},
    tdAmtBold:{width:90,fontSize:8.5,fontFamily:"Helvetica-Bold",color:NAVY,textAlign:"right"},
    tdRed:{width:90,fontSize:8.5,color:"#dc2626",textAlign:"right"},
    tdNote:{flex:1,fontSize:7.5,color:PDF_SLATE,lineHeight:1.5},
    erBox:{marginTop:6,backgroundColor:PDF_LIGHT,borderRadius:5,padding:6,borderWidth:1,borderColor:PDF_BORDER},
    erLabel:{fontSize:7,fontFamily:"Helvetica-Bold",color:PDF_SLATE,textTransform:"uppercase",letterSpacing:0.5,marginBottom:4},
    erRow:{flexDirection:"row",justifyContent:"space-between",alignItems:"center"},
    erText:{fontSize:7.5,color:PDF_SLATE},erAmount:{fontSize:8,fontFamily:"Helvetica-Bold",color:NAVY},
    netBox:{flexDirection:"row",justifyContent:"space-between",alignItems:"center",backgroundColor:NAVY,borderRadius:5,paddingHorizontal:12,paddingVertical:7,marginTop:8},
    netLabel:{fontSize:9,fontFamily:"Helvetica-Bold",color:"#fff"},
    netValue:{fontSize:14,fontFamily:"Helvetica-Bold",color:EMERALD,textAlign:"right"},
    netWords:{backgroundColor:PDF_LIGHT,borderRadius:5,paddingHorizontal:10,paddingVertical:5,marginTop:4,borderWidth:1,borderColor:PDF_BORDER,flexDirection:"row",alignItems:"center",gap:4},
    netWordsLbl:{fontSize:7,fontFamily:"Helvetica-Bold",color:PDF_SLATE,textTransform:"uppercase",letterSpacing:0.4},
    netWordsTxt:{fontSize:8,color:NAVY,fontFamily:"Helvetica-Bold",flex:1},
    payBox:{marginTop:6,backgroundColor:"#f0fdf4",borderRadius:5,padding:6,borderWidth:1,borderColor:"#86efac"},
    payLbl:{fontSize:7,fontFamily:"Helvetica-Bold",color:"#166534",textTransform:"uppercase",letterSpacing:0.5,marginBottom:4},
    payRow:{flexDirection:"row",gap:20,flexWrap:"wrap"},payItem:{flex:1,minWidth:120},
    payItemLbl:{fontSize:7,color:"#166534",marginBottom:1},payItemVal:{fontSize:8.5,fontFamily:"Helvetica-Bold",color:NAVY},
    compRow:{flexDirection:"row",gap:6,marginTop:6},
    compBadge:{flex:1,flexDirection:"row",alignItems:"center",gap:3,backgroundColor:"#f0fdf4",borderWidth:1,borderColor:"#86efac",borderRadius:3,paddingHorizontal:6,paddingVertical:3},
    compDot:{width:5,height:5,borderRadius:3,backgroundColor:EMERALD},
    compText:{fontSize:7.5,color:"#166534",fontFamily:"Helvetica-Bold"},
    sigSection:{flexDirection:"row",gap:16,marginTop:10,paddingTop:8,borderTopWidth:1,borderTopColor:PDF_BORDER},
    sigBox:{flex:1},sigLine:{borderBottomWidth:1,borderBottomColor:"#cbd5e1",marginBottom:2,height:14},
    sigLabel:{fontSize:7.5,color:PDF_SLATE,textAlign:"center"},
    footer:{marginTop:8,paddingTop:6,borderTopWidth:1,borderTopColor:PDF_BORDER,flexDirection:"row",justifyContent:"space-between",alignItems:"center"},
    footerTxt:{fontSize:7,color:"#94a3b8"},footerBrand:{fontSize:7.5,fontFamily:"Helvetica-Bold",color:NAVY},
  });
  const earningsRows = buildPayslipEarningsRows(line, calc);
  const deductionRows = buildPayslipDeductionRows(line, calc);
  const generated=new Date().toLocaleDateString("en-LR",{year:"numeric",month:"long",day:"numeric"});
  const payDateFmt=new Date(payDate).toLocaleDateString("en-LR",{year:"numeric",month:"long",day:"numeric"});
  const methodLabel:Record<string,string>={cash:"Cash",bank_transfer:"Bank Transfer",orange_money:"Orange Money",mtn_momo:"Mobile Money (MTN)"};
  const pm=line.paymentMethod as string|undefined;
  const footerText = company.payslipFooter?.trim()
    || "This payslip is computer-generated and is valid without a physical signature.";
  return (
    <Document title={`Payslip - ${line.fullName} - ${periodLabel}`} author="Slipdesk">
      <Page size="A4" style={S.page}>
        <View style={S.header}>
          <View style={S.coLeft}>
            {logoSrc&&<Image src={logoSrc} style={S.logo}/>}
            <View>
              <Text style={S.coName}>{company.name||"Company Name"}</Text>
              {company.address&&<Text style={S.coMeta}>{company.address}</Text>}
              {company.tin&&<Text style={S.coMeta}>LRA TIN: {company.tin}</Text>}
              {company.nasscorpRegNo&&<Text style={S.coMeta}>NASSCORP Reg: {company.nasscorpRegNo}</Text>}
              {company.phone&&<Text style={S.coMeta}>Tel: {company.phone}</Text>}
              {company.email&&<Text style={S.coMeta}>{company.email}</Text>}
            </View>
          </View>
          <View style={S.badge}><Text style={S.badgeText}>PAYSLIP</Text></View>
        </View>
        <View style={S.infoGrid}>
          <View style={S.infoBox}>
            <Text style={S.infoLbl}>Employee</Text><Text style={S.infoVal}>{line.fullName}</Text>
            <Text style={S.infoSub}>{line.jobTitle}</Text><Text style={S.infoSub}>{line.department}</Text>
          </View>
          <View style={S.infoBox}>
            <Text style={S.infoLbl}>Employee Number</Text><Text style={S.infoVal}>{line.employeeNumber}</Text>
            <Text style={[S.infoLbl,{marginTop:6}]}>Pay Period</Text><Text style={S.infoSub}>{periodLabel}</Text>
          </View>
          <View style={S.infoBox}>
            <Text style={S.infoLbl}>Pay Date</Text><Text style={S.infoVal}>{payDateFmt}</Text>
            <Text style={[S.infoLbl,{marginTop:6}]}>Currency</Text><Text style={S.infoSub}>{formatPayslipCurrencyLine(currency, line.exchangeRate)}</Text>
          </View>
        </View>
        <Text style={S.secTitle}>Earnings</Text>
        <View style={S.table}>
          <View style={S.tHead}><Text style={S.thDesc}>Description</Text><Text style={S.thNotes}>Notes</Text><Text style={S.thAmt}>Amount ({currency})</Text></View>
          {earningsRows.map((row,i)=>(<View key={row.label} style={[S.tRow,i%2===1?S.tAlt:{}]}><Text style={S.tdDesc}>{row.label}</Text><Text style={S.tdNotes}>{row.note}</Text><Text style={S.tdAmt}>{fmtMoney(row.amount,sym)}</Text></View>))}
          <View style={[S.tRow,{backgroundColor:"#f0fdf4"}]}><Text style={S.tdDesc}>GROSS PAY</Text><Text style={S.tdNotes}>{" "}</Text><Text style={S.tdAmtBold}>{fmtMoney(calc.grossPay,sym)}</Text></View>
        </View>
        <Text style={S.secTitle}>Deductions</Text>
        <View style={S.table}>
          <View style={S.tHead}><Text style={S.thDesc}>Description</Text><Text style={S.thNotes}>Basis</Text><Text style={S.thAmt}>Amount ({currency})</Text></View>
          {deductionRows.map((row,i)=>(<View key={`${row.label}-${i}`} style={[S.tRow,i%2===1?S.tAlt:{}]}><Text style={S.tdDesc}>{row.label}</Text><Text style={S.tdNote}>{row.note}</Text><Text style={S.tdRed}>({fmtMoney(row.amount,sym)})</Text></View>))}
          <View style={[S.tRow,{backgroundColor:"#fff7ed"}]}><Text style={S.tdDesc}>TOTAL DEDUCTIONS</Text><Text style={S.tdNotes}>{" "}</Text><Text style={[S.tdRed,{fontFamily:"Helvetica-Bold"}]}>({fmtMoney(calc.totalDeductions,sym)})</Text></View>
        </View>
        <View style={S.erBox}>
          <Text style={S.erLabel}>Employer Contributions (not deducted from employee)</Text>
          <View style={S.erRow}><Text style={S.erText}>NASSCORP Employer (6% of {sym}{calc.nasscorp.base.toFixed(2)} regular salary)</Text><Text style={S.erAmount}>{fmtMoney(calc.nasscorp.employerContribution,sym)}</Text></View>
        </View>
        {pm&&methodLabel[pm]&&(
          <View style={S.payBox}>
            <Text style={S.payLbl}>Payment Method</Text>
            <View style={S.payRow}>
              <View style={S.payItem}><Text style={S.payItemLbl}>Method</Text><Text style={S.payItemVal}>{methodLabel[pm]}</Text></View>
              {pm==="bank_transfer"&&line.bankName&&<View style={S.payItem}><Text style={S.payItemLbl}>Bank</Text><Text style={S.payItemVal}>{line.bankName}</Text></View>}
              {pm==="bank_transfer"&&line.accountNumber&&<View style={S.payItem}><Text style={S.payItemLbl}>Account Number</Text><Text style={S.payItemVal}>{line.accountNumber}</Text></View>}
              {(pm==="orange_money"||pm==="mtn_momo")&&line.mobileNumber&&<View style={S.payItem}><Text style={S.payItemLbl}>Mobile Number</Text><Text style={S.payItemVal}>{line.mobileNumber}</Text></View>}
            </View>
          </View>
        )}
        <View style={S.netBox}><Text style={S.netLabel}>NET PAY</Text><Text style={S.netValue}>{fmtMoney(calc.netPay,sym)}</Text></View>
        <View style={S.netWords}><Text style={S.netWordsLbl}>In Words: </Text><Text style={S.netWordsTxt}>{numberToWords(calc.netPay)}</Text></View>
        <View style={S.compRow}>
          <View style={S.compBadge}><View style={S.compDot}/><Text style={S.compText}>LRA Compliant</Text></View>
          <View style={S.compBadge}><View style={S.compDot}/><Text style={S.compText}>NASSCORP Verified</Text></View>
        </View>
        <View style={S.sigSection}>
          {["Authorised Signatory","Employee Acknowledgement"].map(label=>(<View key={label} style={S.sigBox}><View style={S.sigLine}/><Text style={S.sigLabel}>{label}</Text></View>))}
        </View>
        <View style={S.footer}>
          <Text style={S.footerTxt}>{footerText}</Text>
          <Text style={S.footerBrand}>Slipdesk · {generated}</Text>
        </View>
      </Page>
    </Document>
  );
  };

  const logo = company.logoUrl?.startsWith("http") ? company.logoUrl : undefined;
  try {
    return await pdf(buildDoc(logo)).toBlob();
  } catch (err) {
    if (logo) {
      console.warn("Payslip PDF failed with logo, retrying without logo:", err);
      return await pdf(buildDoc(undefined)).toBlob();
    }
    throw err;
  }
}

function buildFilename(fullName:string,periodLabel:string){return `${fullName.trim().replace(/\s+/g,"_")}_Payslip_${safePeriod(periodLabel)}.pdf`;}

function DownloadSlipButton({
  line,
  periodLabel,
  payDate,
  company,
}: {
  line: PayRunLine;
  periodLabel: string;
  payDate: string;
  company: PdfCompany;
}) {
  const { toast } = useToast();
  const { company: appCompany } = useApp();
  const { guardAction } = useDemoGuard();
  const [loading, setLoading] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [wasCounted, setWasCounted] = useState(false); // track if already counted this session

  async function handle() {
    if (!line.calc) return;
    if (!guardAction("export_download")) return;
    setLoading(true);
    try {
      // ── Check limit before generating (only if not already counted for this employee this session) ──
      if (!wasCounted) {
        const { allowed, message } = await canGeneratePayslips(
          appCompany.id,
          appCompany.subscriptionTier,
          appCompany.billingBypass,
          [line.employeeId]
        );

        if (!allowed) {
          toast.error(message || 'Monthly payslip limit reached. Please upgrade your plan.');
          setLoading(false);
          return;
        }
      }

      // Generate PDF
      const blob = await generatePayslipBlob({ line, periodLabel, payDate, company });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = buildFilename(line.fullName, periodLabel);
      a.click();
      URL.revokeObjectURL(url);

      // Record generation in background — must not block the download.
      if (!wasCounted) {
        void recordPayslipGeneration(appCompany.id, line.employeeId);
        setWasCounted(true);
      }
    } catch (e) {
      console.error(e);
      toast.error("Could not generate payslip.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        <button
          type="button"
          onClick={() => { if (line.calc) setPreviewOpen(true); }}
          disabled={!line.calc}
          style={{
            display: "flex", alignItems: "center", gap: 4,
            padding: "5px 9px", borderRadius: 7,
            border: "1px solid var(--border)",
            background: "transparent",
            color: line.calc ? "var(--foreground)" : "var(--muted-foreground)",
            fontSize: 11, fontWeight: 600,
            cursor: line.calc ? "pointer" : "not-allowed",
          }}
        >
          Preview
        </button>
        <button
          onClick={handle}
          disabled={loading || !line.calc}
          style={{
            display: "flex", alignItems: "center", gap: 4,
            padding: "5px 9px", borderRadius: 7,
            border: "1px solid var(--border)",
            background: "transparent",
            color: line.calc ? "var(--primary)" : "var(--muted-foreground)",
            fontSize: 11, fontWeight: 600,
            cursor: line.calc ? "pointer" : "not-allowed",
            transition: "all 0.15s",
          }}
          onMouseEnter={(e) => {
            if (line.calc) {
              e.currentTarget.style.background = "color-mix(in oklch, var(--primary) 15%, transparent)";
            }
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "transparent";
          }}
        >
          {loading ? (
            <Loader style={{ animation: "spin 1s linear infinite" }} size={12} />
          ) : (
            <FileDown size={12} />
          )}
          PDF
        </button>
      </div>
      <PayslipPreviewModal
        open={previewOpen}
        line={line}
        periodLabel={periodLabel}
        onClose={() => setPreviewOpen(false)}
        onDownloadPdf={() => { void handle(); }}
        downloading={loading}
      />
    </>
  );
}

function BulkDownloadButton({
  lines,
  periodLabel,
  payDate,
  company,
}: {
  lines: PayRunLine[];
  periodLabel: string;
  payDate: string;
  company: PdfCompany;
}) {
  const { toast } = useToast();
  const { company: appCompany } = useApp();
  const { guardAction } = useDemoGuard();
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const valid = lines.filter((l) => l.calc !== null);

  async function handleAll() {
    if (!valid.length) return;
    if (!guardAction("export_download")) return;

    setLoading(true);

    try {
      // ── Check limit before bulk generation ──
      const employeeIds = valid.map((l) => l.employeeId);
      const { allowed, message, blockedIds } = await canGeneratePayslips(
        appCompany.id,
        appCompany.subscriptionTier,
        appCompany.billingBypass,
        employeeIds
      );

      if (!allowed) {
        toast.error(
          message || `Cannot generate payslips for all employees. Plan limit reached.`
        );
        setLoading(false);
        return;
      }

      // Generate PDFs sequentially
      setProgress({ done: 0, total: valid.length });
      for (let i = 0; i < valid.length; i++) {
        const line = valid[i];
        const blob = await generatePayslipBlob({ line, periodLabel, payDate, company });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = buildFilename(line.fullName, periodLabel);
        a.click();
        URL.revokeObjectURL(url);

        // Record generation for this employee
        void recordPayslipGeneration(appCompany.id, line.employeeId);

        setProgress({ done: i + 1, total: valid.length });
        await new Promise((r) => setTimeout(r, 350));
      }

      toast.success(`${valid.length} payslip(s) generated.`);
    } catch (e) {
      console.error(e);
      toast.error("Some payslips could not be generated.");
    } finally {
      setLoading(false);
      setProgress({ done: 0, total: 0 });
    }
  }

  return (
    <button
      onClick={handleAll}
      disabled={loading || !valid.length}
      style={{
        display: "flex", alignItems: "center", gap: 7,
        padding: "9px 16px", borderRadius: 10,
        cursor: "pointer",
        background: valid.length
          ? "var(--primary)"
          : "color-mix(in oklch, var(--primary) 45%, transparent)",
        border: "none",
        color: "var(--primary-foreground)",
        fontSize: 12, fontWeight: 700,
        transition: "all 0.15s",
      }}
      onMouseEnter={(e) => {
        if (valid.length && !loading) e.currentTarget.style.opacity = "0.88";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.opacity = "1";
      }}
    >
      {loading ? (
        <>
          <Loader style={{ animation: "spin 1s linear infinite" }} size={13} />
          {progress.total > 0 ? `${progress.done}/${progress.total}…` : "Generating…"}
        </>
      ) : (
        <>
          <Download size={13} />
          All Payslips ({valid.length})
        </>
      )}
    </button>
  );
}

/** Queue server-side payslip PDF generation + email via background worker. */
function EmailPayslipsButton({
  payRunId,
  lines,
}: {
  payRunId: string | null;
  lines: PayRunLine[];
}) {
  const { toast } = useToast();
  const { guardAction } = useDemoGuard();
  const [loading, setLoading] = useState(false);
  const valid = lines.filter((l) => l.calc !== null);
  const canQueue = Boolean(payRunId) && (valid.length > 0 || lines.length > 0);

  async function handleEmail() {
    if (!payRunId) {
      toast.error("Mark the pay run as Paid before emailing payslips.");
      return;
    }
    if (!guardAction("email_payslips")) return;
    setLoading(true);
    try {
      const res = await fetch("/api/payroll/email-payslips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payRunId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not start payslip emailing.");
        return;
      }
      toast.success(
        "Emailing process started. Payslips are being generated and sent in the background. You will receive a notification when complete.",
      );
    } catch (e) {
      console.error(e);
      toast.error("Email send failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <button
      onClick={handleEmail}
      disabled={loading || !canQueue}
      data-testid="email-payslips-btn"
      title={!payRunId ? "Available after the run is marked Paid" : undefined}
      style={{
        display: "flex", alignItems: "center", gap: 7,
        padding: "9px 16px", borderRadius: 10,
        cursor: canQueue ? "pointer" : "not-allowed",
        background: "transparent",
        border: "1px solid var(--border)",
        color: "var(--foreground)",
        fontSize: 12, fontWeight: 700,
        opacity: canQueue ? 1 : 0.55,
      }}
    >
      {loading ? <Loader style={{ animation: "spin 1s linear infinite" }} size={13} /> : <Mail size={13} />}
      Email Payslips
    </button>
  );
}

// ─── EditableCell ──────────────────────────────────────────────────────────────

function EditableCell({value,lineId,field,isLocked,dispatch,prefix="",decimals=2}:{
  value:number;lineId:string;field:keyof PayRunLine;isLocked:boolean;
  dispatch:React.Dispatch<GridAction>;prefix?:string;decimals?:number;
}){
  const [editing,setEditing]=useState(false);
  const [local,setLocal]=useState(String(value));

  useEffect(()=>{if(!editing) setLocal(String(value));},[value,editing]);

  const commit=useCallback(()=>{
    const num=parseFloat(local);
    if(!isNaN(num)&&num>=0) dispatch({type:"UPDATE_FIELD",id:lineId,field,value:num});
    else setLocal(String(value));
    setEditing(false);
  },[local,lineId,field,value,dispatch]);

  if(isLocked) return <span style={{display:"block",textAlign:"right",fontFamily:"'DM Mono',monospace",fontSize:12,color:"var(--muted-foreground)",fontVariantNumeric:"tabular-nums"}}>{prefix}{value.toFixed(decimals)}</span>;
  if(editing) return(
    <input autoFocus value={local}
      style={{width:"100%",textAlign:"right",fontFamily:"'DM Mono',monospace",fontSize:12,background:"color-mix(in oklch, var(--primary) 15%, transparent)",border:"1px solid var(--primary)",borderRadius:6,padding:"3px 6px",color:"var(--foreground)",outline:"none",fontVariantNumeric:"tabular-nums"}}
      onChange={e=>setLocal(e.target.value)}
      onBlur={commit}
      onKeyDown={e=>{if(e.key==="Enter") commit(); if(e.key==="Escape"){setLocal(String(value));setEditing(false);}}}/>
  );
  return(
    <button onClick={()=>{setLocal(String(value));setEditing(true);}}
      style={{width:"100%",textAlign:"right",fontFamily:"'DM Mono',monospace",fontSize:12,color:"var(--muted-foreground)",background:"transparent",border:"1px solid transparent",borderRadius:6,padding:"3px 6px",cursor:"text",transition:"all 0.12s",fontVariantNumeric:"tabular-nums"}}
      onMouseEnter={e=>{e.currentTarget.style.background="color-mix(in oklch, var(--primary) 12%, transparent)";e.currentTarget.style.color="var(--primary)";e.currentTarget.style.borderColor="color-mix(in oklch, var(--primary) 40%, transparent)";}}
      onMouseLeave={e=>{e.currentTarget.style.background="transparent";e.currentTarget.style.color="var(--muted-foreground)";e.currentTarget.style.borderColor="transparent";}}>
      {prefix}{value.toFixed(decimals)}
    </button>
  );
}

// ─── Run Summary Strip ────────────────────────────────────────────────────────

function RunSummary({lines,exchangeRate}:{lines:PayRunLine[];exchangeRate:number;}){
  const t=useMemo(()=>lines.reduce((acc,l)=>{
    if(!l.calc) return acc;
    const u=(n:number)=>l.currency==="USD"?n:n/exchangeRate;
    return {gross:acc.gross+u(l.calc.grossPay),nasscorp:acc.nasscorp+u(l.calc.nasscorp.employeeContribution),erNasc:acc.erNasc+u(l.calc.nasscorp.employerContribution),tax:acc.tax+u(l.calc.Paye.taxInBase),net:acc.net+u(l.calc.netPay)};
  },{gross:0,nasscorp:0,erNasc:0,tax:0,net:0}),[lines,exchangeRate]);
  const f=(n:number)=>`$${n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  return(
    <div style={{background:"var(--background)",border:"1px solid var(--border)",borderTop:"none",borderRadius:"0 0 16px 16px",padding:"14px 24px"}}>
      <div style={{display:"flex",alignItems:"center",gap:32,flexWrap:"wrap"}}>
        <span style={{color:"var(--border)",fontSize:10,fontFamily:"'DM Mono',monospace",textTransform:"uppercase",letterSpacing:"0.08em",marginRight:"auto"}}>USD Equivalent Totals</span>
        {[
          {label:"Gross",value:f(t.gross),color:"var(--foreground)"},
          {label:"NASSCORP EE",value:f(t.nasscorp),color:"var(--warning)"},
          {label:"NASSCORP ER",value:f(t.erNasc),color:"var(--warning)"},
          {label:"Income Tax",value:f(t.tax),color:"var(--destructive)"},
          {label:"Net Pay",value:f(t.net),color:"var(--primary)"},
        ].map(item=>(
          <div key={item.label} style={{textAlign:"center"}}>
            <p style={{fontSize:10,color:"var(--muted-foreground)",fontFamily:"'DM Mono',monospace",textTransform:"uppercase",letterSpacing:"0.06em",margin:"0 0 3px"}}>{item.label}</p>
            <p style={{fontSize:14,fontWeight:800,fontFamily:"'DM Mono',monospace",color:item.color,margin:0,fontVariantNumeric:"tabular-nums"}}>{item.value}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Status Stepper ───────────────────────────────────────────────────────────

const STATUS_STEPS:RunStatus[]              = ["draft","review","approved","paid"];
const STATUS_LABELS:Record<RunStatus,string>= {draft:"Draft",review:"In Review",approved:"Approved",paid:"Paid"};
const NEXT_LABELS:Record<RunStatus,string>  = {draft:"Submit for Review",review:"Approve Pay Run",approved:"Mark as Paid",paid:"Completed"};
const STATUS_ICONS:Record<RunStatus,React.ReactNode>= {
  draft:<FileText size={12}/>, review:<Shield size={12}/>, approved:<CheckCircle2 size={12}/>, paid:<TrendingUp size={12}/>,
};

/**
 * Approval workflow — each transition (keyed by the CURRENT stage) requires a
 * granular permission and emits an audit entry + notification. This enforces
 * the chain: Payroll Officer → Finance/HR Manager → Managing Director →
 * Approved → Locked / Payslips Released.
 */
interface Transition {
  permission: Permission;
  audit: AuditAction;
  notifyType: NotificationType;
  notifySeverity: NotificationSeverity;
  notifyTitle: string;
  roleHint: string;
}
const TRANSITIONS: Record<RunStatus, Transition | null> = {
  draft:    { permission: "payroll:submit",  audit: "payroll.submit",  notifyType: "payroll_due",       notifySeverity: "info",    notifyTitle: "Payroll submitted for review",              roleHint: "Payroll Officer" },
  review:   { permission: "payroll:approve", audit: "payroll.approve", notifyType: "payroll_approved",  notifySeverity: "success", notifyTitle: "Payroll approved",                          roleHint: "Finance / HR Manager" },
  approved: { permission: "payroll:release", audit: "payroll.release", notifyType: "payroll_completed", notifySeverity: "success", notifyTitle: "Payroll completed — payslips released",     roleHint: "Managing Director / Owner" },
  paid:     null,
};

function StatusStepper({current,onAdvance,saving=false,allowed=true,roleHint}:{current:RunStatus;onAdvance:()=>void;saving?:boolean;allowed?:boolean;roleHint?:string;}){
  const idx=STATUS_STEPS.indexOf(current);
  const blocked = current!=="paid" && !allowed;
  return(
    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:12}}>
      <div style={{display:"flex",alignItems:"center",gap:4}}>
        {STATUS_STEPS.map((step,i)=>{
          const done=i<idx; const active=i===idx;
          return(
            <div key={step} style={{display:"flex",alignItems:"center",gap:4}}>
              <div style={{display:"flex",alignItems:"center",gap:6,padding:"6px 14px",borderRadius:20,fontSize:12,fontWeight:700,
                background:active?"var(--primary)":done?"color-mix(in oklch, var(--primary) 20%, transparent)":"var(--background)",
                color:active?"var(--primary-foreground)":done?"var(--primary)":"var(--muted-foreground)",
                border:`1px solid ${active?"transparent":done?"color-mix(in oklch, var(--primary) 40%, transparent)":"var(--border)"}`,
                transition:"all 0.2s"}}>
                {done?<CheckCircle2 size={12}/>:STATUS_ICONS[step]}
                {STATUS_LABELS[step]}
              </div>
              {i<STATUS_STEPS.length-1&&<ChevronRight size={12} color="var(--border)"/>}
            </div>
          );
        })}
      </div>
      {current!=="paid"&&(
        blocked ? (
          <div style={{display:"flex",alignItems:"center",gap:7,padding:"9px 16px",borderRadius:10,
            background:"color-mix(in oklch, var(--muted-foreground) 8%, transparent)",color:"var(--muted-foreground)",fontSize:12,fontWeight:600,border:"1px solid var(--border)"}}>
            <Lock size={12}/> Awaiting {roleHint || "authorized approver"}
          </div>
        ) : (
          <button onClick={onAdvance} disabled={saving}
            style={{display:"flex",alignItems:"center",gap:7,padding:"9px 18px",borderRadius:10,cursor:saving?"not-allowed":"pointer",
              background:"color-mix(in oklch, var(--primary) 15%, var(--card))",color:"var(--primary)",fontSize:12,fontWeight:700,border:"1px solid var(--border)",transition:"all 0.15s"}}
            onMouseEnter={e=>{if(!saving){e.currentTarget.style.background="var(--primary)";e.currentTarget.style.color="var(--primary-foreground)";}}}
            onMouseLeave={e=>{e.currentTarget.style.background="color-mix(in oklch, var(--primary) 15%, var(--card))";e.currentTarget.style.color="var(--primary)";}}>
            {saving?<><Loader size={12} style={{animation:"spin 1s linear infinite"}}/> Saving…</>:<><Play size={12}/>{NEXT_LABELS[current]}</>}
          </button>
        )
      )}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function PayrollPage() {
  const { employees, archivedEmployees, company, role, addEmployee, updateEmployee, restoreEmployee, refreshEmployees, initializing } = useApp();
  const { toast } = useToast();
  const { guardAction } = useDemoGuard();

  const defaultPeriod = getCurrentPeriod();

  const [periodLabel, setPeriodLabel] = useState(defaultPeriod.label);
  const [payDate, setPayDate] = useState(defaultPeriod.payDate);
  const [runType, setRunType] = useState<RunType>("monthly");
  const [exchangeRate, setExchangeRate] = useState(185.44);
  const [runStarted, setRunStarted] = useState(false);
  const [lines, dispatch] = useReducer(gridReducer, []);
  const [status, setStatus] = useState<RunStatus>("draft");
  const [showUpload, setShowUpload] = useState(false);
  const [history, setHistory] = useState<SavedRun[]>([]);
  const [saving, setSaving] = useState(false);
  const [payRunId, setPayRunId] = useState<string | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [disbursementExportedAt, setDisbursementExportedAt] = useState<string | null>(null);
  const [approvedAt, setApprovedAt] = useState<string | null>(null);
  const [approvedByLabel, setApprovedByLabel] = useState<string | null>(null);
  const [exportingProvider, setExportingProvider] = useState<"mtn_momo" | "orange_money" | null>(null);
  const [disbursingMomo, setDisbursingMomo] = useState(false);
  const [refreshingMomoStatus, setRefreshingMomoStatus] = useState(false);
  const [branchId, setBranchId] = useState<string | null>(null);
  const [branchName, setBranchName] = useState<string | null>(null);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [nameFilter, setNameFilter] = useState("");
  const [sortBy, setSortBy] = useState<PayRunViewSortBy>("number-asc");
  const [deptFilter, setDeptFilter] = useState(PAYROLL_VIEW_ALL);
  const [payMethodFilter, setPayMethodFilter] = useState(PAYROLL_VIEW_ALL);

  const effectiveTier = getEffectiveTier(company.subscriptionTier, company.billingBypass);
  const pdfCompany: PdfCompany = {
    name: company.name,
    tin: company.tin,
    nasscorpRegNo: company.nasscorpRegNo,
    address: company.address,
    phone: company.phone,
    email: company.email,
    logoUrl: canUse("companyLogo", effectiveTier) ? company.logoUrl : null,
    payslipFooter: canUse("companyBranding", effectiveTier) ? company.payslipFooter : undefined,
    brandPrimaryColor: canUse("companyBranding", effectiveTier) ? company.brandPrimaryColor : undefined,
    brandSecondaryColor: canUse("companyBranding", effectiveTier) ? company.brandSecondaryColor : undefined,
  };

  // ═══ USAGE STATE ═══
  const [usage, setUsage] = useState<{ current: number; limit: number } | null>(null);

  const sbRef = useRef<ReturnType<typeof createClient> | null>(null);
  if (!sbRef.current) sbRef.current = createClient();
  const supabase = sbRef.current;

  // ── History loading ─────────────────────────────────────────────────────
  useEffect(() => {
    async function loadHistory() {
      const { data } = await (supabase as any)
        .from("pay_runs")
        .select("*")
        .eq("status", "paid")
        .order("created_at", { ascending: false })
        .limit(20);
      if (!data) return;

      const approverIds = [
        ...new Set(
          data
            .map((r: { approved_by?: string | null }) => r.approved_by)
            .filter((id: string | null | undefined): id is string => Boolean(id)),
        ),
      ];
      const emailById = new Map<string, string>();
      if (approverIds.length) {
        const { data: profiles } = await (supabase as any)
          .from("profiles")
          .select("id, email")
          .in("id", approverIds);
        for (const p of profiles ?? []) {
          if (p?.id && p?.email) emailById.set(p.id, String(p.email));
        }
      }

      setHistory(
        data.map((r: any) => {
          const approvedBy = r.approved_by ?? null;
          const approvedAtVal = r.approved_at ?? null;
          const approvedByLabel = approvedBy
            ? emailById.get(approvedBy) || "System Admin"
            : "System Admin";
          return {
            id: r.id,
            periodLabel: r.period_label,
            payDate: r.pay_date,
            status: r.status,
            employeeCount: r.employee_count,
            totalGross: r.total_gross,
            totalNet: r.total_net,
            totalTax: r.total_income_tax,
            totalNasscorp: r.total_nasscorp,
            exchangeRate: r.exchange_rate,
            lines: [],
            createdAt: r.created_at,
            approvedBy,
            approvedAt: approvedAtVal,
            approvedByLabel,
          };
        }),
      );
    }
    loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function resolveApproverLabel(userId: string | null | undefined): Promise<string> {
    if (!userId) return "System Admin";
    try {
      const { data } = await (supabase as any)
        .from("profiles")
        .select("email")
        .eq("id", userId)
        .maybeSingle();
      const email = String(data?.email ?? "").trim();
      return email || "System Admin";
    } catch {
      return "System Admin";
    }
  }

  async function applyApprovalAttribution(
    approvedBy: string | null | undefined,
    approvedAtVal: string | null | undefined,
  ) {
    setApprovedAt(approvedAtVal ?? null);
    setApprovedByLabel(await resolveApproverLabel(approvedBy));
  }

  // ═══ USAGE FETCHING (inside component, once per company / tier change) ═══
  useEffect(() => {
    if (!company.billingBypass) {
      getDistinctEmployeeIdsGeneratedThisMonth(company.id).then((ids) => {
        const limit =
          company.subscriptionTier === "basic"
            ? 80
            : company.subscriptionTier === "standard"
            ? 499
            : Infinity;
        setUsage({ current: ids.length, limit });
      });
    }
  }, [company.id, company.subscriptionTier, company.billingBypass]);

  useEffect(() => {
    void createOrgBranchApi().list().then((res) => {
      if (res.status < 200 || res.status >= 300) return;
      setBranches(
        (res.items ?? []).filter((i): i is { id: string; name: string } => Boolean(i.id && i.name)),
      );
    }).catch(() => { /* keep previous — a 401 is not "no branches" */ });
  }, []);

  const { autosaveState } = usePayrollDraftAutosave(
    {
      payRunId,
      periodLabel,
      payDate,
      runType,
      exchangeRate,
      status,
      runStarted,
      lines,
    },
    Boolean(payRunId) && status !== "paid",
  );

  useEffect(() => {
    if (draftLoaded || initializing) return;
    void loadActivePayrollDraft().then(async (draft) => {
      setDraftLoaded(true);
      if (!draft) return;
      setPayRunId(draft.payRunId);
      setPeriodLabel(draft.periodLabel);
      setPayDate(draft.payDate);
      setRunType(draft.runType);
      setExchangeRate(draft.exchangeRate);
      setStatus(draft.status);
      setRunStarted(draft.runStarted);
      setBranchId(draft.branchId ?? null);
      setBranchName(draft.branchName ?? null);
      setDisbursementExportedAt(draft.disbursementExportedAt);
      await applyApprovalAttribution(draft.approvedBy, draft.approvedAt);
      if (draft.lines.length) dispatch({ type: "SET_ROWS", rows: draft.lines });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftLoaded, initializing]);

  const scopedEmployees = useMemo(
    () => filterEmployeesForBranchScope(employees, branchName, { branchId }),
    [employees, branchName, branchId],
  );

  const displayLines = useMemo(
    () =>
      filterPayRunView(lines, {
        nameQuery: nameFilter,
        department: deptFilter,
        paymentMethod: payMethodFilter,
        sortBy,
      }),
    [lines, nameFilter, deptFilter, payMethodFilter, sortBy],
  );

  const departmentOptions = useMemo(() => uniqueDepartmentsFromLines(lines), [lines]);
  const paymentMethodOptions = useMemo(() => uniquePaymentMethodsFromLines(lines), [lines]);
  const viewFilterActive =
    Boolean(nameFilter.trim()) ||
    deptFilter !== PAYROLL_VIEW_ALL ||
    payMethodFilter !== PAYROLL_VIEW_ALL;

  const isLocked = status === "approved" || status === "paid";
  const warningCount = lines.filter((l) => l.calc && l.calc.warnings.length > 0).length;

  async function handleBranchScopeChange(value: string) {
    const newBranchId = value === "all" ? null : value;
    const newBranchName = newBranchId
      ? branches.find((b) => b.id === newBranchId)?.name ?? null
      : null;
    setBranchId(newBranchId);
    setBranchName(newBranchName);
    if (runStarted || status === "paid") return;
    const draft = await loadActivePayrollDraft(newBranchId);
    if (draft) {
      setPayRunId(draft.payRunId);
      setPeriodLabel(draft.periodLabel);
      setPayDate(draft.payDate);
      setRunType(draft.runType);
      setExchangeRate(draft.exchangeRate);
      setStatus(draft.status);
      setRunStarted(draft.runStarted);
      setDisbursementExportedAt(draft.disbursementExportedAt);
      await applyApprovalAttribution(draft.approvedBy, draft.approvedAt);
      if (draft.lines.length) {
        dispatch({ type: "SET_ROWS", rows: draft.lines });
      } else {
        dispatch({ type: "CLEAR" });
      }
    } else {
      setPayRunId(null);
      dispatch({ type: "CLEAR" });
      setRunStarted(false);
      setStatus("draft");
      setDisbursementExportedAt(null);
      setApprovedAt(null);
      setApprovedByLabel(null);
    }
  }

  async function handleStartRun() {
    // Pre-payroll validation (non-blocking UI warnings)
    if (company.id) {
      void fetch("/api/payroll/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payDate, periodLabel }),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = await res.json();
          if (data.errorCount > 0) {
            toast.error(`Payroll validation: ${data.errorCount} error(s), ${data.warningCount} warning(s). Review before approving.`);
          } else if (data.warningCount > 0) {
            toast.error(`${data.warningCount} payroll warning(s) — review leave/attendance before approving.`);
          }
        })
        .catch(() => {
          /* validation is advisory */
        });
    }

    const rows: PayRunLine[] = scopedEmployees.map((emp) => ({
      id: emp.id,
      employeeId: emp.id,
      employeeNumber: emp.employeeNumber,
      fullName: emp.fullName,
      jobTitle: emp.jobTitle,
      department: emp.department,
      currency: emp.currency,
      rate: emp.rate,
      regularHours: emp.pendingRegularHours ?? emp.standardHours,
      overtimeHours: emp.pendingOvertimeHours ?? 0,
      holidayHours: emp.pendingHolidayHours ?? 0,
      additionalEarnings: emp.allowances ?? 0,
      deductions: emp.pendingDeductions ?? 0,
      deductionItems: emp.pendingDeductionItems ?? [],
      exchangeRate,
      calc: null,
      paymentMethod: emp.paymentMethod,
      bankName: emp.bankName,
      accountNumber: emp.accountNumber,
      mobileNumber: emp.momoNumber,
      mobileProvider: undefined,
    }));
    const calcRows = rows.map((r) => recalcLine(r));
    dispatch({ type: "SET_ROWS", rows: calcRows });
    setRunStarted(true);

    if (payRunId) {
      await patchPayrollRunStatus(payRunId, "draft", {
        periodLabel,
        payDate,
        runType,
        exchangeRate,
        runStarted: true,
        lines: calcRows,
      });
      return;
    }

    const created = await createPayrollDraft({
      periodLabel,
      payDate,
      runType,
      exchangeRate,
      runStarted: true,
      lines: calcRows,
      branchId,
    });
    if ("id" in created) {
      setPayRunId(created.id);
    } else {
      toast.error(
        created.error === "Unauthorized" || created.status === 401
          ? "Could not save this draft — you may need to sign in again."
          : created.status === 404
            ? "Draft save is not available on this deployment. Leaving Payroll will reset the run."
            : `Could not save this draft: ${created.error}. Leaving Payroll will reset the run.`,
      );
    }
  }

  const momoLineCounts = useMemo(() => {
    let mtn = 0;
    let orange = 0;
    for (const l of lines) {
      if (l.paymentMethod === "mtn_momo") mtn += 1;
      if (l.paymentMethod === "orange_money") orange += 1;
    }
    return { mtn, orange, mobile: mtn + orange };
  }, [lines]);

  async function disburseViaMomoApi() {
    if (!payRunId) {
      toast.error("Save the pay run before disbursing via MoMo.");
      return;
    }
    if (status !== "approved") {
      toast.error("Approve the pay run before MoMo API disbursement.");
      return;
    }
    if (!can(role, "payroll:release")) {
      toast.error("Only Company Owner or Finance Manager can disburse via MoMo.");
      return;
    }
    if (momoLineCounts.mtn === 0) {
      toast.error("No MTN MoMo recipients on this pay run.");
      return;
    }
    setDisbursingMomo(true);
    try {
      const res = await fetch(`/api/payroll/runs/${payRunId}/disburse-momo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environment: "sandbox" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not start MoMo disbursement.");
        return;
      }
      toast.success(
        "MoMo Disbursement initiated. Processing in background.",
      );
    } catch {
      toast.error("Could not start MoMo disbursement.");
    } finally {
      setDisbursingMomo(false);
    }
  }

  async function refreshMomoStatus() {
    if (!payRunId) {
      toast.error("Save the pay run before refreshing MoMo status.");
      return;
    }
    setRefreshingMomoStatus(true);
    try {
      const res = await fetch(`/api/payroll/runs/${payRunId}/momo-status`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not refresh MoMo status.");
        return;
      }
      type StatusLine = {
        id: string;
        employeeId?: string | null;
        momoStatus?: PayRunLine["momoStatus"] | null;
        momoError?: string | null;
        momoReferenceId?: string | null;
      };
      const apiLines = (Array.isArray(data.lines) ? data.lines : []) as StatusLine[];
      const byId = new Map(apiLines.map((l) => [l.id, l]));
      const byEmployeeId = new Map(
        apiLines
          .filter((l) => l.employeeId)
          .map((l) => [String(l.employeeId), l]),
      );
      const updates = lines.flatMap((line) => {
        const match =
          byId.get(line.id) ??
          (line.employeeId ? byEmployeeId.get(line.employeeId) : undefined);
        if (!match) return [];
        return [
          {
            id: line.id,
            momoStatus: match.momoStatus ?? null,
            momoError: match.momoError ?? null,
            momoReferenceId: match.momoReferenceId ?? null,
          },
        ];
      });
      if (updates.length) {
        dispatch({ type: "PATCH_MOMO", updates });
      }
      toast.success(
        updates.length
          ? `Updated MoMo status for ${updates.length} line${updates.length === 1 ? "" : "s"}.`
          : "No MoMo status rows found for this run yet.",
      );
    } catch {
      toast.error("Could not refresh MoMo status.");
    } finally {
      setRefreshingMomoStatus(false);
    }
  }

  async function downloadPayoutCsv(provider: "mtn_momo" | "orange_money") {
    if (!payRunId) {
      toast.error("Save the pay run draft before exporting a payout CSV.");
      return;
    }
    if (!can(role, "payroll:release")) {
      toast.error("Only Company Owner or Finance Manager can export payout CSVs.");
      return;
    }
    setExportingProvider(provider);
    try {
      const res = await fetch(
        `/api/payroll/runs/${payRunId}/payout-csv?provider=${provider}`,
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? "Payout CSV export failed");
        return;
      }
      const blob = await res.blob();
      const metaHeader = res.headers.get("X-Payout-Export-Meta");
      let fileName = `slipdesk-payout-${provider}.csv`;
      try {
        if (metaHeader) {
          const meta = JSON.parse(metaHeader) as {
            file_name?: string;
            disbursement_exported_at?: string;
            skipped_invalid_phone?: number;
            line_count?: number;
          };
          if (meta.file_name) fileName = meta.file_name;
          if (meta.disbursement_exported_at) {
            setDisbursementExportedAt(meta.disbursement_exported_at);
          } else {
            setDisbursementExportedAt(new Date().toISOString());
          }
          if ((meta.skipped_invalid_phone ?? 0) > 0) {
            toast.error(
              `${meta.skipped_invalid_phone} employee${meta.skipped_invalid_phone === 1 ? "" : "s"} skipped — invalid MoMo phone. Fix wallets and re-export.`,
            );
          } else {
            toast.success(
              `Downloaded ${meta.line_count ?? 0} payout line${(meta.line_count ?? 0) === 1 ? "" : "s"}. Upload it in your provider portal, then Mark as Paid.`,
            );
          }
        } else {
          setDisbursementExportedAt(new Date().toISOString());
          toast.success("Payout CSV downloaded. Upload it in your provider portal, then Mark as Paid.");
        }
      } catch {
        setDisbursementExportedAt(new Date().toISOString());
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("Payout CSV export failed");
    } finally {
      setExportingProvider(null);
    }
  }

  async function advanceStatus() {
    const idx = STATUS_STEPS.indexOf(status);
    if (idx >= STATUS_STEPS.length - 1) return;
    if (!guardAction("generate_payroll")) return;
    const next = STATUS_STEPS[idx + 1];

    // Approval workflow gate — the transition from the current stage requires
    // a specific permission (Payroll Officer → Finance/HR → Managing Director).
    const transition = TRANSITIONS[status];
    if (transition && !can(role, transition.permission)) {
      toast.error(`This step requires ${transition.roleHint}. Your role can't ${STATUS_LABELS[status] === "Draft" ? "submit" : "approve"} this pay run.`);
      return;
    }

    if (
      status === "approved" &&
      next === "paid" &&
      momoLineCounts.mobile > 0 &&
      !disbursementExportedAt
    ) {
      const ok = window.confirm(
        "You have not exported a payout CSV yet. Continue anyway?",
      );
      if (!ok) return;
    }

    const prevStatus = status;
    setStatus(next);

    if (next === "approved") {
      setApprovedAt(new Date().toISOString());
      void (async () => {
        const { data: auth } = await supabase.auth.getUser();
        setApprovedByLabel(auth.user?.email?.trim() || "System Admin");
      })();
    }

    if (payRunId && next !== "paid") {
      void patchPayrollRunStatus(payRunId, next, {
        periodLabel,
        payDate,
        runType,
        exchangeRate,
        runStarted,
        lines,
      });
    }

    // Audit + notify the transition (best-effort, non-blocking).
    if (transition && company.id) {
      logAudit({ companyId: company.id, action: transition.audit, entityType: "pay_run", entityId: periodLabel, newValue: { period: periodLabel, runType, from: status, to: next } });
      createNotification({ companyId: company.id, type: transition.notifyType, title: transition.notifyTitle, body: `${periodLabel} — ${lines.length} employee${lines.length !== 1 ? "s" : ""}.`, severity: transition.notifySeverity, link: "/payroll" });
      // Email the company on the high-signal approval / release milestones.
      if ((transition.audit === "payroll.approve" || transition.audit === "payroll.release") && company.email) {
        sendEmailNotification({
          to: company.email,
          subject: `${transition.notifyTitle} — ${periodLabel}`,
          title: transition.notifyTitle,
          message: `The ${RUN_TYPE_LABELS[runType]} pay run for ${periodLabel} covering ${lines.length} employee${lines.length !== 1 ? "s" : ""} has been ${next === "approved" ? "approved" : "completed and payslips released"}.`,
          ctaUrl: "https://slipdesk.com/payroll",
          ctaLabel: "View in Slipdesk",
          footer: company.name || undefined,
        });
      }
    }

    if (next === "paid") {
      setSaving(true);
      try {
        const FX = exchangeRate;
        const toUSD = (n: number, ccy: string) => (ccy === "USD" ? n : n / FX);
        const totalGross = lines.reduce(
          (s, l) => s + (l.calc ? toUSD(l.calc.grossPay, l.currency) : 0),
          0
        );
        const totalNet = lines.reduce(
          (s, l) => s + (l.calc ? toUSD(l.calc.netPay, l.currency) : 0),
          0
        );
        const totalTax = lines.reduce(
          (s, l) => s + (l.calc ? toUSD(l.calc.Paye.taxInBase, l.currency) : 0),
          0
        );
        const totalNasscorp = lines.reduce(
          (s, l) =>
            s + (l.calc ? toUSD(l.calc.nasscorp.employeeContribution, l.currency) : 0),
          0
        );

        let runId = payRunId;

        if (payRunId) {
          const fin = await finalizePayrollRun(payRunId, lines);
          if (!fin.ok) throw new Error(fin.error ?? "Finalize failed");
        } else {
          const companyId: string | null = company.id || null;
          const baseRun = {
            ...(companyId ? { company_id: companyId } : {}),
            period_label: periodLabel,
            pay_period_start: payDate,
            pay_period_end: payDate,
            pay_date: payDate,
            exchange_rate: FX,
            status: "paid",
            employee_count: lines.length,
            total_gross: totalGross,
            total_net: totalNet,
            total_income_tax: totalTax,
            total_nasscorp: totalNasscorp,
          };
          let runRes = await (supabase as any).from("pay_runs").insert({ ...baseRun, run_type: runType }).select().single();
          if (runRes.error) {
            runRes = await (supabase as any).from("pay_runs").insert(baseRun).select().single();
          }
          const run = runRes.data;
          if (runRes.error) throw runRes.error;
          runId = run?.id ?? null;
          if (run && lines.length > 0) {
            const lineRows = lines
              .filter((l) => l.calc !== null)
              .map((l) => {
                return {
                  pay_run_id: run.id,
                  ...(companyId ? { company_id: companyId } : {}),
                  employee_id: l.employeeId,
                  employee_number: l.employeeNumber,
                  full_name: l.fullName,
                  job_title: l.jobTitle,
                  department: l.department,
                  currency: l.currency,
                  rate: l.rate,
                  regular_hours: l.regularHours,
                  overtime_hours: l.overtimeHours,
                  holiday_hours: l.holidayHours,
                  additional_earnings: l.additionalEarnings,
                  deductions: l.deductions ?? 0,
                  exchange_rate: l.exchangeRate,
                  gross_pay: l.calc!.grossPay,
                  income_tax: l.calc!.Paye.taxInBase,
                  nasscorp_ee: l.calc!.nasscorp.employeeContribution,
                  nasscorp_er: l.calc!.nasscorp.employerContribution,
                  net_pay: l.calc!.netPay,
                };
              });
            const { error: lineErr } = await (supabase as any)
              .from("pay_run_lines")
              .insert(lineRows);
            if (lineErr) {
              console.error("pay_run_lines insert error:", lineErr);
              toast.error("Pay run saved but some line items failed.");
            }
          }
        }

        setHistory((prev) => [
          {
            id: runId ?? `LOCAL-${Date.now()}`,
            periodLabel,
            payDate,
            status: "paid",
            employeeCount: lines.length,
            totalGross,
            totalNet,
            totalTax,
            totalNasscorp,
            exchangeRate: FX,
            lines: [...lines],
            createdAt: new Date().toISOString(),
            approvedAt,
            approvedByLabel: approvedByLabel || "System Admin",
          },
          ...prev,
        ]);
        toast.success(
          `${periodLabel} pay run saved. ${lines.length} employee${
            lines.length !== 1 ? "s" : ""
          } paid.`
        );

        if (runId) {
          try {
            const notifyRes = await fetch("/api/payroll/notify-payslips", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ payRunId: runId }),
            });
            if (notifyRes.ok) {
              const n = await notifyRes.json();
              if (n.sent > 0) {
                toast.success(`Payslip emails sent to ${n.sent} employee${n.sent !== 1 ? "s" : ""}.`);
              }
            }
          } catch (notifyErr) {
            console.warn("Payslip email notify failed:", notifyErr);
          }
          try {
            await fetch("/api/payroll/apply-attendance", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ payRunId: runId }),
            });
          } catch (attErr) {
            console.warn("Attendance apply-after-paid failed:", attErr);
          }
        }
      } catch (err) {
        console.error("Failed to save pay run:", err);
        setStatus(prevStatus);
        toast.error(err instanceof Error ? err.message : "Could not finalize pay run. Status reverted.");
      } finally {
        setSaving(false);
      }
    }
  }

  function reopenRun() {
    if (!can(role, "payroll:reopen")) {
      toast.error("Only a Company Owner or Finance Manager can reopen an approved pay run.");
      return;
    }
    setStatus("review");
    setApprovedAt(null);
    setApprovedByLabel(null);
    if (payRunId) {
      void patchPayrollRunStatus(payRunId, "review", {
        periodLabel,
        payDate,
        runType,
        exchangeRate,
        runStarted,
        lines,
      });
    }
    if (company.id) {
      logAudit({ companyId: company.id, action: "payroll.reopen", entityType: "pay_run", entityId: periodLabel, oldValue: { status: "approved" }, newValue: { status: "review" } });
      createNotification({ companyId: company.id, type: "general", title: "Pay run reopened", body: `${periodLabel} was reopened for edits.`, severity: "warning", link: "/payroll" });
    }
    toast.success("Pay run reopened for editing.");
  }

  async function startNewRun() {
    if (payRunId && status !== "paid") {
      await abandonPayrollDraft(payRunId);
    }
    dispatch({ type: "CLEAR" });
    setPayRunId(null);
    setDisbursementExportedAt(null);
    setApprovedAt(null);
    setApprovedByLabel(null);
    setDraftLoaded(true);
    setBranchId(null);
    setBranchName(null);
    setNameFilter("");
    setSortBy("number-asc");
    setDeptFilter(PAYROLL_VIEW_ALL);
    setPayMethodFilter(PAYROLL_VIEW_ALL);
    setStatus("draft");
    setRunType("monthly");
    const p = getCurrentPeriod();
    setPeriodLabel(p.label);
    setPayDate(p.payDate);
    setRunStarted(false);
  }

  async function handleBulkImport(bulkRows: BulkRow[]) {
    const ensured = await ensureOrgBranchesForImport(
      bulkRows.map((r) => r.employee.branch),
      createOrgBranchApi(),
    );
    if (!ensured.ok) {
      toast.error(ensured.error);
      return;
    }

    const resolvedRows = bulkRows.map((r) => ({
      ...r,
      employee: applyEnsuredBranch(r.employee, ensured),
    }));

    const roster = [...employees, ...archivedEmployees];
    const payRunLines: PayRunLine[] = [];
    let created = 0;
    let matched = 0;

    for (const r of resolvedRows) {
      const existing = findEmployeeByNumber(roster, r.employee.employeeNumber);
      try {
        if (existing) {
          if (existing.isArchived) {
            await restoreEmployee(existing.id);
          }
          await updateEmployee(existing.id, { ...r.employee, isActive: true });
          payRunLines.push(bulkRowToPayRunLine(r, exchangeRate, existing.id));
          matched++;
        } else {
          const saved = await addEmployee({ ...r.employee, isActive: true });
          payRunLines.push(bulkRowToPayRunLine(r, exchangeRate, saved?.id));
          if (saved) {
            roster.push(saved);
            created++;
          }
        }
      } catch (err) {
        console.error("Failed to save bulk employee:", r.employee.employeeNumber, err);
        payRunLines.push(bulkRowToPayRunLine(r, exchangeRate, existing?.id));
        if (existing) matched++;
      }
    }

    await refreshEmployees();
    dispatch({ type: "MERGE_ROWS", rows: payRunLines });
    setShowUpload(false);

    const parts: string[] = [];
    if (matched) parts.push(`${matched} matched`);
    if (created) parts.push(`${created} created`);
    toast.success(
      parts.length
        ? `${parts.join(", ")} — ${payRunLines.length} on this pay run.`
        : `${payRunLines.length} employee${payRunLines.length !== 1 ? "s" : ""} imported.`,
    );
  }

  // ── Columns ───────────────────────────────────────────────────────────────
  const col = createColumnHelper<PayRunLine>();
  const columns = useMemo(
    () => [
      col.accessor("employeeNumber", {
        header: "#",
        size: 64,
        cell: (c) => (
          <span style={{ fontFamily: "'DM Mono',monospace", fontSize: 11, color: "var(--muted-foreground)" }}>
            {c.getValue()}
          </span>
        ),
      }),
      col.accessor("fullName", {
        header: "Employee",
        size: 150,
        cell: (c) => (
          <div>
            <p style={{ fontSize: 13, fontWeight: 600, color: "var(--foreground)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 130 }}>
              {c.getValue()}
            </p>
            <p style={{ fontSize: 10, color: "var(--muted-foreground)", margin: "2px 0 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 130 }}>
              {c.row.original.department}
            </p>
          </div>
        ),
      }),
      col.accessor("currency", {
        header: "CCY",
        size: 50,
        cell: (c) => (
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              padding: "2px 7px",
              borderRadius: 10,
              background:
                c.getValue() === "USD"
                  ? "color-mix(in oklch, var(--secondary) 30%, transparent)"
                  : "color-mix(in oklch, var(--warning) 20%, transparent)",
              color:
                c.getValue() === "USD"
                  ? "var(--secondary)"
                  : "var(--warning)",
            }}
          >
            {c.getValue()}
          </span>
        ),
      }),
      col.accessor("rate", {
        header: "Rate",
        size: 80,
        cell: (c) => (
          <EditableCell
            value={c.getValue()}
            lineId={c.row.original.id}
            field="rate"
            dispatch={dispatch}
            isLocked={isLocked}
            prefix={c.row.original.currency === "USD" ? "$" : "L$"}
          />
        ),
      }),
      col.accessor("regularHours", {
        header: "Reg",
        size: 64,
        cell: (c) => (
          <EditableCell
            value={c.getValue()}
            lineId={c.row.original.id}
            field="regularHours"
            dispatch={dispatch}
            isLocked={isLocked}
          />
        ),
      }),
      col.accessor("overtimeHours", {
        header: "OT",
        size: 60,
        cell: (c) => (
          <EditableCell
            value={c.getValue()}
            lineId={c.row.original.id}
            field="overtimeHours"
            dispatch={dispatch}
            isLocked={isLocked}
          />
        ),
      }),
      col.accessor("holidayHours", {
        header: "Hol",
        size: 60,
        cell: (c) => (
          <EditableCell
            value={c.getValue()}
            lineId={c.row.original.id}
            field="holidayHours"
            dispatch={dispatch}
            isLocked={isLocked}
          />
        ),
      }),
      col.accessor("additionalEarnings", {
        header: "Extras",
        size: 74,
        cell: (c) => (
          <EditableCell
            value={c.getValue()}
            lineId={c.row.original.id}
            field="additionalEarnings"
            dispatch={dispatch}
            isLocked={isLocked}
            prefix={c.row.original.currency === "USD" ? "$" : "L$"}
          />
        ),
      }),
      col.accessor("deductions", {
        header: "Ded.",
        size: 80,
        cell: (c) => (
          <EditableCell
            value={c.row.original.deductions ?? 0}
            lineId={c.row.original.id}
            field="deductions"
            dispatch={dispatch}
            isLocked={isLocked}
            prefix={c.row.original.currency === "USD" ? "-$" : "-L$"}
          />
        ),
      }),
      col.display({
        id: "gross",
        header: "Gross",
        size: 90,
        cell: (c) => {
          const sym = c.row.original.currency === "USD" ? "$" : "L$";
          return (
            <span style={{ display: "block", textAlign: "right", fontFamily: "'DM Mono',monospace", fontSize: 12, fontWeight: 700, color: "var(--foreground)", fontVariantNumeric: "tabular-nums" }}>
              {c.row.original.calc ? `${sym}${c.row.original.calc.grossPay.toFixed(2)}` : "—"}
            </span>
          );
        },
      }),
      col.display({
        id: "tax",
        header: "Tax",
        size: 80,
        cell: (c) => {
          const sym = c.row.original.currency === "USD" ? "$" : "L$";
          return (
            <span style={{ display: "block", textAlign: "right", fontFamily: "'DM Mono',monospace", fontSize: 12, color: "var(--destructive)", fontVariantNumeric: "tabular-nums" }}>
              {c.row.original.calc ? `${sym}${c.row.original.calc.Paye.taxInBase.toFixed(2)}` : "—"}
            </span>
          );
        },
      }),
      col.display({
        id: "net",
        header: "Net Pay",
        size: 96,
        cell: (c) => {
          const sym = c.row.original.currency === "USD" ? "$" : "L$";
          return (
            <span style={{ display: "block", textAlign: "right", fontFamily: "'DM Mono',monospace", fontSize: 13, fontWeight: 800, color: "var(--primary)", fontVariantNumeric: "tabular-nums" }}>
              {c.row.original.calc ? `${sym}${c.row.original.calc.netPay.toFixed(2)}` : "—"}
            </span>
          );
        },
      }),
      col.display({
        id: "momo",
        header: "MoMo",
        size: 110,
        cell: (c) => {
          const line = c.row.original;
          if (line.paymentMethod !== "mtn_momo") {
            return <span style={{ color: "var(--muted-foreground)", fontSize: 11 }}>—</span>;
          }
          const st = line.momoStatus;
          if (!st || st === "pending") {
            return (
              <span
                style={{
                  display: "inline-block",
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "2px 8px",
                  borderRadius: 8,
                  background: "color-mix(in oklch, var(--muted) 55%, transparent)",
                  color: "var(--muted-foreground)",
                }}
              >
                Pending
              </span>
            );
          }
          if (st === "processing") {
            return (
              <span
                style={{
                  display: "inline-block",
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "2px 8px",
                  borderRadius: 8,
                  background: "color-mix(in oklch, var(--warning) 22%, transparent)",
                  color: "var(--warning)",
                }}
              >
                Processing
              </span>
            );
          }
          if (st === "successful") {
            return (
              <span
                style={{
                  display: "inline-block",
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "2px 8px",
                  borderRadius: 8,
                  background: "color-mix(in oklch, var(--primary) 22%, transparent)",
                  color: "var(--primary)",
                }}
              >
                Paid via MoMo
              </span>
            );
          }
          return (
            <span
              title={line.momoError || "Transfer failed"}
              style={{
                display: "inline-block",
                fontSize: 10,
                fontWeight: 700,
                padding: "2px 8px",
                borderRadius: 8,
                background: "color-mix(in oklch, var(--destructive) 18%, transparent)",
                color: "var(--destructive)",
                cursor: line.momoError ? "help" : "default",
              }}
            >
              Failed
            </span>
          );
        },
      }),
      col.display({
        id: "slip",
        header: "",
        size: 130,
        cell: (c) => (
          <DownloadSlipButton
            line={c.row.original}
            periodLabel={periodLabel}
            payDate={payDate}
            company={pdfCompany}
          />
        ),
      }),
      col.display({
        id: "warn",
        header: "",
        size: 28,
        cell: (c) => {
          const warnings = c.row.original.calc?.warnings ?? [];
          if (!warnings.length)
            return (
              <CheckCircle2
                size={14}
                color="color-mix(in oklch, var(--primary) 60%, transparent)"
                style={{ margin: "0 auto", display: "block" }}
              />
            );
          return (
            <div style={{ position: "relative" }} className="warn-group">
              <AlertTriangle
                size={14}
                color="var(--warning)"
                style={{ cursor: "pointer", display: "block", margin: "0 auto" }}
              />
              <div
                style={{
                  position: "absolute",
                  right: 0,
                  top: 20,
                  zIndex: 50,
                  display: "none",
                  width: 240,
                  background: "var(--card)",
                  border:
                    "1px solid color-mix(in oklch, var(--warning) 30%, transparent)",
                  borderRadius: 10,
                  padding: 10,
                  boxShadow:
                    "0 8px 24px color-mix(in oklch, var(--foreground) 30%, transparent)",
                }}
                className="warn-tip"
              >
                {warnings.map((w, i) => (
                  <p
                    key={i}
                    style={{ color: "var(--warning)", fontSize: 11, margin: "2px 0" }}
                  >
                    {w}
                  </p>
                ))}
              </div>
            </div>
          );
        },
      }),
      col.display({
        id: "remove",
        header: "",
        size: 36,
        cell: (c) =>
          isLocked ? null : (
            <button
              type="button"
              title="Remove from this pay run"
              onClick={() => dispatch({ type: "DELETE_ROW", id: c.row.original.id })}
              style={{
                display: "block",
                margin: "0 auto",
                background: "none",
                border: "none",
                padding: 4,
                cursor: "pointer",
                color: "var(--muted-foreground)",
              }}
            >
              <Trash2 size={13} />
            </button>
          ),
      }),
    ],
    [isLocked, periodLabel, payDate, pdfCompany.logoUrl, dispatch]
  );

  const table = useReactTable({
    data: displayLines,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => row.id,
  });

  if (initializing) return <PageSkeleton />;

  // ── Setup screen ──────────────────────────────────────────────────────────
  if (!runStarted) {
    const withHours = scopedEmployees.filter(
      (e) => (e.pendingOvertimeHours ?? 0) > 0 || (e.pendingHolidayHours ?? 0) > 0
    ).length;
    return (
      <div
        style={{
          minHeight: "100vh",
          background: "var(--background)",
          padding: "32px",
          fontFamily: "'DM Sans',sans-serif",
        }}
      >
        <style>{`
          @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Mono:wght@400;500;600&display=swap');
          @keyframes spin{to{transform:rotate(360deg)}}
          @keyframes fadeUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
          input[type=number]::-webkit-inner-spin-button{-webkit-appearance:none}
        `}</style>

        <div style={{ marginBottom: 28, animation: "fadeUp 0.3s ease" }}>
          <h1
            style={{
              fontSize: 26,
              fontWeight: 800,
              color: "var(--foreground)",
              letterSpacing: "-0.02em",
              margin: 0,
            }}
          >
            Payroll
          </h1>
          <p style={{ color: "var(--muted-foreground)", fontSize: 13, marginTop: 5 }}>
            Configure and start a new pay run
          </p>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, maxWidth: 920 }}>
          {/* Left: config form */}
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {scopedEmployees.length === 0 && (
              <div
                style={{
                  background:
                    "color-mix(in oklch, var(--warning) 12%, transparent)",
                  border:
                    "1px solid color-mix(in oklch, var(--warning) 30%, transparent)",
                  borderRadius: 14,
                  padding: "14px 18px",
                  display: "flex",
                  gap: 12,
                  alignItems: "flex-start",
                  animation: "fadeUp 0.3s ease",
                }}
              >
                <AlertTriangle
                  size={16}
                  color="var(--warning)"
                  style={{ flexShrink: 0, marginTop: 2 }}
                />
                <div>
                  <p
                    style={{
                      color: "var(--warning)",
                      fontWeight: 700,
                      fontSize: 13,
                      margin: "0 0 3px",
                    }}
                  >
                    No active employees
                  </p>
                  <p style={{ color: "var(--muted-foreground)", fontSize: 12, margin: 0 }}>
                    Add employees on the{" "}
                    <strong style={{ color: "var(--foreground)" }}>Employees</strong> page first.
                  </p>
                </div>
              </div>
            )}

            <div
              style={{
                background: "var(--card)",
                border: "1px solid var(--border)",
                borderRadius: 16,
                padding: "24px",
                display: "flex",
                flexDirection: "column",
                gap: 18,
                animation: "fadeUp 0.35s ease 0.05s both",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  marginBottom: 4,
                }}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 10,
                    background:
                      "color-mix(in oklch, var(--primary) 20%, transparent)",
                    border:
                      "1px solid color-mix(in oklch, var(--primary) 40%, transparent)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Calendar size={15} color="var(--primary)" />
                </div>
                <span style={{ color: "var(--foreground)", fontWeight: 700, fontSize: 15 }}>
                  New Pay Run
                </span>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <label
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: "var(--muted-foreground)",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    fontFamily: "'DM Mono',monospace",
                  }}
                >
                  Branch / Entity Scope
                </label>
                <select
                  value={branchId ?? "all"}
                  onChange={(e) => void handleBranchScopeChange(e.target.value)}
                  style={{
                    padding: "10px 12px",
                    background: "var(--background)",
                    border: "1px solid var(--border)",
                    borderRadius: 9,
                    color: "var(--foreground)",
                    fontSize: 13,
                    outline: "none",
                    cursor: "pointer",
                  }}
                >
                  <option value="all">All branches (organization-wide)</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                <p style={{ margin: 0, fontSize: 11, color: "var(--muted-foreground)" }}>
                  {branchName
                    ? `${scopedEmployees.length} active employee(s) in ${branchName}. Each branch can have its own draft.`
                    : `${scopedEmployees.length} active employee(s) org-wide. Legacy single-org behavior.`}
                </p>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <label
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: "var(--muted-foreground)",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    fontFamily: "'DM Mono',monospace",
                  }}
                >
                  Pay Period Label
                </label>
                <input
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  placeholder="e.g. July 2025"
                  style={{
                    padding: "10px 12px",
                    background: "var(--background)",
                    border: "1px solid var(--border)",
                    borderRadius: 9,
                    color: "var(--foreground)",
                    fontSize: 13,
                    outline: "none",
                    transition: "border-color 0.2s",
                  }}
                  onFocus={(e) => {
                    e.target.style.borderColor = "var(--primary)";
                  }}
                  onBlur={(e) => {
                    e.target.style.borderColor = "var(--border)";
                  }}
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <label
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: "var(--muted-foreground)",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    fontFamily: "'DM Mono',monospace",
                  }}
                >
                  Payroll Type
                </label>
                <select
                  value={runType}
                  onChange={(e) => setRunType(e.target.value as RunType)}
                  style={{
                    padding: "10px 12px",
                    background: "var(--background)",
                    border: "1px solid var(--border)",
                    borderRadius: 9,
                    color: "var(--foreground)",
                    fontSize: 13,
                    outline: "none",
                    cursor: "pointer",
                  }}
                >
                  {(Object.keys(RUN_TYPE_LABELS) as RunType[]).map((t) => (
                    <option key={t} value={t}>{RUN_TYPE_LABELS[t]}</option>
                  ))}
                </select>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <label
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: "var(--muted-foreground)",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    fontFamily: "'DM Mono',monospace",
                  }}
                >
                  Pay Date
                </label>
                <input
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  style={{
                    padding: "10px 12px",
                    background: "var(--background)",
                    border: "1px solid var(--border)",
                    borderRadius: 9,
                    color: "var(--foreground)",
                    fontSize: 13,
                    outline: "none",
                    transition: "border-color 0.2s",
                  }}
                  onFocus={(e) => {
                    e.target.style.borderColor = "var(--primary)";
                  }}
                  onBlur={(e) => {
                    e.target.style.borderColor = "var(--border)";
                  }}
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <label
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: "var(--muted-foreground)",
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    fontFamily: "'DM Mono',monospace",
                  }}
                >
                  LRD / USD Exchange Rate
                </label>
                <div style={{ position: "relative" }}>
                  <DollarSign
                    size={14}
                    color="var(--muted-foreground)"
                    style={{
                      position: "absolute",
                      left: 12,
                      top: "50%",
                      transform: "translateY(-50%)",
                      pointerEvents: "none",
                    }}
                  />
                  <input
                    type="number"
                    value={exchangeRate}
                    onChange={(e) =>
                      setExchangeRate(parseFloat(e.target.value) || 185.44)
                    }
                    placeholder="185.44"
                    style={{
                      width: "100%",
                      padding: "10px 12px 10px 32px",
                      background: "var(--background)",
                      border: "1px solid var(--border)",
                      borderRadius: 9,
                      color: "var(--foreground)",
                      fontSize: 13,
                      outline: "none",
                      boxSizing: "border-box",
                      transition: "border-color 0.2s",
                    }}
                    onFocus={(e) => {
                      e.target.style.borderColor = "var(--primary)";
                    }}
                    onBlur={(e) => {
                      e.target.style.borderColor = "var(--border)";
                    }}
                  />
                </div>
                <p style={{ color: "var(--muted-foreground)", fontSize: 11, margin: 0 }}>
                  Used for income tax calculation on LRD salaries
                </p>
              </div>

              <button
                onClick={handleStartRun}
                disabled={scopedEmployees.length === 0}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  padding: "13px",
                  borderRadius: 11,
                  border: "none",
                  cursor: scopedEmployees.length === 0 ? "not-allowed" : "pointer",
                  background:
                    scopedEmployees.length === 0
                      ? "color-mix(in oklch, var(--primary) 30%, transparent)"
                      : "var(--primary)",
                  color: "var(--primary-foreground)",
                  fontSize: 14,
                  fontWeight: 800,
                  transition: "all 0.15s",
                  marginTop: 4,
                }}
                onMouseEnter={(e) => {
                  if (scopedEmployees.length > 0)
                    e.currentTarget.style.opacity = "0.88";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.opacity = "1";
                }}
              >
                <Zap size={15} /> Start Pay Run · {scopedEmployees.length} employees
              </button>
            </div>
          </div>

          {/* Right: summary + history */}
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {scopedEmployees.length > 0 && (
              <div
                style={{
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                  borderRadius: 16,
                  padding: "20px 22px",
                  animation: "fadeUp 0.4s ease 0.1s both",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 14,
                  }}
                >
                  <span style={{ color: "var(--foreground)", fontWeight: 700, fontSize: 13 }}>
                    Employee Preview
                  </span>
                  <span
                    style={{
                      background:
                        "color-mix(in oklch, var(--primary) 20%, transparent)",
                      color: "var(--primary)",
                      border:
                        "1px solid color-mix(in oklch, var(--primary) 40%, transparent)",
                      borderRadius: 20,
                      padding: "2px 10px",
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  >
                    {scopedEmployees.length} Active
                  </span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {scopedEmployees.slice(0, 5).map((emp) => (
                    <div
                      key={emp.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "8px 10px",
                        borderRadius: 8,
                        background: "var(--background)",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 9,
                        }}
                      >
                        <div
                          style={{
                            width: 28,
                            height: 28,
                            borderRadius: "50%",
                            background:
                              "color-mix(in oklch, var(--primary) 20%, transparent)",
                            border:
                              "1px solid color-mix(in oklch, var(--primary) 40%, transparent)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontSize: 10,
                            fontWeight: 700,
                            color: "var(--primary)",
                            fontFamily: "'DM Mono',monospace",
                            flexShrink: 0,
                          }}
                        >
                          {emp.firstName.charAt(0)}
                          {emp.lastName.charAt(0)}
                        </div>
                        <div>
                          <p style={{ fontSize: 12, fontWeight: 600, color: "var(--foreground)", margin: 0 }}>
                            {emp.firstName} {emp.lastName}
                          </p>
                          <p
                            style={{
                              fontSize: 10,
                              color: "var(--muted-foreground)",
                              margin: 0,
                              fontFamily: "'DM Mono',monospace",
                            }}
                          >
                            {emp.department}
                          </p>
                        </div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <p
                          style={{
                            fontSize: 12,
                            fontWeight: 700,
                            color: "var(--primary)",
                            margin: 0,
                            fontFamily: "'DM Mono',monospace",
                          }}
                        >
                          {emp.currency === "LRD" ? "L$" : "$"}
                          {emp.rate.toFixed(2)}
                        </p>
                        {((emp.pendingOvertimeHours ?? 0) > 0 ||
                          (emp.pendingHolidayHours ?? 0) > 0) && (
                          <p style={{ fontSize: 9, color: "var(--secondary)", margin: 0 }}>
                            hours imported
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                  {scopedEmployees.length > 5 && (
                    <p
                      style={{
                        textAlign: "center",
                        color: "var(--muted-foreground)",
                        fontSize: 11,
                        fontFamily: "'DM Mono',monospace",
                        margin: "4px 0 0",
                      }}
                    >
                      +{scopedEmployees.length - 5} more employees
                    </p>
                  )}
                </div>
                {withHours > 0 && (
                  <div
                    style={{
                      marginTop: 12,
                      padding: "8px 12px",
                      borderRadius: 8,
                      background:
                        "color-mix(in oklch, var(--secondary) 15%, transparent)",
                      border:
                        "1px solid color-mix(in oklch, var(--secondary) 30%, transparent)",
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <RefreshCw size={12} color="var(--secondary)" />
                    <p style={{ color: "var(--secondary)", fontSize: 11, margin: 0, fontWeight: 600 }}>
                      {withHours} employee{withHours !== 1 ? "s" : ""} have CSV-imported hours ready
                    </p>
                  </div>
                )}
              </div>
            )}

            {history.length > 0 && (
              <div
                style={{
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                  borderRadius: 16,
                  padding: "20px 22px",
                  animation: "fadeUp 0.45s ease 0.15s both",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
                  <Clock size={14} color="var(--muted-foreground)" />
                  <span style={{ color: "var(--foreground)", fontWeight: 700, fontSize: 13 }}>
                    Pay Run History
                  </span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {history.slice(0, 5).map((run) => (
                    <div
                      key={run.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "10px 12px",
                        borderRadius: 10,
                        background: "var(--background)",
                        gap: 8,
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <p
                          style={{
                            fontSize: 13,
                            fontWeight: 600,
                            color: "var(--foreground)",
                            margin: "0 0 2px",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {run.periodLabel}
                        </p>
                        <p
                          style={{
                            fontSize: 10,
                            color: "var(--muted-foreground)",
                            margin: 0,
                            fontFamily: "'DM Mono',monospace",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {run.employeeCount} emp · Net $
                          {run.totalNet.toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                          })}
                        </p>
                        <p
                          style={{
                            fontSize: 10,
                            color: "var(--muted-foreground)",
                            margin: "3px 0 0",
                            fontFamily: "'DM Mono',monospace",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {formatApprovalAttribution(
                            run.approvedByLabel || "System Admin",
                            run.approvedAt,
                          )}
                        </p>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                        {run.lines.length > 0 && (
                          <>
                          <BulkDownloadButton
                            lines={run.lines}
                            periodLabel={run.periodLabel}
                            payDate={run.payDate}
                            company={pdfCompany}
                          />
                          <EmailPayslipsButton
                            payRunId={run.id}
                            lines={run.lines}
                          />
                          </>
                        )}
                        <span
                          style={{
                            fontSize: 10,
                            fontFamily: "'DM Mono',monospace",
                            padding: "3px 8px",
                            borderRadius: 20,
                            background:
                              "color-mix(in oklch, var(--primary) 20%, transparent)",
                            color: "var(--primary)",
                            border:
                              "1px solid color-mix(in oklch, var(--primary) 40%, transparent)",
                          }}
                        >
                          paid
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ── Active pay run ────────────────────────────────────────────────────────
  return (
    <div
      style={{
        minHeight: "100vh",
        background: "var(--background)",
        padding: "32px",
        fontFamily: "'DM Sans',sans-serif",
      }}
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Mono:wght@400;500;600&display=swap');
        @keyframes spin{to{transform:rotate(360deg)}}
        @keyframes fadeUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
        .warn-group:hover .warn-tip{display:block!important}
        th{background:var(--background)!important;padding:10px 12px;border-bottom:1px solid var(--border);position:sticky;top:0;z-index:10}
        td{padding:10px 12px;border-bottom:1px solid var(--border)}
        tr:last-child td{border-bottom:none}
        tr:hover td{background:color-mix(in oklch, var(--foreground) 5%, var(--card))}
      `}</style>

      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          marginBottom: 24,
          flexWrap: "wrap",
          gap: 12,
          animation: "fadeUp 0.3s ease",
        }}
      >
        <div>
          <h1
            style={{
              fontSize: 26,
              fontWeight: 800,
              color: "var(--foreground)",
              letterSpacing: "-0.02em",
              margin: 0,
            }}
          >
            Payroll
          </h1>
          <p
            style={{
              color: "var(--muted-foreground)",
              fontSize: 13,
              marginTop: 5,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <Calendar size={12} color="var(--muted-foreground)" />
            {periodLabel}
            <span style={{
              padding: "2px 8px", borderRadius: 999, fontSize: 10.5, fontWeight: 700,
              color: "var(--primary)", background: "color-mix(in oklch, var(--primary) 12%, transparent)",
              border: "1px solid color-mix(in oklch, var(--primary) 30%, transparent)", textTransform: "uppercase", letterSpacing: "0.04em",
            }}>{RUN_TYPE_LABELS[runType]}</span>
            {branchName && (
              <>
                <span style={{ color: "var(--border)" }}>·</span>
                <span style={{ fontSize: 11, color: "var(--muted-foreground)" }}>{branchName}</span>
              </>
            )}
            <span style={{ color: "var(--border)" }}>·</span>
            <Users size={12} color="var(--muted-foreground)" />
            {lines.length} employees
            <span style={{ color: "var(--border)" }}>·</span>
            <RefreshCw size={12} color="var(--muted-foreground)" />L$
            {exchangeRate}/$1
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {status === "paid" && (
            <button
              onClick={startNewRun}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                padding: "9px 14px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                background: "transparent",
                color: "var(--muted-foreground)",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor =
                  "color-mix(in oklch, var(--primary) 50%, transparent)";
                e.currentTarget.style.color = "var(--foreground)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = "var(--border)";
                e.currentTarget.style.color = "var(--muted-foreground)";
              }}
            >
              <Plus size={13} /> New Pay Run
            </button>
          )}
          {!isLocked && (
            <button
              onClick={() => setShowUpload(true)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                padding: "9px 14px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                background: "transparent",
                color: "var(--muted-foreground)",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor =
                  "color-mix(in oklch, var(--primary) 50%, transparent)";
                e.currentTarget.style.color = "var(--foreground)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = "var(--border)";
                e.currentTarget.style.color = "var(--muted-foreground)";
              }}
            >
              <Upload size={13} /> Import CSV
            </button>
          )}
          <BulkDownloadButton
            lines={lines}
            periodLabel={periodLabel}
            payDate={payDate}
            company={pdfCompany}
          />
          <EmailPayslipsButton
            payRunId={status === "paid" ? payRunId : null}
            lines={lines}
          />
        </div>
      </div>

      <div
        style={{
          background: "var(--card)",
          border: "1px solid var(--border)",
          borderRadius: 14,
          padding: "16px 20px",
          marginBottom: 16,
          animation: "fadeUp 0.35s ease 0.05s both",
        }}
      >
        <StatusStepper
          current={status}
          onAdvance={advanceStatus}
          saving={saving}
          allowed={!TRANSITIONS[status] || can(role, TRANSITIONS[status]!.permission)}
          roleHint={TRANSITIONS[status]?.roleHint}
        />
        {payRunId && status !== "paid" && (
          <p style={{ margin: "10px 0 0", fontSize: 11, color: "var(--muted-foreground)", fontFamily: "'DM Mono',monospace" }}>
            {autosaveState === "saving" && "Saving…"}
            {autosaveState === "saved" && "Saved"}
            {autosaveState === "error" && "Unable to save — check connection"}
            {autosaveState === "idle" && "Draft autosave enabled"}
          </p>
        )}
        {runStarted && !payRunId && status !== "paid" && (
          <p style={{ margin: "10px 0 0", fontSize: 11, color: "var(--destructive)", fontFamily: "'DM Mono',monospace" }}>
            Draft not saved to the server — leaving this page will reset payroll.
          </p>
        )}
        {(status === "approved" || status === "paid") && (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
              <span style={{ fontSize: 11.5, color: "var(--muted-foreground)", display: "flex", alignItems: "center", gap: 6 }}>
                <Lock size={12} />
                {status === "approved"
                  ? "Approved runs are locked. Figures can only change after a reopen."
                  : "This pay run is paid and locked."}
              </span>
              <span
                style={{
                  fontSize: 11,
                  color: "var(--muted-foreground)",
                  fontFamily: "'DM Mono',monospace",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {formatApprovalAttribution(approvedByLabel || "System Admin", approvedAt)}
              </span>
            </div>
            {status === "approved" && can(role, "payroll:reopen") && (
              <button onClick={reopenRun} style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: 9, background: "color-mix(in oklch, var(--warning) 12%, transparent)", color: "var(--warning)", fontSize: 12, fontWeight: 700, border: "1px solid color-mix(in oklch, var(--warning) 35%, transparent)", cursor: "pointer" }}>
                <RefreshCw size={12} /> Reopen for editing
              </button>
            )}
          </div>
        )}

        {(status === "approved" || status === "paid") && payRunId && (
          <div
            style={{
              marginTop: 14,
              padding: "16px 18px",
              borderRadius: 14,
              background: "linear-gradient(145deg, #0A192F 0%, #112240 55%, #0d1f33 100%)",
              color: "#E6F1FF",
              boxShadow: "0 10px 28px rgba(10, 25, 47, 0.28)",
              border: "1px solid rgba(100, 255, 218, 0.18)",
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div>
                <p style={{ margin: 0, fontSize: 13, fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase", color: "#64FFDA" }}>
                  Manual Disbursement Checklist
                </p>
                <p style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.45, color: "rgba(230,241,255,0.78)", maxWidth: 520 }}>
                  Download a portal-ready CSV, upload it in MTN MoMo or Orange Money Business, then Mark as Paid to release payslips.
                  {status === "approved" && " CSV uses current employee wallet numbers."}
                </p>
              </div>
              {disbursementExportedAt && (
                <span style={{ fontSize: 11, fontFamily: "'DM Mono',monospace", color: "#64FFDA", padding: "6px 12px", borderRadius: 999, background: "rgba(100,255,218,0.12)", border: "1px solid rgba(100,255,218,0.28)" }}>
                  Exported {new Date(disbursementExportedAt).toLocaleString()}
                </span>
              )}
            </div>

            <ol style={{ margin: "14px 0 0", paddingLeft: 18, fontSize: 12.5, lineHeight: 1.55, color: "rgba(230,241,255,0.88)" }}>
              <li>
                Review recipients — MTN MoMo:{" "}
                <strong style={{ fontFamily: "'DM Mono',monospace", fontVariantNumeric: "tabular-nums" }}>
                  {momoLineCounts.mtn}
                </strong>
                , Orange Money:{" "}
                <strong style={{ fontFamily: "'DM Mono',monospace", fontVariantNumeric: "tabular-nums" }}>
                  {momoLineCounts.orange}
                </strong>
                {momoLineCounts.mobile === 0 && " (bank/cash only — CSV buttons stay disabled)."}
              </li>
              <li>Download the provider CSV{status === "paid" ? " (re-download for reconciliation)" : ""}.</li>
              <li>Upload the file in your MoMo / Orange business portal and confirm payment there.</li>
              {status === "approved" && (
                <li>Return here and click <strong>Mark as Paid</strong> to notify employees.</li>
              )}
            </ol>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
              <button
                type="button"
                disabled={!can(role, "payroll:release") || momoLineCounts.mtn === 0 || exportingProvider !== null}
                title={momoLineCounts.mtn === 0 ? "No lines for this provider" : "Download MTN MoMo portal CSV"}
                onClick={() => void downloadPayoutCsv("mtn_momo")}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 7,
                  padding: "9px 16px", borderRadius: 999, cursor: momoLineCounts.mtn === 0 || !can(role, "payroll:release") ? "not-allowed" : "pointer",
                  opacity: momoLineCounts.mtn === 0 || !can(role, "payroll:release") ? 0.45 : 1,
                  background: "#64FFDA", color: "#0A192F", fontSize: 12, fontWeight: 800, border: "none",
                  boxShadow: "0 6px 16px rgba(100,255,218,0.25)",
                }}
              >
                <Download size={13} />
                {exportingProvider === "mtn_momo" ? "Exporting…" : "Download MTN CSV"}
              </button>
              <button
                type="button"
                disabled={!can(role, "payroll:release") || momoLineCounts.orange === 0 || exportingProvider !== null}
                title={momoLineCounts.orange === 0 ? "No lines for this provider" : "Download Orange Money portal CSV"}
                onClick={() => void downloadPayoutCsv("orange_money")}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 7,
                  padding: "9px 16px", borderRadius: 999, cursor: momoLineCounts.orange === 0 || !can(role, "payroll:release") ? "not-allowed" : "pointer",
                  opacity: momoLineCounts.orange === 0 || !can(role, "payroll:release") ? 0.45 : 1,
                  background: "rgba(230,241,255,0.08)", color: "#E6F1FF", fontSize: 12, fontWeight: 800,
                  border: "1px solid rgba(100,255,218,0.35)",
                }}
              >
                <FileDown size={13} />
                {exportingProvider === "orange_money" ? "Exporting…" : "Download Orange CSV"}
              </button>
              <button
                type="button"
                disabled={
                  status !== "approved" ||
                  !can(role, "payroll:release") ||
                  momoLineCounts.mtn === 0 ||
                  disbursingMomo ||
                  !payRunId
                }
                title={
                  status !== "approved"
                    ? "Approve the pay run first"
                    : momoLineCounts.mtn === 0
                      ? "No MTN MoMo recipients"
                      : "Queue MoMo API transfers for this run"
                }
                onClick={() => void disburseViaMomoApi()}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 7,
                  padding: "9px 16px", borderRadius: 999,
                  cursor:
                    status !== "approved" ||
                    !can(role, "payroll:release") ||
                    momoLineCounts.mtn === 0 ||
                    disbursingMomo ||
                    !payRunId
                      ? "not-allowed"
                      : "pointer",
                  opacity:
                    status !== "approved" ||
                    !can(role, "payroll:release") ||
                    momoLineCounts.mtn === 0 ||
                    disbursingMomo ||
                    !payRunId
                      ? 0.45
                      : 1,
                  background: "rgba(100,255,218,0.14)",
                  color: "#64FFDA",
                  fontSize: 12,
                  fontWeight: 800,
                  border: "1px solid rgba(100,255,218,0.45)",
                }}
              >
                {disbursingMomo ? (
                  <Loader size={13} style={{ animation: "spin 1s linear infinite" }} />
                ) : (
                  <Zap size={13} />
                )}
                {disbursingMomo ? "Queuing…" : "Disburse via MoMo API"}
              </button>
              <button
                type="button"
                disabled={!payRunId || refreshingMomoStatus || momoLineCounts.mtn === 0}
                title={
                  momoLineCounts.mtn === 0
                    ? "No MTN MoMo recipients"
                    : "Re-fetch MoMo transfer status from the database"
                }
                onClick={() => void refreshMomoStatus()}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 7,
                  padding: "9px 16px", borderRadius: 999,
                  cursor:
                    !payRunId || refreshingMomoStatus || momoLineCounts.mtn === 0
                      ? "not-allowed"
                      : "pointer",
                  opacity:
                    !payRunId || refreshingMomoStatus || momoLineCounts.mtn === 0
                      ? 0.45
                      : 1,
                  background: "rgba(230,241,255,0.08)",
                  color: "#E6F1FF",
                  fontSize: 12,
                  fontWeight: 800,
                  border: "1px solid rgba(100,255,218,0.35)",
                }}
              >
                {refreshingMomoStatus ? (
                  <Loader size={13} style={{ animation: "spin 1s linear infinite" }} />
                ) : (
                  <RefreshCw size={13} />
                )}
                {refreshingMomoStatus ? "Refreshing…" : "Refresh Status"}
              </button>
            </div>
            <p style={{ margin: "12px 0 0", fontSize: 11.5, color: "rgba(230,241,255,0.62)", lineHeight: 1.4 }}>
              Upload this file in your MoMo / Orange business portal. When the portal confirms payment, return here and click Mark as Paid to release payslips.
            </p>
          </div>
        )}
      </div>

      {/* ═══ USAGE COUNTER ═══ */}
      {usage && (
        <div
          style={{
            marginBottom: 12,
            padding: "8px 14px",
            background: "var(--card)",
            border: "1px solid var(--border)",
            borderRadius: 10,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span
            style={{
              fontSize: 11,
              color: "var(--muted-foreground)",
              fontFamily: "'DM Mono', monospace",
              textTransform: "uppercase",
              letterSpacing: "0.05em",
            }}
          >
            Payslips this month
          </span>
          <span
            style={{
              fontWeight: 700,
              fontFamily: "'DM Mono', monospace",
              fontSize: 14,
              color: usage.current >= usage.limit ? "var(--warning)" : "var(--primary)",
            }}
          >
            {usage.current} / {usage.limit === Infinity ? "∞" : usage.limit}
          </span>
        </div>
      )}

      {/* ── Minimum‑wage warning ── */}
      {warningCount > 0 && (
        <div
          style={{
            background: "color-mix(in oklch, var(--warning) 12%, transparent)",
            border: "1px solid color-mix(in oklch, var(--warning) 30%, transparent)",
            borderRadius: 12,
            padding: "12px 18px",
            display: "flex",
            alignItems: "center",
            gap: 12,
            marginBottom: 12,
            animation: "fadeUp 0.35s ease",
          }}
        >
          <AlertTriangle size={14} color="var(--warning)" />
          <p
            style={{
              color: "var(--warning)",
              fontSize: 13,
              margin: 0,
              fontWeight: 600,
            }}
          >
            {warningCount} employee{warningCount > 1 ? "s" : ""} have gross pay below the $150
            USD minimum wage. Review before approving.
          </p>
        </div>
      )}

      {/* ── Locked‑run notice ── */}
      {isLocked && (
        <div
          style={{
            background: "color-mix(in oklch, var(--secondary) 15%, transparent)",
            border: "1px solid color-mix(in oklch, var(--secondary) 30%, transparent)",
            borderRadius: 12,
            padding: "12px 18px",
            display: "flex",
            alignItems: "center",
            gap: 12,
            marginBottom: 12,
            animation: "fadeUp 0.35s ease",
          }}
        >
          <Lock size={14} color="var(--secondary)" />
          <p
            style={{
              color: "var(--secondary)",
              fontSize: 13,
              margin: 0,
              fontWeight: 600,
            }}
          >
            Pay run is <strong>{status}</strong>. Figures are locked — you can still download
            payslips.
          </p>
        </div>
      )}

      {lines.length > 0 && (
        <>
          <div
            style={{
              background: "var(--card)",
              border: "1px solid var(--border)",
              borderRadius: "16px 16px 0 0",
              overflow: "hidden",
              animation: "fadeUp 0.4s ease 0.1s both",
            }}
          >
            <div
              style={{
                background: "color-mix(in oklch, var(--primary) 15%, var(--card))",
                padding: "13px 20px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <FileText
                  size={14}
                  color="color-mix(in oklch, var(--foreground) 30%, transparent)"
                />
                <span style={{ color: "var(--foreground)", fontWeight: 700, fontSize: 14 }}>
                  Review & Edit Payroll
                </span>
                {!isLocked && (
                  <span
                    style={{
                      color: "color-mix(in oklch, var(--foreground) 25%, transparent)",
                      fontSize: 10,
                      fontFamily: "'DM Mono',monospace",
                    }}
                  >
                    Click any cell to edit
                  </span>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                {warningCount > 0 && (
                  <span
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 5,
                      color: "var(--warning)",
                      fontSize: 11,
                      fontFamily: "'DM Mono',monospace",
                    }}
                  >
                    <AlertTriangle size={11} />
                    {warningCount} warning{warningCount > 1 ? "s" : ""}
                  </span>
                )}
                <span
                  style={{
                    color: "color-mix(in oklch, var(--foreground) 20%, transparent)",
                    fontSize: 11,
                    fontFamily: "'DM Mono',monospace",
                  }}
                >
                  {lines.length} employees
                </span>
              </div>
            </div>

            <div
              style={{
                padding: "10px 16px",
                borderBottom: "1px solid var(--border)",
                display: "flex",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
                background: "var(--background)",
              }}
            >
              <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 320 }}>
                <Search
                  size={14}
                  color="var(--muted-foreground)"
                  style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)" }}
                />
                <input
                  value={nameFilter}
                  onChange={(e) => setNameFilter(e.target.value)}
                  placeholder="Jump to employee # or name…"
                  style={{
                    width: "100%",
                    padding: "9px 12px 9px 34px",
                    background: "var(--card)",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    color: "var(--foreground)",
                    fontSize: 13,
                    outline: "none",
                  }}
                />
              </div>
              <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                <select
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  aria-label="Filter by department"
                  style={{
                    padding: "9px 32px 9px 12px",
                    background: "var(--card)",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    color: deptFilter === PAYROLL_VIEW_ALL ? "var(--muted-foreground)" : "var(--foreground)",
                    fontSize: 13,
                    outline: "none",
                    cursor: "pointer",
                    appearance: "none",
                  }}
                >
                  <option value={PAYROLL_VIEW_ALL}>All Departments</option>
                  {departmentOptions.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
                <ChevronDown size={13} color="var(--muted-foreground)" style={{ position: "absolute", right: 10, pointerEvents: "none" }} />
              </div>
              <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                <select
                  value={payMethodFilter}
                  onChange={(e) => setPayMethodFilter(e.target.value)}
                  aria-label="Filter by payment method"
                  style={{
                    padding: "9px 32px 9px 12px",
                    background: "var(--card)",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    color: payMethodFilter === PAYROLL_VIEW_ALL ? "var(--muted-foreground)" : "var(--foreground)",
                    fontSize: 13,
                    outline: "none",
                    cursor: "pointer",
                    appearance: "none",
                  }}
                >
                  <option value={PAYROLL_VIEW_ALL}>All Payment Methods</option>
                  {paymentMethodOptions.map((m) => (
                    <option key={m} value={m}>{PAYMENT_METHOD_FILTER_LABELS[m] ?? m}</option>
                  ))}
                </select>
                <ChevronDown size={13} color="var(--muted-foreground)" style={{ position: "absolute", right: 10, pointerEvents: "none" }} />
              </div>
              <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as PayRunViewSortBy)}
                  aria-label="Sort pay-run rows"
                  style={{
                    padding: "9px 32px 9px 12px",
                    background: "var(--card)",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    color: "var(--foreground)",
                    fontSize: 13,
                    outline: "none",
                    cursor: "pointer",
                    appearance: "none",
                  }}
                >
                  <option value="number-asc"># 1 → 9</option>
                  <option value="number-desc"># 9 → 1</option>
                  <option value="name-asc">Name A → Z</option>
                  <option value="name-desc">Name Z → A</option>
                </select>
                <ChevronDown size={13} color="var(--muted-foreground)" style={{ position: "absolute", right: 10, pointerEvents: "none" }} />
              </div>
              {viewFilterActive && (
                <span style={{ fontSize: 12, color: "var(--muted-foreground)" }}>
                  Showing {displayLines.length} of {lines.length}
                </span>
              )}
            </div>

            <div style={{ overflowX: "auto" }}>
              <table
                style={{ width: "100%", borderCollapse: "collapse", minWidth: 900 }}
              >
                <thead>
                  {table.getHeaderGroups().map((hg) => (
                    <tr key={hg.id}>
                      {hg.headers.map((h) => (
                        <th
                          key={h.id}
                          style={{
                            width: h.getSize(),
                            padding: "10px 12px",
                            background: "var(--background)",
                            borderBottom: "1px solid var(--border)",
                            fontSize: 10,
                            fontWeight: 700,
                            color: "var(--muted-foreground)",
                            letterSpacing: "0.08em",
                            textTransform: "uppercase",
                            fontFamily: "'DM Mono',monospace",
                            textAlign: "left",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {flexRender(
                            h.column.columnDef.header,
                            h.getContext()
                          )}
                        </th>
                      ))}
                    </tr>
                  ))}
                </thead>
                <tbody>
                  {table.getRowModel().rows.map((row) => (
                    <tr
                      key={row.id}
                      style={{
                        borderLeft: `3px solid ${
                          row.original.calc?.warnings.length
                            ? "var(--warning)"
                            : "transparent"
                        }`,
                        transition: "background 0.12s",
                        cursor: "default",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = "color-mix(in oklch, var(--foreground) 5%, var(--card))";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = "transparent";
                      }}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <td
                          key={cell.id}
                          style={{
                            padding: "10px 12px",
                            borderBottom: "1px solid var(--border)",
                            width: cell.column.getSize(),
                          }}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {viewFilterActive && displayLines.length === 0 && (
                    <tr>
                      <td
                        colSpan={table.getAllColumns().length}
                        style={{
                          textAlign: "center",
                          padding: "28px 16px",
                          color: "var(--muted-foreground)",
                          fontSize: 13,
                        }}
                      >
                        No matching employees in this view — everyone is still on the pay run.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <RunSummary lines={lines} exchangeRate={exchangeRate} />
        </>
      )}

      {history.length > 0 && (
        <div
          style={{
            background: "var(--card)",
            border: "1px solid var(--border)",
            borderRadius: 16,
            padding: "20px 22px",
            marginTop: 20,
            animation: "fadeUp 0.5s ease 0.2s both",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
            <Clock size={14} color="var(--muted-foreground)" />
            <span style={{ color: "var(--foreground)", fontWeight: 700, fontSize: 14 }}>
              Pay Run History
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {history.map((run) => (
              <div
                key={run.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "12px 14px",
                  borderRadius: 10,
                  background: "var(--background)",
                  gap: 10,
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <p
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: "var(--foreground)",
                      margin: "0 0 3px",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {run.periodLabel}
                  </p>
                  <p
                    style={{
                      fontSize: 11,
                      color: "var(--muted-foreground)",
                      margin: 0,
                      fontFamily: "'DM Mono',monospace",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {run.employeeCount} emp · Gross $
                    {run.totalGross.toLocaleString("en-US", { minimumFractionDigits: 2 })} · Net $
                    {run.totalNet.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                    {run.totalTax
                      ? ` · Tax $${run.totalTax.toLocaleString("en-US", { minimumFractionDigits: 2 })}`
                      : ""}
                    {run.totalNasscorp
                      ? ` · NASC $${run.totalNasscorp.toLocaleString("en-US", { minimumFractionDigits: 2 })}`
                      : ""}
                  </p>
                  <p
                    style={{
                      fontSize: 10,
                      color: "var(--muted-foreground)",
                      margin: "4px 0 0",
                      fontFamily: "'DM Mono',monospace",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {formatApprovalAttribution(
                      run.approvedByLabel || "System Admin",
                      run.approvedAt,
                    )}
                  </p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                  {run.lines.length > 0 && (
                    <>
                    <BulkDownloadButton
                      lines={run.lines}
                      periodLabel={run.periodLabel}
                      payDate={run.payDate}
                      company={pdfCompany}
                    />
                    <EmailPayslipsButton
                      payRunId={run.id}
                      lines={run.lines}
                    />
                    </>
                  )}
                  <span
                    style={{
                      fontSize: 10,
                      fontFamily: "'DM Mono',monospace",
                      padding: "3px 10px",
                      borderRadius: 20,
                      background: "color-mix(in oklch, var(--primary) 20%, transparent)",
                      color: "var(--primary)",
                      border: "1px solid color-mix(in oklch, var(--primary) 40%, transparent)",
                      fontWeight: 700,
                    }}
                  >
                    paid
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showUpload && (
        <BulkUpload
          onClose={() => setShowUpload(false)}
          onImport={handleBulkImport}
        />
      )}
    </div>
  );
}