import { useState, useEffect } from "react";
import api from "@/utils/api";
import { toast } from "sonner";
import {
  Settings, Eye, EyeOff, Trash2, ExternalLink, Copy, Clock, AlertTriangle, BookOpen, Server, SlidersHorizontal,
  Hash, KeyRound, Link2, Bot, RotateCcw,
} from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";
import { PAGE_COLUMN, S, Row, Pill, PageHeader, TabBar, SummaryItem, SummaryDivider, SummaryBar, OutlineButton, noteStyle } from "@/components/SettingsUI";

const TABS = [
  { id: "credentials", label: "Credentials", icon: KeyRound },
  { id: "guide", label: "Setup guide", icon: BookOpen },
  { id: "reset", label: "Reset", icon: RotateCcw },
];

const CREDENTIALS = [
  { field: "client_id", label: "Client ID", icon: Hash, testId: "setup-client-id",
    hint: "Developer Portal → your app → General Information.", placeholder: "Your Discord application's Client ID" },
  { field: "client_secret", label: "Client secret", icon: KeyRound, testId: "setup-client-secret", secret: true,
    hint: "Developer Portal → your app → OAuth2 → Reset Secret.", placeholder: "Paste a new client secret" },
  { field: "redirect_uri", label: "Redirect URI", icon: Link2, testId: "setup-redirect-uri",
    hint: "Must match Developer Portal → OAuth2 → Redirects exactly." },
  { field: "bot_token", label: "Bot token", icon: Bot, testId: "setup-bot-token", secret: true,
    hint: "Developer Portal → your app → Bot → Reset Token.", placeholder: "Paste a new bot token" },
];

// Numbered circles used as the row icons in the setup guide.
const STEP_ICONS = [1, 2, 3, 4, 5, 6, 7].map((n) => function StepIcon({ style }) {
  return (
    <span style={{ ...style, width: "26px", height: "26px", borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center",
      border: `1.5px solid ${colors.brand.light}`, color: colors.brand.light, fontFamily: fonts.mono, fontSize: "13px", fontWeight: 600 }}>{n}</span>
  );
});

const stepText = { fontFamily: fonts.body, fontSize: "15px", color: colors.text.secondary, lineHeight: 1.6, margin: 0 };

function CredentialField({ label, value, onChange, placeholder, isSecret, testId }) {
  const [show, setShow] = useState(false);
  return (
    <div style={{ position: "relative" }}>
      <input type={isSecret && !show ? "password" : "text"} value={value} onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder} data-testid={testId} aria-label={label} autoComplete="off"
        style={{ ...T.input, fontSize: "15px", padding: "12px 16px", paddingRight: isSecret ? "44px" : "16px" }} onFocus={onFocus} onBlur={onBlur} />
      {isSecret && (
        <button onClick={() => setShow(!show)} type="button" aria-label={show ? "Hide" : "Show"}
          style={{ position: "absolute", right: "12px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none",
            cursor: "pointer", color: colors.text.muted, padding: "4px" }}>
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      )}
    </div>
  );
}

export default function DiscordAppSetup() {
  const [existing, setExisting] = useState(null);
  const [creds, setCreds] = useState({ client_id: "", client_secret: "", redirect_uri: "", bot_token: "" });
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [connections, setConnections] = useState([]);
  const [loadingConnections, setLoadingConnections] = useState(false);
  const [clearConnections, setClearConnections] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [tab, setTab] = useState("credentials");

  const suggestedRedirect = `${window.location.origin}/api/discord/callback`;

  const loadConfig = async () => {
    try {
      const r = await api.get(`/discord/app-config`);
      setExisting(r.data);
    } catch (e) {
      // ignore — page still renders the setup guide
    }
  };

  useEffect(() => {
    loadConfig();
  }, []);

  const handleSave = async () => {
    const payload = {};
    if (creds.client_id.trim()) payload.client_id = creds.client_id.trim();
    if (creds.client_secret.trim()) payload.client_secret = creds.client_secret.trim();
    if (creds.redirect_uri.trim()) payload.redirect_uri = creds.redirect_uri.trim();
    if (creds.bot_token.trim()) payload.bot_token = creds.bot_token.trim();
    if (Object.keys(payload).length === 0) {
      toast.error("No changes to save");
      return;
    }
    setSaving(true);
    try {
      await api.put(`/discord/app-config`, payload);
      toast.success("Discord credentials saved. Bot will restart with new values.");
      setCreds({ client_id: "", client_secret: "", redirect_uri: "", bot_token: "" });
      await loadConfig();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const openConfirm = async () => {
    setShowConfirm(true);
    setLoadingConnections(true);
    setClearConnections(false);
    try {
      const r = await api.get(`/discord/app-config/connections`);
      setConnections(r.data.connections || []);
    } catch (e) {
      setConnections([]);
    } finally {
      setLoadingConnections(false);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      const r = await api.delete(`/discord/app-config`, { params: { clear_connections: clearConnections } });
      toast.success(
        clearConnections
          ? `App credentials cleared. ${r.data.connections_cleared || 0} instance mapping(s) reset.`
          : "App credentials cleared. Instance mappings preserved."
      );
      setShowConfirm(false);
      await loadConfig();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to clear");
    } finally {
      setClearing(false);
    }
  };

  const copyRedirect = () => {
    navigator.clipboard.writeText(suggestedRedirect);
    toast.success("Redirect URI copied to clipboard");
  };

  const allConfigured =
    existing?.has_client_id && existing?.has_client_secret && existing?.has_redirect_uri && existing?.has_bot_token;

  const updatedDisplay = existing?.updated_at
    ? new Date(existing.updated_at).toLocaleString()
    : "Never";

  const missing = ["has_client_id", "has_client_secret", "has_redirect_uri", "has_bot_token"].filter((f) => !existing?.[f]).length;
  const canClear = existing?.has_client_id || existing?.has_bot_token;

  return (
    <div style={{ ...T.page, padding: "32px 40px" }} data-testid="discord-app-setup-page">
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<SlidersHorizontal size={40} color={colors.brand.lighter} />} title="Discord App Setup"
        subtitle="The one Discord application that powers every bot instance on this platform."
        onSave={handleSave} saving={saving} saveTestId="setup-save-btn" />

      <SummaryBar testId="discord-app-summary">
        <SummaryItem icon={<Settings size={24} color={colors.brand.lighter} />} label="Discord app"
          value={!existing ? <Pill tone="off">Checking…</Pill> : allConfigured ? <Pill tone="ok">All credentials set</Pill>
            : <Pill tone="bad">{missing} of 4 missing</Pill>} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<Clock size={24} color={colors.text.primary} />} label="Last updated" value={updatedDisplay} />
        </div>
        <OutlineButton icon={ExternalLink} onClick={() => window.open("https://discord.com/developers/applications", "_blank", "noopener")}
          testId="open-dev-portal-link">Developer Portal</OutlineButton>
      </SummaryBar>

      <TabBar label="Discord App Setup" tabs={TABS} value={tab} onChange={setTab} testPrefix="app-setup-tab" />

      {tab === "credentials" && (
        <div style={{ marginTop: "30px" }}>
          <div style={{ ...S.card, padding: "6px 28px" }} data-testid="setup-credentials">
            {CREDENTIALS.map((c, i) => (
              <Row key={c.field} first={i === 0} icon={c.icon} title={c.label} desc={c.hint} testId={`setup-row-${c.field}`}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", marginBottom: "10px" }}>
                  {existing?.[`has_${c.field}`] ? <Pill tone="ok">Set</Pill> : <Pill tone="bad">Not set</Pill>}
                  {existing?.[`has_${c.field}`] && existing?.[c.field] && (
                    <code style={{ fontFamily: fonts.mono, fontSize: "13px", color: colors.text.secondary, overflowWrap: "anywhere" }}>{existing[c.field]}</code>
                  )}
                </div>
                <CredentialField value={creds[c.field]} onChange={(v) => setCreds((p) => ({ ...p, [c.field]: v }))}
                  placeholder={c.field === "redirect_uri" ? (existing?.redirect_uri || suggestedRedirect) : c.placeholder}
                  isSecret={c.secret} testId={c.testId} label={c.label} />
              </Row>
            ))}
          </div>
          <p style={noteStyle}>Paste values from the Discord Developer Portal, then select Save changes. Leave a field blank to keep its current value. The bot restarts with the new values.</p>
        </div>
      )}

      {tab === "guide" && (
        <div style={{ marginTop: "30px" }}>
          <div style={{ ...S.card, padding: "6px 28px" }} data-testid="setup-guide">
            <Row first icon={STEP_ICONS[0]} title="Create the application" desc="One-time setup for the global Discord app.">
              <p style={stepText}>On the Developer Portal, select <b>New Application</b>, name it (for example "BridgeBot") and accept the terms.</p>
            </Row>
            <Row icon={STEP_ICONS[1]} title="Set app branding" desc="What people see on the invite screen.">
              <p style={stepText}>Under <b>General Information</b>, upload an icon and add a short description.</p>
            </Row>
            <Row icon={STEP_ICONS[2]} title="Create the bot user" desc="Bot tab.">
              <p style={stepText}>Select <b>Reset Token</b> and copy it. Turn on all three Privileged Gateway Intents: <b>Presence</b>,
                <b> Server Members</b> and <b>Message Content</b>, then save.</p>
            </Row>
            <Row icon={STEP_ICONS[3]} title="Copy the OAuth2 credentials" desc="OAuth2 tab.">
              <p style={stepText}>Copy the <b>Client ID</b>, then select <b>Reset Secret</b> and copy the secret.</p>
            </Row>
            <Row icon={STEP_ICONS[4]} title="Add the redirect URI" desc="OAuth2 → Redirects → Add Redirect.">
              <div style={{ display: "flex", alignItems: "center", gap: "10px", padding: "10px 14px", backgroundColor: colors.bg.base,
                border: `1px solid ${colors.border.subtle}`, borderRadius: "10px" }}>
                <code style={{ flex: 1, fontFamily: fonts.mono, fontSize: "14px", color: colors.text.primary, wordBreak: "break-all" }}>{suggestedRedirect}</code>
                <button onClick={copyRedirect} data-testid="copy-redirect-btn" type="button" style={T.btnGhost}><Copy size={12} /> Copy</button>
              </div>
              <p style={{ ...noteStyle, margin: "8px 0 0" }}>It must match exactly, including <code>https://</code> and with no trailing slash.</p>
            </Row>
            <Row icon={STEP_ICONS[5]} title="Paste the credentials here" desc="Credentials tab.">
              <p style={stepText}>Paste the four values on the <b>Credentials</b> tab and select <b>Save changes</b>.{" "}
                <button type="button" onClick={() => setTab("credentials")} style={{ ...T.btnGhost, display: "inline-flex", marginLeft: "6px" }}>Open Credentials</button></p>
            </Row>
            <Row icon={STEP_ICONS[6]} title="Invite the bot" desc="Per workspace.">
              <p style={stepText}>Switch to the workspace in the sidebar, open <b>Discord Settings → Connection &amp; setup</b> and select <b>Invite Bot to Server</b>.</p>
            </Row>
          </div>

          <div style={{ ...S.card, padding: "6px 28px", marginTop: "20px" }} data-testid="setup-mapping">
            <Row first icon={Server} title="How the mapping works" desc="One app, one bot, many workspaces.">
              <ul style={{ ...stepText, paddingLeft: "20px", lineHeight: 1.8 }}>
                <li><b>One Discord app</b> gives a single bot identity (name, avatar, token).</li>
                <li>The backend keeps <b>one connection</b> to Discord with that bot token.</li>
                <li>Each <b>bot instance</b> is mapped to <b>one Discord server</b> by its <code>guild_id</code>.</li>
                <li>Incoming messages are routed by <code>guild_id</code> to the instance, its knowledge base and persona.</li>
              </ul>
            </Row>
          </div>
        </div>
      )}

      {tab === "reset" && (
        <div style={{ marginTop: "30px" }}>
          <div style={{ ...S.card, padding: "6px 28px", borderColor: "rgba(244,63,94,0.35)" }} data-testid="setup-danger">
            <Row first icon={AlertTriangle} title="Clear all Discord app settings" desc="The bot goes offline immediately.">
              <p style={{ ...stepText, marginBottom: "16px" }}>
                Removes the saved Client ID, Client Secret, Redirect URI and Bot Token. You'll need to set the app up again (and possibly
                re-invite the bot to each Discord server) before instances can reply again.
              </p>
              <button onClick={openConfirm} disabled={!canClear} data-testid="setup-clear-btn"
                style={{ padding: "12px 20px", backgroundColor: "rgba(244,63,94,0.08)", color: colors.brand.error, border: "1px solid rgba(244,63,94,0.35)",
                  borderRadius: "10px", fontFamily: fonts.body, fontSize: "15px", fontWeight: 600, display: "flex", alignItems: "center", gap: "8px",
                  cursor: canClear ? "pointer" : "not-allowed", opacity: canClear ? 1 : 0.5 }}>
                <Trash2 size={16} /> Clear all Discord app settings
              </button>
            </Row>
          </div>
        </div>
      )}
     </div>

      {/* Confirm dialog */}
      {showConfirm && (
        <div
          onClick={() => !clearing && setShowConfirm(false)}
          style={{
            position: "fixed", inset: 0, backgroundColor: "rgba(0,0,0,0.6)",
            display: "flex", alignItems: "center", justifyContent: "center",
            zIndex: 100, padding: "20px",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            data-testid="clear-confirm-dialog"
            style={{
              backgroundColor: colors.bg.surface,
              border: `1px solid rgba(244,63,94,0.3)`,
              borderRadius: "14px",
              padding: "24px",
              maxWidth: "520px", width: "100%",
              maxHeight: "80vh", overflowY: "auto",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px" }}>
              <AlertTriangle size={22} color={colors.brand.error} />
              <p style={{ fontFamily: fonts.heading, fontSize: "16px", fontWeight: "600", color: colors.text.primary, margin: 0 }}>
                Clear Discord App Settings?
              </p>
            </div>
            <p style={{ fontFamily: fonts.body, fontSize: "13px", color: colors.text.secondary, lineHeight: "1.6", margin: "0 0 16px" }}>
              This will permanently remove the saved Client ID, Client Secret, Redirect URI, and Bot Token. The bot will go offline immediately.
            </p>

            <div
              style={{
                padding: "12px 14px", borderRadius: "10px",
                backgroundColor: "rgba(251,191,36,0.06)",
                border: "1px solid rgba(251,191,36,0.2)",
                marginBottom: "16px",
              }}
            >
              <p style={{ fontFamily: fonts.body, fontSize: "12px", fontWeight: "600", color: colors.brand.warning, margin: "0 0 8px" }}>
                Currently connected instances ({loadingConnections ? "…" : connections.length})
              </p>
              {loadingConnections ? (
                <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.muted, margin: 0 }}>Loading…</p>
              ) : connections.length === 0 ? (
                <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.muted, margin: 0 }}>
                  No active instance ↔ server mappings.
                </p>
              ) : (
                <ul style={{ margin: 0, paddingLeft: "16px", fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, lineHeight: "1.7" }}>
                  {connections.map((c) => (
                    <li key={c.instance_id + c.guild_id} data-testid="connection-row">
                      <b>{c.instance_name}</b> → {c.guild_name || c.guild_id}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <label
              style={{
                display: "flex", alignItems: "flex-start", gap: "8px",
                padding: "10px 12px",
                backgroundColor: clearConnections ? "rgba(244,63,94,0.05)" : colors.bg.base,
                border: `1px solid ${clearConnections ? "rgba(244,63,94,0.25)" : colors.border.default}`,
                borderRadius: "10px",
                cursor: "pointer",
                marginBottom: "20px",
              }}
            >
              <input
                type="checkbox"
                checked={clearConnections}
                onChange={(e) => setClearConnections(e.target.checked)}
                data-testid="clear-connections-checkbox"
                style={{ marginTop: "3px", accentColor: colors.brand.error }}
              />
              <div>
                <p style={{ fontFamily: fonts.body, fontSize: "12px", fontWeight: "600", color: colors.text.primary, margin: 0 }}>
                  Also reset all instance ↔ server mappings
                </p>
                <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, margin: "4px 0 0", lineHeight: "1.5" }}>
                  Recommended when switching to a brand-new Discord app. Each instance will need to re-invite the new bot.
                </p>
              </div>
            </label>

            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button
                onClick={() => setShowConfirm(false)}
                disabled={clearing}
                data-testid="clear-cancel-btn"
                style={{
                  padding: "10px 18px",
                  backgroundColor: "transparent",
                  color: colors.text.secondary,
                  border: `1px solid ${colors.border.default}`,
                  borderRadius: "10px",
                  fontFamily: fonts.body, fontSize: "12px", fontWeight: "600",
                  cursor: clearing ? "not-allowed" : "pointer",
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleClear}
                disabled={clearing}
                data-testid="clear-confirm-btn"
                style={{
                  padding: "10px 18px",
                  backgroundColor: colors.brand.error,
                  color: "#FFFFFF",
                  border: "none",
                  borderRadius: "10px",
                  fontFamily: fonts.body, fontSize: "12px", fontWeight: "600",
                  cursor: clearing ? "not-allowed" : "pointer",
                  opacity: clearing ? 0.6 : 1,
                  display: "flex", alignItems: "center", gap: "6px",
                }}
              >
                <Trash2 size={13} /> {clearing ? "Clearing…" : "Yes, Clear Settings"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
