import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import api from "@/utils/api";
import { AtSign, MessagesSquare, Radio, RefreshCw, Reply, Settings, Sparkles } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import { ACCENT, TAB_SCALE, PAGE_COLUMN, S, Pill, PageHeader, TabBar, SummaryItem, SummaryDivider, SummaryBar, OutlineButton,
  ChatPanel, ChatMessage } from "@/components/SettingsUI";

// Discord Drafts (spec 034, 035, 037). Feed: the watched channel live from Discord, newest at the bottom, with
// Answer this on members' messages. New: open messages that @mention the bot. Replies: open Replies to the bot's
// messages. Answer this shows the reply the live bot would give; nothing reaches Discord until a reviewer posts it.
const LISTS = [
  { state: "feed", label: "Feed", icon: Radio },
  { state: "new", label: "New", icon: AtSign, count: "new" },
  { state: "replies", label: "Replies", icon: Reply, count: "follow_ups" },
];
const FEED_REFRESH_MS = 8000;
const CHAT_KIND = { user: "member", staff: "staff", bot: "bot" };
// One message in the list: a full-width row, highlighted when it's the open one.
const messageRow = (selected, style) => ({
  display: "block", width: "100%", textAlign: "left", padding: "12px 14px", cursor: "pointer", borderRadius: "10px",
  fontFamily: fonts.body, fontSize: "14px", fontWeight: 500, lineHeight: 1.45, color: style?.color || colors.text.primary,
  backgroundColor: selected ? "rgba(10,108,245,0.14)" : colors.bg.base,
  border: `1.5px solid ${selected ? ACCENT : style?.borderColor || colors.border.default}`,
});
const detailTitle = { fontFamily: fonts.heading, fontSize: "19px", fontWeight: 600, color: colors.text.primary, margin: 0 };
const OPEN_STATES = ["new", "pending", "posting"];
const REPLY_KINDS = {
  posted: { label: "Replied from BridgeBot", color: "#bbf7d0", borderColor: "#22c55e" },
  discord: { label: "Answered in Discord", color: "#bfdbfe", borderColor: "#3b82f6" },
  no_reply: { label: "No reply needed", color: "#e5e7eb", borderColor: "#9ca3af" },
  superseded: { label: "Replaced by a newer draft", color: "#e5e7eb", borderColor: "#9ca3af" },
};
const followUpTagStyle = { display: "inline-block", marginTop: 4, marginRight: 6, padding: "1px 6px", fontSize: 11, borderRadius: 4,
  color: "#fed7aa", border: "1px solid #f97316" };
const statusStyles = {
  draft: { color: "#bbf7d0", borderColor: "#22c55e", label: "Draft ready" },
  needs_review: { color: "#fecaca", borderColor: "#ef4444", label: "Needs agent review" },
  skipped: { color: "#e5e7eb", borderColor: "#9ca3af", label: "Bot would stay silent" },
};
const ROLE_LABELS = { user: "Member", staff: "Staff", bot: "Bot" };
const KB_KIND_LABELS = { faq: "FAQ", tech_note: "Tech Note", url: "Web page", document: "Document" };
const MAX_CHARS = 3980;
const REFRESH_MS = 30000;
const tagStyle = { display: "inline-block", marginTop: 4, marginRight: 6, padding: "1px 6px", fontSize: 11, borderRadius: 4 };
const staffTagStyle = { ...tagStyle, color: "#fde68a", border: "1px solid #f59e0b" };
const kindTagStyle = { ...tagStyle, marginTop: 0, color: "#c4b5fd", border: "1px solid #8b5cf6" };
const answerButtonStyle = { ...T.btnSecondary, padding: "2px 10px", fontSize: 12, marginTop: 6 };

function detail(error, fallback) {
  const value = error?.response?.data?.detail;
  return typeof value === "string" ? value : fallback;
}

function when(iso) {
  return iso ? new Date(iso).toLocaleString() : "";
}

function short(value) {
  return value && value.length > 26 ? `${value.slice(0, 14)}…${value.slice(-8)}` : value;
}

function StatusTag({ status }) {
  const style = statusStyles[status];
  return style ? <span style={{ ...tagStyle, color: style.color, border: `1px solid ${style.borderColor}` }}>{style.label}</span> : null;
}

function Sources({ draft }) {
  const kb = draft.kb_sources || [];
  const live = draft.live_sources || [];
  return (
    <section aria-label="Sources" style={{ ...T.card, marginBottom: 16, padding: 12 }}>
      <h4 style={T.sectionTitle}>Sources</h4>
      <p style={T.sectionSub}>Knowledge Base guidance explains how things work; live data is what the chain shows right now.</p>
      <p style={{ ...T.sectionSub, marginTop: 8 }}>Knowledge Base</p>
      {kb.length === 0 && <p style={T.sectionSub}>None found.</p>}
      <ul style={{ display: "grid", gap: 6, paddingLeft: 0, listStyle: "none" }}>
        {kb.map((entry) => (
          <li key={entry.ref}>
            <details>
              <summary style={{ cursor: "pointer", overflowWrap: "anywhere" }}>
                <span style={kindTagStyle}>{entry.ref} · {KB_KIND_LABELS[entry.kind] || entry.kind}</span>
                {entry.title || "Untitled entry"}
              </summary>
              <p style={{ ...T.sectionSub, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{entry.excerpt}</p>
              {entry.url && <a href={entry.url} target="_blank" rel="noopener noreferrer" style={T.sectionSub}>{entry.url}</a>}
            </details>
          </li>
        ))}
      </ul>
      <p style={{ ...T.sectionSub, marginTop: 8 }}>Live chain data</p>
      {live.length === 0 && <p style={T.sectionSub}>No lookups.</p>}
      <ul style={{ display: "grid", gap: 6, paddingLeft: 0, listStyle: "none" }}>
        {live.map((lookup) => (
          <li key={lookup.ref} style={{ overflowWrap: "anywhere" }}>
            <span style={kindTagStyle}>{lookup.ref} · {(lookup.intent || "").replaceAll("_", " ")}</span>
            <code title={lookup.value}>{short(lookup.value)}</code>
            <p style={{ ...T.sectionSub, whiteSpace: "pre-wrap" }}>{lookup.reply}</p>
          </li>
        ))}
      </ul>
      {draft.claims?.length > 0 && (
        <>
          <p style={{ ...T.sectionSub, marginTop: 8 }}>What each statement in the draft rests on</p>
          <ul style={{ display: "grid", gap: 4, paddingLeft: 16 }}>
            {draft.claims.map((claim, index) => {
              const refs = [...(claim.kb || []), ...(claim.live || [])];
              return (
                <li key={index} style={{ overflowWrap: "anywhere" }}>
                  {claim.claim} <span style={refs.length ? T.sectionSub : staffTagStyle}>{refs.length ? refs.join(", ") : "no source"}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function DraftDetail({ instanceId, draftId, onChanged, autoAnswer = false }) {
  const [draft, setDraft] = useState(null);
  const autoAnswered = useRef(false);
  const [reply, setReply] = useState("");
  const [dismissReason, setDismissReason] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newer, setNewer] = useState(null);
  const [newerStatus, setNewerStatus] = useState("");
  const options = { headers: { "X-Instance-ID": instanceId } };
  const triggerId = draft?.trigger?.id;
  const isPending = OPEN_STATES.includes(draft?.state) && !!draft?.agent_status;

  // What's been said in the channel since this draft, read live from Discord each time the draft
  // opens or moves to another message, so staff know whether the context has changed.
  useEffect(() => {
    if (!triggerId || !isPending) {
      setNewer(null);
      return undefined;
    }
    const controller = new AbortController();
    setNewerStatus("loading");
    api.get(`/discord/drafts/${encodeURIComponent(draftId)}/newer`, {
      headers: { "X-Instance-ID": instanceId }, signal: controller.signal,
    }).then(({ data }) => {
      setNewer(data.messages || []);
      setNewerStatus("");
    }).catch((requestError) => {
      if (!controller.signal.aborted) setNewerStatus(detail(requestError, "Couldn’t check Discord for new messages."));
    });
    return () => controller.abort();
  }, [instanceId, draftId, triggerId, isPending]);

  function answer(message) {
    const edited = reply.trim() && reply !== (draft.draft_reply || "");
    if (edited && !window.confirm("Draft a reply to this message instead? Your edits to the current reply will be lost.")) return;
    act("answer", "regenerate", { message_id: message.id },
      `Now answering ${message.author_name}: “${(message.content || "").slice(0, 60)}”. Context re-read from Discord.`);
  }

  function AnswerButton({ message }) {
    if (!isPending || message.role !== "user" || message.is_trigger || message.id === triggerId) return null;
    return (
      <button type="button" style={answerButtonStyle} disabled={!!busy} onClick={() => answer(message)}>
        {busy === "answer" ? "Drafting…" : "Answer this"}
      </button>
    );
  }

  function show(data) {
    setDraft(data);
    setReply(data.state === "posted" ? data.posted_text || "" : data.draft_reply || "");
  }

  useEffect(() => {
    const controller = new AbortController();
    setDraft(null);
    setError("");
    setNotice("");
    api.get(`/discord/drafts/${encodeURIComponent(draftId)}`, {
      headers: { "X-Instance-ID": instanceId }, signal: controller.signal,
    }).then(({ data }) => show(data)).catch((requestError) => {
      if (!controller.signal.aborted) setError(detail(requestError, "Couldn’t load this draft."));
    });
    return () => controller.abort();
  }, [instanceId, draftId]);

  async function act(name, path, body, message) {
    setBusy(name);
    setError("");
    setNotice("");
    try {
      const { data } = await api.post(`/discord/drafts/${encodeURIComponent(draftId)}/${path}`, body, options);
      show(data);
      setNotice(message);
      onChanged(data);
    } catch (requestError) {
      setError(detail(requestError, "The request failed."));
    } finally {
      setBusy("");
    }
  }

  // Answer this from the live feed: draft as soon as the message opens (once).
  useEffect(() => {
    if (!autoAnswer || autoAnswered.current || !draft || draft.agent_status || !OPEN_STATES.includes(draft.state)) return;
    autoAnswered.current = true;
    act("answer", "answer", null, "Reply ready: review it, edit if needed, then post.");
  }, [autoAnswer, draft]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !draft) return <p role="alert">{error}</p>;
  if (!draft) return <p role="status">Loading message…</p>;
  const open = OPEN_STATES.includes(draft.state);
  const pending = open && !!draft.agent_status;     // drafted: review, edit and post
  const channel = draft.channel_name ? `#${draft.channel_name}` : "the channel";
  const kind = REPLY_KINDS[draft.reply_kind];
  const noReplyButton = (
    <button type="button" style={T.btnSecondary} disabled={!!busy}
      onClick={() => act("dismiss", "dismiss", { reason: dismissReason }, "Marked No reply needed: it's under Replied. Nothing was posted.")}>
      {busy === "dismiss" ? "Saving…" : "No reply needed"}
    </button>
  );

  if (open && !draft.agent_status) {
    return (
      <div>
        <h3 style={detailTitle}>{channel} · {draft.trigger?.author_name || "Member"}</h3>
        <p style={T.sectionSub}>
          {when(draft.trigger?.created_at || draft.created_at)}
          {draft.jump_url && <> · <a href={draft.jump_url} target="_blank" rel="noopener noreferrer">Open in Discord</a></>}
        </p>
        {draft.follow_up && <span style={followUpTagStyle}>Replied to the bot’s answer</span>}
        {draft.staff_replied_at && (
          <span style={staffTagStyle}>Staff spoke in {channel} at {when(draft.staff_replied_at)}: check it isn’t already answered</span>
        )}
        <ChatPanel title="Message" kinds={["member"]} testId="discord-message">
          <ChatMessage kind="member" who={draft.trigger?.author_name} when={when(draft.trigger?.created_at || draft.created_at)} highlight>
            {draft.trigger?.content || "(no text)"}
          </ChatMessage>
        </ChatPanel>
        {draft.follow_up && (
          <p style={T.sectionSub}>
            This member replied to an answer the bot posted. Answer this gives the bot the earlier question and answer, so
            the new reply follows on from them.
          </p>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
          <button type="button" style={T.btnPrimary} disabled={!!busy} data-testid="answer-this"
            onClick={() => act("answer", "answer", null, "Reply ready: review it, edit if needed, then post.")}>
            {busy === "answer" ? "Writing the reply…" : "Answer this"}
          </button>
          {noReplyButton}
        </div>
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    );
  }

  return (
    <div>
      <h3 style={detailTitle}>{channel} · {draft.trigger?.author_name || "Member"}</h3>
      <p style={T.sectionSub}>
        {when(draft.trigger?.created_at || draft.created_at)}
        {draft.jump_url && <> · <a href={draft.jump_url} target="_blank" rel="noopener noreferrer">Open in Discord</a></>}
      </p>
      <StatusTag status={draft.agent_status} />
      {draft.follow_up && <span style={followUpTagStyle}>Replied to the bot’s answer</span>}
      {kind && <span style={{ ...tagStyle, color: kind.color, border: `1px solid ${kind.borderColor}` }}>{kind.label}</span>}
      {draft.staff_replied_at && pending && (
        <span style={staffTagStyle}>Staff replied in Discord at {when(draft.staff_replied_at)}: check it isn’t already answered</span>
      )}

      <ChatPanel count={(draft.conversation || []).length} kinds={["member", "staff", "bot"]} maxHeight="50vh" testId="discord-conversation"
        note={[pending && "The highlighted message is the one this draft answers. Use Answer this on another member message to draft a reply to it instead: the conversation is re-read from Discord first.",
          draft.excluded_count > 0 && `${draft.excluded_count} unrelated message${draft.excluded_count === 1 ? "" : "s"} in the channel left out.`]
          .filter(Boolean).join(" ") || null}>
        {(draft.conversation || []).map((message) => (
          <ChatMessage key={message.id} kind={CHAT_KIND[message.role] || "member"} highlight={message.is_trigger}
            label={message.is_trigger ? `${ROLE_LABELS[message.role] || "Member"} · question to answer` : ROLE_LABELS[message.role]}
            who={message.author_name} when={message.created_at ? when(message.created_at) : null}
            footer={<AnswerButton message={message} />}>
            {message.content}
          </ChatMessage>
        ))}
      </ChatPanel>

      {pending && (
        <section aria-label="New messages since this draft" style={{ marginTop: 12 }}>
          {newerStatus === "loading" && <p role="status" style={T.sectionSub}>Checking Discord for new messages…</p>}
          {newerStatus && newerStatus !== "loading" && <p role="alert" style={T.sectionSub}>{newerStatus}</p>}
          {!newerStatus && newer && newer.length === 0 && (
            <p style={T.sectionSub}>No new messages in {channel} since this draft: the context hasn’t changed.</p>
          )}
          {!newerStatus && newer && newer.length > 0 && (
            <>
              <p role="alert" style={{ ...staffTagStyle, display: "block", padding: "6px 10px", fontSize: 13 }}>
                The conversation has moved on: {newer.length} new message{newer.length === 1 ? "" : "s"} in {channel} since this
                draft. Check the draft still fits, regenerate it, or answer a newer message.
              </p>
              <ChatPanel title="New since this draft" count={newer.length} maxHeight="30vh" testId="discord-newer">
                {newer.map((message) => (
                  <ChatMessage key={message.id} kind={CHAT_KIND[message.role] || "member"} dashed
                    label={`${ROLE_LABELS[message.role] || "Member"} · new`} who={message.author_name} when={when(message.created_at)}
                    footer={<AnswerButton message={message} />}>
                    {message.content || "(no text)"}
                  </ChatMessage>
                ))}
              </ChatPanel>
            </>
          )}
        </section>
      )}

      {(draft.summary || draft.unresolved_question || draft.reason || draft.regenerate_note) && <section aria-label="AI summary" style={{
        ...T.card, marginTop: 16, marginBottom: 16, background: "#14263d",
        borderColor: "#365b86", borderLeft: "4px solid #7eb8ff", color: "#e4efff",
      }}>
        <h4 style={{ ...T.sectionTitle, color: "#a9d0ff" }}>{draft.summary ? "AI summary" : "Note"}</h4>
        {draft.summary && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{draft.summary}</p>}
        {draft.unresolved_question && <p><strong>Open question:</strong> {draft.unresolved_question}</p>}
        {draft.reason && <p style={T.sectionSub}>{draft.reason}</p>}
        {draft.regenerate_note && <p style={T.sectionSub}>{draft.regenerate_note}</p>}
      </section>}

      {(draft.kb_sources?.length > 0 || draft.live_sources?.length > 0) && <Sources draft={draft} />}

      {pending && (
        <form onSubmit={(event) => { event.preventDefault(); act("post", "post", { text: reply }, `Reply posted in ${channel}.`); }}
          style={{ display: "grid", gap: 12 }}>
          {draft.agent_status === "needs_review" && (
            <p style={T.sectionSub}>The agent couldn’t back an answer with the Knowledge Base or live data. Write a reply yourself, or choose No reply needed.</p>
          )}
          <label style={T.label}>Reply
            <textarea style={T.textarea} rows={8} value={reply} maxLength={MAX_CHARS} disabled={!!busy}
              onChange={(event) => setReply(event.target.value)} />
          </label>
          <p style={T.sectionSub}>{reply.length}/{MAX_CHARS} · Posted as BridgeBot, as a reply to {draft.trigger?.author_name || "the member"}’s message.</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="submit" style={T.btnPrimary} disabled={!!busy || !reply.trim()}>
              {busy === "post" ? "Posting…" : `Post reply in ${channel}`}
            </button>
            <button type="button" style={T.btnSecondary} disabled={!!busy}
              onClick={() => act("regenerate", "regenerate", null, "Draft regenerated from the latest conversation.")}>
              {busy === "regenerate" ? "Regenerating…" : "Regenerate with latest context"}
            </button>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input style={{ ...T.input, flex: "1 1 200px" }} value={dismissReason} maxLength={300} disabled={!!busy}
              aria-label="Note (optional)" placeholder="Note for No reply needed (optional)"
              onChange={(event) => setDismissReason(event.target.value)} />
            {noReplyButton}
          </div>
        </form>
      )}

      {draft.state === "answered" && (
        <section style={{ ...T.card, padding: 12 }}>
          <h4 style={T.sectionTitle}>Answered in Discord</h4>
          <p style={T.sectionSub}>{draft.answered_by} replied in Discord on {when(draft.answered_at)}</p>
          <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{draft.answered_text}</p>
        </section>
      )}

      {draft.state === "posted" && (
        <section style={{ ...T.card, padding: 12 }}>
          <h4 style={T.sectionTitle}>Posted reply</h4>
          <p style={T.sectionSub}>Posted by {draft.posted_by} on {when(draft.posted_at)}{draft.edited ? " · edited before posting" : ""}</p>
          <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{draft.posted_text}</p>
        </section>
      )}

      {draft.state === "dismissed" && (
        <section style={{ ...T.card, padding: 12 }}>
          <p>{draft.dismiss_reason || "No reply needed"}: chosen by {draft.dismissed_by} on {when(draft.dismissed_at)}.</p>
          <button type="button" style={T.btnSecondary} disabled={!!busy}
            onClick={() => act("restore", "restore", null, "Moved back to New.")}>
            {busy === "restore" ? "Moving…" : "Move back to New"}
          </button>
        </section>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

// The watched channel live from Discord, newest at the bottom (spec 037).
function LiveFeed({ instanceId, selected, onOpen }) {
  const [channels, setChannels] = useState(null);
  const [channelId, setChannelId] = useState("");
  const [feed, setFeed] = useState(null);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    api.get("/discord/feed/channels").then(({ data }) => {
      setChannels(data.channels || []);
      setChannelId((current) => current || data.channels?.[0]?.id || "");
    }).catch((e) => setError(detail(e, "Couldn’t load the channels.")));
  }, [instanceId]);

  useEffect(() => {
    if (!channelId) return undefined;
    const controller = new AbortController();
    api.get("/discord/feed", { params: { channel_id: channelId }, signal: controller.signal })
      .then(({ data }) => { setFeed(data); setError(""); })
      .catch((e) => { if (!controller.signal.aborted) setError(detail(e, "Couldn’t read the channel from Discord.")); });
    return () => controller.abort();
  }, [channelId, tick]);

  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), FEED_REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  async function open(message) {
    if (message.draft) { onOpen(message.draft.id, !message.draft.has_draft && OPEN_STATES.includes(message.draft.state)); return; }
    setOpening(message.id);
    try {
      const { data } = await api.post("/discord/feed/open", { channel_id: channelId, message_id: message.id });
      onOpen(data.id, !data.agent_status);
      setTick((n) => n + 1);
    } catch (e) { setError(detail(e, "Couldn’t open that message.")); }
    finally { setOpening(""); }
  }

  const messages = feed?.messages || [];
  const picker = (
    <select value={channelId} onChange={(e) => { setFeed(null); setChannelId(e.target.value); }} aria-label="Channel"
      style={{ ...T.input, width: "auto", padding: "4px 10px", fontSize: "13px" }} data-testid="feed-channel">
      {(channels || []).map((c) => <option key={c.id} value={c.id}>#{c.name}{c.open ? ` (${c.open} open)` : ""}</option>)}
    </select>
  );
  return (
    <ChatPanel flush title="Live feed" header={channels?.length ? picker : null} kinds={["member", "staff", "bot"]} maxHeight="70vh"
      testId="discord-live-feed" scrollKey={messages.length ? messages[messages.length - 1].id : undefined}
      note={error || (!channels ? "Loading channels…" : !channels.length ? "No channels to show." : !feed ? "Reading the channel…"
        : "Newest at the bottom, updated every few seconds.")}>
      {messages.map((m) => {
        const d = m.draft;
        const answered = d && !OPEN_STATES.includes(d.state) && d.state !== "posting";
        const tags = [m.mentions_bot && "@mention", m.replies_to_bot && "reply to the bot"].filter(Boolean).join(" · ");
        const footer = m.role !== "user" ? null : answered ? (
          <span style={{ fontSize: 12, color: REPLY_KINDS[d.reply_kind]?.color || colors.text.secondary }}>
            ✓ {REPLY_KINDS[d.reply_kind]?.label || "Answered"}
          </span>
        ) : (
          <button type="button" style={answerButtonStyle} disabled={opening === m.id} onClick={() => open(m)}
            data-testid={`feed-answer-${m.id}`}>
            {opening === m.id ? "Opening…" : d?.has_draft ? "Open draft" : "Answer this"}
          </button>
        );
        return (
          <ChatMessage key={m.id} kind={CHAT_KIND[m.role] || "member"} highlight={!!d && d.id === selected}
            label={`${ROLE_LABELS[m.role] || "Member"}${tags ? ` · ${tags}` : ""}`} who={m.author_name} when={when(m.created_at)}
            attachments={m.attachments} footer={footer}
            quote={m.replied_to ? `↩ ${m.replied_to.author_name}: ${m.replied_to.content || "(no text)"}` : null}>
            {m.content || "(no text)"}
          </ChatMessage>
        );
      })}
    </ChatPanel>
  );
}

function DraftQueue({ instanceId }) {
  const [listState, setListState] = useState("feed");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState("");
  const [autoAnswer, setAutoAnswer] = useState(false);

  // New and Replies lists, and the counts for the tabs (also while the feed is showing).
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    api.get("/discord/drafts", {
      headers: { "X-Instance-ID": instanceId }, params: { state: listState === "feed" ? "new" : listState }, signal: controller.signal,
    }).then(({ data: result }) => setData(result)).catch((requestError) => {
      if (!controller.signal.aborted) setError(detail(requestError, "Couldn’t load drafts."));
    });
    return () => controller.abort();
  }, [instanceId, listState, refresh]);

  useEffect(() => {
    const timer = setInterval(() => setRefresh((value) => value + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  function changeList(state) {
    if (state === listState) return;
    setData(null);
    setListState(state);
  }

  function changed() {
    setRefresh((value) => value + 1);  // the message may have left this list
  }

  function openDraft(id, answerNow) {
    setAutoAnswer(Boolean(answerNow));
    setSelected(id);
  }

  const drafts = listState === "feed" ? [] : data?.drafts || [];
  return (
    <>
      {data && !data.enabled && (
        <p style={{ ...S.card, padding: "16px 22px", marginTop: 24, marginBottom: 0, fontFamily: fonts.body, fontSize: 15, color: colors.text.secondary }}>
          Draft mode is off for this workspace. Turn on <strong>Draft mode</strong> in <Link to="/admin/discord">Discord Settings</Link>.
        </p>
      )}
      <TabBar label="Discord Drafts" testPrefix="discord-drafts-list" value={listState} onChange={changeList}
        tabs={LISTS.map(({ state, label, icon, count }) => ({ id: state, icon,
          label: `${label}${count && data?.counts?.[count] ? ` (${data.counts[count]})` : ""}` }))} />
      <div className="grid items-start gap-5 min-[950px]:grid-cols-[minmax(0,6fr)_minmax(0,6fr)]" style={{ marginTop: 30, ...TAB_SCALE }}>
        {listState === "feed" ? (
          <div style={{ minWidth: 0 }}>
            <LiveFeed instanceId={instanceId} selected={selected} onOpen={openDraft} />
          </div>
        ) : (
        <section style={{ ...S.card, padding: "22px", minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <h2 style={{ ...T.sectionTitle, margin: 0 }}>{listState === "new" ? "Messages that @mention the bot" : "Replies to the bot"}</h2>
            <button type="button" style={{ ...T.btnGhost, marginLeft: "auto" }} onClick={changed} data-testid="discord-drafts-refresh">
              <RefreshCw size={11} /> Refresh
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          {!data && !error && <p role="status">Loading messages…</p>}
          {data && drafts.length === 0 && (
            <p style={T.sectionSub}>{listState === "new" ? "No open messages @mention the bot." : "No open replies to the bot."}</p>
          )}
          <ul style={{ display: "grid", gap: 8, paddingLeft: 0, listStyle: "none" }}>
            {drafts.map((item) => {
              const style = statusStyles[item.agent_status];
              return (
                <li key={item.id}>
                  <button type="button" aria-current={selected === item.id}
                    style={messageRow(selected === item.id, style)}
                    onClick={() => openDraft(item.id, false)}>
                    <span style={{ display: "block", fontSize: 11 }}>
                      {item.channel_name ? `#${item.channel_name}` : ""} · {item.author_name} · {when(item.created_at)}
                    </span>
                    <span style={{ display: "block", overflowWrap: "anywhere" }}>{item.trigger_preview || "(no text)"}</span>
                    {style && <span style={{ display: "block", fontSize: 11 }}>{style.label}</span>}
                    {!item.has_draft && <span style={{ display: "block", fontSize: 11, color: "#9ca3af" }}>Not drafted yet</span>}
                    {item.staff_replied_at && <span style={staffTagStyle}>Staff spoke in the channel</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        )}
        <section aria-label="Selected draft" style={{ ...S.card, padding: "22px", minWidth: 0 }}>
          {!selected && <p style={T.sectionSub}>{listState === "feed"
            ? "Choose Answer this on a member’s message in the feed to see the bot’s reply here."
            : "Select a message to answer it."}</p>}
          {selected && <DraftDetail key={selected} instanceId={instanceId} draftId={selected} autoAnswer={autoAnswer} onChanged={changed} />}
        </section>
      </div>
    </>
  );
}

export default function DiscordDrafts() {
  const { selectedInstance } = useAuth();
  const navigate = useNavigate();
  const [bot, setBot] = useState(null);
  const [mode, setMode] = useState(null);
  const id = selectedInstance?.id;

  useEffect(() => {
    if (!id) return;
    api.get("/discord/status").then(({ data }) => setBot(data)).catch(() => setBot(null));
    api.get("/discord/draft-agent/status").then(({ data }) => setMode(data)).catch(() => setMode(null));
  }, [id]);

  const online = bot?.status === "online";
  const failedLast = mode?.last_failure && (!mode.last_success || mode.last_failure.timestamp > mode.last_success.timestamp);
  const modePill = !mode ? <Pill tone="off" testId="draft-mode-pill">Checking…</Pill>
    : !mode.enabled ? <Pill tone="off" testId="draft-mode-pill">Off</Pill>
    : !mode.bot_online ? <Pill tone="bad" testId="draft-mode-pill">Bot offline</Pill>
    : failedLast ? <Pill tone="warn" testId="draft-mode-pill">Recent failure</Pill>
    : <Pill tone="ok" testId="draft-mode-pill">{mode.hold_replies ? "Working · replies held" : "Working"}</Pill>;

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
      <div style={PAGE_COLUMN}>
        <PageHeader icon={<MessagesSquare size={40} color={colors.brand.lighter} />} title="Discord Drafts"
          subtitle="Every member message in the watched channels. Answer this shows the bot's reply; nothing is sent until you post it." />
        <SummaryBar testId="discord-drafts-summary">
          <SummaryItem icon={<Sparkles size={24} color={colors.brand.lighter} />} value={bot?.bot_name || "Discord bot"}
            extra={bot ? <Pill tone={online ? "ok" : "off"} testId="bot-online-pill">{online ? "Online" : "Offline"}</Pill> : null} />
          <SummaryDivider />
          <div style={{ flex: 1, minWidth: 0 }}>
            <SummaryItem icon={<MessagesSquare size={24} color={colors.text.primary} />} label="Draft mode" value={modePill} />
          </div>
          <OutlineButton icon={Settings} onClick={() => navigate("/admin/discord")} testId="open-discord-settings-btn">Discord settings</OutlineButton>
        </SummaryBar>
        {id && <DraftQueue key={id} instanceId={id} />}
      </div>
    </div>
  );
}
