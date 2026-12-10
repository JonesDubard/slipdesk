"use client";

import { useState, useEffect } from "react";
import {
  Save, AlertTriangle, CheckCircle2, Building2,
  RotateCcw, Lock, Eye, EyeOff, Loader, User, Palette,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useApp, type CompanyProfile, EMPTY_COMPANY } from "@/context/AppContext";
import LogoUploader from "@/components/LogoUploader";
import { ApiAccessPanel } from "@/components/ApiAccessPanel";
import { MomoIntegrationsPanel } from "@/components/MomoIntegrationsPanel";
import { canUse, getEffectiveTier, PLAN_LABELS } from "@/lib/plan-features";
import { KeyRound, PlugZap } from "lucide-react";
import { isSevenDigitEmployerId, NASSCORP_PAYROLL_TYPE_LABELS, isNasscorpPayrollType, type NasscorpPayrollType } from "@/lib/compliance/nasscorp/spec";
import { readStoredNasscorpPayrollType, storeNasscorpPayrollType } from "@/lib/compliance/nasscorp/payroll-type";

type SettingsTab = "company" | "api" | "integrations" | "security";

const inputStyle: React.CSSProperties = {
  width: "100%", padding: "10px 13px",
  background: "var(--background)", border: "1px solid var(--border)",
  borderRadius: 9, color: "var(--foreground)", fontSize: 13,
  fontFamily: "'DM Sans',sans-serif", outline: "none",
  boxSizing: "border-box", transition: "border-color 0.2s",
};

function Inp({
  label, value, onChange, placeholder, type = "text",
  rightSlot, extra,
}: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; type?: string;
  rightSlot?: React.ReactNode; extra?: React.ReactNode;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
      <label style={{
        fontSize: 11, fontWeight: 600, color: "var(--muted-foreground)",
        letterSpacing: "0.06em", textTransform: "uppercase",
        fontFamily: "'DM Mono',monospace",
      }}>{label}</label>
      <div style={{ position: "relative" }}>
        <input
          type={type} value={value} placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          style={{ ...inputStyle, paddingRight: rightSlot ? 42 : 13 }}
          onFocus={(e) => { e.target.style.borderColor = "var(--primary)"; }}
          onBlur={(e)  => { e.target.style.borderColor = "var(--border)"; }}
        />
        {rightSlot && (
          <div style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)" }}>
            {rightSlot}
          </div>
        )}
      </div>
      {extra}
    </div>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
      <label style={{
        fontSize: 11, fontWeight: 600, color: "var(--muted-foreground)",
        letterSpacing: "0.06em", textTransform: "uppercase", fontFamily: "'DM Mono',monospace",
      }}>{label}</label>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          style={{ width: 44, height: 40, border: "1px solid var(--border)", borderRadius: 9, background: "var(--background)", cursor: "pointer", padding: 2 }}
        />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          style={{ ...inputStyle, textTransform: "uppercase" }}
        />
      </div>
    </div>
  );
}

function SectionCard({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div style={{
      background: "var(--card)", border: "1px solid var(--border)",
      borderRadius: 16, padding: "24px", display: "flex", flexDirection: "column", gap: 18,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{
          width: 32, height: 32, borderRadius: 10,
          background: "color-mix(in oklch, var(--primary) 20%, transparent)", border: "1px solid color-mix(in oklch, var(--primary) 40%, transparent)",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          {icon}
        </div>
        <span style={{ color: "var(--foreground)", fontWeight: 700, fontSize: 15 }}>{title}</span>
      </div>
      {children}
    </div>
  );
}

function Alert({ type, message }: { type: "success" | "error"; message: string }) {
  const isSuccess = type === "success";
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 10,
      background: isSuccess ? "color-mix(in oklch, var(--primary) 12%, transparent)" : "color-mix(in oklch, var(--destructive) 12%, transparent)",
      border: `1px solid ${isSuccess ? "color-mix(in oklch, var(--primary) 30%, transparent)" : "color-mix(in oklch, var(--destructive) 30%, transparent)"}`,
      borderRadius: 10, padding: "11px 14px",
    }}>
      {isSuccess
        ? <CheckCircle2 size={14} color="var(--primary)"/>
        : <AlertTriangle size={14} color="var(--destructive)"/>
      }
      <p style={{ color: isSuccess ? "var(--primary)" : "var(--destructive)", fontSize: 13, margin: 0 }}>{message}</p>
    </div>
  );
}

const PW_RULES = [
  { label: "At least 8 characters", test: (p: string) => p.length >= 8 },
  { label: "One uppercase letter",  test: (p: string) => /[A-Z]/.test(p) },
  { label: "One number",            test: (p: string) => /[0-9]/.test(p) },
];

export default function SettingsPage() {
  const { company, setCompany } = useApp();
  const supabase = createClient();
  const brandingUnlocked = canUse("companyBranding", getEffectiveTier(company.subscriptionTier, company.billingBypass));

  const [form,   setForm]   = useState<CompanyProfile>({ ...company });
  const [saved,  setSaved]  = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty,  setDirty]  = useState(false);
  const [error,  setError]  = useState<string | null>(null);

  const [newPassword,     setNewPassword]     = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPw,       setShowNewPw]       = useState(false);
  const [showConfirmPw,   setShowConfirmPw]   = useState(false);
  const [pwSaving,        setPwSaving]        = useState(false);
  const [pwSaved,         setPwSaved]         = useState(false);
  const [pwError,         setPwError]         = useState<string | null>(null);
  const [payrollType,     setPayrollType]     = useState<NasscorpPayrollType>(1);
  const [tab, setTab] = useState<SettingsTab>("company");

  useEffect(() => {
    if (company.id) setForm({ ...company });
  }, [company.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setPayrollType(readStoredNasscorpPayrollType(company.id));
  }, [company.id]);

  function update(field: keyof CompanyProfile, value: string | null) {
    setForm((f) => ({ ...f, [field]: value }));
    setDirty(true);
    setSaved(false);
    setError(null);
  }

  async function handleSave() {
    if (!form.name.trim()) { setError("Company name is required."); return; }
    setError(null);
    setSaving(true);
    try {
      await setCompany(form);
      setSaved(true);
      setDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function handleReset() {
    setForm({ ...EMPTY_COMPANY, id: company.id });
    setDirty(true);
    setSaved(false);
  }

  async function handlePasswordChange() {
    if (newPassword !== confirmPassword) { setPwError("Passwords don't match."); return; }
    setPwSaving(true);
    setPwError(null);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setPwSaving(false);
    if (error) { setPwError(error.message); }
    else { setPwSaved(true); setNewPassword(""); setConfirmPassword(""); }
  }

  const pwStrong = PW_RULES.every((r) => r.test(newPassword));
  const pwMatch  = newPassword === confirmPassword && confirmPassword.length > 0;

  return (
    <div style={{ padding: "32px", minHeight: "100vh", background: "var(--background)", fontFamily: "'DM Sans',sans-serif" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Mono:wght@400;500;600&display=swap');
        @keyframes fadeUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
        input[type=date]::-webkit-calendar-picker-indicator{filter:invert(0.4);cursor:pointer}
      `}</style>

      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20, flexWrap: "wrap", gap: 12, animation: "fadeUp 0.3s ease" }}>
        <div>
          <h1 style={{ color: "var(--foreground)", fontSize: 26, fontWeight: 800, margin: 0, letterSpacing: "-0.02em" }}>Settings</h1>
          <p style={{ color: "var(--muted-foreground)", fontSize: 13, marginTop: 5, fontFamily: "'DM Mono',monospace" }}>Company profile & account</p>
        </div>
        {tab === "company" && (
          <button onClick={handleSave} disabled={saving || !dirty} style={{
            display: "flex", alignItems: "center", gap: 7,
            padding: "10px 18px", borderRadius: 11, border: "none",
            background: saving || !dirty ? "color-mix(in oklch, var(--primary) 30%, transparent)" : "var(--primary)",
            color: "var(--primary-foreground)", fontWeight: 700, fontSize: 13,
            cursor: saving || !dirty ? "not-allowed" : "pointer", transition: "all 0.15s",
          }}>
            {saving ? <><Loader size={13} style={{ animation: "spin 1s linear infinite" }}/> Saving…</> : <><Save size={13}/> Save Changes</>}
          </button>
        )}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 20, animation: "fadeUp 0.3s ease" }}>
        {(
          [
            { id: "company", label: "Company", icon: <Building2 size={13} /> },
            { id: "api", label: "API", icon: <KeyRound size={13} /> },
            { id: "integrations", label: "Integrations", icon: <PlugZap size={13} /> },
            { id: "security", label: "Security", icon: <Lock size={13} /> },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "8px 14px",
              borderRadius: 999,
              border: `1px solid ${tab === t.id ? "var(--primary)" : "var(--border)"}`,
              background: tab === t.id ? "color-mix(in oklch, var(--primary) 14%, transparent)" : "var(--card)",
              color: tab === t.id ? "var(--primary)" : "var(--muted-foreground)",
              fontSize: 12,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 680 }}>

        {tab === "company" && saved  && <div style={{ animation: "fadeUp 0.2s ease" }}><Alert type="success" message="Changes saved successfully."/></div>}
        {tab === "company" && error  && <div style={{ animation: "fadeUp 0.2s ease" }}><Alert type="error"   message={error}/></div>}

        {tab === "company" && (
        <>
        <div style={{ animation: "fadeUp 0.35s ease 0.05s both" }}>
          <SectionCard title="Company Logo" icon={<Building2 size={15} color="var(--primary)"/>}>
            {!brandingUnlocked ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderRadius: 10, background: "color-mix(in oklch, var(--primary) 8%, transparent)", border: "1px solid var(--border)" }}>
                <Lock size={14} color="var(--muted-foreground)" />
                <span style={{ fontSize: 12.5, color: "var(--muted-foreground)" }}>
                  White-label logo upload is available on the {PLAN_LABELS.standard} plan and above.
                </span>
              </div>
            ) : (
              <>
                <p style={{ color: "var(--muted-foreground)", fontSize: 12, margin: 0 }}>
                  Appears on all payslips and PDFs. PNG, JPG, SVG or WebP · max 2 MB.
                </p>
                <LogoUploader
                  currentLogoUrl={form.logoUrl}
                  onUploadComplete={(url) => update("logoUrl", url)}
                />
              </>
            )}
          </SectionCard>
        </div>

        <div style={{ animation: "fadeUp 0.4s ease 0.1s both" }}>
          <SectionCard title="Company Details" icon={<Building2 size={15} color="var(--primary)"/>}>
            <Inp
              label="Company Name *"
              value={form.name}
              onChange={(v) => update("name", v)}
              placeholder="Acme Corp Ltd."
            />
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              <Inp label="LRA Tax ID (TIN)"    value={form.tin}           onChange={(v) => update("tin", v)}           placeholder="LR-TIN-XXXXXXX"/>
              <Inp
                label="NASSCORP Employer ID"
                value={form.nasscorpRegNo}
                onChange={(v) => update("nasscorpRegNo", v)}
                placeholder="1234567"
                extra={
                  <p style={{ margin: 0, fontSize: 11, color: form.nasscorpRegNo && !isSevenDigitEmployerId(form.nasscorpRegNo) ? "var(--destructive)" : "var(--muted-foreground)" }}>
                    7-digit employer number as registered with NASSCORP. Required before the statutory export can be generated.
                  </p>
                }
              />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <label style={{
                fontSize: 11, fontWeight: 600, color: "var(--muted-foreground)",
                letterSpacing: "0.06em", textTransform: "uppercase",
                fontFamily: "'DM Mono',monospace",
              }}>NASSCORP PayrollType</label>
              <select
                value={payrollType}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (!isNasscorpPayrollType(n)) return;
                  setPayrollType(n);
                  storeNasscorpPayrollType(company.id, n);
                }}
                style={{ ...inputStyle, cursor: "pointer" }}
              >
                <option value={1}>{NASSCORP_PAYROLL_TYPE_LABELS[1]} (1)</option>
                <option value={2}>{NASSCORP_PAYROLL_TYPE_LABELS[2]} (2)</option>
              </select>
              <p style={{ margin: 0, fontSize: 11, color: "var(--muted-foreground)" }}>
                Default for the official NASSCORP workbook. You can confirm or change it when generating the export. Not stored as a payroll calculation.
              </p>
            </div>
            <Inp label="Business Address" value={form.address} onChange={(v) => update("address", v)} placeholder="Broad Street, Monrovia, Liberia"/>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              <Inp label="Phone" value={form.phone} onChange={(v) => update("phone", v)} placeholder="+231 770 000 000"/>
              <Inp label="Email" value={form.email} onChange={(v) => update("email", v)} placeholder="hr@company.lr" type="email"/>
              <Inp label="MTN MoMo Number" value={form.mtnMomoPhone ?? ""} onChange={(v) => update("mtnMomoPhone", v || null)} placeholder="0881234567"
/>
            </div>
            {dirty && (
              <button onClick={handleSave} disabled={saving} style={{
                display: "flex", alignItems: "center", justifyContent: "center", gap: 7,
                padding: "12px", borderRadius: 11, border: "none",
                background: saving ? "color-mix(in oklch, var(--primary) 30%, transparent)" : "var(--primary)",
                color: "var(--primary-foreground)", fontWeight: 700, fontSize: 13,
                cursor: saving ? "not-allowed" : "pointer", transition: "all 0.15s",
              }}>
                {saving ? <><Loader size={13} style={{ animation: "spin 1s linear infinite" }}/> Saving…</> : <><Save size={13}/> Save Changes</>}
              </button>
            )}
          </SectionCard>
        </div>

        <div style={{ animation: "fadeUp 0.42s ease 0.12s both" }}>
          <SectionCard title="Company Branding" icon={<Palette size={15} color="var(--primary)"/>}>
            {!brandingUnlocked ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderRadius: 10, background: "color-mix(in oklch, var(--primary) 8%, transparent)", border: "1px solid var(--border)" }}>
                <Lock size={14} color="var(--muted-foreground)" />
                <span style={{ fontSize: 12.5, color: "var(--muted-foreground)" }}>
                  Company branding — colors and payslip footer — is available on the {PLAN_LABELS.standard} plan and above.
                </span>
              </div>
            ) : (
              <>
                <p style={{ color: "var(--muted-foreground)", fontSize: 12, margin: 0 }}>
                  Brand colors and footers applied to payslips and emails.
                </p>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                  <ColorField label="Primary Color"   value={form.brandPrimaryColor || "#002147"}   onChange={(v) => update("brandPrimaryColor", v)} />
                  <ColorField label="Secondary Color" value={form.brandSecondaryColor || "#50C878"} onChange={(v) => update("brandSecondaryColor", v)} />
                </div>
                <Inp label="Payslip Footer" value={form.payslipFooter ?? ""} onChange={(v) => update("payslipFooter", v)} placeholder="e.g. Thank you for your service." />
                <Inp label="Email Footer"   value={form.emailFooter ?? ""}   onChange={(v) => update("emailFooter", v)}   placeholder="e.g. Payroll Department · Acme Corp" />
                {dirty && (
                  <button onClick={handleSave} disabled={saving} style={{
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 7,
                    padding: "12px", borderRadius: 11, border: "none",
                    background: saving ? "color-mix(in oklch, var(--primary) 30%, transparent)" : "var(--primary)",
                    color: "var(--primary-foreground)", fontWeight: 700, fontSize: 13,
                    cursor: saving ? "not-allowed" : "pointer", transition: "all 0.15s",
                  }}>
                    {saving ? <><Loader size={13} style={{ animation: "spin 1s linear infinite" }}/> Saving…</> : <><Save size={13}/> Save Changes</>}
                  </button>
                )}
              </>
            )}
          </SectionCard>
        </div>
        </>
        )}

        {tab === "api" && (
        <div style={{ animation: "fadeUp 0.44s ease 0.14s both" }}>
          <SectionCard title="API Access" icon={<KeyRound size={15} color="var(--primary)"/>}>
            <ApiAccessPanel />
          </SectionCard>
        </div>
        )}

        {tab === "integrations" && (
        <div style={{ animation: "fadeUp 0.35s ease both" }}>
          <MomoIntegrationsPanel />
        </div>
        )}

        {tab === "security" && (
        <>
        <div style={{ animation: "fadeUp 0.45s ease 0.15s both" }}>
          <SectionCard title="Change Password" icon={<Lock size={15} color="var(--primary)"/>}>
            {pwSaved && <Alert type="success" message="Password updated successfully."/>}
            {pwError && <Alert type="error"   message={pwError}/>}

            <Inp
              label="New Password"
              value={newPassword}
              onChange={(v) => { setNewPassword(v); setPwError(null); setPwSaved(false); }}
              placeholder="Min. 8 characters"
              type={showNewPw ? "text" : "password"}
              rightSlot={
                <button type="button" onClick={() => setShowNewPw((v) => !v)} style={{
                  background: "none", border: "none", cursor: "pointer", color: "var(--muted-foreground)",
                  display: "flex", alignItems: "center", padding: 0,
                }}>
                  {showNewPw ? <EyeOff size={15}/> : <Eye size={15}/>}
                </button>
              }
              extra={newPassword.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 4 }}>
                  {PW_RULES.map((r) => (
                    <div key={r.label} style={{ display: "flex", alignItems: "center", gap: 7 }}>
                      <div style={{
                        width: 6, height: 6, borderRadius: "50%", flexShrink: 0,
                        background: r.test(newPassword) ? "var(--primary)" : "var(--muted-foreground)",
                        transition: "background 0.2s",
                      }}/>
                      <span style={{ fontSize: 11, color: r.test(newPassword) ? "var(--primary)" : "var(--muted-foreground)", fontFamily: "'DM Mono',monospace" }}>
                        {r.label}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            />

            <Inp
              label="Confirm New Password"
              value={confirmPassword}
              onChange={(v) => { setConfirmPassword(v); setPwError(null); }}
              placeholder="Repeat your new password"
              type={showConfirmPw ? "text" : "password"}
              rightSlot={
                <button type="button" onClick={() => setShowConfirmPw((v) => !v)} style={{
                  background: "none", border: "none", cursor: "pointer", color: "var(--muted-foreground)",
                  display: "flex", alignItems: "center", padding: 0,
                }}>
                  {showConfirmPw ? <EyeOff size={15}/> : <Eye size={15}/>}
                </button>
              }
              extra={confirmPassword.length > 0 && !pwMatch && (
                <p style={{ fontSize: 11, color: "var(--destructive)", margin: "4px 0 0", fontFamily: "'DM Mono',monospace" }}>
                  Passwords don&apos;t match.
                </p>
              )}
            />

            <button
              onClick={handlePasswordChange}
              disabled={pwSaving || !pwStrong || !pwMatch}
              style={{
                display: "flex", alignItems: "center", gap: 7,
                padding: "11px 18px", borderRadius: 11, border: "none",
                background: pwSaving || !pwStrong || !pwMatch ? "color-mix(in oklch, var(--primary) 30%, transparent)" : "var(--primary)",
                color: "var(--primary-foreground)", fontWeight: 700, fontSize: 13,
                cursor: pwSaving || !pwStrong || !pwMatch ? "not-allowed" : "pointer",
                transition: "all 0.15s", width: "fit-content",
              }}
            >
              {pwSaving
                ? <><Loader size={13} style={{ animation: "spin 1s linear infinite" }}/> Updating…</>
                : <><Save size={13}/> Update Password</>
              }
            </button>
          </SectionCard>
        </div>

        <div style={{ animation: "fadeUp 0.5s ease 0.2s both" }}>
          <div style={{ background: "var(--card)", border: "1px solid color-mix(in oklch, var(--destructive) 30%, transparent)", borderRadius: 16, padding: "24px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
              <div style={{
                width: 32, height: 32, borderRadius: 10,
                background: "color-mix(in oklch, var(--destructive) 15%, transparent)", border: "1px solid color-mix(in oklch, var(--destructive) 30%, transparent)",
                display: "flex", alignItems: "center", justifyContent: "center",
              }}>
                <AlertTriangle size={15} color="var(--destructive)"/>
              </div>
              <span style={{ color: "var(--destructive)", fontWeight: 700, fontSize: 15 }}>Danger Zone</span>
            </div>
            <p style={{ color: "var(--muted-foreground)", fontSize: 12, margin: "0 0 14px" }}>
              Reset the company profile to blank. Click Save Changes after to persist.
            </p>
            <button onClick={handleReset} style={{
              display: "flex", alignItems: "center", gap: 7,
              padding: "9px 16px", borderRadius: 10,
              background: "color-mix(in oklch, var(--destructive) 12%, transparent)", border: "1px solid color-mix(in oklch, var(--destructive) 30%, transparent)",
              color: "var(--destructive)", fontSize: 13, fontWeight: 600, cursor: "pointer",
              transition: "all 0.15s",
            }}
              onMouseEnter={(e) => { e.currentTarget.style.background = "color-mix(in oklch, var(--destructive) 20%, transparent)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = "color-mix(in oklch, var(--destructive) 12%, transparent)"; }}
            >
              <RotateCcw size={13}/> Reset Company Profile
            </button>
          </div>
        </div>
        </>
        )}

      </div>

      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}