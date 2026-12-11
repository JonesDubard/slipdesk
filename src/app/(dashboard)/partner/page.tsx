"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Loader,
  LogIn,
  Users,
} from "lucide-react";
import { ModuleShell, ModuleHeader, Card } from "@/components/module-ui";

type PartnerCompany = {
  id: string;
  name: string;
  email: string | null;
  employeeCount: number;
  lastPayrollDate: string | null;
  volumeManaged: number;
};

type Summary = {
  totalClients: number;
  totalEmployees: number;
  totalVolume: number;
  estBonus: number;
};

const fmt = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function formatDate(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-LR", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export default function PartnerDashboardPage() {
  const [companies, setCompanies] = useState<PartnerCompany[]>([]);
  const [summary, setSummary] = useState<Summary>({
    totalClients: 0,
    totalEmployees: 0,
    totalVolume: 0,
    estBonus: 0,
  });
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enteringId, setEnteringId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/partner/dashboard");
      const data = await res.json().catch(() => ({}));
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      if (!res.ok) {
        setError(data.error || "Could not load partner dashboard");
        return;
      }
      setForbidden(false);
      setCompanies(Array.isArray(data.companies) ? data.companies : []);
      setSummary(
        data.summary ?? {
          totalClients: 0,
          totalEmployees: 0,
          totalVolume: 0,
          estBonus: 0,
        },
      );
    } catch {
      setError("Could not load partner dashboard");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function enterWorkspace(companyId: string) {
    setEnteringId(companyId);
    setError(null);
    try {
      const res = await fetch("/api/partner/enter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not enter workspace");
        return;
      }
      window.location.assign("/payroll");
    } catch {
      setError("Could not enter workspace");
    } finally {
      setEnteringId(null);
    }
  }

  if (forbidden) {
    return (
      <ModuleShell>
        <ModuleHeader title="Partner Dashboard" subtitle="Account Managers only" />
        <Card>
          <p style={{ margin: 0, fontSize: 14, color: "var(--foreground)" }}>
            You don’t have Account Manager access. Contact Slipdesk support if you believe this is an error.
          </p>
        </Card>
      </ModuleShell>
    );
  }

  return (
    <ModuleShell>
      <ModuleHeader
        title="Partner Dashboard"
        subtitle="Manage the SME clients assigned to you."
      />

      {error && (
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 8,
            marginBottom: 14,
            padding: "10px 13px",
            borderRadius: 10,
            background: "color-mix(in oklch, var(--destructive) 12%, transparent)",
          }}
        >
          <AlertTriangle size={14} color="var(--destructive)" />
          <span style={{ fontSize: 12.5, color: "var(--destructive)" }}>{error}</span>
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 12,
          marginBottom: 18,
        }}
      >
        {[
          { label: "My Clients", value: String(summary.totalClients) },
          { label: "Total Employees Managed", value: String(summary.totalEmployees) },
          { label: "My Est. Bonus", value: fmt(summary.estBonus) },
        ].map((card) => (
          <Card key={card.label}>
            <p
              style={{
                margin: 0,
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: "0.04em",
                textTransform: "uppercase",
                color: "var(--muted-foreground)",
              }}
            >
              {card.label}
            </p>
            <p
              style={{
                margin: "8px 0 0",
                fontSize: 22,
                fontWeight: 800,
                color: "var(--foreground)",
                fontFamily: "'DM Mono', monospace",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {card.value}
            </p>
          </Card>
        ))}
      </div>

      {loading ? (
        <Card>
          <div style={{ display: "flex", justifyContent: "center", padding: 28 }}>
            <Loader size={18} style={{ animation: "spin 1s linear infinite" }} />
          </div>
        </Card>
      ) : companies.length === 0 ? (
        <Card>
          <p
            style={{
              margin: 0,
              fontSize: 13,
              color: "var(--muted-foreground)",
              textAlign: "center",
              padding: "24px 0",
            }}
          >
            No clients assigned yet. Your platform admin will assign companies to you.
          </p>
        </Card>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
            gap: 14,
          }}
        >
          {companies.map((c) => (
            <Card key={c.id} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: "color-mix(in oklch, var(--primary) 16%, transparent)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Building2 size={16} color="var(--primary)" />
                </div>
                <div style={{ minWidth: 0 }}>
                  <p
                    style={{
                      margin: 0,
                      fontSize: 15,
                      fontWeight: 700,
                      color: "var(--foreground)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {c.name || "Untitled company"}
                  </p>
                  {c.email && (
                    <p
                      style={{
                        margin: "3px 0 0",
                        fontSize: 11.5,
                        color: "var(--muted-foreground)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {c.email}
                    </p>
                  )}
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 8,
                  padding: "10px 0",
                  borderTop: "1px solid var(--border)",
                  borderBottom: "1px solid var(--border)",
                }}
              >
                <div>
                  <p style={{ margin: 0, fontSize: 10, fontWeight: 700, color: "var(--muted-foreground)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    Employees
                  </p>
                  <p style={{ margin: "4px 0 0", fontSize: 14, fontWeight: 700, fontFamily: "'DM Mono', monospace", fontVariantNumeric: "tabular-nums", display: "flex", alignItems: "center", gap: 5 }}>
                    <Users size={12} /> {c.employeeCount}
                  </p>
                </div>
                <div>
                  <p style={{ margin: 0, fontSize: 10, fontWeight: 700, color: "var(--muted-foreground)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    Last Payroll
                  </p>
                  <p style={{ margin: "4px 0 0", fontSize: 13, fontWeight: 600, fontFamily: "'DM Mono', monospace" }}>
                    {formatDate(c.lastPayrollDate)}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={enteringId === c.id}
                onClick={() => void enterWorkspace(c.id)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  width: "100%",
                  padding: "10px 14px",
                  borderRadius: 10,
                  border: "none",
                  background: "var(--primary)",
                  color: "var(--primary-foreground)",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: enteringId === c.id ? "not-allowed" : "pointer",
                  opacity: enteringId === c.id ? 0.6 : 1,
                }}
              >
                {enteringId === c.id ? (
                  <Loader size={14} style={{ animation: "spin 1s linear infinite" }} />
                ) : (
                  <LogIn size={14} />
                )}
                {enteringId === c.id ? "Entering…" : "Enter Workspace"}
              </button>
            </Card>
          ))}
        </div>
      )}
    </ModuleShell>
  );
}
