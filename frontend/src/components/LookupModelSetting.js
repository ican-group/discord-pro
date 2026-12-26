import { useEffect, useState } from "react";
import api from "@/utils/api";
import { toast } from "sonner";
import { Cpu, Save } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";

// Spec 057: the model the GridScan agent uses for this workspace's on-chain lookups (web chat, Discord and
// the External API; Zendesk Drafts' on-chain check uses no model). "" = the agent's own model setting.
const OPTIONS = [
  { value: "", label: "Agent default", desc: "The GridScan agent's own setting (Sonnet 5.5)" },
  { value: "claude-haiku-5-5", label: "Claude Haiku 5.5", desc: "Fastest and cheapest" },
  { value: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", desc: "Balanced" },
  { value: "claude-opus-5-5", label: "Claude Opus 5.5", desc: "Most capable, most expensive" },
];

export default function LookupModelSetting({ instanceId }) {
  const [saved, setSaved] = useState(null);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get("/admin/bot-config").then(({ data }) => {
      setSaved(data?.gridscan_model || "");
      setChoice(data?.gridscan_model || "");
    }).catch(() => toast.error("Couldn’t load the lookup model setting"));
  }, [instanceId]);

  async function save() {
    setBusy(true);
    try {
      await api.put("/admin/bot-config", { gridscan_model: choice });
      setSaved(choice);
      toast.success(`On-chain lookups now use ${OPTIONS.find((o) => o.value === choice)?.label || choice}`);
    } catch (error) {
      const detail = error.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : "Failed to save the lookup model");
    } finally {
      setBusy(false);
    }
  }

  const current = OPTIONS.find((o) => o.value === saved);
  return (
    <div style={{ ...T.card, marginBottom: "20px" }} data-testid="lookup-model-settings">
      <p style={T.sectionTitle}>Model for on-chain lookups</p>
      <p style={T.sectionSub}>
        The model the GridScan agent uses for the live lookups it makes for this workspace: web chat, Discord and
        the External API. It is separate from the bot’s model on Bot Settings. The on-chain check in Zendesk
        Drafts uses no model, so this doesn’t affect it.
      </p>
      {saved !== null && (
        <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px", padding: "8px 12px",
          backgroundColor: colors.bg.base, border: `1px solid ${colors.border.subtle}`, borderRadius: "8px" }}>
          <Cpu size={12} color={colors.text.secondary} />
          <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: colors.text.secondary }} data-testid="lookup-model-current">
            Lookups use: {current ? current.label : saved}
          </span>
        </div>
      )}
      <label style={T.label} htmlFor="lookup-model-select">Model</label>
      <select id="lookup-model-select" value={choice} onChange={(e) => setChoice(e.target.value)} disabled={busy || saved === null}
        style={{ ...T.input, marginBottom: "6px", cursor: "pointer", colorScheme: "dark" }} onFocus={onFocus} onBlur={onBlur} data-testid="lookup-model-select">
        {OPTIONS.map((o) => <option key={o.value || "default"} value={o.value}>{o.label}: {o.desc}</option>)}
      </select>
      <p style={T.hint}>Lookups are mostly tool calls and data reading, so a smaller model often does well here.</p>
      <button type="button" onClick={save} disabled={busy || saved === null || choice === saved}
        style={{ ...T.btnPrimary, marginTop: "12px", opacity: busy || choice === saved ? 0.6 : 1 }} data-testid="save-lookup-model-btn">
        <Save size={13} /> {busy ? "Saving..." : "Save Lookup Model"}
      </button>
    </div>
  );
}
