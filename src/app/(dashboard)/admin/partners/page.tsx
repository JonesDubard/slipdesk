"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader,
  UserPlus,
  X,
} from "lucide-react";
import { isDesignatedPlatformAdmin, isPlatformAdminRole } from "@/lib/auth/platform-admin";
import { useApp } from "@/context/AppContext";
import { createClient } from "@/lib/supabase/client";
import { ModuleShell, ModuleHeader, Card } from "@/components/module-ui";

type Partner = {
  id: string;
  userId: string;
  name: string;
  email: string;
  status: string;
  createdAt: string;
  clientsCount: number;
  volumeManaged: number;
  estBonus: number;
};

type Summary = {
  totalManagers: number;
  totalClients: number;
  totalEstPayout: number;
};

const fmt = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "9px 12px",
  borderRadius: 10,
  border: "1px solid var(--border)",
  background: "var(--background)",
  color: "var(--foreground)",
  fontSize: 13,
};

export default function AdminPartnersPage() {
  const { user } = useApp();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [summary, setSummary] = useState<Summary>({
    totalManagers: 0,
    totalClients: 0,
    totalEstPayout: 0,
  });
  const [loading, setLoading] = useState(true);
  const [showInvite, setShowInvite] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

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

  const loadPartners = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/partners");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ ok: false, text: data.error || "Failed to load partners" });
        return;
      }
      setPartners(Array.isArray(data.partners) ? data.partners : []);
      setSummary(
        data.summary ?? {
          totalManagers: 0,
          totalClients: 0,
          totalEstPayout: 0,
        },
      );
    } catch {
      setMsg({ ok: false, text: "Failed to load partners" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (allowed === true) void loadPartners();
  }, [allowed, loadPartners]);

  async function handleInvite() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/partners", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: inviteName.trim(),
          email: inviteEmail.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ ok: false, text: data.error || "Invite failed" });
        return;
      }
      setMsg({
        ok: true,
        text: data.inviteSent
          ? `Invitation sent to ${inviteEmail.trim()}.`
          : `Linked existing user ${inviteEmail.trim()} as Account Manager.`,
      });
      setInviteName("");
      setInviteEmail("");
      setShowInvite(false);
      await loadPartners();
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Invite failed",
      });
    } finally {
      setBusy(false);
    }
  }

  if (allowed !== true) {
    return (
      <ModuleShell>
        <ModuleHeader title="Partners" subtitle="Slipdesk administrators only" />
        <Card>
          <p style={{ margin: 0, fontSize: 14, color: "var(--foreground)" }}>
            {allowed === false
              ? "You don't have permission to view Account Managers."
              : "Checking access…"}
          </p>
        </Card>
      </ModuleShell>
    );
  }

  return (
    <ModuleShell>
      <ModuleHeader
        title="Account Managers"
        subtitle="Track partner performance and estimated bonuses (10% of confirmed subscription revenue)."
        actions={
          <button
            type="button"
            onClick={() => {
              setShowInvite(true);
              setMsg(null);
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              padding: "9px 14px",
              borderRadius: 10,
              border: "none",
              background: "var(--primary)",
              color: "var(--primary-foreground)",
              fontWeight: 700,
              fontSize: 13,
              cursor: "pointer",
            }}
          >
            <UserPlus size={14} />
            Invite Account Manager
          </button>
        }
      />

      {msg && (
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 8,
            marginBottom: 14,
            padding: "10px 13px",
            borderRadius: 10,
            background: msg.ok
              ? "color-mix(in oklch, var(--primary) 12%, transparent)"
              : "color-mix(in oklch, var(--destructive) 12%, transparent)",
          }}
        >
          {msg.ok ? (
            <CheckCircle2 size={14} color="var(--primary)" />
          ) : (
            <AlertTriangle size={14} color="var(--destructive)" />
          )}
          <span
            style={{
              fontSize: 12.5,
              color: msg.ok ? "var(--primary)" : "var(--destructive)",
            }}
          >
            {msg.text}
          </span>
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
          { label: "Total Account Managers", value: String(summary.totalManagers) },
          { label: "Total Managed Clients", value: String(summary.totalClients) },
          { label: "Total Est. Payout", value: fmt(summary.totalEstPayout) },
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

      <Card>
        {loading ? (
          <div style={{ display: "flex", justifyContent: "center", padding: 28 }}>
            <Loader size={18} style={{ animation: "spin 1s linear infinite" }} />
          </div>
        ) : partners.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "var(--muted-foreground)", textAlign: "center", padding: "20px 0" }}>
            No Account Managers yet. Invite a student partner to get started.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr>
                  {["Name", "Email", "Clients Onboarded", "Volume Managed ($)", "Est. Bonus ($)", "Status"].map(
                    (h) => (
                      <th
                        key={h}
                        style={{
                          textAlign: h.includes("$") || h === "Clients Onboarded" ? "right" : "left",
                          padding: "8px 10px",
                          borderBottom: "1px solid var(--border)",
                          fontSize: 11,
                          fontWeight: 700,
                          color: "var(--muted-foreground)",
                          textTransform: "uppercase",
                          letterSpacing: "0.03em",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {partners.map((p) => (
                  <tr key={p.id}>
                    <td style={{ padding: "12px 10px", borderBottom: "1px solid var(--border)", fontWeight: 600 }}>
                      {p.name}
                    </td>
                    <td style={{ padding: "12px 10px", borderBottom: "1px solid var(--border)", color: "var(--muted-foreground)" }}>
                      {p.email}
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
                      {p.clientsCount}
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
                      {fmt(p.volumeManaged)}
                    </td>
                    <td
                      style={{
                        padding: "12px 10px",
                        borderBottom: "1px solid var(--border)",
                        textAlign: "right",
                        fontFamily: "'DM Mono', monospace",
                        fontVariantNumeric: "tabular-nums",
                        fontWeight: 700,
                        color: "var(--primary)",
                      }}
                    >
                      {fmt(p.estBonus)}
                    </td>
                    <td style={{ padding: "12px 10px", borderBottom: "1px solid var(--border)" }}>
                      <span
                        style={{
                          display: "inline-block",
                          fontSize: 11,
                          fontWeight: 700,
                          padding: "2px 8px",
                          borderRadius: 8,
                          textTransform: "capitalize",
                          background:
                            p.status === "active"
                              ? "color-mix(in oklch, var(--primary) 18%, transparent)"
                              : "color-mix(in oklch, var(--muted) 55%, transparent)",
                          color:
                            p.status === "active"
                              ? "var(--primary)"
                              : "var(--muted-foreground)",
                        }}
                      >
                        {p.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {showInvite && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 100,
            background: "rgba(0,0,0,0.55)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            style={{
              background: "var(--card)",
              borderRadius: 18,
              padding: 28,
              width: "100%",
              maxWidth: 420,
              boxShadow: "0 24px 64px rgba(0,0,0,0.2)",
              border: "1px solid var(--border)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>
                Invite Account Manager
              </h3>
              <button
                type="button"
                onClick={() => setShowInvite(false)}
                style={{
                  border: "none",
                  background: "transparent",
                  cursor: "pointer",
                  color: "var(--muted-foreground)",
                  padding: 4,
                }}
              >
                <X size={16} />
              </button>
            </div>
            <p style={{ margin: "0 0 14px", fontSize: 12.5, color: "var(--muted-foreground)", lineHeight: 1.45 }}>
              Sends a Supabase invite email. No company is created for this account.
            </p>
            <div style={{ display: "grid", gap: 10 }}>
              <input
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                placeholder="Full name"
                style={inputStyle}
              />
              <input
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="Email"
                type="email"
                style={inputStyle}
              />
              <button
                type="button"
                disabled={busy || !inviteName.trim() || !inviteEmail.trim()}
                onClick={() => void handleInvite()}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  padding: "10px 16px",
                  borderRadius: 10,
                  border: "none",
                  background: "var(--primary)",
                  color: "var(--primary-foreground)",
                  fontWeight: 700,
                  cursor: busy || !inviteName.trim() || !inviteEmail.trim() ? "not-allowed" : "pointer",
                  opacity: busy || !inviteName.trim() || !inviteEmail.trim() ? 0.55 : 1,
                }}
              >
                {busy ? <Loader size={14} /> : <UserPlus size={14} />}
                {busy ? "Sending…" : "Send invite"}
              </button>
            </div>
          </div>
        </div>
      )}
    </ModuleShell>
  );
}
