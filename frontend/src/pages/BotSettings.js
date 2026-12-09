import { useState, useEffect } from "react";
import api from "../utils/api";
import { useAuth } from "../context/AuthContext";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { Save, Eye, EyeOff, Cpu, Key, Lightbulb } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "../theme";
import KeyActivity, { keyText } from "../components/KeyActivity";

// What each model does when no effort is sent (mirrors MODEL_DEFAULT_EFFORT in server.py).
const MODEL_DEFAULT_EFFORT = { "claude-sonnet-5-5": "high", "claude-opus-5-5": "medium", "claude-haiku-5-5": "medium" };
const EFFORT_LABEL = { low: "Low", medium: "Medium", high: "High" };

export default function BotSettings() {
  const { selectedInstance } = useAuth();
  const instanceId = selectedInstance?.id;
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

  return (
    <div style={T.page}>
      <p style={T.overline}>Configuration</p>
      <h1 style={T.h1}>Bot Settings</h1>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: "24px", alignItems: "start" }}>
        <div>
          <p style={{ ...T.sectionSub, marginBottom: "20px" }}>Persona, custom instructions and tone training are set for each integration:
            {" "}<Link to="/admin/discord">Discord Settings</Link> (also used by web chat and the External API) and
            {" "}<Link to="/admin/zendesk-settings">Zendesk Settings</Link>.</p>
          <div style={{ ...T.card, marginBottom: "20px" }}>
            <p style={T.sectionTitle}>Identity</p>
            <p style={T.sectionSub}>The bot's name, model and how it uses the knowledge base, for every integration.</p>
            <div style={{ marginBottom: "18px" }}>
              <label style={T.label}>Bot Name *</label>
              <input style={T.input} value={config.name} onChange={e => setConfig(p => ({ ...p, name: e.target.value }))}
                placeholder="e.g. Aria, SupportBot, Max" data-testid="bot-name-input" onFocus={onFocus} onBlur={onBlur} />
              <p style={T.hint}>How the bot introduces itself.</p>
            </div>
            <div style={{ marginBottom: "18px" }}>
              <label style={T.label}>AI Model</label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px" }}>
                {[
                  { value: "claude-haiku-5-5", label: "Haiku", sub: "Fast · Cheapest" },
                  { value: "claude-sonnet-5-5", label: "Sonnet", sub: "Balanced" },
                  { value: "claude-opus-5-5", label: "Opus", sub: "Most capable" },
                ].map(({ value, label, sub }) => {
                  const active = config.model === value;
                  return (
                    <button key={value} onClick={() => setConfig(p => ({ ...p, model: value }))}
                      style={{
                        padding: "10px 8px", borderRadius: "8px", border: `1px solid ${active ? colors.brand.light : colors.border.default}`,
                        backgroundColor: active ? "rgba(59,130,246,0.1)" : colors.bg.panel,
                        cursor: "pointer", textAlign: "center", transition: "all 0.2s",
                      }}>
                      <div style={{ display: "flex", justifyContent: "center", marginBottom: "4px" }}>
                        <Cpu size={13} color={active ? colors.brand.light : colors.text.muted} />
                      </div>
                      <p style={{ fontFamily: fonts.body, fontSize: "12px", fontWeight: "600", color: active ? colors.brand.light : colors.text.primary, margin: 0 }}>{label}</p>
                      <p style={{ fontFamily: fonts.mono, fontSize: "9px", color: colors.text.muted, margin: "2px 0 0", textTransform: "uppercase", letterSpacing: "0.08em" }}>{sub}</p>
                    </button>
                  );
                })}
              </div>
              <p style={T.hint}>Haiku is fastest and cheapest. Opus gives the best answers but costs more.</p>
            </div>

            <div style={{ marginBottom: "18px" }}>
              <label style={T.label}>Effort</label>
              <div role="group" aria-label="Effort" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(90px, 1fr))", gap: "8px" }}>
                {[
                  { value: null, label: "Default", sub: `Model: ${MODEL_DEFAULT_EFFORT[config.model] || "high"}` },
                  { value: "low", label: "Low", sub: "Quickest · Cheapest" },
                  { value: "medium", label: "Medium", sub: "Balanced" },
                  { value: "high", label: "High", sub: "Most careful" },
                ].map(({ value, label, sub }) => {
                  const active = (config.effort || null) === value;
                  return (
                    <button key={label} type="button" aria-pressed={active} data-testid={`effort-${label.toLowerCase()}`}
                      onClick={() => setConfig(p => ({ ...p, effort: value }))}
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
              <p style={T.hint}>How much the model thinks before replying. Lower is quicker and cheaper; higher reads harder questions more carefully.</p>

              {effortRec && !effortRec.error && (
                <div data-testid="effort-recommendation" style={{ marginTop: "10px", padding: "10px 14px", backgroundColor: "rgba(59,130,246,0.05)", border: "1px solid rgba(59,130,246,0.15)", borderRadius: "10px" }}>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <Lightbulb size={12} color={colors.brand.blue} style={{ flexShrink: 0, marginTop: "2px" }} />
                    <div style={{ minWidth: 0 }}>
                      <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.primary, margin: 0, fontWeight: "600" }}>
                        Recommended: {EFFORT_LABEL[effortRec.recommended]}
                        {effortRec.confidence === "low" && <span style={{ fontWeight: "400", color: colors.text.muted }}> · limited usage data</span>}
                      </p>
                      <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.secondary, margin: "4px 0 0", lineHeight: "1.5" }}>{effortRec.reason}</p>
                      <p style={{ fontFamily: fonts.mono, fontSize: "10px", color: colors.text.muted, margin: "6px 0 0" }}>
                        Last {effortRec.window_days} days: {effortRec.stats.total} requests · {effortRec.stats.chat} chat · {effortRec.stats.ticket} Zendesk
                        {effortRec.stats.total > 0 && ` · ${Math.round(effortRec.stats.fallback_rate * 100)}% used backup model`}
                      </p>
                      {config.effort !== effortRec.recommended ? (
                        <button type="button" onClick={() => setConfig(p => ({ ...p, effort: effortRec.recommended }))}
                          data-testid="use-recommended-effort" style={{ ...T.btnGhost, fontSize: "12px", marginTop: "8px" }}>
                          Use {EFFORT_LABEL[effortRec.recommended]}
                        </button>
                      ) : (
                        <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.brand.success, margin: "8px 0 0" }}>Selected</p>
                      )}
                    </div>
                  </div>
                </div>
              )}
              {effortRec?.error && <p style={T.hint}>Couldn’t load an effort recommendation.</p>}
            </div>

            <div style={{ marginBottom: "18px" }} data-testid="kb-focus">
              <label style={T.label}>Knowledge Base Focus</label>
              <div role="group" aria-label="Knowledge Base Focus" style={{ display: "flex", gap: "8px", marginBottom: "10px" }}>
                {[{ set: false, label: "Not set", sub: "Current behaviour" }, { set: true, label: "Set", sub: "Choose a percentage" }].map(({ set, label, sub }) => {
                  const active = Number.isInteger(config.kb_focus) === set;
                  return (
                    <button key={label} type="button" aria-pressed={active} data-testid={`kb-focus-${set ? "set" : "unset"}`}
                      onClick={() => setConfig(p => ({ ...p, kb_focus: set ? (Number.isInteger(p.kb_focus) ? p.kb_focus : 50) : null }))}
                      style={{ flex: 1, padding: "8px", borderRadius: "8px", border: `1px solid ${active ? colors.brand.light : colors.border.default}`,
                        backgroundColor: active ? "rgba(59,130,246,0.1)" : colors.bg.panel, cursor: "pointer", textAlign: "center" }}>
                      <p style={{ fontFamily: fonts.body, fontSize: "12px", fontWeight: "600", color: active ? colors.brand.light : colors.text.primary, margin: 0 }}>{label}</p>
                      <p style={{ fontFamily: fonts.mono, fontSize: "9px", color: colors.text.muted, margin: "2px 0 0", textTransform: "uppercase", letterSpacing: "0.08em" }}>{sub}</p>
                    </button>
                  );
                })}
              </div>
              {Number.isInteger(config.kb_focus) && (
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                    <input type="range" min="0" max="100" step="1" value={config.kb_focus} aria-label="Knowledge Base Focus percentage"
                      onChange={e => setConfig(p => ({ ...p, kb_focus: Number(e.target.value) }))} data-testid="kb-focus-slider" style={{ flex: 1 }} />
                    <input type="number" min="0" max="100" value={config.kb_focus} aria-label="Knowledge Base Focus percentage value"
                      onChange={e => { const n = Math.round(Number(e.target.value)); if (!Number.isNaN(n)) setConfig(p => ({ ...p, kb_focus: Math.min(100, Math.max(0, n)) })); }}
                      data-testid="kb-focus-value" style={{ ...T.input, width: "72px" }} onFocus={onFocus} onBlur={onBlur} />
                    <span style={{ fontFamily: fonts.mono, fontSize: "12px", color: colors.text.secondary }}>%</span>
                  </div>
                  <p style={T.hint} data-testid="kb-focus-explainer">
                    {config.kb_focus === 0 ? "0%: answers from general knowledge; knowledge base entries are optional reference."
                      : config.kb_focus === 100 ? "100%: factual answers must come from the knowledge base or live API results. If neither covers part of a question, the bot says so briefly."
                      : `${config.kb_focus}%: favours relevant knowledge base content${config.kb_focus > 66 ? " strongly" : config.kb_focus <= 33 ? " lightly" : ""}; general knowledge fills the gaps.`}
                  </p>
                </div>
              )}
              {!Number.isInteger(config.kb_focus) && <p style={T.hint}>Not set: the bot answers from the knowledge base and asks before using general knowledge, as it does today.</p>}
              <p style={T.hint}>Live API lookups (API Integrations) work the same at every setting.</p>
            </div>

          </div>

          <div style={{ ...T.card, marginBottom: "20px" }}>
            <p style={T.sectionTitle}>Anthropic API Key</p>
            <p style={T.sectionSub}>The Anthropic account that pays for this workspace's Claude calls: Discord, web chat, the External API, Zendesk and the ZD agent.</p>
            {keyInUse && (
              <div data-testid="key-in-use" style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px", padding: "8px 12px", backgroundColor: apiKeySet ? "rgba(34,197,94,0.08)" : colors.bg.base, border: `1px solid ${apiKeySet ? "rgba(34,197,94,0.2)" : colors.border.subtle}`, borderRadius: "8px" }}>
                <Key size={12} color={apiKeySet ? colors.brand.success : colors.text.secondary} />
                <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: apiKeySet ? colors.brand.success : colors.text.secondary }}>
                  In use: {keyText(keyInUse)} ({apiKeySet ? "this workspace's own key" : keyInUse.set ? "server-wide key" : "no key configured"})
                </span>
              </div>
            )}
            <label style={T.label}>Key label</label>
            <input value={apiKeyLabel} onChange={e => setApiKeyLabel(e.target.value)} maxLength={80}
              placeholder="Which Anthropic account this key belongs to, e.g. Nassau Engineering"
              style={{ ...T.input, marginBottom: "12px" }} onFocus={onFocus} onBlur={onBlur} data-testid="api-key-label-input" />
            <div style={{ position: "relative" }}>
              <input
                type={showApiKey ? "text" : "password"}
                value={apiKeyInput}
                onChange={e => setApiKeyInput(e.target.value)}
                placeholder={apiKeySet ? "Enter new key to replace…" : "sk-ant-api03-…"}
                style={{ ...T.input, paddingRight: "40px", fontFamily: fonts.mono, fontSize: "12px" }}
                onFocus={onFocus} onBlur={onBlur}
                autoComplete="off"
              />
              <button onClick={() => setShowApiKey(v => !v)}
                style={{ position: "absolute", right: "10px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: colors.text.muted, display: "flex", padding: "4px" }}>
                {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
            <p style={T.hint}>{apiKeySet && apiKeyLast4 ? `Saved key ends in …${apiKeyLast4}. ` : ""}Leave blank to {apiKeySet ? "keep the saved key" : "use the server-wide key"}. The key is never shown again after saving. Saved on "Save All Settings".</p>
          </div>

          <div style={{ display: "flex", gap: "12px" }}>
            <button onClick={save} disabled={saving} data-testid="save-settings-btn"
              style={{ ...T.btnPrimary, opacity: saving ? 0.6 : 1 }}>
              <Save size={13} /> {saving ? "Saving..." : "Save All Settings"}
            </button>
          </div>
        </div>

        {/* RIGHT: what the API key is spent on */}
        <div>
          {instanceId && <KeyActivity key={instanceId} instanceId={instanceId} />}
        </div>
      </div>
    </div>
  );
}
