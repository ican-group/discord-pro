import { useEffect, useState } from "react";
import api from "@/utils/api";
import { CheckCircle, AlertCircle, RefreshCw, MinusCircle } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import { keyText, MODEL_NAMES } from "@/components/KeyActivity";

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

// Is draft mode working for this workspace. Answer this writes replies with the bot's own pipeline
// (spec 035), so there's no separate agent to check: the bot, the settings, the key and recent drafts.
export default function DraftAgentStatus({ instanceId }) {
  const [s, setS] = useState(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setError("");
    api.get("/discord/draft-agent/status").then(({ data }) => setS(data))
      .catch(() => setError("Couldn’t check draft mode."));
  }, [instanceId, reload]);

  const failedLast = s?.last_failure && (!s.last_success || s.last_failure.timestamp > s.last_success.timestamp);
  const working = s && s.enabled && s.bot_online && !failedLast;
  return (
    <div style={{ ...T.card, marginBottom: "20px" }} data-testid="draft-agent-status">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px" }}>
        <div>
          <p style={T.sectionTitle}>Draft Mode Status</p>
          <p style={T.sectionSub}>
            {!s ? "Checking…" : working ? "Working." : !s.bot_online ? "The Discord bot is offline."
              : !s.enabled ? "Draft mode is off for this workspace." : "Working, with a recent failure."}
          </p>
        </div>
        <button type="button" onClick={() => setReload((n) => n + 1)} style={T.btnGhost} data-testid="draft-agent-status-refresh">
          <RefreshCw size={11} /> Check again
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {s && <>
        <Line state={s.bot_online ? "ok" : "bad"} label={s.bot_online ? "Discord bot online" : "Discord bot offline"}
          detail={s.bot_online ? null : "Messages only reach the feed while the bot is running. Start the bot below."} />
        <Line state={s.enabled ? "ok" : "off"} label={s.enabled ? "Draft mode on for this workspace" : "Draft mode off for this workspace"}
          detail={s.enabled ? (s.hold_replies ? "Bot replies are held: members get a reply when staff post one." : "Bot replies aren’t held: the bot also answers live.")
            : "Turn on Draft Mode below."} />
        <Line state="ok" label={`Replies written like live replies${s.model ? ` · ${MODEL_NAMES[s.model] || s.model}` : ""}`}
          detail="Same greetings, persona, tone, knowledge base and lookups as the bot’s live replies (Bot Settings and this page)." />
        <Line state="ok" label={`Key: ${keyText(s.key)}`} detail="The same key as the bot’s Discord replies." />
        <Line state={s.last_success ? "ok" : "off"} label={s.last_success ? `Last reply written ${when(s.last_success.timestamp)}` : "No replies written yet"}
          detail={`${s.runs_24h} in the last 24 hours${s.failures_24h ? `, ${s.failures_24h} failed` : ""} · ${s.pending_drafts} messages waiting in New`} />
        {failedLast && <Line state="bad" label={`Last failure ${when(s.last_failure.timestamp)}`}
          detail={s.last_failure.error_type ? `Error: ${s.last_failure.error_type}. Check the Anthropic key and the backend log.` : "Check the Anthropic key and the backend log."} />}
      </>}
    </div>
  );
}
