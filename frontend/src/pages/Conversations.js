import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import api from "../utils/api";
import { useAuth } from "../context/AuthContext";
import { toast } from "sonner";
import { CheckCircle, Trash2, X, Lightbulb, MessageSquareText, Layers, Globe, MessagesSquare, Sparkles } from "lucide-react";
import { colors, fonts, T } from "../theme";
import { ACCENT, TAB_SCALE, PAGE_COLUMN, S, Pill, PageHeader, TabBar, SummaryItem, SummaryDivider, SummaryBar, OutlineButton,
  ChatPanel, ChatMessage } from "../components/SettingsUI";

// Review & training: the bot's chats (web chat and Discord), and approving the best as tone examples.
const FILTERS = [
  { id: "all", label: "All", icon: Layers, query: {} },
  { id: "web", label: "Web", icon: Globe, query: { platform: "web" } },
  { id: "discord", label: "Discord", icon: MessagesSquare, query: { platform: "discord" } },
  { id: "approved", label: "Approved for training", icon: CheckCircle, query: { approved: true } },
];

function PlatformBadge({ platform }) {
  const c = platform === "discord"
    ? { bg: "rgba(88,101,242,0.12)", text: colors.brand.discord }
    : { bg: "rgba(59,130,246,0.12)", text: colors.brand.blue };
  return <span style={{ display: "inline-block", padding: "2px 8px", borderRadius: "10px", fontSize: "11px", fontFamily: fonts.mono, textTransform: "uppercase", letterSpacing: "0.05em", backgroundColor: c.bg, color: c.text }}>{platform}</span>;
}

const row = (selected) => ({
  display: "block", width: "100%", boxSizing: "border-box", overflow: "hidden", textAlign: "left", padding: "12px 14px",
  cursor: "pointer", borderRadius: "10px", fontFamily: fonts.body, fontSize: "14px", lineHeight: 1.45, color: colors.text.primary,
  backgroundColor: selected ? "rgba(10,108,245,0.14)" : colors.bg.base,
  border: `1.5px solid ${selected ? ACCENT : colors.border.default}`,
});
const clip = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

export default function Conversations() {
  const { selectedInstance } = useAuth();
  const navigate = useNavigate();
  const instanceId = selectedInstance?.id;
  const [conversations, setConversations] = useState([]);
  const [total, setTotal] = useState(0);
  const [approvedTotal, setApprovedTotal] = useState(null);
  const [selected, setSelected] = useState(null);
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);

  const loadConversations = useCallback(() => {
    const params = new URLSearchParams({ limit: 50 });
    Object.entries(FILTERS.find(f => f.id === filter).query).forEach(([k, v]) => params.set(k, v));
    setLoading(true);
    api.get(`/conversations?${params}`).then(r => {
      setConversations(r.data.conversations || []);
      setTotal(r.data.total || 0);
    }).catch(() => {}).finally(() => setLoading(false));
    api.get(`/conversations?limit=1&approved=true`).then(r => setApprovedTotal(r.data.total || 0)).catch(() => setApprovedTotal(null));
  }, [filter, instanceId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { loadConversations(); }, [loadConversations, instanceId]);

  const approve = async (sessionId, approved) => {
    try {
      await api.patch(`/conversations/${sessionId}/approve`, { approved });
      toast.success(approved ? "Approved for training" : "Removed from training");
      setConversations(prev => prev.map(c => c.session_id === sessionId ? { ...c, is_approved_for_training: approved } : c));
      if (selected?.session_id === sessionId) setSelected(prev => ({ ...prev, is_approved_for_training: approved }));
      setApprovedTotal(n => (n === null ? n : Math.max(0, n + (approved ? 1 : -1))));
    } catch { toast.error("Failed to update"); }
  };

  const deleteConv = async (sessionId) => {
    if (!window.confirm("Delete this conversation?")) return;
    try {
      await api.delete(`/conversations/${sessionId}`);
      toast.success("Conversation deleted");
      setConversations(prev => prev.filter(c => c.session_id !== sessionId));
      setTotal(n => Math.max(0, n - 1));
      if (selected?.session_id === sessionId) setSelected(null);
    } catch { toast.error("Failed to delete"); }
  };

  const selectConv = (conv) => setSelected(conv.session_id === selected?.session_id ? null : conv);
  const changeFilter = (id) => { setSelected(null); setFilter(id); };

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<MessageSquareText size={40} color={colors.brand.lighter} />} title="Conversations"
        subtitle="Review the bot's chats, and approve the best ones as tone examples." />

      <SummaryBar testId="conversations-summary">
        <SummaryItem icon={<MessageSquareText size={24} color={colors.brand.lighter} />} label={filter === "all" ? "Conversations" : FILTERS.find(f => f.id === filter).label}
          value={`${total}`} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<Sparkles size={24} color={colors.text.primary} />} label="Approved for training"
            value={approvedTotal === null ? "—" : <Pill tone={approvedTotal ? "ok" : "off"} testId="approved-pill">
              {approvedTotal} example{approvedTotal === 1 ? "" : "s"}</Pill>} />
        </div>
        <OutlineButton icon={Lightbulb} onClick={() => navigate("/admin/discord?tab=persona")} testId="open-tone-training-btn">Tone training</OutlineButton>
      </SummaryBar>

      <TabBar label="Filter conversations" tabs={FILTERS} value={filter} onChange={changeFilter} testPrefix="filter" />

      <div className="grid items-start gap-5 min-[950px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" style={{ marginTop: 30, ...TAB_SCALE }}>
        {/* List */}
        <section style={{ ...S.card, padding: "22px", minWidth: 0 }}>
          <h2 style={{ ...T.sectionTitle, marginBottom: 12 }}>{FILTERS.find(f => f.id === filter).label === "All" ? "All conversations" : FILTERS.find(f => f.id === filter).label}
            <span style={{ marginLeft: 8, fontFamily: fonts.mono, fontSize: 11, color: colors.text.secondary }}>{total}</span></h2>
          {loading ? <p role="status" style={T.sectionSub}>Loading…</p>
            : conversations.length === 0 ? <p style={T.sectionSub}>No conversations found.</p> : (
            <ul style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8, padding: 0, margin: 0, listStyle: "none", maxHeight: "70vh", overflowY: "auto" }}>
              {conversations.map(conv => {
                const firstUserMsg = conv.messages?.find(m => m.role === "user");
                const firstBotMsg = conv.messages?.find(m => m.role === "assistant");
                const active = selected?.session_id === conv.session_id;
                return (
                  <li key={conv.session_id}>
                    <button type="button" data-testid="conversation-item" aria-current={active ? "true" : undefined}
                      onClick={() => selectConv(conv)} style={row(active)}>
                      <span style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                        <PlatformBadge platform={conv.platform} />
                        {conv.is_approved_for_training && (
                          <span style={{ fontSize: 11, color: colors.brand.success, fontFamily: fonts.mono, display: "inline-flex", alignItems: "center", gap: 3 }}>
                            <CheckCircle size={10} /> TRAINING
                          </span>
                        )}
                        <span style={{ fontSize: 12, color: colors.text.secondary }}>
                          {conv.messages?.length ?? 0} msgs{conv.metadata?.username && ` · @${conv.metadata.username}`}
                        </span>
                        <span style={{ marginLeft: "auto", fontSize: 12, color: colors.text.secondary }}>
                          {conv.created_at ? new Date(conv.created_at).toLocaleDateString() : ""}
                        </span>
                      </span>
                      {firstUserMsg && <span style={{ ...clip, display: "block", fontSize: 13 }}>
                        <span style={{ color: colors.brand.light, fontWeight: 600 }}>User:</span> {firstUserMsg.content}</span>}
                      {firstBotMsg && <span style={{ ...clip, display: "block", fontSize: 13, color: colors.text.secondary }}>
                        <span style={{ color: "#c4b5fd", fontWeight: 600 }}>Bot:</span> {firstBotMsg.content}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Selected conversation */}
        <section aria-label="Selected conversation" style={{ ...S.card, padding: "22px", minWidth: 0 }}>
          {!selected ? (
            <div style={{ display: "flex", gap: 12 }}>
              <Lightbulb size={18} color={colors.brand.blue} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <p style={{ ...T.sectionTitle, margin: "0 0 6px" }}>How tone training works</p>
                <p style={{ fontFamily: fonts.body, fontSize: 13, color: colors.text.secondary, margin: 0, lineHeight: 1.6 }}>
                  Select a conversation to read it. When the bot answered in the voice and style you want, choose{" "}
                  <strong style={{ color: colors.brand.success }}>Approve for training</strong>: it becomes a live example shown to Claude
                  on every future message. Aim for 3 to 5 varied, high-quality examples.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <PlatformBadge platform={selected.platform} />
                {selected.is_approved_for_training && <Pill tone="ok" testId="selected-approved-pill">Approved for training</Pill>}
                <span style={{ fontFamily: fonts.mono, fontSize: 11, color: colors.text.secondary }}>{selected.session_id?.slice(0, 24)}…</span>
                <button type="button" onClick={() => setSelected(null)} aria-label="Close conversation"
                  style={{ marginLeft: "auto", background: "none", border: "none", cursor: "pointer", color: colors.text.secondary }}>
                  <X size={16} />
                </button>
              </div>
              <ChatPanel count={(selected.messages || []).length} kinds={["user", "bot"]} maxHeight="55vh" testId="conversation-chat">
                {(selected.messages || []).map((msg, i) => (
                  <ChatMessage key={`${msg.role}-${msg.timestamp || i}`} kind={msg.role === "user" ? "user" : "bot"}
                    label={msg.role === "user" ? (selected.metadata?.username ? `@${selected.metadata.username}` : "User") : "Bot"}
                    when={msg.timestamp ? new Date(msg.timestamp).toLocaleString() : null}>
                    {msg.content}
                  </ChatMessage>
                ))}
              </ChatPanel>
              <p style={{ fontFamily: fonts.body, fontSize: 13, color: colors.text.secondary, margin: "16px 0 10px" }}>
                {selected.is_approved_for_training
                  ? "This conversation is shaping the bot's tone on every message."
                  : "Approve this conversation to use it as a live tone example for the bot."}
              </p>
              <div style={{ display: "flex", gap: 10 }}>
                <button data-testid="approve-training-btn" onClick={() => approve(selected.session_id, !selected.is_approved_for_training)}
                  style={{
                    flex: 1, padding: "11px 14px", borderRadius: "10px", cursor: "pointer",
                    fontSize: "14px", fontFamily: fonts.body, fontWeight: 600,
                    display: "flex", alignItems: "center", justifyContent: "center", gap: "7px",
                    backgroundColor: selected.is_approved_for_training ? colors.bg.panel : "rgba(52,211,153,0.10)",
                    color: selected.is_approved_for_training ? colors.text.secondary : colors.brand.success,
                    border: `1px solid ${selected.is_approved_for_training ? colors.border.default : "rgba(52,211,153,0.35)"}`,
                  }}>
                  <CheckCircle size={14} />
                  {selected.is_approved_for_training ? "Remove from training" : "Approve for training"}
                </button>
                <button data-testid="delete-conversation-btn" onClick={() => deleteConv(selected.session_id)}
                  style={{
                    padding: "11px 16px", borderRadius: "10px", border: `1px solid rgba(244,63,94,0.25)`,
                    backgroundColor: "rgba(244,63,94,0.06)", color: colors.brand.error, cursor: "pointer",
                    fontSize: "14px", fontFamily: fonts.body, fontWeight: 600, display: "flex", alignItems: "center", gap: "7px",
                  }}>
                  <Trash2 size={14} /> Delete
                </button>
              </div>
            </>
          )}
        </section>
      </div>
     </div>
    </div>
  );
}
