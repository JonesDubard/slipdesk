"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, AlertTriangle, Loader, PlugZap, Save, FlaskConical } from "lucide-react";

const DNA_NAVY = "#0A192F";
const DNA_EMERALD = "#50C878";

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "10px 13px",
  background: "var(--background)",
  border: "1px solid var(--border)",
  borderRadius: 9,
  color: "var(--foreground)",
  fontSize: 13,
  fontFamily: "'DM Sans',sans-serif",
  outline: "none",
  boxSizing: "border-box",
  transition: "border-color 0.2s",
};

type CredEnvironment = "sandbox" | "production";
type TargetEnvironment = "mtnliberia" | "sandbox";

type MomoFormState = {
  userId: string;
  credentialToken: string;
  subscriptionKey: string;
  targetEnvironment: TargetEnvironment;
};

const EMPTY_FORM: MomoFormState = {
  userId: "",
  credentialToken: "",
  subscriptionKey: "",
  targetEnvironment: "mtnliberia",
};

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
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
      {children}
    </label>
  );
}

function InlineAlert({
  type,
  message,
}: {
  type: "success" | "error";
  message: string;
}) {
  const ok = type === "success";
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        background: ok
          ? "color-mix(in oklch, var(--primary) 12%, transparent)"
          : "color-mix(in oklch, var(--destructive) 12%, transparent)",
        border: `1px solid ${
          ok
            ? "color-mix(in oklch, var(--primary) 30%, transparent)"
            : "color-mix(in oklch, var(--destructive) 30%, transparent)"
        }`,
        borderRadius: 10,
        padding: "11px 14px",
      }}
    >
      {ok ? (
        <CheckCircle2 size={14} color="var(--primary)" />
      ) : (
        <AlertTriangle size={14} color="var(--destructive)" />
      )}
      <p
        style={{
          color: ok ? "var(--primary)" : "var(--destructive)",
          fontSize: 13,
          margin: 0,
        }}
      >
        {message}
      </p>
    </div>
  );
}

export function MomoIntegrationsPanel() {
  const [environment, setEnvironment] = useState<CredEnvironment>("sandbox");
  const [form, setForm] = useState<MomoFormState>(EMPTY_FORM);
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const load = useCallback(async (env: CredEnvironment) => {
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/settings/momo?environment=${env}`);
      if (res.status === 403) {
        setForbidden(true);
        setConfigured(false);
        setForm(EMPTY_FORM);
        return;
      }
      setForbidden(false);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({
          type: "error",
          text: data.error || "Could not load MoMo credentials.",
        });
        return;
      }
      setConfigured(Boolean(data.configured));
      setForm({
        userId: String(data.userId ?? ""),
        credentialToken: data.credentialTokenMasked
          ? String(data.credentialTokenMasked)
          : "",
        subscriptionKey: data.subscriptionKeyMasked
          ? String(data.subscriptionKeyMasked)
          : "",
        targetEnvironment:
          data.targetEnvironment === "sandbox" ? "sandbox" : "mtnliberia",
      });
    } catch {
      setMessage({ type: "error", text: "Could not load MoMo credentials." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(environment);
  }, [environment, load]);

  async function handleSave() {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/settings/momo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          environment,
          userId: form.userId,
          credentialToken: form.credentialToken,
          subscriptionKey: form.subscriptionKey,
          targetEnvironment: form.targetEnvironment,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403) {
        setForbidden(true);
        setMessage({
          type: "error",
          text: data.error || "Owner or Finance Manager only",
        });
        return;
      }
      if (!res.ok) {
        setMessage({
          type: "error",
          text: data.error || "Could not save credentials.",
        });
        return;
      }
      setConfigured(true);
      setForm({
        userId: String(data.userId ?? form.userId),
        credentialToken: data.credentialTokenMasked
          ? String(data.credentialTokenMasked)
          : form.credentialToken,
        subscriptionKey: data.subscriptionKeyMasked
          ? String(data.subscriptionKeyMasked)
          : form.subscriptionKey,
        targetEnvironment:
          data.targetEnvironment === "sandbox" ? "sandbox" : "mtnliberia",
      });
      setMessage({ type: "success", text: "MoMo credentials saved." });
    } catch {
      setMessage({ type: "error", text: "Could not save credentials." });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestConnection() {
    if (!configured || testing || loading) return;
    setTesting(true);
    setMessage(null);
    try {
      const res = await fetch("/api/settings/momo/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environment }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({
          type: "error",
          text: data.error || "Connection failed.",
        });
        return;
      }
      setMessage({
        type: "success",
        text: data.message || "Connection successful!",
      });
    } catch {
      setMessage({ type: "error", text: "Connection failed." });
    } finally {
      setTesting(false);
    }
  }

  if (forbidden) {
    return (
      <div
        style={{
          padding: "14px 16px",
          borderRadius: 12,
          background: "color-mix(in oklch, var(--primary) 8%, transparent)",
          border: "1px solid var(--border)",
          fontSize: 13,
          color: "var(--muted-foreground)",
        }}
      >
        Owner or Finance Manager only. Ask your company owner to configure MTN
        MoMo payout credentials.
      </div>
    );
  }

  return (
    <div
      style={{
        borderRadius: 16,
        overflow: "hidden",
        border: "1px solid rgba(10, 25, 47, 0.12)",
        boxShadow: "0 10px 28px rgba(10, 25, 47, 0.08)",
        background: "var(--card)",
      }}
    >
      <div
        style={{
          padding: "16px 18px",
          background: `linear-gradient(135deg, ${DNA_NAVY} 0%, #112240 100%)`,
          color: "#E6F1FF",
          display: "flex",
          alignItems: "center",
          gap: 12,
        }}
      >
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: 10,
            background: "rgba(80, 200, 120, 0.16)",
            border: "1px solid rgba(80, 200, 120, 0.35)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <PlugZap size={16} color={DNA_EMERALD} />
        </div>
        <div>
          <p
            style={{
              margin: 0,
              fontSize: 15,
              fontWeight: 800,
              letterSpacing: "0.01em",
            }}
          >
            MTN MoMo Payouts
          </p>
          <p
            style={{
              margin: "3px 0 0",
              fontSize: 12,
              color: "rgba(230,241,255,0.72)",
            }}
          >
            Store ONE API credentials for disbursement. Secrets are masked after
            save.
          </p>
        </div>
      </div>

      <div
        style={{
          padding: 18,
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        {message && <InlineAlert type={message.type} message={message.text} />}

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <FieldLabel>Credentials Environment</FieldLabel>
          <div style={{ display: "flex", gap: 8 }}>
            {(["sandbox", "production"] as CredEnvironment[]).map((env) => (
              <button
                key={env}
                type="button"
                onClick={() => setEnvironment(env)}
                style={{
                  padding: "8px 14px",
                  borderRadius: 999,
                  border: `1px solid ${
                    environment === env ? DNA_EMERALD : "var(--border)"
                  }`,
                  background:
                    environment === env
                      ? "color-mix(in oklch, var(--primary) 14%, transparent)"
                      : "var(--background)",
                  color:
                    environment === env ? DNA_EMERALD : "var(--muted-foreground)",
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                  textTransform: "capitalize",
                }}
              >
                {env}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              color: "var(--muted-foreground)",
              fontSize: 13,
            }}
          >
            <Loader size={14} style={{ animation: "spin 1s linear infinite" }} />
            Loading credentials…
          </div>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <FieldLabel>User ID</FieldLabel>
              <input
                value={form.userId}
                onChange={(e) =>
                  setForm((f) => ({ ...f, userId: e.target.value }))
                }
                placeholder="ONE API User ID"
                style={inputStyle}
                onFocus={(e) => {
                  e.target.style.borderColor = DNA_EMERALD;
                }}
                onBlur={(e) => {
                  e.target.style.borderColor = "var(--border)";
                }}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <FieldLabel>Credential Token</FieldLabel>
              <input
                type="password"
                value={form.credentialToken}
                onChange={(e) =>
                  setForm((f) => ({ ...f, credentialToken: e.target.value }))
                }
                placeholder={
                  configured ? "Leave blank to keep existing" : "Credential token"
                }
                autoComplete="new-password"
                style={inputStyle}
                onFocus={(e) => {
                  e.target.style.borderColor = DNA_EMERALD;
                }}
                onBlur={(e) => {
                  e.target.style.borderColor = "var(--border)";
                }}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <FieldLabel>Subscription Key</FieldLabel>
              <input
                type="password"
                value={form.subscriptionKey}
                onChange={(e) =>
                  setForm((f) => ({ ...f, subscriptionKey: e.target.value }))
                }
                placeholder={
                  configured
                    ? "Leave blank to keep existing"
                    : "Subscription key"
                }
                autoComplete="new-password"
                style={inputStyle}
                onFocus={(e) => {
                  e.target.style.borderColor = DNA_EMERALD;
                }}
                onBlur={(e) => {
                  e.target.style.borderColor = "var(--border)";
                }}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <FieldLabel>Target Environment</FieldLabel>
              <select
                value={form.targetEnvironment}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    targetEnvironment: e.target.value as TargetEnvironment,
                  }))
                }
                style={{ ...inputStyle, cursor: "pointer" }}
              >
                <option value="mtnliberia">mtnliberia</option>
                <option value="sandbox">sandbox</option>
              </select>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving || !form.userId.trim()}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  padding: "10px 16px",
                  borderRadius: 11,
                  border: "none",
                  background:
                    saving || !form.userId.trim()
                      ? "color-mix(in oklch, var(--primary) 30%, transparent)"
                      : DNA_EMERALD,
                  color: DNA_NAVY,
                  fontWeight: 800,
                  fontSize: 13,
                  cursor:
                    saving || !form.userId.trim() ? "not-allowed" : "pointer",
                  boxShadow: "0 6px 16px rgba(80, 200, 120, 0.22)",
                }}
              >
                {saving ? (
                  <>
                    <Loader
                      size={13}
                      style={{ animation: "spin 1s linear infinite" }}
                    />{" "}
                    Saving…
                  </>
                ) : (
                  <>
                    <Save size={13} /> Save Credentials
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleTestConnection()}
                disabled={!configured || testing || loading}
                title={
                  !configured
                    ? "Save MoMo credentials before testing"
                    : undefined
                }
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  padding: "10px 16px",
                  borderRadius: 11,
                  border: `1px solid ${DNA_NAVY}`,
                  background: "transparent",
                  color: DNA_NAVY,
                  fontWeight: 700,
                  fontSize: 13,
                  cursor:
                    !configured || testing || loading
                      ? "not-allowed"
                      : "pointer",
                  opacity: !configured || testing || loading ? 0.5 : 1,
                }}
              >
                {testing ? (
                  <>
                    <Loader
                      size={13}
                      style={{ animation: "spin 1s linear infinite" }}
                    />{" "}
                    Testing…
                  </>
                ) : (
                  <>
                    <FlaskConical size={13} /> Test Connection
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
