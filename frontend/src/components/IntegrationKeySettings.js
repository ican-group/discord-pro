import { useEffect, useState } from "react";
import api from "@/utils/api";
import { toast } from "sonner";
import { Eye, EyeOff, Key, Save, Trash2 } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";
import KeyActivity from "@/components/KeyActivity";

// An integration's own Anthropic key (Discord or Zendesk): when set, it pays for that integration's
// work instead of the workspace key (Bot Settings) or the server-wide key. Never shown after saving.
const INTEGRATIONS = {
  discord: {
    url: "/discord/config", field: "discord_api_key", name: "Discord",
    covers: "all Discord work: the bot's replies and drafts made with Answer this",
    fallback: "Discord replies and drafts go back to the workspace or server key.",
  },
  zendesk: {
    url: "/admin/bot-config", field: "zendesk_api_key", name: "Zendesk",
    covers: "all Zendesk work: the ZD agent's ticket summaries and suggested replies, and the queue's spam check",
    fallback: "Zendesk goes back to the workspace or server key.",
  },
  gridscan: {
    url: "/admin/bot-config", field: "gridscan_api_key", name: "API Integrations",
    covers: "every live lookup MARS makes for this bot (Discord, web chat and the External API)",
    fallback: "Lookups go back to the workspace key, then the server key.",
    otherwise: "the workspace key, then the server key (MARS has no key of its own)",
  },
};

// showActivity=false: the page shows the activity elsewhere (Discord Settings has its own Usage & activity tab).
export default function IntegrationKeySettings({ instanceId, integration = "discord", showActivity = true }) {
  const cfg = INTEGRATIONS[integration];
  const [status, setStatus] = useState(null);
  const [label, setLabel] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const load = () => api.get(cfg.url).then(({ data }) => {
    setStatus({ set: Boolean(data?.[`${cfg.field}_set`]), last4: data?.[`${cfg.field}_last4`] || null });
    setLabel(data?.[`${cfg.field}_label`] || "");
  }).catch(() => toast.error(`Couldn’t load the ${cfg.name} key settings`));

  useEffect(() => { load(); }, [instanceId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(remove = false) {
    if (remove && !window.confirm(`Remove the ${cfg.name} key? ${cfg.fallback}`)) return;
    setBusy(true);
    try {
      const payload = { [`${cfg.field}_label`]: label.trim() };
      if (remove) payload[cfg.field] = "";
      else if (keyInput.trim()) payload[cfg.field] = keyInput.trim();
      await api.put(cfg.url, payload);
      setKeyInput("");
      toast.success(remove ? `${cfg.name} key removed` : `${cfg.name} key saved`);
      await load();
      setVersion((v) => v + 1);
    } catch { toast.error(`Failed to save the ${cfg.name} key`); }
    finally { setBusy(false); }
  }

  return (
    <>
      <div style={{ ...T.card, marginBottom: "20px" }} data-testid={`${integration}-key-settings`}>
        <p style={T.sectionTitle}>Anthropic API Key for {cfg.name}</p>
        <p style={T.sectionSub}>
          When set, this key pays for {cfg.covers}.{" "}
          {cfg.otherwise ? `Without it, they use ${cfg.otherwise}.` : `It overrides the workspace key on Bot Settings and the server-wide key, for ${cfg.name} only.`}
        </p>
        {status && (
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px", padding: "8px 12px",
            backgroundColor: status.set ? "rgba(34,197,94,0.08)" : colors.bg.base,
            border: `1px solid ${status.set ? "rgba(34,197,94,0.2)" : colors.border.subtle}`, borderRadius: "8px" }}>
            <Key size={12} color={status.set ? colors.brand.success : colors.text.secondary} />
            <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: status.set ? colors.brand.success : colors.text.secondary }}>
              {status.set ? `${cfg.name} key saved${label ? `: ${label}` : ""} …${status.last4 || ""}` : (cfg.otherwise ? `No ${cfg.name} key: lookups use ${cfg.otherwise}` : `No ${cfg.name} key: ${cfg.name} uses the workspace or server key`)}
            </span>
          </div>
        )}
        <label style={T.label}>Key label</label>
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80}
          placeholder="Which Anthropic account this key belongs to"
          style={{ ...T.input, marginBottom: "12px" }} onFocus={onFocus} onBlur={onBlur} data-testid={`${integration}-key-label-input`} />
        <label style={T.label}>{status?.set ? "Replace key" : "Key"}</label>
        <div style={{ position: "relative" }}>
          <input type={show ? "text" : "password"} value={keyInput} onChange={(e) => setKeyInput(e.target.value)}
            placeholder={status?.set ? "Enter a new key to replace it…" : "sk-ant-api03-…"} autoComplete="off"
            style={{ ...T.input, paddingRight: "40px", fontFamily: fonts.mono, fontSize: "12px" }}
            onFocus={onFocus} onBlur={onBlur} data-testid={`${integration}-key-input`} />
          <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide key" : "Show key"}
            style={{ position: "absolute", right: "10px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: colors.text.muted, display: "flex", padding: "4px" }}>
            {show ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        <p style={T.hint}>The key is never shown again after saving. Leave it blank to keep the saved key and only update the label.</p>
        <div style={{ display: "flex", gap: "8px", marginTop: "12px" }}>
          <button type="button" onClick={() => save(false)} disabled={busy} style={{ ...T.btnPrimary, opacity: busy ? 0.6 : 1 }}
            data-testid={`save-${integration}-key-btn`}>
            <Save size={13} /> {busy ? "Saving..." : `Save ${cfg.name} Key`}
          </button>
          {status?.set && (
            <button type="button" onClick={() => save(true)} disabled={busy} style={T.btnSecondary} data-testid={`remove-${integration}-key-btn`}>
              <Trash2 size={13} /> Remove Key
            </button>
          )}
        </div>
      </div>
      {showActivity && <KeyActivity key={`${instanceId}-${version}`} instanceId={instanceId} scope={integration} style={{ marginBottom: "20px" }} />}
    </>
  );
}
