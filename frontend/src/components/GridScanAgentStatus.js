import { useEffect, useState } from "react";
import api from "@/utils/api";
import { toast } from "sonner";
import { CheckCircle, AlertCircle, RefreshCw, MinusCircle, Activity } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import { keyText } from "@/components/KeyActivity";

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

// How the bot's live lookups are wired to the GridScan Agent, and whether it's up and working.
export default function GridScanAgentStatus({ instanceId, agentId, reloadKey = 0 }) {
  const [s, setS] = useState(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [probe, setProbe] = useState(null);
  const [probing, setProbing] = useState(false);

  useEffect(() => {
    setError("");
    api.get("/api-integrations/agent/status").then(({ data }) => setS(data))
      .catch(() => setError("Couldn’t check the GridScan agent."));
  }, [instanceId, reload, reloadKey]);

  async function fullCheck() {
    setProbing(true);
    try { setProbe((await api.post(`/api-integrations/${agentId}/connection-test`)).data); }
    catch (e) { toast.error(e.response?.data?.detail || "The check failed"); }
    finally { setProbing(false); }
  }

  const h = s?.health || {};
  const failedLast = s?.last_failure && (!s.last_success || s.last_failure.timestamp > s.last_success.timestamp);
  const working = s && s.configured && h.ok && s.bot_access && s.connected && !failedLast;
  return (
    <div style={{ ...T.card, marginBottom: "20px" }} data-testid="gridscan-agent-status">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px" }}>
        <div>
          <p style={T.sectionTitle}>GridScan Agent</p>
          <p style={T.sectionSub}>
            Answers the bot's live Cardano questions by choosing and chaining the GridScan API's endpoints.{" "}
            {!s ? "Checking…" : working ? "Connected and working." : !s.configured ? "Not set up on this server."
              : !h.ok ? "Not reachable." : !s.bot_access ? "Reachable, but the bot's live lookups are off." : "Connected, but its latest lookup failed."}
          </p>
        </div>
        <button type="button" onClick={() => setReload((n) => n + 1)} style={T.btnGhost} data-testid="gridscan-agent-status-refresh">
          <RefreshCw size={11} /> Check again
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {s && <>
        <Line state={s.configured ? "ok" : "bad"} label={s.configured ? `Agent URL: ${s.url}` : "No agent URL set"}
          detail={s.configured ? `Set by GRIDSCAN_AGENT_URL in BridgeBot's backend .env. Access token ${s.token_configured ? "set" : "not set"} (GRIDSCAN_AGENT_TOKEN).`
            : "Set GRIDSCAN_AGENT_URL (and GRIDSCAN_AGENT_TOKEN) in BridgeBot's backend .env, then restart BridgeBot."} />
        {s.configured && <Line state={h.ok ? "ok" : "bad"} label={h.ok ? "Agent up and healthy" : "Agent not healthy"}
          detail={h.ok ? (h.tools_loaded ? `${h.tools_loaded} GridScan API endpoints loaded` : "It loads the API endpoints on its first question") + (h.duration_ms != null ? ` · answered in ${h.duration_ms} ms` : "")
            : h.message || null} />}
        <Line state={s.bot_access ? "ok" : "off"} label={s.bot_access ? "Bot live lookups on" : "Bot live lookups off"}
          detail={s.bot_access ? "Discord, web chat and the External API can ask the agent." : "Turn on Bot access to let the bot use the agent."} />
        <Line state="ok" label={`Key: ${keyText(s.key)}`}
          detail={s.key?.source === "gridscan" ? "Sent to the agent with every lookup." : "No API Integrations key is set, so the agent uses the key in its own .env."} />
        <Line state={s.last_success ? "ok" : "off"} label={s.last_success ? `Last lookup ${when(s.last_success.timestamp)}${s.last_success.ref ? ` (${s.last_success.ref})` : ""}` : "No lookups recorded yet"}
          detail={`${s.runs_24h} lookups in the last 24 hours${s.failures_24h ? `, ${s.failures_24h} failed` : ""}`} />
        {s.last_failure?.timestamp && <Line state={failedLast ? "bad" : "off"} label={`Last failure ${when(s.last_failure.timestamp)}`}
          detail={s.last_failure.error || "The agent returned an error. Check its logs for details."} />}
        {agentId && (
          <div style={{ marginTop: "12px" }}>
            <button type="button" onClick={fullCheck} disabled={probing} style={{ ...T.btnSecondary, display: "inline-flex", alignItems: "center", gap: "6px" }} data-testid="gridscan-agent-full-check">
              <Activity size={13} /> {probing ? "Checking…" : "Test the connection"}
            </button>
            {probe && (
              <p style={{ ...T.hint, marginTop: "8px" }}>
                {probe.reachability?.message}{" "}
                {(probe.probes || []).map((p) => `${p.label}: ${p.message} (${p.duration_ms} ms)`).join(" · ")}
              </p>
            )}
          </div>
        )}
      </>}
    </div>
  );
}
