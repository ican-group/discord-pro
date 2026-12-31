import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import api from "@/utils/api";
import { toast } from "sonner";
import { Activity, Bot, FileText, Headphones, ListChecks, Plug, PenLine, Signature, UserRound } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";
import ZdAgentStatus from "@/components/ZdAgentStatus";
import IntegrationKeySettings from "@/components/IntegrationKeySettings";
import KeyActivity from "@/components/KeyActivity";
import { TAB_SCALE, PAGE_COLUMN, S, Row, Pill, PageHeader, TabBar, SummaryItem, SummaryDivider, SummaryBar, OutlineButton,
  textareaStyle, noteStyle } from "@/components/SettingsUI";

const outcomes = {
  connected: "Zendesk authorized successfully.",
  cancelled: "Zendesk authorization was cancelled.",
  expired: "This authorization request expired. Select Connect to Zendesk to try again.",
  failed: "Zendesk couldn’t complete the connection. Check the OAuth client settings and try again.",
};

const TABS = [
  { id: "writing", label: "Ticket writing", icon: PenLine },
  { id: "agent", label: "ZD agent", icon: Bot },
  { id: "connection", label: "Connection & setup", icon: Plug },
  { id: "usage", label: "Usage & activity", icon: Activity },
];

function ZendeskConnection({ status, instanceId }) {
  const [params] = useSearchParams();
  const [error, setError] = useState("");
  const [subdomain, setSubdomain] = useState(status?.subdomain || "");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);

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
    <div style={{ ...T.card, marginBottom: "20px" }} data-testid="zendesk-connection">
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

// Zendesk Settings: the ZD agent writes every ticket summary and suggested reply (spec 032). The persona,
// instructions and Summary Instructions here are used only for Zendesk, and saved on their own so Bot
// Settings and this page don't overwrite each other.
export default function ZendeskSettings() {
  const { selectedInstance } = useAuth();
  // Spec 053: everyone sees Usage & activity; a regular user sees only the calls they started.
  const tabs = TABS;
  const id = selectedInstance?.id;
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTabState] = useState(() => (tabs.some(t => t.id === searchParams.get("tab")) ? searchParams.get("tab")
    : searchParams.get("oauth") ? "connection" : "writing"));
  const setTab = (t) => { setTabState(t); setSearchParams(t === "writing" ? {} : { tab: t }, { replace: true }); };
  const [connection, setConnection] = useState(null);
  const [agent, setAgent] = useState(null);
  const [summaryInstructions, setSummaryInstructions] = useState("");
  const [persona, setPersona] = useState("");
  const [customInstructions, setCustomInstructions] = useState("");
  const [replySignoff, setReplySignoff] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return undefined;
    const controller = new AbortController();
    api.get("/zendesk", { headers: { "X-Instance-ID": id }, signal: controller.signal })
      .then(({ data }) => setConnection(data))
      .catch(() => { if (!controller.signal.aborted) setConnection({ error: true }); });
    api.get("/zendesk/agent/status").then(({ data }) => setAgent(data)).catch(() => setAgent(null));
    setLoaded(false);
    api.get("/admin/bot-config").then(({ data }) => {
      setSummaryInstructions(data?.zendesk_summary_instructions || "");
      // Until saved here, Zendesk uses the chat bot's persona and instructions (Discord Settings).
      setPersona(data?.zendesk_persona ?? data?.persona ?? "");
      setCustomInstructions(data?.zendesk_custom_instructions ?? data?.custom_instructions ?? "");
      setReplySignoff(data?.zendesk_reply_signoff || "");
      setLoaded(true);
    }).catch(() => toast.error("Couldn’t load the Zendesk ticket settings"));
    return () => controller.abort();
  }, [id]);

  async function save() {
    setSaving(true);
    try {
      await api.put("/admin/bot-config", { zendesk_summary_instructions: summaryInstructions, zendesk_persona: persona,
        zendesk_custom_instructions: customInstructions, zendesk_reply_signoff: replySignoff });
      toast.success("Zendesk settings saved");
    } catch (requestError) {
      const detail = requestError.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : "Failed to save Zendesk settings");
    } finally { setSaving(false); }
  }

  const h = agent?.health || {};
  const agentFailedLast = agent?.last_failure && (!agent.last_success || agent.last_failure.timestamp > agent.last_success.timestamp);
  const agentPill = !agent ? <Pill tone="off" testId="zd-agent-pill">Checking…</Pill>
    : !agent.configured ? <Pill tone="bad" testId="zd-agent-pill">Not set up</Pill>
    : agent.enabled === false ? <Pill tone="off" testId="zd-agent-pill">Off</Pill>
    : !h.ok ? <Pill tone="bad" testId="zd-agent-pill">Not healthy</Pill>
    : agentFailedLast ? <Pill tone="warn" testId="zd-agent-pill">Recent failure</Pill>
    : <Pill tone="ok" testId="zd-agent-pill">Healthy</Pill>;
  const connectionPill = !connection ? null : connection.connected && !connection.expired ? <Pill tone="ok" testId="zendesk-connection-pill">Connected</Pill>
    : connection.expired ? <Pill tone="warn" testId="zendesk-connection-pill">Token expired</Pill>
    : <Pill tone="off" testId="zendesk-connection-pill">Not connected</Pill>;

  if (!id) return <div style={T.page}><p style={T.sectionSub}>Select a workspace first.</p></div>;

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<Headphones size={40} color={colors.brand.lighter} />} title="Zendesk Settings"
        subtitle="Connect Zendesk and set how the ZD agent writes ticket summaries and replies."
        onSave={save} saving={saving} saveTestId="save-zendesk-settings-btn" />

      <SummaryBar testId="zendesk-summary">
        <SummaryItem icon={<Headphones size={24} color={colors.brand.lighter} />} label="Zendesk account"
          value={connection?.subdomain ? `${connection.subdomain}.zendesk.com` : "Not connected"} extra={connectionPill} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<Bot size={24} color={colors.text.primary} />} label="ZD agent" value={agentPill} />
        </div>
        <OutlineButton icon={Plug} onClick={() => setTab("connection")} testId="manage-zendesk-connection-btn">Manage connection</OutlineButton>
      </SummaryBar>

      <TabBar label="Zendesk Settings" tabs={tabs} value={tab} onChange={setTab} testPrefix="zendesk-tab" />

      {tab === "writing" && (
        <div style={{ marginTop: "30px" }}>
          {!loaded ? <p style={T.sectionSub}>Loading…</p> : (
            <div style={{ ...S.card, padding: "6px 28px" }}>
              <Row first icon={UserRound} title="Zendesk persona" desc="Who the bot is when it writes Zendesk summaries and suggested replies." testId="zendesk-persona">
                <textarea style={textareaStyle} value={persona} onChange={(e) => setPersona(e.target.value)}
                  placeholder="You are a support specialist for [Company] who writes internal notes for support agents..."
                  data-testid="zendesk-persona-input" onFocus={onFocus} onBlur={onBlur} />
                <p style={noteStyle}>Domain knowledge, terminology and the voice of anything written for the customer. Starts as the Discord persona until you save it here.</p>
              </Row>
              <Row icon={ListChecks} title="Custom instructions" desc="Guardrails and rules for Zendesk suggested replies." testId="zendesk-instructions">
                <textarea style={textareaStyle} value={customInstructions} onChange={(e) => setCustomInstructions(e.target.value)}
                  placeholder="Never promise a date for redemption fixes. Always ask for the full destination address..."
                  data-testid="zendesk-custom-instructions-input" onFocus={onFocus} onBlur={onBlur} />
                <p style={noteStyle}>Apply to suggested replies and solutions, not to ticket summaries (those follow the Summary Instructions). Starts as the Discord custom instructions until you save them here.</p>
                <p style={noteStyle}>Third parties: summaries, solutions and suggested replies may name any third-party company, API, explorer, wallet or tool except those listed here, for example <code>Do not mention: CompanyA, CompanyB</code>. With no list, everything is allowed.</p>
              </Row>
              <Row icon={Signature} title="Reply sign-off" desc="The team name under “Best Regards,” in suggested replies to customers." testId="zendesk-reply-signoff">
                <input style={T.input} value={replySignoff} maxLength={200} onChange={(e) => setReplySignoff(e.target.value)}
                  placeholder="NIGHT Support (Redeem)" data-testid="zendesk-reply-signoff-input" onFocus={onFocus} onBlur={onBlur} />
                <p style={noteStyle}>Added on its own line after “Best Regards,”. Leave blank to end with “Best Regards,” only.</p>
              </Row>
              <Row icon={FileText} title="Summary instructions" desc="Format and rules for AI ticket summaries on the Zendesk Drafts page." testId="zendesk-summary-instructions">
                <textarea style={textareaStyle} value={summaryInstructions} onChange={(e) => setSummaryInstructions(e.target.value)}
                  placeholder="Use the sections Overview, Action Taken and Last Update from Customer. Aim for one to three sentences per section..."
                  data-testid="bot-zendesk-summary-instructions-input" onFocus={onFocus} onBlur={onBlur} />
                <p style={noteStyle}>Used only for Zendesk ticket summaries, and never sent to chat replies. Takes precedence over the built-in summary brief on length, structure and content. Leave blank to use the built-in brief.</p>
              </Row>
            </div>
          )}
        </div>
      )}

      {tab === "agent" && (
        <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="zendesk-agent-tab">
          <ZdAgentStatus key={`agent-${id}`} instanceId={id} />
        </div>
      )}

      {tab === "connection" && (
        <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="zendesk-connection-tab">
          {connection && !connection.error ? <ZendeskConnection key={id} status={connection} instanceId={id} />
            : <p role="alert" style={{ fontFamily: fonts.body, color: colors.text.secondary }}>{connection?.error ? "Couldn’t load the Zendesk connection." : "Loading…"}</p>}
          <IntegrationKeySettings key={`key-${id}`} instanceId={id} integration="zendesk" showActivity={false} />
        </div>
      )}

      {tab === "usage" && (
        <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="zendesk-usage-tab">
          <KeyActivity key={`activity-${id}`} instanceId={id} scope="zendesk" />
        </div>
      )}
     </div>
    </div>
  );
}
