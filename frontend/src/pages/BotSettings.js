import { useState, useEffect } from "react";
import api from "../utils/api";
import { useAuth } from "../context/AuthContext";
import { toast } from "sonner";
import { Link, useSearchParams } from "react-router-dom";
import { Activity, Bot, BookOpen, Cpu, Eye, EyeOff, Gauge, Key, SlidersHorizontal, Sparkles } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "../theme";
import KeyActivity, { keyText, MODEL_NAMES } from "../components/KeyActivity";
import { ACCENT, TAB_SCALE, PAGE_COLUMN, S, RadioCard, Row, Pill, Expandable, PageHeader, TabBar, SummaryItem, SummaryDivider } from "../components/SettingsUI";

// What each model does when no effort is sent (mirrors MODEL_DEFAULT_EFFORT in server.py).
const MODEL_DEFAULT_EFFORT = { "claude-sonnet-5-5": "high", "claude-opus-5-5": "medium", "claude-haiku-5-5": "medium" };
const EFFORT_LABEL = { low: "Low", medium: "Medium", high: "High" };
const MODELS = [
  { value: "claude-haiku-5-5", label: "Haiku", desc: "Fastest and cheapest" },
  { value: "claude-sonnet-5-5", label: "Sonnet", desc: "Balanced" },
  { value: "claude-opus-5-5", label: "Opus", desc: "Best answers, costs more" },
];
const TABS = [
  { id: "config", label: "Configuration", icon: SlidersHorizontal },
  { id: "usage", label: "Usage & activity", icon: Activity },
];
const input = { ...T.input, height: "46px", fontSize: "15px", padding: "0 16px" };
const note = { fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, margin: "12px 0 0", lineHeight: 1.55 };
const fieldLabel = { display: "block", fontFamily: fonts.body, fontSize: "15px", fontWeight: 600, color: colors.text.primary, margin: "0 0 8px" };

export default function BotSettings() {
  const { user, selectedInstance } = useAuth();
  // Spec 053: everyone sees Usage & activity; a regular user sees only the calls they started.
  const tabs = TABS;
  const admin = user?.role === "superadmin";
  const instanceId = selectedInstance?.id;
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTabState] = useState(() => (tabs.some(t => t.id === searchParams.get("tab")) ? searchParams.get("tab") : "config"));
  const setTab = (id) => { setTabState(id); setSearchParams(id === "config" ? {} : { tab: id }, { replace: true }); };
  const [keyOpen, setKeyOpen] = useState(false);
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
  const modelDefault = EFFORT_LABEL[MODEL_DEFAULT_EFFORT[config.model] || "high"];
  const efforts = [
    { value: null, label: "Default", desc: `Model default: ${modelDefault}` },
    { value: "low", label: "Low", desc: "Quickest and cheapest" },
    { value: "medium", label: "Medium", desc: "Balanced" },
    { value: "high", label: "High", desc: "Most careful" },
  ];
  const effortText = config.effort ? EFFORT_LABEL[config.effort] : `Default (${modelDefault})`;
  const focusSet = Number.isInteger(config.kb_focus);

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<Bot size={40} color={colors.brand.lighter} />} title="Bot Settings"
        subtitle="Configure your bot's identity, model, knowledge base, and API key for this workspace."
        onSave={save} saving={saving} saveTestId="save-settings-btn" />

      {/* Bot, model and key */}
      <div style={{ ...S.card, marginTop: "28px", padding: "18px 26px", display: "flex", alignItems: "center", gap: "20px", flexWrap: "wrap" }} data-testid="bot-summary">
        <SummaryItem icon={<Sparkles size={24} color={colors.brand.lighter} />} value={config.name || "Unnamed bot"} />
        <SummaryDivider />
        <SummaryItem icon={<Cpu size={24} color={colors.text.primary} />} label="Model"
          value={`${MODEL_NAMES[config.model] || config.model} · ${effortText} effort`} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<Key size={22} color={colors.text.primary} />} label="API key in use" value={keyInUse ? keyText(keyInUse) : "—"} />
        </div>
        <button type="button" onClick={() => setTab("usage")} data-testid="view-usage-btn"
          style={{ display: "flex", alignItems: "center", gap: "10px", padding: "12px 22px", background: "none", cursor: "pointer",
            border: `1.5px solid ${ACCENT}`, borderRadius: "10px", color: colors.brand.light, fontFamily: fonts.body, fontSize: "17px", fontWeight: 600 }}>
          <Activity size={20} /> {admin ? "View usage" : "View my usage"}
        </button>
      </div>

      <TabBar label="Bot Settings" tabs={tabs} value={tab} onChange={setTab} testPrefix="bot-settings-tab" />

      {tab === "config" && (
        <div style={{ marginTop: "30px" }}>
          <div style={{ ...S.card, padding: "6px 28px" }}>
            <Row first icon={Bot} title="Identity" desc="The bot's name, for every integration." testId="identity-section">
              <label style={fieldLabel} htmlFor="bot-name">Bot name</label>
              <input id="bot-name" style={input} value={config.name} onChange={e => setConfig(p => ({ ...p, name: e.target.value }))}
                placeholder="e.g. Aria, SupportBot, Max" data-testid="bot-name-input" onFocus={onFocus} onBlur={onBlur} />
              <p style={note}>
                Persona, custom instructions and tone training are set for each integration:{" "}
                <Link to="/admin/discord?tab=persona">Discord Settings</Link> (also used by web chat and the External API) and{" "}
                <Link to="/admin/zendesk-settings">Zendesk Settings</Link>.
              </p>
            </Row>

            <Row icon={Cpu} title="AI model" desc="Haiku is fastest and cheapest, Opus gives the best answers but costs more." testId="model-section">
              <div role="radiogroup" aria-label="AI model" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "18px" }}>
                {MODELS.map(m => (
                  <RadioCard key={m.value} active={config.model === m.value} label={m.label} desc={m.desc}
                    onClick={() => setConfig(p => ({ ...p, model: m.value }))} testId={`model-${m.label.toLowerCase()}`} />
                ))}
              </div>
            </Row>

            <Row icon={Gauge} title="Effort" desc="How much the model thinks before replying. Lower is quicker and cheaper." testId="effort-section">
              <div role="radiogroup" aria-label="Effort" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "14px" }}>
                {efforts.map(e => (
                  <RadioCard key={e.label} active={(config.effort || null) === e.value} label={e.label} desc={e.desc}
                    onClick={() => setConfig(p => ({ ...p, effort: e.value }))} testId={`effort-${e.label.toLowerCase()}`} />
                ))}
              </div>
              {rec && (
                <p style={note} data-testid="effort-recommendation" title={rec.reason}>
                  {EFFORT_LABEL[rec.recommended]} is recommended for your recent {workload} workload.
                  {rec.confidence === "low" && " (Limited usage data.)"}
                  {config.effort !== rec.recommended && (
                    <> <button type="button" onClick={() => setConfig(p => ({ ...p, effort: rec.recommended }))}
                      data-testid="use-recommended-effort" style={{ background: "none", border: "none", padding: 0, cursor: "pointer",
                        color: colors.brand.light, fontFamily: fonts.body, fontSize: "14px", textDecoration: "underline" }}>
                      Use {EFFORT_LABEL[rec.recommended]}
                    </button></>
                  )}
                </p>
              )}
              {effortRec?.error && <p style={note}>Couldn’t load an effort recommendation.</p>}
            </Row>

            <Row icon={BookOpen} title="Knowledge base focus" desc="How strongly answers rely on your knowledge base. Live API lookups work the same at every setting." testId="kb-focus">
              <div role="radiogroup" aria-label="Knowledge Base Focus" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "18px" }}>
                <RadioCard active={!focusSet} label="Not set" desc="Knowledge base first, asks before general knowledge"
                  onClick={() => setConfig(p => ({ ...p, kb_focus: null }))} testId="kb-focus-unset" />
                <RadioCard active={focusSet} label="Set" desc="Choose a percentage"
                  onClick={() => setConfig(p => ({ ...p, kb_focus: Number.isInteger(p.kb_focus) ? p.kb_focus : 50 }))} testId="kb-focus-set" />
              </div>
              {focusSet && (
                <div style={{ marginTop: "16px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                    <input type="range" min="0" max="100" step="1" value={config.kb_focus} aria-label="Knowledge Base Focus percentage"
                      onChange={e => setConfig(p => ({ ...p, kb_focus: Number(e.target.value) }))} data-testid="kb-focus-slider" style={{ flex: 1 }} />
                    <input type="number" min="0" max="100" value={config.kb_focus} aria-label="Knowledge Base Focus percentage value"
                      onChange={e => { const n = Math.round(Number(e.target.value)); if (!Number.isNaN(n)) setConfig(p => ({ ...p, kb_focus: Math.min(100, Math.max(0, n)) })); }}
                      data-testid="kb-focus-value" style={{ ...T.input, width: "80px" }} onFocus={onFocus} onBlur={onBlur} />
                    <span style={{ fontFamily: fonts.mono, fontSize: "13px", color: colors.text.secondary }}>%</span>
                  </div>
                  <p style={note} data-testid="kb-focus-explainer">
                    {config.kb_focus === 0 ? "0%: answers from general knowledge; knowledge base entries are optional reference."
                      : config.kb_focus === 100 ? "100%: factual answers must come from the knowledge base or live API results. If neither covers part of a question, the bot says so briefly."
                      : `${config.kb_focus}%: favours relevant knowledge base content${config.kb_focus > 66 ? " strongly" : config.kb_focus <= 33 ? " lightly" : ""}; general knowledge fills the gaps.`}
                  </p>
                </div>
              )}
            </Row>
          </div>

          <Expandable icon={Key} title="Anthropic API key"
            desc="The account that pays for this workspace's Claude calls: Discord, web chat, the External API, Zendesk and the ZD agent."
            pill={apiKeySet ? <Pill tone="ok" testId="api-key-pill">Workspace key{apiKeyLast4 ? ` …${apiKeyLast4}` : ""}</Pill>
              : <Pill tone="off" testId="api-key-pill">{keyInUse?.set ? "Server key" : "No key"}</Pill>}
            open={keyOpen} onToggle={() => setKeyOpen(v => !v)} testId="api-key-section">
            <div style={{ paddingTop: "20px" }}>
              {keyInUse && (
                <div data-testid="key-in-use" style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "18px", padding: "10px 14px",
                  backgroundColor: apiKeySet ? "rgba(34,197,94,0.08)" : colors.bg.panel,
                  border: `1px solid ${apiKeySet ? "rgba(34,197,94,0.2)" : colors.border.default}`, borderRadius: "10px" }}>
                  <Key size={14} color={apiKeySet ? colors.brand.success : colors.text.secondary} />
                  <span style={{ fontFamily: fonts.body, fontSize: "14px", color: apiKeySet ? colors.brand.success : colors.text.secondary }}>
                    In use: {keyText(keyInUse)} ({apiKeySet ? "this workspace's own key" : keyInUse.set ? "server-wide key" : "no key configured"})
                  </span>
                </div>
              )}
              <label style={fieldLabel} htmlFor="api-key-label">Key label</label>
              <input id="api-key-label" value={apiKeyLabel} onChange={e => setApiKeyLabel(e.target.value)} maxLength={80}
                placeholder="Which Anthropic account this key belongs to, e.g. Nassau Engineering"
                style={{ ...input, marginBottom: "18px" }} onFocus={onFocus} onBlur={onBlur} data-testid="api-key-label-input" />
              <label style={fieldLabel} htmlFor="api-key">{apiKeySet ? "Replace key" : "Key"}</label>
              <div style={{ position: "relative" }}>
                <input id="api-key" type={showApiKey ? "text" : "password"} value={apiKeyInput} onChange={e => setApiKeyInput(e.target.value)}
                  placeholder={apiKeySet ? "Enter new key to replace…" : "sk-ant-api03-…"} autoComplete="off"
                  style={{ ...input, paddingRight: "44px", fontFamily: fonts.mono, fontSize: "13px" }} onFocus={onFocus} onBlur={onBlur} />
                <button type="button" onClick={() => setShowApiKey(v => !v)} aria-label={showApiKey ? "Hide key" : "Show key"}
                  style={{ position: "absolute", right: "12px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: colors.text.muted, display: "flex", padding: "4px" }}>
                  {showApiKey ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              <p style={note}>{apiKeySet && apiKeyLast4 ? `Saved key ends in …${apiKeyLast4}. ` : ""}Leave blank to {apiKeySet ? "keep the saved key" : "use the server-wide key"}. The key is never shown again after saving. Saved with Save changes.</p>
            </div>
          </Expandable>
        </div>
      )}

      {tab === "usage" && (
        <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="bot-usage-tab">
          {instanceId && <KeyActivity key={instanceId} instanceId={instanceId} />}
        </div>
      )}
     </div>
    </div>
  );
}
