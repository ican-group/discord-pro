import { useEffect, useState } from "react";
import api from "@/utils/api";
import { CheckCircle, AlertCircle, RefreshCw, MinusCircle } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import { keyText } from "@/components/KeyActivity";

function Line({ state, label, detail }) {
  const Icon = state === "ok" ? CheckCircle : state === "bad" ? AlertCircle : MinusCircle;
  const color = state === "ok" ? colors.brand.success : state === "bad" ? colors.brand.error : colors.text.muted;
  return (
    <div style={{ display: "flex", gap: "10px", alignItems: "flex-start", padding: "7px 0", borderTop: `1px solid ${colors.border.subtle}` }}>
      <Icon size={14} color={color} style={{ flexShrink: 0, marginTop: "2px" }} />
      <div>
        <p style={{ fontFamily: fonts.body, fontSize: "13px", color: colors.text.primary, margin: 0 }}>{label}</p>
        {detail && <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, margin: "2px 0 0", lineHeight: 1.5 }}>{detail}</p>}
      </div>
    </div>
  );
}

const when = (ts) => (ts ? new Date(ts).toLocaleString() : null);

// Is the Discord Drafts agent connected and working for this workspace.
export default function DraftAgentStatus({ instanceId }) {
  const [s, setS] = useState(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setError("");
    api.get("/discord/draft-agent/status").then(({ data }) => setS(data))
      .catch(() => setError("Couldn’t check the Discord Drafts agent."));
  }, [instanceId, reload]);

  const h = s?.health || {};
  const working = s && s.configured && h.ok && s.enabled && s.bot_online && (!s.last_failure || (s.last_success && s.last_success.timestamp > s.last_failure.timestamp));
  return (
    <div style={{ ...T.card, marginBottom: "20px" }} data-testid="draft-agent-status">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px" }}>
        <div>
          <p style={T.sectionTitle}>Discord Drafts Agent Status</p>
          <p style={T.sectionSub}>
            {!s ? "Checking…" : working ? "Connected and working." : !s.configured ? "Not set up on this server."
              : !h.ok ? "Not reachable." : !s.bot_online ? "Agent connected, but the Discord bot is offline." : !s.enabled ? "Connected, but drafting is off for this workspace." : "Connected, with a recent failure."}
          </p>
        </div>
        <button type="button" onClick={() => setReload((n) => n + 1)} style={T.btnGhost} data-testid="draft-agent-status-refresh">
          <RefreshCw size={11} /> Check again
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {s && <>
        <Line state={s.configured ? "ok" : "bad"} label={s.configured ? "Set up on this server" : "Not set up on this server"}
          detail={s.configured ? null : "BridgeBot's backend needs DISCORD_DRAFT_AGENT_URL (and its access key) to reach the agent."} />
        {s.configured && <Line state={h.ok ? "ok" : "bad"} label={h.ok ? "Agent reachable and healthy" : "Agent not reachable"}
          detail={h.ok ? [h.kb && `knowledge base: ${h.kb}`, h.gridscan && `GridScan: ${h.gridscan}`, h.default_model && `default model: ${h.default_model}`,
            ...(h.warnings || [])].filter(Boolean).join(" · ") : h.error ? `Error: ${h.error}` : null} />}
        <Line state={s.bot_online ? "ok" : "bad"} label={s.bot_online ? "Discord bot online" : "Discord bot offline"}
          detail={s.bot_online ? null : "Drafts only start from messages the running bot sees. Start the bot below."} />
        <Line state={s.enabled ? "ok" : "off"} label={s.enabled ? "Drafting on for this workspace" : "Drafting off for this workspace"}
          detail={s.enabled ? null : "Turn on Draft Agent in the Draft Agent section."} />
        <Line state={s.key?.source === "agent_own" && h.ok && h.own_key_configured === false ? "bad" : "ok"}
          label={`Key: ${keyText(s.key)}`}
          detail={s.key?.source === "agent_own" ? (h.own_key_configured === false ? "No Discord key is set and the agent has no key of its own: drafts will fail." : "No Discord key is set, so the agent uses the key in its own .env.") : "Set under Anthropic API Key for Discord."} />
        <Line state={s.last_success ? "ok" : "off"} label={s.last_success ? `Last draft ${when(s.last_success.timestamp)}` : "No drafts recorded yet"}
          detail={`${s.runs_24h} runs in the last 24 hours${s.failures_24h ? `, ${s.failures_24h} failed` : ""} · ${s.pending_drafts} drafts waiting for review`} />
        {s.last_failure?.timestamp && <Line state="bad" label={`Last failure ${when(s.last_failure.timestamp)}`}
          detail={s.last_failure.error || "The agent returned an error. Check its logs for details."} />}
      </>}
    </div>
  );
}
