import { useState, useEffect } from "react";
import api from "../utils/api";
import { useAuth } from "../context/AuthContext";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { Eye, EyeOff, Key } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "../theme";
import KeyActivity, { keyText } from "../components/KeyActivity";

// What each model does when no effort is sent (mirrors MODEL_DEFAULT_EFFORT in server.py).
const MODEL_DEFAULT_EFFORT = { "claude-sonnet-5-5": "high", "claude-opus-5-5": "medium", "claude-haiku-5-5": "medium" };
const EFFORT_LABEL = { low: "Low", medium: "Medium", high: "High" };
const MODELS = [
  { value: "claude-haiku-5-5", label: "Haiku" },
  { value: "claude-sonnet-5-5", label: "Sonnet" },
  { value: "claude-opus-5-5", label: "Opus" },
];
const EFFORTS = [
  { value: null, label: "Default" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];
const TABS = [["config", "Configuration"], ["usage", "Usage & activity"]];
const ACCENT = "#0A6CF5";   // the selected buttons, Save and the active tab (Bot Settings design)

const S = {
  title: { fontFamily: fonts.heading, fontSize: "20px", fontWeight: 600, color: colors.text.primary, margin: "0 0 8px" },
  desc: { fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, lineHeight: 1.6, margin: 0, maxWidth: "380px" },
  label: { display: "block", fontFamily: fonts.body, fontSize: "14px", fontWeight: 600, color: colors.text.primary, margin: "0 0 8px" },
  note: { fontFamily: fonts.body, fontSize: "13px", color: colors.text.secondary, margin: "10px 0 0", lineHeight: 1.5 },
  input: { ...T.input, height: "46px", fontSize: "15px", padding: "0 16px" },
  field: { maxWidth: "760px" },
};

// One settings row: what it is on the left, its fields on the right.
function Row({ title, desc, children, testId, first = false }) {
  return (
    <section data-testid={testId} className="grid gap-4 min-[900px]:grid-cols-[minmax(0,7fr)_minmax(0,13fr)]"
      style={{ padding: "28px 26px", borderTop: first ? "none" : `1px solid ${colors.border.subtle}` }}>
      <div>
        <h2 style={S.title}>{title}</h2>
        {desc && <p style={S.desc}>{desc}</p>}
      </div>
      <div style={{ minWidth: 0 }}>{children}</div>
    </section>
  );
}

// Joined buttons, one selected (filled blue).
function Segmented({ label, options, value, onChange, testPrefix }) {
  return (
    <div role="group" aria-label={label} style={{
      ...S.field, display: "grid", gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
      backgroundColor: colors.bg.panel, border: `1px solid ${colors.border.default}`, borderRadius: "10px",
    }}>
      {options.map((o, i) => {
        const active = value === o.value;
        const prevActive = i > 0 && value === options[i - 1].value;
        return (
          <button key={o.label} type="button" aria-pressed={active} title={o.title}
            data-testid={testPrefix ? `${testPrefix}-${o.label.toLowerCase().replace(/\s+/g, "-")}` : undefined}
            onClick={() => onChange(o.value)}
            style={{
              height: "46px", margin: "-1px", cursor: "pointer", fontFamily: fonts.body, fontSize: "15px",
              fontWeight: active ? 600 : 500, color: active ? colors.text.white : colors.text.primary,
              backgroundColor: active ? ACCENT : "transparent",
              border: active ? `1px solid ${colors.brand.light}` : "1px solid transparent",
              borderLeft: active ? `1px solid ${colors.brand.light}`
                : i > 0 && !prevActive ? `1px solid ${colors.border.default}` : "1px solid transparent",
              borderRadius: active ? "10px" : 0, transition: "background-color 0.2s, color 0.2s",
              position: active ? "relative" : "static", zIndex: active ? 1 : 0,
            }}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export default function BotSettings() {
  const { selectedInstance } = useAuth();
  const instanceId = selectedInstance?.id;
  const [tab, setTab] = useState("config");
  const [config, setConfig] = useState({ name: "", model: "claude-sonnet-5-5", effort: null, kb_focus: null });
  const [effortRec, setEffortRec] = useState(null);
  const [saving, setSaving] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [apiKeySet, setApiKeySet] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [apiKeyLabel, setApiKeyLabel] = useState("");
  const [apiKeyLast4, setApiKeyLast4] = useState(null);
  const [keyInUse, setKeyInUse] = useState(null);

  useEffect(() => {
    api.get(`/admin/bot-config`).then(r => {
      if (r.data) {
        setConfig({ name: r.data.name || "", model: r.data.model || "claude-sonnet-5-5", effort: r.data.effort || null, kb_focus: Number.isInteger(r.data.kb_focus) ? r.data.kb_focus : null });
        setApiKeySet(r.data.api_key_set || false);
        setApiKeyLabel(r.data.api_key_label || "");
        setApiKeyLast4(r.data.api_key_last4 || null);
        setKeyInUse(r.data.key_in_use || null);
        setApiKeyInput("");
      }
    }).catch(() => {});
    setEffortRec(null);
    api.get(`/admin/effort-recommendation`).then(r => setEffortRec(r.data)).catch(() => setEffortRec({ error: true }));
  }, [instanceId]);

  const save = async () => {
    if (!config.name.trim()) { toast.error("Bot name is required"); return; }
    setSaving(true);
    try {
      // "default" clears a saved effort so the model's own default applies.
      // "default" clears a saved Knowledge Base Focus so the current behaviour applies.
      const payload = { ...config, effort: config.effort || "default", kb_focus: Number.isInteger(config.kb_focus) ? config.kb_focus : "default" };
      if (apiKeyInput.trim()) payload.api_key = apiKeyInput.trim();
      payload.api_key_label = apiKeyLabel.trim();
      await api.put(`/admin/bot-config`, payload);
      const r = await api.get(`/admin/bot-config`);
      setApiKeySet(r.data?.api_key_set || false);
      setApiKeyLast4(r.data?.api_key_last4 || null);
      setKeyInUse(r.data?.key_in_use || null);
      setApiKeyInput("");
      toast.success("Settings saved");
    } catch { toast.error("Failed to save settings"); }
    finally { setSaving(false); }
  };

  const rec = effortRec && !effortRec.error && effortRec.recommended ? effortRec : null;
  const workload = rec?.stats && rec.stats.ticket > rec.stats.chat ? "Zendesk" : "chat";
  const efforts = EFFORTS.map(e => e.value ? e : { ...e, title: `The model's own default: ${EFFORT_LABEL[MODEL_DEFAULT_EFFORT[config.model] || "high"]}` });

  return (
    <div style={{ ...T.page, padding: "40px 48px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "24px", padding: "0 26px" }}>
        <div>
          <h1 style={{ ...T.h1, fontSize: "32px", margin: "0 0 8px" }}>Bot Settings</h1>
          <p style={{ fontFamily: fonts.body, fontSize: "15px", color: colors.text.secondary, margin: 0 }}>
            Configure your bot's identity, model, knowledge base, and API key for this workspace.
          </p>
        </div>
        <button type="button" onClick={save} disabled={saving} data-testid="save-settings-btn"
          style={{ ...T.btnPrimary, background: ACCENT, boxShadow: "none", padding: "12px 30px",
            fontSize: "15px", fontWeight: 600, borderRadius: "8px", opacity: saving ? 0.6 : 1, flexShrink: 0 }}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>

      <div role="tablist" aria-label="Bot Settings" style={{ display: "flex", gap: "16px", marginTop: "28px", padding: "0 26px",
        borderBottom: `1px solid ${colors.border.default}` }}>
        {TABS.map(([id, label]) => {
          const active = tab === id;
          return (
            <button key={id} type="button" role="tab" aria-selected={active} data-testid={`bot-settings-tab-${id}`}
              onClick={() => setTab(id)} style={{
                padding: "12px 6px 14px", background: "none", border: "none", cursor: "pointer", marginBottom: "-1px",
                fontFamily: fonts.body, fontSize: "17px", fontWeight: active ? 600 : 400,
                color: active ? colors.text.primary : colors.text.secondary,
                borderBottom: `3px solid ${active ? ACCENT : "transparent"}`, borderRadius: "2px",
              }}>
              {label}
            </button>
          );
        })}
      </div>

      {tab === "config" && (
        <div>
          <Row first title="Identity" desc="The bot's name, model, and how it uses the knowledge base, for every integration." testId="identity-section">
            <label style={S.label} htmlFor="bot-name">Bot name</label>
            <input id="bot-name" style={{ ...S.input, ...S.field }} value={config.name} onChange={e => setConfig(p => ({ ...p, name: e.target.value }))}
              placeholder="e.g. Aria, SupportBot, Max" data-testid="bot-name-input" onFocus={onFocus} onBlur={onBlur} />
            <p style={S.note}>
              Persona, custom instructions and tone training are set for each integration:{" "}
              <Link to="/admin/discord">Discord Settings</Link> (also used by web chat and the External API) and{" "}
              <Link to="/admin/zendesk-settings">Zendesk Settings</Link>.
            </p>
          </Row>

          <Row title="Model & effort" testId="model-section"
            desc="Choose the AI model and effort level. Haiku is fastest and cheapest, Opus gives the best answers but costs more.">
            <span style={S.label}>AI model</span>
            <Segmented label="AI model" options={MODELS} value={config.model} testPrefix="model"
              onChange={v => setConfig(p => ({ ...p, model: v }))} />
            <span style={{ ...S.label, marginTop: "22px" }}>Effort</span>
            <Segmented label="Effort" options={efforts} value={config.effort || null} testPrefix="effort"
              onChange={v => setConfig(p => ({ ...p, effort: v }))} />
            {rec && (
              <p style={S.note} data-testid="effort-recommendation" title={rec.reason}>
                {EFFORT_LABEL[rec.recommended]} is recommended for your recent {workload} workload.
                {rec.confidence === "low" && " (Limited usage data.)"}
                {config.effort !== rec.recommended && (
                  <> <button type="button" onClick={() => setConfig(p => ({ ...p, effort: rec.recommended }))}
                    data-testid="use-recommended-effort" style={{ background: "none", border: "none", padding: 0, cursor: "pointer",
                      color: colors.brand.light, fontFamily: fonts.body, fontSize: "13px", textDecoration: "underline" }}>
                    Use {EFFORT_LABEL[rec.recommended]}
                  </button></>
                )}
              </p>
            )}
            {effortRec?.error && <p style={S.note}>Couldn’t load an effort recommendation.</p>}
          </Row>

          <Row title="Knowledge base" testId="kb-focus"
            desc="How strongly answers rely on your knowledge base. Live API lookups work the same at every setting.">
            <span style={S.label}>Knowledge base focus</span>
            <Segmented label="Knowledge Base Focus" testPrefix="kb-focus"
              options={[{ value: false, label: "Not set" }, { value: true, label: "Set" }]}
              value={Number.isInteger(config.kb_focus)}
              onChange={set => setConfig(p => ({ ...p, kb_focus: set ? (Number.isInteger(p.kb_focus) ? p.kb_focus : 50) : null }))} />
            {Number.isInteger(config.kb_focus) ? (
              <div style={{ ...S.field, marginTop: "16px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  <input type="range" min="0" max="100" step="1" value={config.kb_focus} aria-label="Knowledge Base Focus percentage"
                    onChange={e => setConfig(p => ({ ...p, kb_focus: Number(e.target.value) }))} data-testid="kb-focus-slider" style={{ flex: 1 }} />
                  <input type="number" min="0" max="100" value={config.kb_focus} aria-label="Knowledge Base Focus percentage value"
                    onChange={e => { const n = Math.round(Number(e.target.value)); if (!Number.isNaN(n)) setConfig(p => ({ ...p, kb_focus: Math.min(100, Math.max(0, n)) })); }}
                    data-testid="kb-focus-value" style={{ ...T.input, width: "76px" }} onFocus={onFocus} onBlur={onBlur} />
                  <span style={{ fontFamily: fonts.mono, fontSize: "12px", color: colors.text.secondary }}>%</span>
                </div>
                <p style={S.note} data-testid="kb-focus-explainer">
                  {config.kb_focus === 0 ? "0%: answers from general knowledge; knowledge base entries are optional reference."
                    : config.kb_focus === 100 ? "100%: factual answers must come from the knowledge base or live API results. If neither covers part of a question, the bot says so briefly."
                    : `${config.kb_focus}%: favours relevant knowledge base content${config.kb_focus > 66 ? " strongly" : config.kb_focus <= 33 ? " lightly" : ""}; general knowledge fills the gaps.`}
                </p>
              </div>
            ) : (
              <p style={S.note}>Not set: the bot answers from the knowledge base and asks before using general knowledge.</p>
            )}
          </Row>

          <Row title="Anthropic API key" testId="api-key-section"
            desc="The Anthropic account that pays for this workspace's Claude calls: Discord, web chat, the External API, Zendesk and the ZD agent.">
            {keyInUse && (
              <div data-testid="key-in-use" style={{ ...S.field, display: "flex", alignItems: "center", gap: "8px", marginBottom: "18px", padding: "10px 14px",
                backgroundColor: apiKeySet ? "rgba(34,197,94,0.08)" : colors.bg.panel,
                border: `1px solid ${apiKeySet ? "rgba(34,197,94,0.2)" : colors.border.default}`, borderRadius: "10px" }}>
                <Key size={13} color={apiKeySet ? colors.brand.success : colors.text.secondary} />
                <span style={{ fontFamily: fonts.body, fontSize: "13px", color: apiKeySet ? colors.brand.success : colors.text.secondary }}>
                  In use: {keyText(keyInUse)} ({apiKeySet ? "this workspace's own key" : keyInUse.set ? "server-wide key" : "no key configured"})
                </span>
              </div>
            )}
            <label style={S.label} htmlFor="api-key-label">Key label</label>
            <input id="api-key-label" value={apiKeyLabel} onChange={e => setApiKeyLabel(e.target.value)} maxLength={80}
              placeholder="Which Anthropic account this key belongs to, e.g. Nassau Engineering"
              style={{ ...S.input, ...S.field, marginBottom: "18px" }} onFocus={onFocus} onBlur={onBlur} data-testid="api-key-label-input" />
            <label style={S.label} htmlFor="api-key">{apiKeySet ? "Replace key" : "Key"}</label>
            <div style={{ ...S.field, position: "relative" }}>
              <input id="api-key" type={showApiKey ? "text" : "password"} value={apiKeyInput} onChange={e => setApiKeyInput(e.target.value)}
                placeholder={apiKeySet ? "Enter new key to replace…" : "sk-ant-api03-…"} autoComplete="off"
                style={{ ...S.input, paddingRight: "44px", fontFamily: fonts.mono, fontSize: "13px" }} onFocus={onFocus} onBlur={onBlur} />
              <button type="button" onClick={() => setShowApiKey(v => !v)} aria-label={showApiKey ? "Hide key" : "Show key"}
                style={{ position: "absolute", right: "12px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: colors.text.muted, display: "flex", padding: "4px" }}>
                {showApiKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            <p style={S.note}>{apiKeySet && apiKeyLast4 ? `Saved key ends in …${apiKeyLast4}. ` : ""}Leave blank to {apiKeySet ? "keep the saved key" : "use the server-wide key"}. The key is never shown again after saving.</p>
          </Row>
        </div>
      )}

      {tab === "usage" && (
        <div style={{ marginTop: "28px" }}>
          {instanceId && <KeyActivity key={instanceId} instanceId={instanceId} />}
        </div>
      )}
    </div>
  );
}
