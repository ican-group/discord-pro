import { useCallback, useEffect, useState } from "react";
import api from "@/utils/api";
import { Activity, Coins, Key, KeyRound, Mail, RefreshCw, Send, Server } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";
import { ActivityTable, keyText, money, num } from "@/components/KeyActivity";
import { KbApiKeysSection } from "@/components/KbApiKeys";
import { ACCENT, TAB_SCALE, PAGE_COLUMN, S, Row, Pill, PageHeader, SummaryItem, SummaryDivider, SummaryBar, OutlineButton, noteStyle } from "@/components/SettingsUI";

// Resend sends the verification and password reset codes. This sends a test email and shows Resend's
// own error if it fails (those emails otherwise fall back to the BridgeBot log without saying so).
function EmailSettings() {
  const { user } = useAuth();
  const [status, setStatus] = useState(null);
  const [to, setTo] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    api.get("/admin/email/status").then(({ data }) => setStatus(data)).catch(() => setStatus({ error: true }));
  }, []);

  async function sendTest() {
    setSending(true); setResult(null);
    try {
      const { data } = await api.post("/admin/email/test", { to: to.trim() || null });
      setResult({ ok: true, text: `Sent to ${data.to} from ${data.from}. Check that inbox (and spam).` });
    } catch (e) {
      const d = e?.response?.data?.detail;
      setResult({ ok: false, text: typeof d === "string" ? d : "Couldn’t send the test email." });
    } finally { setSending(false); }
  }

  const statusPill = !status ? <Pill tone="off">Checking…</Pill> : status.error ? <Pill tone="bad">Couldn’t check</Pill>
    : status.configured ? <Pill tone="ok">Key set</Pill> : <Pill tone="bad">No key</Pill>;
  const tone = result?.ok ? colors.brand.success : colors.brand.error;

  return (
    <div style={{ ...S.card, marginTop: "30px", padding: "6px 28px" }} data-testid="email-settings">
      <Row first icon={Mail} title="Email (Resend)" testId="email-resend-row"
        desc="Sends the sign-up verification and password reset codes.">
        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          {statusPill}
          {status?.from && <span style={{ fontFamily: fonts.body, fontSize: "15px", color: colors.text.secondary }}>From <code>{status.from}</code></span>}
        </div>
        {status && !status.error && !status.configured && (
          <p style={noteStyle}>Set <code>RESEND_API_KEY</code> in BridgeBot's backend .env and restart BridgeBot. Until then, codes are only printed to the BridgeBot log.</p>
        )}
        <div style={{ display: "flex", gap: "10px", marginTop: "16px", flexWrap: "wrap" }}>
          <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder={user?.email || "you@example.com"}
            aria-label="Send the test email to" data-testid="test-email-to" onFocus={onFocus} onBlur={onBlur}
            style={{ ...T.input, flex: 1, minWidth: "240px", width: "auto", fontSize: "15px", padding: "12px 16px" }} />
          <button type="button" onClick={sendTest} disabled={sending || !status?.configured} data-testid="send-test-email-btn"
            style={{ ...T.btnPrimary, background: ACCENT, boxShadow: "none", padding: "12px 20px", fontSize: "15px", fontWeight: 600, borderRadius: "10px",
              opacity: sending || !status?.configured ? 0.5 : 1, cursor: sending || !status?.configured ? "not-allowed" : "pointer" }}>
            <Send size={16} /> {sending ? "Sending…" : "Send test email"}
          </button>
        </div>
        <p style={{ ...noteStyle, margin: "8px 0 0" }}>Leave the address blank to send it to yourself.</p>
        {result && (
          <p role={result.ok ? "status" : "alert"} data-testid="test-email-result"
            style={{ margin: "14px 0 0", padding: "12px 16px", borderRadius: "10px", fontFamily: fonts.body, fontSize: "15px", lineHeight: 1.5,
              color: tone, backgroundColor: `${tone}14`, border: `1px solid ${tone}55`, overflowWrap: "anywhere" }}>{result.text}</p>
        )}
      </Row>
    </div>
  );
}

// Super admins: every Anthropic key on this server, the workspaces using it and its last 30 days.
export default function ApiKeys() {
  const [keys, setKeys] = useState(null);
  const [labelEnv, setLabelEnv] = useState("ANTHROPIC_API_KEY_LABEL");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [rows, setRows] = useState(null);

  const load = useCallback(() => {
    setError("");
    api.get("/admin/keys").then(({ data }) => {
      setKeys(data.keys || []);
      if (data.server_label_env) setLabelEnv(data.server_label_env);
    }).catch(() => setError("Couldn’t load the API keys."));
  }, []);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!selected?.key_id) return;
    setRows(null);
    api.get(`/admin/keys/${selected.key_id}/activity`).then(({ data }) => setRows(data.rows || []))
      .catch(() => setError("Couldn’t load that key's activity."));
  }, [selected]);

  const all = keys || [];
  const cost = all.reduce((sum, k) => sum + (k.usage?.cost || 0), 0);
  const requests = all.reduce((sum, k) => sum + (k.usage?.requests || 0), 0);

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<KeyRound size={40} color={colors.brand.lighter} />} title="API Keys"
        subtitle="Every Anthropic key BridgeBot uses, the workspaces using it, and its last 30 days." />

      <SummaryBar testId="api-keys-summary">
        <SummaryItem icon={<Key size={24} color={colors.brand.lighter} />} label="Keys" value={keys ? num(all.length) : "…"} />
        <SummaryDivider />
        <SummaryItem icon={<Coins size={24} color={colors.text.primary} />} label="Spend, last 30 days" value={keys ? money(cost) : "…"} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<Activity size={24} color={colors.text.primary} />} label="Requests, last 30 days" value={keys ? num(requests) : "…"} />
        </div>
        <OutlineButton icon={RefreshCw} onClick={() => { load(); setSelected(null); }} testId="api-keys-refresh">Refresh</OutlineButton>
      </SummaryBar>

      {error && <p role="alert" style={{ ...noteStyle, color: colors.brand.error }}>{error}</p>}

      <div style={{ ...S.card, marginTop: "30px", padding: "6px 28px" }} data-testid="api-keys-list">
        {!keys ? <p style={{ ...noteStyle, margin: "20px 0" }}>Loading…</p>
          : !all.length ? <p style={{ ...noteStyle, margin: "20px 0" }}>No keys configured.</p>
          : all.map((k, i) => {
            const active = selected?.key_id === k.key_id;
            const server = k.source === "server";
            const KeyIcon = server ? Server : Key;
            return (
              <button key={k.key_id} type="button" onClick={() => setSelected(active ? null : k)} aria-pressed={active}
                data-testid={`api-key-${k.key_id}`}
                style={{ width: "calc(100% + 28px)", boxSizing: "border-box", margin: "0 -14px", padding: "22px 14px",
                  display: "flex", alignItems: "center", gap: "18px", textAlign: "left", cursor: "pointer",
                  background: active ? `${colors.brand.light}14` : "none", border: "none", borderRadius: "10px",
                  borderTop: i === 0 || active ? "none" : `1px solid ${colors.border.subtle}` }}>
                <KeyIcon size={26} color={colors.text.primary} style={{ flexShrink: 0 }} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ ...S.rowTitle, display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                    {keyText(k)} <Pill tone={server ? "ok" : "off"}>{server ? "Server-wide" : "Workspace"}</Pill>
                  </span>
                  <span style={{ ...S.rowDesc, display: "block" }}>
                    Used by {k.workspaces.length ? k.workspaces.map((w) => w.name).join(", ") : "no workspace"}
                    {server && k.workspaces.length ? " (workspaces without their own key)" : ""}
                    {k.last_used ? ` · last used ${new Date(k.last_used).toLocaleString()}` : ""}
                  </span>
                </span>
                <span style={{ textAlign: "right", flexShrink: 0 }}>
                  <span style={{ display: "block", fontFamily: fonts.heading, fontSize: "22px", fontWeight: 600, color: colors.text.primary }}>{money(k.usage?.cost)}</span>
                  <span style={{ display: "block", fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, marginTop: "2px" }}>
                    {num(k.usage?.requests)} requests · <span style={{ color: colors.brand.light }}>{active ? "Hide activity" : "View activity"}</span>
                  </span>
                </span>
              </button>
            );
          })}
      </div>
      <p style={noteStyle}>
        The server-wide key is <code>ANTHROPIC_API_KEY</code>, labelled with <code>{labelEnv}</code> in the backend's .env; workspace keys
        come from Bot Settings. Keys are shown by label and last 4 characters only. Usage covers the last 30 days of calls made since key
        tracking was added, and costs are estimates. The retired Discord Drafts agent's own key, and MARS's own key before spec 065, aren't included.
      </p>

      {selected && (
        <div style={{ ...T.card, marginTop: "24px", ...TAB_SCALE }} data-testid="api-key-activity">
          <p style={T.sectionTitle}>Activity for {keyText(selected)}</p>
          <p style={T.sectionSub}>The latest calls made with this key in the last 30 days, across workspaces.</p>
          {rows ? <ActivityTable rows={rows} showWorkspace showUser /> : <p style={T.sectionSub}>Loading…</p>}
        </div>
      )}

      <KbApiKeysSection />

      <EmailSettings />
     </div>
    </div>
  );
}
