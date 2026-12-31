import { useEffect, useState } from "react";
import api from "@/utils/api";
import { CheckCircle, AlertCircle, RefreshCw, MinusCircle } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import { keyText, MODEL_NAMES } from "@/components/KeyActivity";
import { Toggle } from "@/components/SettingsUI";
import { toast } from "sonner";

function Line({ state, label, detail }) {
  const Icon = state === "ok" ? CheckCircle : state === "bad" ? AlertCircle : MinusCircle;
  const color = state === "ok" ? colors.brand.success : state === "bad" ? colors.brand.error : colors.text.muted;
  return (
    <div style={{ display: "flex", gap: "10px", alignItems: "flex-start", padding: "7px 0", borderTop: `1px solid ${colors.border.subtle}` }}>
      <Icon size={14} color={color} style={{ flexShrink: 0, marginTop: "2px" }} />
      <div style={{ minWidth: 0 }}>
        <p style={{ fontFamily: fonts.body, fontSize: "13px", color: colors.text.primary, margin: 0 }}>{label}</p>
        {detail && <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, margin: "2px 0 0", lineHeight: 1.5, overflowWrap: "anywhere" }}>{detail}</p>}
      </div>
    </div>
  );
}

const when = (ts) => (ts ? new Date(ts).toLocaleString() : null);

// How Zendesk is wired to the ZD agent (Ticket Analysis Agent), and whether it's up and working.
export default function ZdAgentStatus({ instanceId }) {
  const [s, setS] = useState(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError("");
    api.get("/zendesk/agent/status").then(({ data }) => setS(data))
      .catch(() => setError("Couldn’t check the ZD agent."));
  }, [instanceId, reload]);

  const h = s?.health || {};
  const gs = h.gridscan || {};
  const failedLast = s?.last_failure && (!s.last_success || s.last_failure.timestamp > s.last_success.timestamp);
  const working = s && s.configured && h.ok && !failedLast;
  const off = s && s.enabled === false;
  // Spec 066: superadmins turn the agent on or off for this workspace; off, Zendesk uses BridgeBot's built-in analysis.
  const toggle = async () => {
    if (busy || !s?.can_change) return;
    setBusy(true);
    try {
      await api.put("/zendesk/agent", { enabled: off });
      setReload((n) => n + 1);
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Couldn’t change the ZD agent setting.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ ...T.card, marginBottom: "20px" }} data-testid="zd-agent-status">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px" }}>
        <div>
          <p style={T.sectionTitle}>ZD Agent (Ticket Analysis Agent)</p>
          <p style={T.sectionSub}>
            Writes every Zendesk ticket summary and suggested reply.{" "}
            {!s ? "Checking…" : !s.configured ? "Not set up on this server." : off ? "Turned off for this workspace: Zendesk uses BridgeBot's built-in analysis."
              : working ? "Connected and working."
              : !h.ok ? "Not reachable or not healthy." : "Connected, but its latest run failed."}
          </p>
        </div>
        <button type="button" onClick={() => setReload((n) => n + 1)} style={T.btnGhost} data-testid="zd-agent-status-refresh">
          <RefreshCw size={11} /> Check again
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {s && <>
        {s.configured && (
          <div style={{ display: "flex", gap: "12px", alignItems: "center", justifyContent: "space-between", padding: "10px 0", borderTop: `1px solid ${colors.border.subtle}` }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ fontFamily: fonts.body, fontSize: "13px", color: colors.text.primary, margin: 0 }}>
                {off ? "Off for this workspace" : "On for this workspace"}
              </p>
              <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, margin: "2px 0 0", lineHeight: 1.5 }}>
                {s.can_change ? "Saved as soon as you switch it. Off, summaries and suggested replies come from BridgeBot's built-in analysis."
                  : "Only a superadmin can turn it on or off."}
              </p>
            </div>
            {s.can_change && <Toggle on={!off} label="ZD agent for this workspace" testId="zd-agent-toggle" onChange={toggle} />}
          </div>
        )}
        <Line state={s.configured ? "ok" : "bad"} label={s.configured ? `Agent URL: ${s.url}` : "No agent URL set"}
          detail={s.configured ? "Set by TICKET_AGENT_URL in BridgeBot's backend .env."
            : "Set TICKET_AGENT_URL in BridgeBot's backend .env, then restart BridgeBot."} />
        {s.configured && <Line state={s.workspace_key?.set ? "ok" : "bad"}
          label={s.workspace_key?.set ? "Workspace key set" : "No workspace key"}
          detail={s.workspace_key?.set
            ? `BridgeBot calls the agent with this workspace's own key${s.workspace_key.key_id ? ` (bbkb_${s.workspace_key.key_id}_…, on the API Keys page)` : ""}; it works for this workspace only.`
            : "BridgeBot couldn't issue this workspace's key. Check that the knowledge base database is connected."} />}
        {s.configured && <Line state={h.ok ? "ok" : "bad"} label={h.ok ? "Agent up and healthy" : "Agent not healthy"}
          detail={h.ok ? [
            h.database_connected ? "knowledge base database connected" : "knowledge base database not connected",
            h.bm25_mode && `search: ${h.bm25_mode}${h.vector_search ? " + vectors" : ""}`,
            h.default_model && `agent default model: ${MODEL_NAMES[h.default_model] || h.default_model}`,
            ...(h.warnings || []).map((w) => (typeof w === "string" ? w : w.message)),
          ].filter(Boolean).join(" · ") : (h.error ? `Error: ${h.error}` : h.database_error ? `Database: ${h.database_error}` : null)} />}
        {s.configured && h.ok && <Line state={!gs.configured ? "off" : gs.ok ? "ok" : "bad"}
          label={!gs.configured ? "MARS not configured" : gs.ok ? "MARS reachable" : "MARS not reachable"}
          detail={gs.configured ? `${gs.url || ""}${gs.error ? ` · ${gs.error}` : ""} · on-chain checks of customers' Cardano addresses` : "Set GRIDSCAN_AGENT_URL in the ZD agent's .env for on-chain checks."} />}
        <Line state={s.zendesk_subdomain ? "ok" : "bad"}
          label={s.zendesk_subdomain ? `Zendesk: ${s.zendesk_subdomain}.zendesk.com` : "Zendesk not connected"}
          detail={s.zendesk_subdomain ? "BridgeBot reads the ticket thread and sends it to the agent." : "Connect Zendesk on Connection & setup."} />
        <Line state="ok" label={`Key: ${keyText(s.key)}`}
          detail={`Model: ${MODEL_NAMES[s.model] || s.model} (Bot Settings). BridgeBot sends the key and model with every ticket${s.key?.source === "zendesk" ? "" : "; set a Zendesk key on Connection & setup to bill Zendesk separately"}.`} />
        <Line state={s.last_success ? "ok" : "off"} label={s.last_success ? `Last analysis ${when(s.last_success.timestamp)}${s.last_success.ref ? `, ticket #${s.last_success.ref}` : ""}` : "No analyses recorded yet"}
          detail={`${s.runs_24h} runs in the last 24 hours${s.failures_24h ? `, ${s.failures_24h} failed` : ""}`} />
        {s.last_failure?.timestamp && <Line state={failedLast ? "bad" : "off"}
          label={`Last failure ${when(s.last_failure.timestamp)}${s.last_failure.ref ? `, ticket #${s.last_failure.ref}` : ""}`}
          detail={s.last_failure.error || "The agent returned an error. Check its logs for details."} />}
      </>}
    </div>
  );
}
