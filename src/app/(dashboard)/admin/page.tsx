"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Building2,
  CreditCard,
  DollarSign,
  Handshake,
  Loader,
  Users,
  Wallet,
} from "lucide-react";
import { isDesignatedPlatformAdmin, isPlatformAdminRole } from "@/lib/auth/platform-admin";
import { useApp } from "@/context/AppContext";
import { createClient } from "@/lib/supabase/client";
import { ModuleShell, ModuleHeader, Card } from "@/components/module-ui";

type Metrics = {
  totalRevenue: number;
  totalCompanies: number;
  totalEmployees: number;
  totalPayrollVolume: number;
  pendingPaymentsCount: number;
};

type CompanyRow = {
  id: string;
  name: string;
  subscriptionTier: string | null;
  subscriptionStatus: string | null;
  employeeCount: number;
};

const fmt = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function AdminOverviewPage() {
  const { user } = useApp();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<Metrics>({
    totalRevenue: 0,
    totalCompanies: 0,
    totalEmployees: 0,
    totalPayrollVolume: 0,
    pendingPaymentsCount: 0,
  });
  const [companies, setCompanies] = useState<CompanyRow[]>([]);

  useEffect(() => {
    if (!user?.id) return;
    if (isDesignatedPlatformAdmin(user.email)) {
      setAllowed(true);
      return;
    }
    const supabase = createClient();
    supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .limit(1)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .then(({ data }: any) => {
        setAllowed(isPlatformAdminRole(data?.[0]?.role));
      });
  }, [user]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/overview");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Failed to load platform overview");
        return;
      }
      setMetrics(
        data.metrics ?? {
          totalRevenue: 0,
          totalCompanies: 0,
          totalEmployees: 0,
          totalPayrollVolume: 0,
          pendingPaymentsCount: 0,
        },
      );
      setCompanies(Array.isArray(data.companies) ? data.companies : []);
    } catch {
      setError("Failed to load platform overview");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (allowed === true) void load();
  }, [allowed, load]);

  if (allowed !== true) {
    return (
      <ModuleShell>
        <ModuleHeader title="Platform Overview" subtitle="Slipdesk administrators only" />
        <Card>
          <p style={{ margin: 0, fontSize: 14, color: "var(--foreground)" }}>
            {allowed === false
              ? "You don't have permission to view the platform overview."
              : "Checking access…"}
          </p>
        </Card>
      </ModuleShell>
    );
  }

  const summaryCards = [
    {
      label: "Total Platform Revenue",
      value: fmt(metrics.totalRevenue),
      icon: DollarSign,
      accent: false,
      href: null as string | null,
    },
    {
      label: "Total Companies",
      value: String(metrics.totalCompanies),
      icon: Building2,
      accent: false,
      href: "#companies",
    },
    {
      label: "Total Employees Processed",
      value: String(metrics.totalEmployees),
      icon: Users,
      accent: false,
      href: null,
    },
    {
      label: "Total Payroll Volume",
      value: fmt(metrics.totalPayrollVolume),
      icon: Wallet,
      accent: false,
      href: null,
    },
    {
      label: "Pending Payments",
      value: String(metrics.pendingPaymentsCount),
      icon: CreditCard,
      accent: true,
      href: "/admin/payments",
    },
  ];

  return (
    <ModuleShell>
      <ModuleHeader
        title="Platform Overview"
        subtitle="Cross-tenant SaaS metrics across live companies (demo excluded)."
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

      {loading ? (
        <Card>
          <div style={{ display: "flex", justifyContent: "center", padding: 28 }}>
            <Loader size={18} style={{ animation: "spin 1s linear infinite" }} />
          </div>
        </Card>
      ) : (
        <>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 12,
              marginBottom: 18,
            }}
          >
            {summaryCards.map((card) => {
              const cardEl = (
                <Card
                  style={{
                    borderColor: card.accent
                      ? "color-mix(in oklch, var(--warning) 45%, transparent)"
                      : undefined,
                    background: card.accent
                      ? "color-mix(in oklch, var(--warning) 10%, var(--card))"
                      : undefined,
                    cursor: card.href ? "pointer" : "default",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <p
                      style={{
                        margin: 0,
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: "0.04em",
                        textTransform: "uppercase",
                        color: card.accent ? "var(--warning)" : "var(--muted-foreground)",
                      }}
                    >
                      {card.label}
                    </p>
                    <card.icon size={14} color={card.accent ? "var(--warning)" : "var(--muted-foreground)"} />
                  </div>
                  <p
                    style={{
                      margin: "10px 0 0",
                      fontSize: 22,
                      fontWeight: 800,
                      color: card.accent ? "var(--warning)" : "var(--foreground)",
                      fontFamily: "'DM Mono', monospace",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {card.value}
                  </p>
                </Card>
              );
              if (card.href?.startsWith("#")) {
                return (
                  <a key={card.label} href={card.href} style={{ textDecoration: "none", color: "inherit" }}>
                    {cardEl}
                  </a>
                );
              }
              if (card.href) {
                return (
                  <Link key={card.label} href={card.href} style={{ textDecoration: "none", color: "inherit" }}>
                    {cardEl}
                  </Link>
                );
              }
              return <div key={card.label}>{cardEl}</div>;
            })}
          </div>

          <Card style={{ marginBottom: 18 }}>
            <p
              style={{
                margin: "0 0 12px",
                fontSize: 13,
                fontWeight: 800,
                color: "var(--foreground)",
              }}
            >
              Quick Actions
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <Link
                href="/admin/payments"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  padding: "9px 14px",
                  borderRadius: 10,
                  background: "var(--primary)",
                  color: "var(--primary-foreground)",
                  fontWeight: 700,
                  fontSize: 13,
                  textDecoration: "none",
                }}
              >
                <CreditCard size={14} />
                Review Pending Payments
              </Link>
              <Link
                href="/admin/partners"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  padding: "9px 14px",
                  borderRadius: 10,
                  background: "color-mix(in oklch, var(--primary) 14%, transparent)",
                  color: "var(--primary)",
                  border: "1px solid color-mix(in oklch, var(--primary) 35%, transparent)",
                  fontWeight: 700,
                  fontSize: 13,
                  textDecoration: "none",
                }}
              >
                <Handshake size={14} />
                Manage Account Managers
              </Link>
              <a
                href="#companies"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  padding: "9px 14px",
                  borderRadius: 10,
                  background: "var(--background)",
                  color: "var(--foreground)",
                  border: "1px solid var(--border)",
                  fontWeight: 700,
                  fontSize: 13,
                  textDecoration: "none",
                }}
              >
                <Building2 size={14} />
                View All Companies
              </a>
            </div>
          </Card>

          <Card>
            <div id="companies" style={{ scrollMarginTop: 24 }}>
              <p
                style={{
                  margin: "0 0 12px",
                  fontSize: 13,
                  fontWeight: 800,
                  color: "var(--foreground)",
                }}
              >
                All Companies ({companies.length})
              </p>
              {companies.length === 0 ? (
                <p style={{ margin: 0, fontSize: 13, color: "var(--muted-foreground)" }}>
                  No live companies found.
                </p>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                    <thead>
                      <tr>
                        {["Company", "Tier", "Status", "Employees"].map((h) => (
                          <th
                            key={h}
                            style={{
                              textAlign: h === "Employees" ? "right" : "left",
                              padding: "8px 10px",
                              borderBottom: "1px solid var(--border)",
                              fontSize: 11,
                              fontWeight: 700,
                              color: "var(--muted-foreground)",
                              textTransform: "uppercase",
                              letterSpacing: "0.03em",
                            }}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {companies.map((c) => (
                        <tr key={c.id}>
                          <td style={{ padding: "12px 10px", borderBottom: "1px solid var(--border)", fontWeight: 600 }}>
                            {c.name}
                          </td>
                          <td style={{ padding: "12px 10px", borderBottom: "1px solid var(--border)", textTransform: "capitalize", color: "var(--muted-foreground)" }}>
                            {c.subscriptionTier ?? "—"}
                          </td>
                          <td style={{ padding: "12px 10px", borderBottom: "1px solid var(--border)", textTransform: "capitalize", color: "var(--muted-foreground)" }}>
                            {c.subscriptionStatus ?? "—"}
                          </td>
                          <td
                            style={{
                              padding: "12px 10px",
                              borderBottom: "1px solid var(--border)",
                              textAlign: "right",
                              fontFamily: "'DM Mono', monospace",
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            {c.employeeCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </Card>
        </>
      )}
    </ModuleShell>
  );
}
