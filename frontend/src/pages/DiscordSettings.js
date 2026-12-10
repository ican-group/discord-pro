import { useState, useEffect, useRef, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import api from "../utils/api";
import { useAuth } from "../context/AuthContext";
import { toast } from "sonner";
import { Zap, CheckCircle, AlertCircle, ExternalLink, RefreshCw, Radio, Hash, MessageSquare, Link2, Server, Shield, Settings, Save, Eye, EyeOff, UserCheck, SlidersHorizontal, User, Plug, Moon, Layers, Bot, Sparkles, ChevronDown, Activity } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "../theme";
import ChatPersonaSettings from "../components/ChatPersonaSettings";
import IntegrationKeySettings from "../components/IntegrationKeySettings";
import DraftAgentStatus from "../components/DraftAgentStatus";
import KeyActivity from "../components/KeyActivity";

const ACCENT = "#0A6CF5";   // selected options, toggles, Save and the active tab (Discord Settings design)

const LISTEN_MODES = [
  { key: "mention_only", label: "Mention only", desc: "Responds when @tagged or in DMs" },
  { key: "all_channels", label: "All channels", desc: "Responds to every human message" },
  { key: "specific_channels", label: "Specific channels", desc: "Pick which channels to monitor" },
];

const REPLY_STYLES = [
  { key: "natural", label: "Natural reply", desc: "Replies without mentioning the user" },
  { key: "with_mention", label: "With @mention", desc: "Pings the user in the reply" },
];

const TABS = [
  { id: "behavior", label: "Bot behavior", icon: SlidersHorizontal },
  { id: "persona", label: "Persona & tone", icon: User },
  { id: "connection", label: "Connection & setup", icon: Plug },
  { id: "usage", label: "Usage & activity", icon: Activity },
];

const channelChip = (selected) => ({
  display: "flex", alignItems: "center", gap: "6px", padding: "7px 12px",
  border: `1px solid ${selected ? ACCENT : colors.border.default}`,
  borderRadius: "10px", backgroundColor: selected ? "rgba(10,108,245,0.12)" : colors.bg.base,
  cursor: "pointer", transition: "all 0.2s",
  fontFamily: fonts.body, fontSize: "12px",
  color: selected ? colors.text.primary : colors.text.secondary,
});

// Persona & tone, Connection & setup and Usage & activity use shared components sized for smaller
// pages: scaled up here so their text matches the Bot behavior tab.
const TAB_SCALE = { zoom: 1.2 };

const S = {
  card: { backgroundColor: colors.bg.surface, border: `1px solid ${colors.border.default}`, borderRadius: "14px" },
  rowTitle: { fontFamily: fonts.heading, fontSize: "20px", fontWeight: 600, color: colors.text.primary, margin: 0 },
  rowDesc: { fontFamily: fonts.body, fontSize: "15px", color: colors.text.secondary, margin: "4px 0 0", lineHeight: 1.55 },
  tile: { width: "48px", height: "48px", borderRadius: "12px", backgroundColor: colors.bg.panel, border: `1px solid ${colors.border.subtle}`,
    display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 },
};

// Discord's mark, for the header and the connected server.
function DiscordMark({ size = 26, color = "#7289DA" }) {
  return (
    <svg width={size} height={size * 0.77} viewBox="0 0 127.14 96.36" aria-hidden="true">
      <path fill={color} d="M107.7 8.07A105.15 105.15 0 0 0 81.47 0a72.06 72.06 0 0 0-3.36 6.83 97.68 97.68 0 0 0-29.11 0A72.37 72.37 0 0 0 45.64 0a105.89 105.89 0 0 0-26.25 8.09C2.79 32.65-1.71 56.6.54 80.21a105.73 105.73 0 0 0 32.17 16.15 77.7 77.7 0 0 0 6.89-11.11 68.42 68.42 0 0 1-10.85-5.18c.91-.66 1.8-1.34 2.66-2a75.57 75.57 0 0 0 64.32 0c.87.71 1.76 1.39 2.66 2a68.68 68.68 0 0 1-10.87 5.19 77 77 0 0 0 6.89 11.1 105.25 105.25 0 0 0 32.19-16.14c2.64-27.38-4.51-51.11-18.9-72.15ZM42.45 65.69C36.18 65.69 31 60 31 53s5-12.74 11.43-12.74S54 46 53.89 53s-5.05 12.69-11.44 12.69Zm42.24 0C78.41 65.69 73.25 60 73.25 53s5-12.74 11.44-12.74S96.23 46 96.12 53s-5.04 12.69-11.43 12.69Z" />
    </svg>
  );
}

function Toggle({ on, onChange, label, testId }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} data-testid={testId} onClick={() => onChange(!on)}
      style={{ flexShrink: 0, width: "68px", height: "36px", padding: 0, borderRadius: "18px", cursor: "pointer", position: "relative",
        backgroundColor: on ? ACCENT : colors.bg.panel, border: `1px solid ${on ? ACCENT : colors.border.default}`, transition: "all 0.2s" }}>
      <span style={{ position: "absolute", top: "4px", left: on ? "36px" : "4px", width: "26px", height: "26px", borderRadius: "50%",
        backgroundColor: "#FFFFFF", boxShadow: "0 1px 3px rgba(0,0,0,0.3)", transition: "left 0.2s" }} />
    </button>
  );
}

// A selectable card with a radio dot, a title and one line under it.
function RadioCard({ active, label, desc, onClick, testId }) {
  return (
    <button type="button" role="radio" aria-checked={active} onClick={onClick} data-testid={testId}
      style={{ display: "flex", alignItems: "flex-start", gap: "12px", padding: "14px 16px", textAlign: "left", cursor: "pointer", minWidth: 0,
        borderRadius: "10px", border: `1.5px solid ${active ? ACCENT : colors.border.default}`,
        backgroundColor: active ? "rgba(10,108,245,0.14)" : "transparent", transition: "all 0.2s" }}>
      <span style={{ width: "22px", height: "22px", borderRadius: "50%", flexShrink: 0, marginTop: "1px", boxSizing: "border-box",
        border: `2px solid ${active ? ACCENT : colors.text.muted}`, backgroundColor: active ? ACCENT : "transparent",
        display: "flex", alignItems: "center", justifyContent: "center" }}>
        {active && <span style={{ width: "8px", height: "8px", borderRadius: "50%", backgroundColor: "#FFFFFF" }} />}
      </span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontFamily: fonts.heading, fontSize: "16px", fontWeight: 600, color: colors.text.primary }}>{label}</span>
        <span style={{ display: "block", fontFamily: fonts.body, fontSize: "13px", color: colors.text.secondary, marginTop: "4px" }}>{desc}</span>
      </span>
    </button>
  );
}

// One row of the Bot behavior card: icon, title and description, and its control.
function Row({ icon: Icon, title, desc, children, aside, first = false, testId }) {
  return (
    <div data-testid={testId} style={{ padding: "22px 0", borderTop: first ? "none" : `1px solid ${colors.border.subtle}` }}>
      <div className="grid items-start gap-4 min-[1000px]:grid-cols-[minmax(0,3fr)_minmax(0,8fr)]">
        <div style={{ display: "flex", gap: "16px", alignItems: "flex-start" }}>
          <Icon size={26} color={colors.text.primary} style={{ flexShrink: 0, marginTop: "2px" }} />
          <div>
            <p style={S.rowTitle}>{title}</p>
            {desc && <p style={S.rowDesc}>{desc}</p>}
          </div>
        </div>
        <div style={{ minWidth: 0 }}>{children}</div>
      </div>
      {aside}
    </div>
  );
}

function Pill({ tone, children, testId }) {
  const c = { ok: colors.brand.success, warn: colors.brand.warning, bad: colors.brand.error, off: colors.text.muted }[tone] || colors.text.muted;
  return (
    <span data-testid={testId} style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "5px 14px", borderRadius: "999px",
      fontFamily: fonts.body, fontSize: "14px", fontWeight: 600, color: c, backgroundColor: `${c}1f`, border: `1px solid ${c}55`, whiteSpace: "nowrap" }}>
      <span style={{ width: "10px", height: "10px", borderRadius: "50%", backgroundColor: c }} />{children}
    </span>
  );
}

// A card that opens to show more: icon, title, one line, a status pill and a chevron.
function Expandable({ icon: Icon, title, desc, pill, open, onToggle, children, testId }) {
  return (
    <div style={{ ...S.card, marginTop: "20px" }} data-testid={testId}>
      <button type="button" onClick={onToggle} aria-expanded={open}
        style={{ width: "100%", display: "flex", alignItems: "center", gap: "18px", padding: "20px 28px", background: "none", border: "none",
          cursor: "pointer", textAlign: "left" }}>
        <Icon size={26} color={colors.text.primary} style={{ flexShrink: 0 }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ ...S.rowTitle, display: "block" }}>{title}</span>
          <span style={{ ...S.rowDesc, display: "block" }}>{desc}</span>
        </span>
        {pill}
        <ChevronDown size={20} color={colors.text.secondary} style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.2s", flexShrink: 0 }} />
      </button>
      {open && <div style={{ padding: "0 28px 24px", borderTop: `1px solid ${colors.border.subtle}` }}>{children}</div>}
    </div>
  );
}

function CredentialField({ label, value, onChange, placeholder, isSecret, testId, hint }) {
  const [show, setShow] = useState(false);
  return (
    <div style={{ marginBottom: "14px" }}>
      <label style={T.label}>{label}</label>
      <div style={{ position: "relative" }}>
        <input
          type={isSecret && !show ? "password" : "text"}
          value={value} onChange={e => onChange(e.target.value)}
          placeholder={placeholder} data-testid={testId}
          style={{ ...T.input, paddingRight: isSecret ? "40px" : undefined }}
          onFocus={onFocus} onBlur={onBlur}
        />
        {isSecret && (
          <button onClick={() => setShow(!show)} type="button"
            style={{ position: "absolute", right: "10px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: colors.text.muted, padding: "4px" }}>
            {show ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        )}
      </div>
      {hint && <p style={T.hint}>{hint}</p>}
    </div>
  );
}

function AppCredentialsPanel() {
  const [creds, setCreds] = useState({ client_id: "", client_secret: "", redirect_uri: "", bot_token: "" });
  const [existing, setExisting] = useState(null);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    api.get(`/discord/app-config`).then(r => {
      setExisting(r.data);
    }).catch(() => {});
  }, []);

  const handleSave = async () => {
    const payload = {};
    if (creds.client_id.trim()) payload.client_id = creds.client_id.trim();
    if (creds.client_secret.trim()) payload.client_secret = creds.client_secret.trim();
    if (creds.redirect_uri.trim()) payload.redirect_uri = creds.redirect_uri.trim();
    if (creds.bot_token.trim()) payload.bot_token = creds.bot_token.trim();
    if (Object.keys(payload).length === 0) { toast.error("No changes to save"); return; }
    setSaving(true);
    try {
      await api.put(`/discord/app-config`, payload);
      toast.success("Discord credentials updated! Restart the bot to apply changes.");
      setCreds({ client_id: "", client_secret: "", redirect_uri: "", bot_token: "" });
      const r = await api.get(`/discord/app-config`);
      setExisting(r.data);
    } catch (e) { toast.error(e.response?.data?.detail || "Failed to update"); }
    finally { setSaving(false); }
  };

  const allConfigured = existing?.has_client_id && existing?.has_client_secret && existing?.has_redirect_uri && existing?.has_bot_token;

  return (
    <div style={{ ...T.card, marginBottom: "20px", borderColor: allConfigured ? "rgba(52,211,153,0.2)" : colors.border.default }}>
      <button
        onClick={() => setExpanded(!expanded)}
        data-testid="app-credentials-toggle"
        style={{
          display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%",
          background: "none", border: "none", cursor: "pointer", padding: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <div style={{ width: "36px", height: "36px", borderRadius: "10px", backgroundColor: "rgba(96,165,250,0.1)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Settings size={18} color={colors.brand.cyan} />
          </div>
          <div style={{ textAlign: "left" }}>
            <p style={{ fontFamily: fonts.heading, fontSize: "15px", fontWeight: "600", color: colors.text.primary, margin: 0 }}>Discord App Credentials</p>
            <p style={{ fontFamily: fonts.body, fontSize: "11px", color: allConfigured ? colors.brand.success : colors.text.secondary, margin: "2px 0 0" }}>
              {allConfigured ? "All credentials configured" : "Configure your Discord application details"}
            </p>
          </div>
        </div>
        <span style={{ color: colors.text.muted, fontSize: "18px", transition: "transform 0.2s", transform: expanded ? "rotate(180deg)" : "none" }}>
          &#9662;
        </span>
      </button>

      {expanded && (
        <div style={{ marginTop: "20px", paddingTop: "20px", borderTop: `1px solid ${colors.border.subtle}` }}>
          {/* Status indicators */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginBottom: "20px" }}>
            {[
              { label: "Client ID", ok: existing?.has_client_id, display: existing?.client_id },
              { label: "Client Secret", ok: existing?.has_client_secret, display: existing?.client_secret },
              { label: "Redirect URI", ok: existing?.has_redirect_uri, display: existing?.redirect_uri },
              { label: "Bot Token", ok: existing?.has_bot_token, display: existing?.bot_token },
            ].map(({ label, ok, display }) => (
              <div key={label} style={{
                display: "flex", alignItems: "center", gap: "6px", padding: "8px 12px",
                backgroundColor: ok ? "rgba(52,211,153,0.04)" : "rgba(244,63,94,0.04)",
                border: `1px solid ${ok ? "rgba(52,211,153,0.15)" : "rgba(244,63,94,0.15)"}`,
                borderRadius: "8px",
              }}>
                {ok ? <CheckCircle size={12} color={colors.brand.success} /> : <AlertCircle size={12} color={colors.brand.error} />}
                <span style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary }}>{label}</span>
                {ok && display && <span style={{ fontFamily: fonts.mono, fontSize: "10px", color: colors.text.muted, marginLeft: "auto" }}>{display}</span>}
              </div>
            ))}
          </div>

          <CredentialField
            label="Client ID" value={creds.client_id} onChange={v => setCreds(p => ({ ...p, client_id: v }))}
            placeholder={existing?.client_id || "Your Discord Application Client ID"}
            testId="app-client-id" hint="From Discord Developer Portal > Your App > General Information"
          />
          <CredentialField
            label="Client Secret" value={creds.client_secret} onChange={v => setCreds(p => ({ ...p, client_secret: v }))}
            placeholder={existing?.has_client_secret ? "Current: " + existing.client_secret : "Your Discord Application Client Secret"}
            isSecret testId="app-client-secret" hint="From Discord Developer Portal > Your App > General Information"
          />
          <CredentialField
            label="Redirect URI" value={creds.redirect_uri} onChange={v => setCreds(p => ({ ...p, redirect_uri: v }))}
            placeholder={existing?.redirect_uri || window.location.origin + "/api/discord/callback"}
            testId="app-redirect-uri"
            hint={`Must match exactly in Discord Developer Portal > OAuth2 > Redirects. Suggested: ${window.location.origin}/api/discord/callback`}
          />
          <CredentialField
            label="Bot Token" value={creds.bot_token} onChange={v => setCreds(p => ({ ...p, bot_token: v }))}
            placeholder={existing?.has_bot_token ? "Current: " + existing.bot_token : "Your Discord Bot Token"}
            isSecret testId="app-bot-token" hint="From Discord Developer Portal > Your App > Bot > Reset Token"
          />

          <button onClick={handleSave} disabled={saving} data-testid="save-app-credentials-btn"
            style={{ ...T.btnPrimary, opacity: saving ? 0.6 : 1, marginTop: "4px" }}>
            <Save size={14} /> {saving ? "Saving..." : "Save Credentials"}
          </button>
          <p style={{ ...T.hint, marginTop: "8px" }}>
            Leave fields empty to keep existing values. Only filled fields are updated.
          </p>
        </div>
      )}
    </div>
  );
}


export default function DiscordSettings() {
  const { user, selectedInstance } = useAuth();
  const instanceId = selectedInstance?.id;
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTabState] = useState(() => (TABS.some(t => t.id === searchParams.get("tab")) ? searchParams.get("tab") : "behavior"));
  const setTab = (id) => { setTabState(id); setSearchParams(id === "behavior" ? {} : { tab: id }, { replace: true }); };
  const [draftOpen, setDraftOpen] = useState(false);
  const [takeoverOpen, setTakeoverOpen] = useState(false);
  const [token, setToken] = useState("");
  const [isActive, setIsActive] = useState(false);
  const [listenMode, setListenMode] = useState("mention_only");
  const [replyStyle, setReplyStyle] = useState("natural");
  const [monitoredChannelIds, setMonitoredChannelIds] = useState([]);
  const [staffRoleName, setStaffRoleName] = useState("");
  const [handoffCooldown, setHandoffCooldown] = useState(15);
  const [handoffFollowup, setHandoffFollowup] = useState("Is there anything else I can help with?");
  const [passiveMode, setPassiveMode] = useState(false);
  const [draftAgentEnabled, setDraftAgentEnabled] = useState(false);
  const [draftHoldReplies, setDraftHoldReplies] = useState(false);
  const [draftStatus, setDraftStatus] = useState(null);
  const [handoffChannels, setHandoffChannels] = useState([]);
  const [resumingHandoff, setResumingHandoff] = useState(false);
  const [existing, setExisting] = useState(null);
  const [status, setStatus] = useState({ status: "offline", bot_name: null });
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [channels, setChannels] = useState([]);
  const [fetchingChannels, setFetchingChannels] = useState(false);
  const [inviting, setInviting] = useState(false);
  const pollRef = useRef(null);
  const isAdmin = user?.role === "superadmin";

  useEffect(() => {
    const oauthStatus = searchParams.get("oauth");
    const guild = searchParams.get("guild");
    const reason = searchParams.get("reason");
    if (oauthStatus === "success") {
      toast.success(guild ? `Bot invited to "${guild}" successfully!` : "Bot invited successfully!");
      setSearchParams({}, { replace: true });
    } else if (oauthStatus === "error") {
      toast.error(reason === "access_denied" ? "Bot invitation was cancelled." : `Failed to invite bot: ${reason || "unknown error"}`);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const loadConfig = useCallback(() => {
    api.get(`/discord/config`).then(r => {
      setExisting(r.data);
      setIsActive(r.data?.is_active || false);
      setListenMode(r.data?.listen_mode || "mention_only");
      setReplyStyle(r.data?.reply_style || "natural");
      setMonitoredChannelIds(r.data?.monitored_channel_ids || []);
      setStaffRoleName(r.data?.staff_role_name || "");
      setHandoffCooldown(r.data?.handoff_cooldown_minutes || 15);
      setHandoffFollowup(r.data?.handoff_followup_message || "Is there anything else I can help with?");
      setPassiveMode(r.data?.passive_mode || false);
      setDraftAgentEnabled(r.data?.draft_agent_enabled || false);
      setDraftHoldReplies(r.data?.draft_agent_hold_replies || false);
    }).catch(() => {});
    api.get(`/discord/draft-agent/status`).then(r => setDraftStatus(r.data)).catch(() => setDraftStatus(null));
  }, [instanceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadStatus = useCallback(() => {
    api.get(`/discord/status`).then(r => setStatus(r.data)).catch(() => {});
    api.get(`/discord/handoff-status`).then(r => setHandoffChannels(r.data?.channels || [])).catch(() => {});
  }, [instanceId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadConfig(); loadStatus();
    pollRef.current = setInterval(loadStatus, 5000);
    return () => clearInterval(pollRef.current);
  }, [loadConfig, loadStatus, instanceId]);

  const fetchChannels = async () => {
    setFetchingChannels(true);
    try {
      const res = await api.get(`/discord/channels`);
      setChannels(res.data);
      if (res.data.length === 0) toast.info("No text channels found.");
      else toast.success(`Found ${res.data.length} channel(s)`);
    } catch (e) { toast.error(e.response?.data?.detail || "Failed to fetch channels"); }
    finally { setFetchingChannels(false); }
  };

  const toggleChannel = (id) => setMonitoredChannelIds(prev => prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]);

  const resumeHandoff = async () => {
    setResumingHandoff(true);
    try {
      const r = await api.post(`/discord/handoff-resume`);
      toast.success(r.data?.cleared > 0 ? `Bot resumed in ${r.data.cleared} channel(s)` : "No active handoffs");
      setHandoffChannels([]);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to resume");
    } finally {
      setResumingHandoff(false);
    }
  };

  const save = async () => {
    const update = { is_active: isActive, listen_mode: listenMode, reply_style: replyStyle, monitored_channel_ids: monitoredChannelIds, staff_role_name: staffRoleName, handoff_cooldown_minutes: handoffCooldown, handoff_followup_message: handoffFollowup, passive_mode: passiveMode, draft_agent_enabled: draftAgentEnabled, draft_agent_hold_replies: draftHoldReplies };
    if (token.trim()) update.bot_token = token.trim();
    setSaving(true);
    try { await api.put(`/discord/config`, update); toast.success("Discord settings saved"); setToken(""); loadConfig(); } catch { toast.error("Failed to save"); }
    finally { setSaving(false); }
  };

  const syncName = async () => {
    setSyncing(true);
    try { const res = await api.post(`/discord/sync-name`); toast.success(res.data.message || "Name synced"); setTimeout(loadStatus, 2000); }
    catch (e) { toast.error(e.response?.data?.detail || "Failed to sync name"); }
    finally { setSyncing(false); }
  };

  const startBot = async () => {
    setStarting(true);
    try { await api.post(`/discord/restart`); toast.success("Discord bot starting..."); setTimeout(loadStatus, 3000); }
    catch (e) { toast.error(e.response?.data?.detail || "Failed to start bot"); }
    finally { setStarting(false); }
  };

  const inviteBot = async () => {
    setInviting(true);
    try {
      const res = await api.get(`/discord/oauth-url`);
      window.location.href = res.data.url;
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to generate invite link");
      setInviting(false);
    }
  };

  const isOnline = status.status === "online";
  const oauthEnabled = existing?.oauth_enabled;
  const oauthConnected = existing?.oauth_connected;

  const channelsByGuild = channels.reduce((acc, ch) => {
    (acc[ch.guild_name] = acc[ch.guild_name] || []).push(ch);
    return acc;
  }, {});

  // The Draft mode pill: the saved state from the status check, or the unsaved toggle.
  const ds = draftStatus;
  const draftFailedLast = ds?.last_failure && (!ds.last_success || ds.last_failure.timestamp > ds.last_success.timestamp);
  const draftPill = !draftAgentEnabled ? <Pill tone="off" testId="draft-mode-pill">Off</Pill>
    : !ds ? <Pill tone="off" testId="draft-mode-pill">On</Pill>
    : !ds.enabled ? <Pill tone="warn" testId="draft-mode-pill">Not saved</Pill>
    : !ds.bot_online ? <Pill tone="bad" testId="draft-mode-pill">Bot offline</Pill>
    : draftFailedLast ? <Pill tone="warn" testId="draft-mode-pill">Recent failure</Pill>
    : <Pill tone="ok" testId="draft-mode-pill">Working</Pill>;

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
     <div style={{ maxWidth: "1280px", margin: "0 auto" }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", gap: "24px" }}>
        <div style={{ ...S.tile, width: "72px", height: "72px", borderRadius: "14px" }}><DiscordMark size={44} /></div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{ ...T.h1, fontSize: "40px", margin: 0, lineHeight: 1.1 }}>Discord Settings</h1>
          <p style={{ fontFamily: fonts.body, fontSize: "18px", color: colors.text.secondary, margin: "6px 0 0" }}>Manage where your bot listens and how it replies.</p>
        </div>
        <button type="button" onClick={save} disabled={saving} data-testid="save-discord-btn"
          style={{ ...T.btnPrimary, background: ACCENT, boxShadow: "none", padding: "14px 24px", fontSize: "17px", fontWeight: 600,
            borderRadius: "10px", opacity: saving ? 0.6 : 1, flexShrink: 0 }}>
          <Save size={20} /> {saving ? "Saving…" : "Save changes"}
        </button>
      </div>

      {/* Bot and server */}
      <div style={{ ...S.card, marginTop: "28px", padding: "18px 26px", display: "flex", alignItems: "center", gap: "20px", flexWrap: "wrap" }} data-testid="discord-summary">
        <div style={{ display: "flex", alignItems: "center", gap: "22px", minWidth: 0 }}>
          <div style={S.tile}><Sparkles size={24} color={colors.brand.lighter} /></div>
          <span style={{ fontFamily: fonts.heading, fontSize: "21px", fontWeight: 600, color: colors.text.primary }}>{status.bot_name || "Discord bot"}</span>
          {isOnline ? <Pill tone="ok" testId="bot-online-pill">Online</Pill> : <Pill tone="off" testId="bot-online-pill">Offline</Pill>}
        </div>
        <div style={{ width: "1px", alignSelf: "stretch", backgroundColor: colors.border.default, margin: "0 22px" }} />
        <div style={{ display: "flex", alignItems: "center", gap: "22px", flex: 1, minWidth: 0 }}>
          <div style={S.tile}><DiscordMark size={28} color={colors.text.primary} /></div>
          <div style={{ minWidth: 0 }}>
            <p style={{ fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, margin: 0 }}>Connected server</p>
            <p style={{ fontFamily: fonts.heading, fontSize: "19px", fontWeight: 600, color: colors.text.primary, margin: "2px 0 0" }}>
              {existing?.guild_name || "Not connected"}
            </p>
          </div>
        </div>
        <button type="button" onClick={() => setTab("connection")} data-testid="manage-connection-btn"
          style={{ display: "flex", alignItems: "center", gap: "10px", padding: "12px 22px", background: "none", cursor: "pointer",
            border: `1.5px solid ${ACCENT}`, borderRadius: "10px", color: colors.brand.light, fontFamily: fonts.body, fontSize: "17px", fontWeight: 600 }}>
          <ExternalLink size={20} /> Manage connection
        </button>
      </div>

      {/* Tabs */}
      <div role="tablist" aria-label="Discord Settings" style={{ display: "flex", gap: "8px", marginTop: "30px", borderBottom: `2px solid ${ACCENT}` }}>
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button key={id} type="button" role="tab" aria-selected={active} onClick={() => setTab(id)} data-testid={`discord-tab-${id}`}
              style={{ display: "flex", alignItems: "center", gap: "14px", padding: "16px 40px", cursor: "pointer",
                border: "none", borderRadius: "10px 10px 0 0", backgroundColor: active ? ACCENT : "transparent",
                color: active ? colors.text.white : colors.text.primary, fontFamily: fonts.body, fontSize: "18px", fontWeight: active ? 600 : 500 }}>
              <Icon size={22} /> {label}
            </button>
          );
        })}
      </div>

      {tab === "behavior" && (
        <div style={{ marginTop: "30px" }}>
          <div style={{ ...S.card, padding: "6px 28px" }}>
            <Row first icon={Bot} title="Bot active" desc="Turn your Discord bot on or off." testId="row-bot-active">
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <Toggle on={isActive} onChange={setIsActive} label="Bot active" testId="discord-active-toggle" />
              </div>
            </Row>

            <Row icon={Radio} title="Listen mode" desc="Choose which messages your bot responds to." testId="row-listen-mode"
              aside={listenMode === "specific_channels" && (
                <div style={{ marginTop: "18px", padding: "16px", border: `1px solid ${colors.border.subtle}`, borderRadius: "10px" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                    <label style={{ ...T.label, margin: 0 }}>Channels to monitor</label>
                    <button onClick={fetchChannels} disabled={fetchingChannels} data-testid="fetch-channels-btn" style={T.btnGhost}>
                      <RefreshCw size={11} className={fetchingChannels ? "animate-spin" : ""} />
                      {fetchingChannels ? "Fetching..." : "Fetch Channels"}
                    </button>
                  </div>
                  {channels.length === 0 && (
                    <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.secondary, margin: 0 }}>
                      Click "Fetch Channels" to load channels from your Discord server.
                      {monitoredChannelIds.length > 0 && ` (${monitoredChannelIds.length} saved)`}
                    </p>
                  )}
                  {Object.entries(channelsByGuild).map(([guildName, guildChannels]) => (
                    <div key={guildName} style={{ marginBottom: "12px" }}>
                      <p style={{ fontFamily: fonts.mono, fontSize: "10px", color: colors.text.secondary, textTransform: "uppercase", letterSpacing: "0.1em", marginBottom: "8px" }}>{guildName}</p>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                        {guildChannels.map(ch => (
                          <button key={ch.id} onClick={() => toggleChannel(ch.id)} data-testid={`channel-${ch.id}`} style={channelChip(monitoredChannelIds.includes(ch.id))}>
                            <Hash size={11} /> {ch.name}
                            {monitoredChannelIds.includes(ch.id) && <CheckCircle size={10} color={colors.brand.success} />}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  {monitoredChannelIds.length > 0 && (
                    <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.brand.light, marginTop: "8px" }}>
                      {monitoredChannelIds.length} channel{monitoredChannelIds.length !== 1 ? "s" : ""} selected
                    </p>
                  )}
                </div>
              )}>
              <div role="radiogroup" aria-label="Listen mode" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "18px" }}>
                {LISTEN_MODES.map(({ key, label, desc }) => (
                  <RadioCard key={key} active={listenMode === key} label={label} desc={desc} onClick={() => setListenMode(key)} testId={`listen-mode-${key}`} />
                ))}
              </div>
            </Row>

            <Row icon={MessageSquare} title="Reply style" desc="Choose how the bot replies to users." testId="row-reply-style">
              <div role="radiogroup" aria-label="Reply style" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "18px" }}>
                {REPLY_STYLES.map(({ key, label, desc }) => (
                  <RadioCard key={key} active={replyStyle === key} label={label} desc={desc} onClick={() => setReplyStyle(key)} testId={`reply-style-${key}`} />
                ))}
              </div>
            </Row>

            <Row icon={Moon} title="Passive mode" desc="Only reply when the bot detects a real question, using your knowledge base." testId="row-passive-mode">
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "10px" }}>
                <Toggle on={passiveMode} onChange={setPassiveMode} label="Passive mode" testId="passive-mode-toggle" />
                <p style={{ fontFamily: fonts.body, fontSize: "15px", color: colors.text.secondary, margin: 0, textAlign: "right" }}>Direct mentions and DMs still get a reply.</p>
              </div>
            </Row>
          </div>

          <Expandable icon={Layers} title="Draft mode" desc="Control and monitor draft replies for this workspace." pill={draftPill}
            open={draftOpen} onToggle={() => setDraftOpen(v => !v)} testId="draft-mode-card">
            <div style={{ display: "flex", alignItems: "flex-start", gap: "18px", padding: "20px 0" }}>
              <p style={{ fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, margin: 0, lineHeight: 1.6, flex: 1 }}>
                Every member message in the monitored channels (every channel when none are selected) appears on the{" "}
                <a href="/admin/discord-drafts" style={{ color: colors.brand.light }}>Discord Drafts</a> page as New. Staff
                choose Answer this to see the reply the bot would give, written exactly as it writes live replies (same
                greetings, persona, tone, knowledge base, lookups, model and API key), then edit and post it. Nothing is
                written or posted until staff choose to.
              </p>
              <Toggle on={draftAgentEnabled} onChange={setDraftAgentEnabled} label="Draft Mode" testId="draft-agent-toggle" />
            </div>
            {draftAgentEnabled && (
              <label style={{ display: "flex", alignItems: "flex-start", gap: "10px", marginBottom: "20px", cursor: "pointer" }}>
                <input type="checkbox" data-testid="draft-hold-replies" checked={draftHoldReplies}
                  onChange={(e) => setDraftHoldReplies(e.target.checked)} style={{ marginTop: "4px" }} />
                <span style={{ fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, lineHeight: 1.6 }}>
                  <strong style={{ color: colors.text.primary }}>Hold bot replies for review.</strong> The bot doesn’t answer
                  member messages in the monitored channels, so members only get a reply once staff post one. DMs and other
                  channels keep the bot’s normal replies. When off, the bot replies as usual and the message is in the feed as well.
                </span>
              </label>
            )}
            {instanceId && <DraftAgentStatus key={`status-${instanceId}`} instanceId={instanceId} />}
          </Expandable>

          <Expandable icon={UserCheck} title="Human takeover" desc="Let staff take over a channel from the bot."
            pill={staffRoleName.trim() ? <Pill tone={handoffChannels.length ? "warn" : "ok"} testId="takeover-pill">
              {handoffChannels.length ? `${handoffChannels.length} in handoff` : `Role: ${staffRoleName.trim()}`}</Pill>
              : <Pill tone="off" testId="takeover-pill">Off</Pill>}
            open={takeoverOpen} onToggle={() => setTakeoverOpen(v => !v)} testId="human-takeover-card">
            <p style={{ fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, margin: "20px 0 16px", lineHeight: "1.6" }}>
              When a team member with the designated role replies in a channel, the bot automatically goes silent in that specific channel. It continues monitoring all other channels. After the cooldown, the bot re-engages.
            </p>
            <div style={{ marginBottom: "14px" }}>
              <label style={T.label}>Staff Role Name</label>
              <input style={T.input} value={staffRoleName} onChange={e => setStaffRoleName(e.target.value)}
                placeholder="e.g. Support, Moderator" data-testid="staff-role-input" onFocus={onFocus} onBlur={onBlur} />
              <p style={T.hint}>Discord role name for staff members. Leave empty to disable human takeover.</p>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }}>
              <div>
                <label style={T.label}>Cooldown (minutes)</label>
                <input style={T.input} type="number" min="1" max="120" value={handoffCooldown}
                  onChange={e => setHandoffCooldown(Math.max(1, parseInt(e.target.value) || 15))}
                  data-testid="handoff-cooldown-input" onFocus={onFocus} onBlur={onBlur} />
                <p style={T.hint}>Time before bot re-engages after staff stops replying.</p>
              </div>
              <div>
                <label style={T.label}>Resume Command</label>
                <div style={{ padding: "10px 14px", backgroundColor: colors.bg.base, borderRadius: "10px", border: `1px solid ${colors.border.subtle}`, fontFamily: fonts.mono, fontSize: "13px", color: colors.brand.light }}>
                  !bot resume
                </div>
                <p style={T.hint}>Staff can type this to hand back to the bot immediately.</p>
              </div>
            </div>
            <div style={{ marginTop: "14px" }}>
              <label style={T.label}>Follow-up Message</label>
              <input style={T.input} value={handoffFollowup} onChange={e => setHandoffFollowup(e.target.value)}
                placeholder="Is there anything else I can help with?" data-testid="handoff-followup-input" onFocus={onFocus} onBlur={onBlur} />
              <p style={T.hint}>Message the bot sends when it re-engages after cooldown.</p>
            </div>
            <div style={{
              marginTop: "18px", padding: "14px 16px",
              backgroundColor: handoffChannels.length > 0 ? "rgba(251,191,36,0.05)" : colors.bg.base,
              border: `1px solid ${handoffChannels.length > 0 ? "rgba(251,191,36,0.25)" : colors.border.subtle}`,
              borderRadius: "10px",
            }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
                <div>
                  <p style={{ fontFamily: fonts.heading, fontSize: "13px", fontWeight: "600", color: colors.text.primary, margin: 0 }}>
                    Currently in handoff
                    <span style={{ marginLeft: "8px", fontFamily: fonts.mono, fontSize: "11px", color: handoffChannels.length > 0 ? colors.brand.warning : colors.text.muted }}>
                      {handoffChannels.length} channel{handoffChannels.length === 1 ? "" : "s"}
                    </span>
                  </p>
                  <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, margin: "3px 0 0", lineHeight: "1.5" }}>
                    Bot is silent here until cooldown ends, a non-staff user posts, or you click Resume.
                  </p>
                </div>
                <button onClick={resumeHandoff} disabled={resumingHandoff || handoffChannels.length === 0} data-testid="resume-handoff-btn"
                  style={{
                    padding: "8px 14px", backgroundColor: handoffChannels.length > 0 ? colors.brand.success : colors.bg.panel,
                    color: handoffChannels.length > 0 ? "#FFFFFF" : colors.text.muted, border: "none", borderRadius: "8px",
                    fontFamily: fonts.body, fontSize: "12px", fontWeight: "600",
                    cursor: (resumingHandoff || handoffChannels.length === 0) ? "not-allowed" : "pointer",
                    opacity: resumingHandoff ? 0.6 : 1, display: "flex", alignItems: "center", gap: "6px", flexShrink: 0,
                  }}>
                  <RefreshCw size={12} /> {resumingHandoff ? "Resuming…" : "Resume Bot Now"}
                </button>
              </div>
              {handoffChannels.length > 0 && (
                <ul style={{ margin: "8px 0 0", paddingLeft: "16px", fontFamily: fonts.mono, fontSize: "11px", color: colors.text.secondary, lineHeight: "1.7" }}>
                  {handoffChannels.map((c) => (
                    <li key={c.channel_id} data-testid="handoff-channel-row">
                      #{c.channel_name || c.channel_id} — silent for ~{c.elapsed_min} min, {c.remaining_min} min remaining
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Expandable>
        </div>
      )}

      {tab === "persona" && (
        <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="discord-persona-tab">
          {instanceId && <ChatPersonaSettings key={instanceId} instanceId={instanceId} />}
        </div>
      )}

      {tab === "connection" && (
        <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="discord-connection-tab">
            {/* Setup Guide */}
            <div style={{ ...T.card, marginBottom: "20px" }}>
              <p style={{ fontFamily: fonts.heading, fontSize: "15px", fontWeight: "600", color: colors.text.primary, margin: "0 0 24px" }}>Setup Guide</p>
              {[
                { num: "01", title: "Enable Message Content Intent", desc: 'Go to the Discord Developer Portal, select your app, navigate to "Bot" settings, and enable "Message Content Intent".', link: { label: "Open Discord Developer Portal", url: "https://discord.com/developers/applications" } },
                { num: "02", title: "Invite Bot to Your Server", desc: 'Click the "Invite Bot to Server" button below. Select a server and authorize the bot.' },
                { num: "03", title: "Configure & Start", desc: "Set your listen mode and reply style on Bot behavior, turn Bot active on, save your changes, then start the bot." },
              ].map(({ num, title, desc, link }) => (
                <div key={num} style={{ display: "flex", gap: "16px", marginBottom: "22px" }}>
                  <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: colors.brand.light, flexShrink: 0, paddingTop: "2px", minWidth: "24px" }}>{num}</span>
                  <div>
                    <p style={{ fontFamily: fonts.body, fontSize: "13px", fontWeight: "500", color: colors.text.primary, margin: "0 0 4px" }}>{title}</p>
                    <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.secondary, margin: "0 0 6px", lineHeight: "1.6" }}>{desc}</p>
                    {link && <a href={link.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: "12px", color: colors.brand.light, fontFamily: fonts.body, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: "4px" }}>{link.label} <ExternalLink size={11} /></a>}
                  </div>
                </div>
              ))}
            </div>

            {/* Bot status, name sync and start */}
            <div style={{ ...T.card, borderColor: isOnline ? "rgba(52,211,153,0.3)" : colors.border.default, marginBottom: "20px" }}>
              <p style={{ ...T.monoLabel, marginBottom: "12px", fontSize: "10px" }}>Bot Status</p>
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <div style={{ width: "10px", height: "10px", borderRadius: "50%", backgroundColor: isOnline ? colors.brand.success : colors.text.muted, boxShadow: isOnline ? `0 0 12px ${colors.brand.success}` : "none", flexShrink: 0 }} />
                <div>
                  <p style={{ fontFamily: fonts.heading, fontSize: "18px", fontWeight: "700", color: colors.text.primary, margin: 0 }}>{isOnline ? "Online" : "Offline"}</p>
                  {status.bot_name && <p style={{ fontFamily: fonts.mono, fontSize: "11px", color: colors.text.secondary, margin: "2px 0 0" }}>{status.bot_name}</p>}
                </div>
                <button onClick={loadStatus} aria-label="Refresh status" style={{ marginLeft: "auto", background: "none", border: "none", cursor: "pointer", color: colors.text.secondary }}><RefreshCw size={14} /></button>
              </div>
              <div style={{ marginTop: "16px", paddingTop: "16px", borderTop: `1px solid ${colors.border.subtle}`, display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
                <button onClick={startBot} disabled={starting} data-testid="start-discord-btn"
                  style={{ padding: "8px 14px", backgroundColor: colors.bg.panel, color: colors.brand.success, border: `1px solid rgba(52,211,153,0.3)`,
                    borderRadius: "8px", fontSize: "12px", fontFamily: fonts.body, fontWeight: "500", cursor: starting ? "not-allowed" : "pointer",
                    opacity: starting ? 0.6 : 1, display: "flex", alignItems: "center", gap: "6px" }}>
                  <Zap size={12} /> {starting ? "Starting..." : "Start Bot"}
                </button>
                <button onClick={syncName} disabled={syncing} data-testid="sync-name-btn" style={{ ...T.btnGhost, opacity: syncing ? 0.6 : 1 }}>
                  <RefreshCw size={11} /> {syncing ? "Syncing..." : "Sync Name to Discord"}
                </button>
              </div>
              <p style={{ ...T.hint, marginTop: "10px" }}>The bot name is set in Bot Settings. Save your changes before starting the bot.</p>
            </div>

            {isAdmin && (
              <a href="/admin/discord-app-setup" data-testid="open-app-setup-link"
                style={{ display: "flex", alignItems: "center", gap: "10px", padding: "12px 16px", marginBottom: "20px",
                  backgroundColor: "rgba(96,165,250,0.06)", border: `1px solid rgba(96,165,250,0.2)`, borderRadius: "10px",
                  textDecoration: "none", color: colors.text.primary, fontFamily: fonts.body, fontSize: "12px" }}>
                <Settings size={14} color={colors.brand.light} />
                <span style={{ flex: 1 }}><b>Discord App Setup</b> · Manage global app credentials and view setup guide</span>
                <span style={{ color: colors.brand.light, fontSize: "11px", fontWeight: "600" }}>Open →</span>
              </a>
            )}

            {/* Connect to Discord */}
            <div style={{ ...T.card, marginBottom: "20px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "20px" }}>
                <div style={{ width: "36px", height: "36px", borderRadius: "10px", backgroundColor: "rgba(88,101,242,0.12)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Server size={18} color={colors.brand.discord} />
                </div>
                <div>
                  <p style={{ fontFamily: fonts.heading, fontSize: "15px", fontWeight: "600", color: colors.text.primary, margin: 0 }}>Connect to Discord</p>
                  <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, margin: "2px 0 0" }}>Invite the bot to your Discord server</p>
                </div>
              </div>
              {oauthConnected && existing?.guild_name && (
                <div data-testid="oauth-guild-info" style={{ display: "flex", alignItems: "center", gap: "10px", padding: "12px 14px",
                  backgroundColor: "rgba(52,211,153,0.06)", border: "1px solid rgba(52,211,153,0.2)", borderRadius: "10px", marginBottom: "16px" }}>
                  <CheckCircle size={15} color={colors.brand.success} />
                  <div>
                    <p style={{ fontFamily: fonts.body, fontSize: "12px", fontWeight: "500", color: colors.brand.success, margin: 0 }}>Connected to "{existing.guild_name}"</p>
                    <p style={{ fontFamily: fonts.mono, fontSize: "10px", color: colors.text.secondary, margin: "2px 0 0" }}>Guild ID: {existing.guild_id}</p>
                  </div>
                </div>
              )}
              {oauthEnabled ? (
                <button onClick={inviteBot} disabled={inviting} data-testid="invite-bot-btn"
                  style={{ width: "100%", padding: "13px 20px", backgroundColor: colors.brand.discord, color: "#FFFFFF", border: "none", borderRadius: "10px",
                    fontSize: "14px", fontFamily: fonts.body, fontWeight: "600", cursor: inviting ? "not-allowed" : "pointer", opacity: inviting ? 0.7 : 1,
                    display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", transition: "all 0.2s" }}>
                  <Link2 size={16} />
                  {inviting ? "Redirecting to Discord..." : oauthConnected ? "Invite to Another Server" : "Invite Bot to Server"}
                </button>
              ) : (
                <div style={{ padding: "14px", backgroundColor: colors.bg.base, borderRadius: "10px", border: `1px solid ${colors.border.subtle}` }}>
                  <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.secondary, margin: 0 }}>
                    Discord OAuth is not configured. {isAdmin ? <>Open <a href="/admin/discord-app-setup" style={{ color: colors.brand.light }}>Discord App Setup</a> to configure credentials.</> : "Contact the administrator to set up the Discord Application credentials."}
                  </p>
                </div>
              )}
            </div>

            {/* Manual Token (fallback) */}
            {!oauthConnected && (
              <div style={{ ...T.card, opacity: 0.85, marginBottom: "20px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "16px" }}>
                  <Shield size={14} color={colors.text.muted} />
                  <p style={{ fontFamily: fonts.heading, fontSize: "13px", fontWeight: "600", color: colors.text.secondary, margin: 0 }}>Manual Setup (Advanced)</p>
                </div>
                <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.muted, margin: "0 0 12px", lineHeight: "1.6" }}>
                  If you prefer, you can paste your bot token directly instead of using the invite button.
                </p>
                <input type="password" value={token} onChange={e => setToken(e.target.value)}
                  placeholder={existing?.bot_token_display ? `Current: ${existing.bot_token_display}` : "Paste your Discord bot token..."}
                  data-testid="discord-token-input" style={T.input} onFocus={onFocus} onBlur={onBlur} />
                <p style={T.hint}>Leave empty to keep existing token. Saved with Save changes.</p>
              </div>
            )}

          {/* Discord's own Anthropic key (its activity is on the Usage & activity tab) */}
          {instanceId && <IntegrationKeySettings key={`key-${instanceId}`} instanceId={instanceId} integration="discord" showActivity={false} />}
        </div>
      )}

      {tab === "usage" && (
        <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="discord-usage-tab">
          {instanceId && <KeyActivity key={`activity-${instanceId}`} instanceId={instanceId} scope="discord" />}
        </div>
      )}
     </div>
    </div>
  );
}
