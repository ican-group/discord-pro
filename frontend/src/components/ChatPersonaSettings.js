import { useEffect, useState } from "react";
import api from "@/utils/api";
import { toast } from "sonner";
import { Save, Eye, EyeOff, Plus, X, ExternalLink, MessageSquare, Lightbulb } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";

// Persona, custom instructions and tone training for chat replies: Discord, web chat and the
// External API. Saved on their own, so Bot Settings and Zendesk Settings don't overwrite them.
export default function ChatPersonaSettings({ instanceId }) {
  const [config, setConfig] = useState({ persona: "", custom_instructions: "", tone_instructions: "", manual_tone_examples: [] });
  const [name, setName] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [approvedCount, setApprovedCount] = useState(0);
  const [newEx, setNewEx] = useState({ label: "", user_msg: "", bot_msg: "" });
  const [showAddForm, setShowAddForm] = useState(false);

  useEffect(() => {
    setLoaded(false);
    api.get("/admin/bot-config").then(({ data }) => {
      setConfig({ persona: data?.persona || "", custom_instructions: data?.custom_instructions || "",
        tone_instructions: data?.tone_instructions || "", manual_tone_examples: data?.manual_tone_examples || [] });
      setName(data?.name || "");
      setLoaded(true);
    }).catch(() => toast.error("Couldn’t load the chat persona settings"));
    api.get("/analytics/overview").then(r => setApprovedCount(r.data?.approved_for_training ?? 0)).catch(() => {});
  }, [instanceId]);

  const save = async () => {
    if (!config.persona.trim()) { toast.error("Persona description is required"); return; }
    setSaving(true);
    try {
      await api.put("/admin/bot-config", config);
      toast.success("Persona and instructions saved");
    } catch { toast.error("Failed to save persona and instructions"); }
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
    `You are ${name || "[Bot Name]"}. ${config.persona || "[Persona]"}`,
    `KNOWLEDGE BASE \u2014 AUTHORITATIVE SOURCE:\n[Verified knowledge snippets injected here at runtime]\n\u2192 Bot answers these with full confidence, no hedging`,
    config.tone_instructions || config.manual_tone_examples?.length
      ? `COMMUNICATION STYLE \u2014 MATCH THIS PRECISELY\n${config.tone_instructions ? `Tone guide: ${config.tone_instructions}\n` : ""}[${config.manual_tone_examples?.length || 0} crafted examples + ${approvedCount} approved conversations injected here]`
      : null,
    `THIRD-PARTY REFERENCES \u2014 APPROVED LIST ONLY\n[Built in: the bot names, recommends or links a third party only if these instructions approve it by name; listed project components are not third parties]`,
    config.custom_instructions ? `ADDITIONAL INSTRUCTIONS:\n${config.custom_instructions}` : null,
  ].filter(Boolean).join("\n\n");

  if (!loaded) return null;
  return (
    <div>
      <p style={T.overline}>Chat replies</p>
      <h2 style={{ ...T.sectionTitle, fontSize: "18px", marginBottom: "4px" }}>Persona, Instructions and Tone</h2>
      <p style={{ ...T.sectionSub, marginBottom: "16px" }}>Used for Discord replies, and also for web chat and the External API.</p>
      <div style={{ ...T.card, marginBottom: "20px" }}>
        <p style={T.sectionTitle}>Persona</p>
        <p style={T.sectionSub}>Who the bot is in chat replies.</p>
        <div>
          <textarea style={{ ...T.textarea, minHeight: "110px" }} value={config.persona}
            onChange={e => setConfig(p => ({ ...p, persona: e.target.value }))}
            placeholder="You are a helpful customer support assistant for [Company]..."
            data-testid="bot-persona-input" onFocus={onFocus} onBlur={onBlur} />
          <p style={T.hint}>Core personality, role, and expertise area.</p>
        </div>
      </div>
      <div style={{ ...T.card, marginBottom: "20px" }}>
        <p style={T.sectionTitle}>Custom Instructions</p>
        <p style={T.sectionSub}>Guardrails and rules that always apply.</p>
        <textarea style={{ ...T.textarea, minHeight: "100px" }} value={config.custom_instructions}
          onChange={e => setConfig(p => ({ ...p, custom_instructions: e.target.value }))}
          placeholder="Always respond in English. Never share pricing without directing to sales..."
          data-testid="bot-instructions-input" onFocus={onFocus} onBlur={onBlur} />
        <p style={T.hint}>These rules override everything else. They apply to chat replies (Discord, web chat and the External API). Zendesk has its own on Zendesk Settings.</p>
        <p style={T.hint}>Third parties: the bot only names, recommends or links third-party companies, APIs, explorers, wallets or tools approved here by name, even when the knowledge base mentions others. Add a line such as <code>Approved third parties: GridScan, Cardanoscan</code>. With no list, it names none. The project's own software is not a third party: list it as <code>Project components: cardano-node, cardano-db-sync, cardano-graphql</code> and the bot names it freely.</p>
      </div>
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

      <div style={{ display: "flex", gap: "12px", marginBottom: "20px" }}>
        <button onClick={save} disabled={saving} data-testid="save-chat-persona-btn"
          style={{ ...T.btnPrimary, opacity: saving ? 0.6 : 1 }}>
          <Save size={13} /> {saving ? "Saving..." : "Save Persona and Instructions"}
        </button>
        <button onClick={() => setShowPreview(!showPreview)} data-testid="toggle-preview-btn"
          style={T.btnSecondary}>
          {showPreview ? <EyeOff size={13} /> : <Eye size={13} />}
          {showPreview ? "Hide Preview" : "Preview Prompt"}
        </button>
      </div>

      {showPreview && (
        <div style={{ ...T.card, marginBottom: "20px" }}>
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
  );
}
