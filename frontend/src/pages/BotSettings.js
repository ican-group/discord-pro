import { useState, useEffect } from "react";
import api from "../utils/api";
import { useAuth } from "../context/AuthContext";
import { toast } from "sonner";
import { Save, Eye, EyeOff, Plus, X, ExternalLink, MessageSquare, Lightbulb, Cpu, Key } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "../theme";

// What each model does when no effort is sent (mirrors MODEL_DEFAULT_EFFORT in server.py).
const MODEL_DEFAULT_EFFORT = { "claude-sonnet-5-5": "high", "claude-opus-5-5": "medium", "claude-haiku-5-5": "medium" };
const EFFORT_LABEL = { low: "Low", medium: "Medium", high: "High" };

export default function BotSettings() {
  const { selectedInstance } = useAuth();
  const instanceId = selectedInstance?.id;
  const [config, setConfig] = useState({ name: "", persona: "", custom_instructions: "", zendesk_summary_instructions: "", tone_instructions: "", manual_tone_examples: [], model: "claude-sonnet-5-5", effort: null, kb_focus: null, zendesk_ticket_engine: "builtin" });
  const [effortRec, setEffortRec] = useState(null);
  const [saving, setSaving] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [apiKeySet, setApiKeySet] = useState(false);
  const [ticketAgentAvailable, setTicketAgentAvailable] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [approvedCount, setApprovedCount] = useState(0);
  const [newEx, setNewEx] = useState({ label: "", user_msg: "", bot_msg: "" });
  const [showAddForm, setShowAddForm] = useState(false);

  useEffect(() => {
    api.get(`/admin/bot-config`).then(r => {
      if (r.data) {
        setConfig({ name: r.data.name || "", persona: r.data.persona || "", custom_instructions: r.data.custom_instructions || "", zendesk_summary_instructions: r.data.zendesk_summary_instructions || "", tone_instructions: r.data.tone_instructions || "", manual_tone_examples: r.data.manual_tone_examples || [], model: r.data.model || "claude-sonnet-5-5", effort: r.data.effort || null, kb_focus: Number.isInteger(r.data.kb_focus) ? r.data.kb_focus : null, zendesk_ticket_engine: r.data.zendesk_ticket_engine === "external" ? "external" : "builtin" });
        setTicketAgentAvailable(Boolean(r.data.ticket_agent_available));
        setApiKeySet(r.data.api_key_set || false);
        setApiKeyInput("");
      }
    }).catch(() => {});
    setEffortRec(null);
    api.get(`/admin/effort-recommendation`).then(r => setEffortRec(r.data)).catch(() => setEffortRec({ error: true }));
    api.get(`/analytics/overview`).then(r => setApprovedCount(r.data?.approved_for_training ?? 0)).catch(() => {});
  }, [instanceId]);

  const save = async () => {
    if (!config.name.trim()) { toast.error("Bot name is required"); return; }
    if (!config.persona.trim()) { toast.error("Persona description is required"); return; }
    setSaving(true);
    try {
      // "default" clears a saved effort so the model's own default applies.
      // "default" clears a saved Knowledge Base Focus so the current behaviour applies.
      const payload = { ...config, effort: config.effort || "default", kb_focus: Number.isInteger(config.kb_focus) ? config.kb_focus : "default" };
      if (apiKeyInput.trim()) payload.api_key = apiKeyInput.trim();
      // Spec 027: only send the choice when this server offers the agent.
      if (!ticketAgentAvailable) delete payload.zendesk_ticket_engine;
      await api.put(`/admin/bot-config`, payload);
      if (apiKeyInput.trim()) { setApiKeySet(true); setApiKeyInput(""); }
      toast.success("Settings saved");
    } catch { toast.error("Failed to save settings"); }
    finally { setSaving(false); }
  };

  const addExample = () => {
    if (!newEx.user_msg.trim() || !newEx.bot_msg.trim()) { toast.error("Both user message and bot response are required"); return; }
    setConfig(p => ({ ...p, manual_tone_examples: [...(p.manual_tone_examples || []), { id: Date.now().toString(), ...newEx }] }));
    setNewEx({ label: "", user_msg: "", bot_msg: "" });
    setShowAddForm(false);
    toast.success("Example added \u2014 remember to save");
  };

  const removeExample = (index) => {
    setConfig(p => ({ ...p, manual_tone_examples: p.manual_tone_examples.filter((_, i) => i !== index) }));
    toast.success("Example removed \u2014 remember to save");
  };

  const totalToneExamples = (config.manual_tone_examples?.length || 0) + approvedCount;

  const systemPromptPreview = [
    `You are ${config.name || "[Bot Name]"}. ${config.persona || "[Persona]"}`,
    `KNOWLEDGE BASE \u2014 AUTHORITATIVE SOURCE:\n[Verified knowledge snippets injected here at runtime]\n\u2192 Bot answers these with full confidence, no hedging`,
    config.tone_instructions || config.manual_tone_examples?.length
      ? `COMMUNICATION STYLE \u2014 MATCH THIS PRECISELY\n${config.tone_instructions ? `Tone guide: ${config.tone_instructions}\n` : ""}[${config.manual_tone_examples?.length || 0} crafted examples + ${approvedCount} approved conversations injected here]`
      : null,
    config.custom_instructions ? `ADDITIONAL INSTRUCTIONS:\n${config.custom_instructions}` : null,
  ].filter(Boolean).join("\n\n");

  return (
    <div style={T.page}>
      <p style={T.overline}>Configuration</p>
      <h1 style={T.h1}>Bot Settings</h1>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "24px" }}>
        {/* LEFT */}
        <div>
          <div style={{ ...T.card, marginBottom: "20px" }}>
            <p style={T.sectionTitle}>Identity</p>
            <p style={T.sectionSub}>Define who the bot is and how it presents itself.</p>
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

            <div>
              <label style={T.label}>Persona *</label>
              <textarea style={{ ...T.textarea, minHeight: "110px" }} value={config.persona}
                onChange={e => setConfig(p => ({ ...p, persona: e.target.value }))}
                placeholder="You are a helpful customer support assistant for [Company]..."
                data-testid="bot-persona-input" onFocus={onFocus} onBlur={onBlur} />
              <p style={T.hint}>Core personality, role, and expertise area.</p>
            </div>
          </div>

          <div style={{ ...T.card, marginBottom: "20px" }}>
            <p style={T.sectionTitle}>Anthropic API Key</p>
            <p style={T.sectionSub}>Override the platform-wide key with one specific to this instance.</p>
            {apiKeySet && (
              <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px", padding: "8px 12px", backgroundColor: "rgba(34,197,94,0.08)", border: "1px solid rgba(34,197,94,0.2)", borderRadius: "8px" }}>
                <Key size={12} color={colors.brand.success} />
                <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: colors.brand.success }}>Custom API key saved for this instance</span>
              </div>
            )}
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
            <p style={T.hint}>Leave blank to use the platform-wide key. Saved on next "Save All Settings".</p>
          </div>

          <div style={{ ...T.card, marginBottom: "20px" }}>
            <p style={T.sectionTitle}>Custom Instructions</p>
            <p style={T.sectionSub}>Guardrails and rules that always apply.</p>
            <textarea style={{ ...T.textarea, minHeight: "100px" }} value={config.custom_instructions}
              onChange={e => setConfig(p => ({ ...p, custom_instructions: e.target.value }))}
              placeholder="Always respond in English. Never share pricing without directing to sales..."
              data-testid="bot-instructions-input" onFocus={onFocus} onBlur={onBlur} />
            <p style={T.hint}>These rules override everything else. They apply to chat replies (web, Discord and API) and to Zendesk suggested replies, but not to Zendesk ticket summaries.</p>
          </div>

          <div style={{ ...T.card, marginBottom: "20px" }}>
            <p style={T.sectionTitle}>Zendesk Summary Instructions</p>
            <p style={T.sectionSub}>Format and rules for AI ticket summaries on the Zendesk page.</p>
            <textarea style={{ ...T.textarea, minHeight: "100px" }} value={config.zendesk_summary_instructions}
              onChange={e => setConfig(p => ({ ...p, zendesk_summary_instructions: e.target.value }))}
              placeholder="Use the sections Overview, Action Taken and Last Update from Customer. Aim for one to three sentences per section..."
              data-testid="bot-zendesk-summary-instructions-input" onFocus={onFocus} onBlur={onBlur} />
            <p style={T.hint}>Used only for Zendesk ticket summaries, and never sent to chat replies. Takes precedence over the built-in summary brief on length, structure and content. Leave blank to use the built-in brief.</p>
          </div>

          {ticketAgentAvailable && (
          <div style={{ ...T.card, marginBottom: "20px" }}>
            <p style={T.sectionTitle}>Zendesk Ticket Analysis</p>
            <p style={T.sectionSub}>What writes the ticket summaries and suggested solutions on the Zendesk page.</p>
            <div role="group" aria-label="Zendesk ticket analysis" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
              {[
                { value: "builtin", label: "Built-in", sub: "BridgeBot" },
                { value: "external", label: "External agent", sub: "Ticket Analysis Agent" },
              ].map(({ value, label, sub }) => {
                const active = config.zendesk_ticket_engine === value;
                return (
                  <button key={value} type="button" aria-pressed={active} data-testid={`zendesk-engine-${value}`}
                    onClick={() => setConfig(p => ({ ...p, zendesk_ticket_engine: value }))}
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

          <div style={{ display: "flex", gap: "12px" }}>
            <button onClick={save} disabled={saving} data-testid="save-settings-btn"
              style={{ ...T.btnPrimary, opacity: saving ? 0.6 : 1 }}>
              <Save size={13} /> {saving ? "Saving..." : "Save All Settings"}
            </button>
            <button onClick={() => setShowPreview(!showPreview)} data-testid="toggle-preview-btn"
              style={T.btnSecondary}>
              {showPreview ? <EyeOff size={13} /> : <Eye size={13} />}
              {showPreview ? "Hide Preview" : "Preview Prompt"}
            </button>
          </div>
        </div>

        {/* RIGHT */}
        <div>
          <div style={{ ...T.card, marginBottom: "20px" }}>
            <p style={T.sectionTitle}>Tone Training</p>
            <p style={T.sectionSub}>Teach the bot exactly how to speak.</p>

            <div style={{ marginBottom: "20px" }}>
              <label style={T.label}>Tone Description</label>
              <textarea style={{ ...T.textarea, minHeight: "80px" }} value={config.tone_instructions}
                onChange={e => setConfig(p => ({ ...p, tone_instructions: e.target.value }))}
                placeholder="Be concise and direct. Use casual, friendly language..."
                data-testid="tone-instructions-input" onFocus={onFocus} onBlur={onBlur} />
              <p style={T.hint}>Plain-English description of the desired voice.</p>
            </div>

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                <label style={{ ...T.label, margin: 0 }}>
                  Crafted Examples <span style={{ marginLeft: "8px", fontFamily: fonts.mono, fontSize: "10px", color: colors.text.muted }}>{config.manual_tone_examples?.length || 0}</span>
                </label>
                <button onClick={() => setShowAddForm(!showAddForm)} data-testid="add-tone-example-btn"
                  style={T.btnGhost}>
                  <Plus size={11} /> Add Example
                </button>
              </div>
              <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.muted, marginBottom: "12px", marginTop: 0 }}>
                Write ideal user/bot exchanges to show Claude exactly what "good" looks like.
              </p>

              {(config.manual_tone_examples || []).map((ex, i) => (
                <div key={ex.id || i} style={{
                  backgroundColor: colors.bg.base, border: `1px solid ${colors.border.subtle}`, borderRadius: "10px",
                  padding: "12px", marginBottom: "8px",
                }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                    <span style={{ fontFamily: fonts.mono, fontSize: "10px", color: colors.text.secondary, textTransform: "uppercase", letterSpacing: "0.1em" }}>
                      {ex.label || `Example ${i + 1}`}
                    </span>
                    <button onClick={() => removeExample(i)} data-testid="remove-example-btn"
                      style={{ background: "none", border: "none", cursor: "pointer", color: colors.text.muted, padding: "2px", display: "flex" }}
                      onMouseEnter={e => e.currentTarget.style.color = colors.brand.error}
                      onMouseLeave={e => e.currentTarget.style.color = colors.text.muted}>
                      <X size={12} />
                    </button>
                  </div>
                  <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.secondary, margin: "0 0 5px", lineHeight: "1.5" }}>
                    <span style={{ color: colors.brand.blue, fontWeight: "500" }}>User: </span>{ex.user_msg}
                  </p>
                  <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.secondary, margin: 0, lineHeight: "1.5" }}>
                    <span style={{ color: colors.brand.success, fontWeight: "500" }}>Bot: </span>{ex.bot_msg}
                  </p>
                </div>
              ))}

              {showAddForm && (
                <div style={{ backgroundColor: colors.bg.base, border: `1px dashed ${colors.border.default}`, borderRadius: "10px", padding: "14px", marginBottom: "10px" }}>
                  <p style={{ fontFamily: fonts.mono, fontSize: "10px", color: colors.text.secondary, textTransform: "uppercase", letterSpacing: "0.15em", margin: "0 0 12px" }}>
                    New Example Exchange
                  </p>
                  <input value={newEx.label} onChange={e => setNewEx(p => ({ ...p, label: e.target.value }))}
                    placeholder="Label (optional)" style={{ ...T.input, marginBottom: "8px", fontSize: "12px" }} onFocus={onFocus} onBlur={onBlur} data-testid="example-label-input" />
                  <textarea value={newEx.user_msg} onChange={e => setNewEx(p => ({ ...p, user_msg: e.target.value }))}
                    placeholder="What the user asks..." style={{ ...T.textarea, minHeight: "55px", marginBottom: "8px", fontSize: "12px" }} onFocus={onFocus} onBlur={onBlur} data-testid="example-user-input" />
                  <textarea value={newEx.bot_msg} onChange={e => setNewEx(p => ({ ...p, bot_msg: e.target.value }))}
                    placeholder="The ideal bot response..." style={{ ...T.textarea, minHeight: "75px", marginBottom: "10px", fontSize: "12px" }} onFocus={onFocus} onBlur={onBlur} data-testid="example-bot-input" />
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button onClick={addExample} data-testid="save-example-btn" style={{ ...T.btnPrimary, fontSize: "12px", padding: "7px 16px" }}>
                      <Plus size={11} /> Save Example
                    </button>
                    <button onClick={() => setShowAddForm(false)} style={{ ...T.btnGhost, fontSize: "12px" }}>Cancel</button>
                  </div>
                </div>
              )}

              <div style={{ marginTop: "12px", padding: "11px 14px", backgroundColor: colors.bg.base, border: `1px solid ${colors.border.subtle}`, borderRadius: "10px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <MessageSquare size={13} color={colors.text.secondary} />
                  <span style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.secondary }}>
                    <span style={{ color: approvedCount > 0 ? colors.brand.success : colors.text.secondary, fontWeight: "500" }}>{approvedCount}</span> approved conversation{approvedCount !== 1 ? "s" : ""} also used for training
                  </span>
                </div>
                <a href="/admin/conversations" data-testid="link-to-conversations"
                  style={{ display: "flex", alignItems: "center", gap: "5px", fontSize: "12px", color: colors.brand.cyan, fontFamily: fonts.body, textDecoration: "none" }}>
                  Manage <ExternalLink size={11} />
                </a>
              </div>

              <div style={{ marginTop: "8px", padding: "10px 14px", backgroundColor: "rgba(59,130,246,0.05)", border: `1px solid rgba(59,130,246,0.15)`, borderRadius: "10px" }}>
                <div style={{ display: "flex", gap: "8px" }}>
                  <Lightbulb size={12} color={colors.brand.blue} style={{ flexShrink: 0, marginTop: "2px" }} />
                  <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.secondary, margin: 0, lineHeight: "1.5" }}>
                    <strong style={{ color: colors.text.primary }}>Total: {totalToneExamples} tone examples active.</strong>{" "}
                    The more examples you add, the more consistently the bot speaks in your voice. Crafted examples take priority over approved conversations.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {showPreview && (
            <div style={T.card}>
              <p style={T.sectionTitle}>System Prompt Preview</p>
              <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.secondary, marginBottom: "14px", marginTop: "4px" }}>
                Exactly what Claude receives. Knowledge and tone examples are injected at runtime.
              </p>
              <pre style={{
                backgroundColor: colors.bg.base, border: `1px solid ${colors.border.default}`, borderRadius: "10px",
                padding: "14px 16px", color: colors.text.secondary, fontFamily: fonts.mono,
                fontSize: "11px", lineHeight: "1.7", whiteSpace: "pre-wrap", wordBreak: "break-word",
                margin: 0, maxHeight: "420px", overflowY: "auto"
              }}>
                {systemPromptPreview}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
