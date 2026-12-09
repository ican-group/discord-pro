import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import api from "@/utils/api";
import { toast } from "sonner";
import { Save } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";

const outcomes = {
  connected: "Zendesk authorized successfully.",
  cancelled: "Zendesk authorization was cancelled.",
  expired: "This authorization request expired. Select Connect to Zendesk to try again.",
  failed: "Zendesk couldn’t complete the connection. Check the OAuth client settings and try again.",
};

function ZendeskConnection({ instanceId }) {
  const [params] = useSearchParams();
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [subdomain, setSubdomain] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api.get("/zendesk", {
      headers: { "X-Instance-ID": instanceId }, signal: controller.signal,
    }).then(({ data }) => {
      setStatus(data);
      setSubdomain(data.subdomain || "");
    }).catch(() => {
      if (!controller.signal.aborted) setError("Couldn’t load the Zendesk connection.");
    });
    return () => controller.abort();
  }, [instanceId]);

  async function connect(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/zendesk/oauth/start", {
        subdomain, client_id: clientId, client_secret: clientSecret,
      }, { headers: { "X-Instance-ID": instanceId } });
      window.location.assign(data.authorization_url);
    } catch (requestError) {
      const detail = requestError.response?.data?.detail;
      setError(typeof detail === "string" ? detail : "Couldn’t start Zendesk authorization.");
      setBusy(false);
    }
  }

  return (
    <div style={{ ...T.card, maxWidth: 640 }}>
      <h2 style={{ ...T.sectionTitle, margin: 0 }}>Zendesk connection</h2>
      <p style={T.sectionSub}>{!status ? "Loading…" : status.expired ? "Token expired"
        : status.connected ? `Connected to ${status.subdomain}.zendesk.com` : "Not connected"}</p>
      {status?.expired && <p style={T.sectionSub}>The access token expired. Reconnect to authorize again.</p>}
      {outcomes[params.get("oauth")] && <p role="status">{outcomes[params.get("oauth")]}</p>}
      {error && <p role="alert">{error}</p>}
      {status && <div>
        <p style={T.sectionSub}>Add this redirect URL to your Zendesk OAuth client.</p>
        <code style={{ overflowWrap: "anywhere" }}>{status.redirect_uri}</code>
        <form onSubmit={connect} style={{ display: "grid", gap: 12, marginTop: 20 }}>
          <label style={T.label}>Zendesk subdomain
            <input style={T.input} value={subdomain} onChange={(e) => setSubdomain(e.target.value)}
              placeholder="midnight-gd" autoComplete="off" required />
          </label>
          <label style={T.label}>OAuth client identifier
            <input style={T.input} value={clientId} onChange={(e) => setClientId(e.target.value)}
              autoComplete="off" required />
          </label>
          <label style={T.label}>OAuth client secret
            <input style={T.input} type="password" value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)} autoComplete="off" required />
          </label>
          <button type="submit" style={T.btnPrimary} disabled={busy}>
            {busy ? "Opening Zendesk…" : status.connected ? "Reconnect Zendesk" : "Connect to Zendesk"}
          </button>
        </form>
      </div>}
    </div>
  );
}

const ENGINES = [
  { value: "builtin", label: "Built-in", sub: "BridgeBot" },
  { value: "external", label: "External agent", sub: "Ticket Analysis Agent" },
];

// Zendesk Ticket Analysis and Summary Instructions: bot settings used only for Zendesk tickets.
// Saved on their own, so Bot Settings and this page don't overwrite each other.
function ZendeskAnalysisSettings({ instanceId }) {
  const [summaryInstructions, setSummaryInstructions] = useState("");
  const [persona, setPersona] = useState("");
  const [customInstructions, setCustomInstructions] = useState("");
  const [engine, setEngine] = useState("builtin");
  const [agentAvailable, setAgentAvailable] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLoaded(false);
    api.get("/admin/bot-config").then(({ data }) => {
      setSummaryInstructions(data?.zendesk_summary_instructions || "");
      // Until saved here, Zendesk uses the chat bot's persona and instructions (Discord Settings).
      setPersona(data?.zendesk_persona ?? data?.persona ?? "");
      setCustomInstructions(data?.zendesk_custom_instructions ?? data?.custom_instructions ?? "");
      setEngine(data?.zendesk_ticket_engine === "external" ? "external" : "builtin");
      setAgentAvailable(Boolean(data?.ticket_agent_available));
      setLoaded(true);
    }).catch(() => toast.error("Couldn’t load the Zendesk ticket settings"));
  }, [instanceId]);

  async function save() {
    setSaving(true);
    try {
      const payload = { zendesk_summary_instructions: summaryInstructions, zendesk_persona: persona,
        zendesk_custom_instructions: customInstructions };
      // Spec 027: only send the choice when this server offers the agent.
      if (agentAvailable) payload.zendesk_ticket_engine = engine;
      await api.put("/admin/bot-config", payload);
      toast.success("Zendesk settings saved");
    } catch (requestError) {
      const detail = requestError.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : "Failed to save Zendesk settings");
    } finally { setSaving(false); }
  }

  if (!loaded) return null;
  return (
    <>
      {agentAvailable && (
      <div style={{ ...T.card, maxWidth: 640, marginTop: 20 }}>
        <p style={T.sectionTitle}>Zendesk Ticket Analysis</p>
        <p style={T.sectionSub}>What writes the ticket summaries and suggested solutions on the Zendesk Drafts page.</p>
        <div role="group" aria-label="Zendesk ticket analysis" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
          {ENGINES.map(({ value, label, sub }) => {
            const active = engine === value;
            return (
              <button key={value} type="button" aria-pressed={active} data-testid={`zendesk-engine-${value}`}
                onClick={() => setEngine(value)}
                style={{
                  padding: "10px 8px", borderRadius: "8px", border: `1px solid ${active ? colors.brand.light : colors.border.default}`,
                  backgroundColor: active ? "rgba(59,130,246,0.1)" : colors.bg.panel,
                  cursor: "pointer", textAlign: "center", transition: "all 0.2s",
                }}>
                <p style={{ fontFamily: fonts.body, fontSize: "12px", fontWeight: "600", color: active ? colors.brand.light : colors.text.primary, margin: 0 }}>{label}</p>
                <p style={{ fontFamily: fonts.mono, fontSize: "9px", color: colors.text.muted, margin: "2px 0 0", textTransform: "uppercase", letterSpacing: "0.08em" }}>{sub}</p>
              </button>
            );
          })}
        </div>
        <p style={T.hint}>The external agent reads the whole ticket thread once and writes both the summary and the suggested solution from it. It returns "Needs agent review" instead of follow-up questions when the Knowledge Base doesn't support a fix. It doesn't fill in the solution to save on solved tickets. It uses this bot's model, API key, persona and instructions.</p>
      </div>
      )}

      <div style={{ ...T.card, maxWidth: 640, marginTop: 20 }}>
        <p style={T.sectionTitle}>Zendesk Persona</p>
        <p style={T.sectionSub}>Who the bot is when it writes Zendesk summaries and suggested replies.</p>
        <textarea style={{ ...T.textarea, minHeight: "110px" }} value={persona}
          onChange={(e) => setPersona(e.target.value)}
          placeholder="You are a support specialist for [Company] who writes internal notes for support agents..."
          data-testid="zendesk-persona-input" onFocus={onFocus} onBlur={onBlur} />
        <p style={T.hint}>Domain knowledge, terminology and the voice of anything written for the customer. Starts as the Discord persona until you save it here.</p>
      </div>

      <div style={{ ...T.card, maxWidth: 640, marginTop: 20 }}>
        <p style={T.sectionTitle}>Zendesk Custom Instructions</p>
        <p style={T.sectionSub}>Guardrails and rules for Zendesk suggested replies.</p>
        <textarea style={{ ...T.textarea, minHeight: "100px" }} value={customInstructions}
          onChange={(e) => setCustomInstructions(e.target.value)}
          placeholder="Never promise a date for redemption fixes. Always ask for the full destination address..."
          data-testid="zendesk-custom-instructions-input" onFocus={onFocus} onBlur={onBlur} />
        <p style={T.hint}>Apply to suggested replies and solutions, not to ticket summaries (those follow the Summary Instructions below). Starts as the Discord custom instructions until you save them here.</p>
      </div>

      <div style={{ ...T.card, maxWidth: 640, marginTop: 20 }}>
        <p style={T.sectionTitle}>Zendesk Summary Instructions</p>
        <p style={T.sectionSub}>Format and rules for AI ticket summaries on the Zendesk Drafts page.</p>
        <textarea style={{ ...T.textarea, minHeight: "100px" }} value={summaryInstructions}
          onChange={(e) => setSummaryInstructions(e.target.value)}
          placeholder="Use the sections Overview, Action Taken and Last Update from Customer. Aim for one to three sentences per section..."
          data-testid="bot-zendesk-summary-instructions-input" onFocus={onFocus} onBlur={onBlur} />
        <p style={T.hint}>Used only for Zendesk ticket summaries, and never sent to chat replies. Takes precedence over the built-in summary brief on length, structure and content. Leave blank to use the built-in brief.</p>
      </div>

      <button onClick={save} disabled={saving} data-testid="save-zendesk-settings-btn"
        style={{ ...T.btnPrimary, opacity: saving ? 0.6 : 1, marginTop: 20 }}>
        <Save size={13} /> {saving ? "Saving..." : "Save Zendesk Settings"}
      </button>
    </>
  );
}

export default function ZendeskSettings() {
  const { selectedInstance } = useAuth();
  return (
    <div>
      <h1 style={T.h1}>Zendesk Settings</h1>
      {selectedInstance && <ZendeskConnection key={selectedInstance.id} instanceId={selectedInstance.id} />}
      {selectedInstance && <ZendeskAnalysisSettings key={`analysis-${selectedInstance.id}`} instanceId={selectedInstance.id} />}
    </div>
  );
}
