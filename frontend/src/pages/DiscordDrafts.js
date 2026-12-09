import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import api from "@/utils/api";
import { T } from "@/theme";

// The Discord feed (spec 034): every member message in the watched channels arrives as New. Answer this
// has the Draft Agent draft a reply; nothing reaches Discord until a reviewer posts it. Answered messages
// (posted here, answered with a staff Reply in Discord, or No reply needed) are under Replied.
const LISTS = [
  { state: "new", label: "New" },
  { state: "replied", label: "Replied" },
];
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
  skipped: { color: "#e5e7eb", borderColor: "#9ca3af", label: "Nothing to draft" },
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

function DraftDetail({ instanceId, draftId, onChanged }) {
  const [draft, setDraft] = useState(null);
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
        <h3 style={T.sectionTitle}>{channel} · {draft.trigger?.author_name || "Member"}</h3>
        <p style={T.sectionSub}>
          {when(draft.trigger?.created_at || draft.created_at)}
          {draft.jump_url && <> · <a href={draft.jump_url} target="_blank" rel="noopener noreferrer">Open in Discord</a></>}
        </p>
        {draft.follow_up && <span style={followUpTagStyle}>Replied to the bot’s answer</span>}
        {draft.staff_replied_at && (
          <span style={staffTagStyle}>Staff spoke in {channel} at {when(draft.staff_replied_at)}: check it isn’t already answered</span>
        )}
        <blockquote style={{ ...T.card, marginTop: 12, padding: 12, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {draft.trigger?.content || "(no text)"}
        </blockquote>
        {draft.follow_up && (
          <p style={T.sectionSub}>
            This member replied to an answer the bot posted. Answer this reads the conversation again, including the earlier
            question and answer it replies to, so the new reply follows on from them.
          </p>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
          <button type="button" style={T.btnPrimary} disabled={!!busy} data-testid="answer-this"
            onClick={() => act("answer", "answer", null, "Draft ready: review it, edit if needed, then post.")}>
            {busy === "answer" ? "Drafting… (up to a minute)" : "Answer this"}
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
      <h3 style={T.sectionTitle}>{channel} · {draft.trigger?.author_name || "Member"}</h3>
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

      <h4 style={{ ...T.sectionTitle, marginTop: 16 }}>Conversation</h4>
      {pending && (
        <p style={T.sectionSub}>
          The highlighted message is the one this draft answers. Use <strong>Answer this</strong> on another member message to
          draft a reply to it instead: the conversation is re-read from Discord first.
        </p>
      )}
      {draft.excluded_count > 0 && (
        <p style={T.sectionSub}>{draft.excluded_count} unrelated message{draft.excluded_count === 1 ? "" : "s"} in the channel left out.</p>
      )}
      <ol style={{ display: "grid", gap: 8, padding: 0, listStyle: "none", maxHeight: "40vh", overflowY: "auto" }}>
        {(draft.conversation || []).map((message) => (
          <li key={message.id} style={{ ...T.card, padding: 10, borderColor: message.is_trigger ? "#7eb8ff" : undefined }}>
            <p style={T.sectionSub}>
              {message.author_name} · {ROLE_LABELS[message.role] || message.role}
              {message.created_at && ` · ${when(message.created_at)}`}
              {message.is_trigger && " · question to answer"}
            </p>
            <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{message.content}</p>
            <AnswerButton message={message} />
          </li>
        ))}
      </ol>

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
              <ol style={{ display: "grid", gap: 8, padding: 0, listStyle: "none", maxHeight: "30vh", overflowY: "auto" }}>
                {newer.map((message) => (
                  <li key={message.id} style={{ ...T.card, padding: 10, borderStyle: "dashed" }}>
                    <p style={T.sectionSub}>
                      {message.author_name} · {ROLE_LABELS[message.role] || message.role} · {when(message.created_at)} · new
                    </p>
                    <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{message.content || "(no text)"}</p>
                    <AnswerButton message={message} />
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      )}

      <section aria-label="AI summary" style={{
        ...T.card, marginTop: 16, marginBottom: 16, background: "#14263d",
        borderColor: "#365b86", borderLeft: "4px solid #7eb8ff", color: "#e4efff",
      }}>
        <h4 style={{ ...T.sectionTitle, color: "#a9d0ff" }}>AI summary</h4>
        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{draft.summary || "No summary."}</p>
        {draft.unresolved_question && <p><strong>Open question:</strong> {draft.unresolved_question}</p>}
        {draft.reason && <p style={T.sectionSub}>{draft.reason}</p>}
        {draft.regenerate_note && <p style={T.sectionSub}>{draft.regenerate_note}</p>}
      </section>

      <Sources draft={draft} />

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
              {busy === "regenerate" ? "Regenerating… (up to a minute)" : "Regenerate with latest context"}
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

function DraftQueue({ instanceId }) {
  const [listState, setListState] = useState("new");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    api.get("/discord/drafts", {
      headers: { "X-Instance-ID": instanceId }, params: { state: listState }, signal: controller.signal,
    }).then(({ data: result }) => setData(result)).catch((requestError) => {
      if (!controller.signal.aborted) setError(detail(requestError, "Couldn’t load drafts."));
    });
    return () => controller.abort();
  }, [instanceId, listState, refresh]);

  useEffect(() => {
    if (listState !== "new") return undefined;
    const timer = setInterval(() => setRefresh((value) => value + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, [listState]);

  function changeList(state) {
    if (state === listState) return;
    setData(null);
    setListState(state);
  }

  function changed() {
    setRefresh((value) => value + 1);  // the draft may have left this list
  }

  const drafts = data?.drafts || [];
  return (
    <>
      {data && !data.agent_configured && (
        <p role="alert" style={{ ...T.card, marginBottom: 16 }}>
          The Discord Draft Agent isn’t configured on this server (DISCORD_DRAFT_AGENT_URL).
        </p>
      )}
      {data && data.agent_configured && !data.enabled && (
        <p style={{ ...T.card, marginBottom: 16 }}>
          Drafting is off for this workspace. Turn on <strong>Draft Agent</strong> in <Link to="/admin/discord">Discord Settings</Link>.
        </p>
      )}
      <div className="grid items-start gap-5 min-[950px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section style={{ ...T.card, minWidth: 0 }}>
          <h2 style={T.sectionTitle}>Discord messages</h2>
          <div role="group" aria-label="Draft list" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            {LISTS.map(({ state, label }) => (
              <button key={state} type="button" aria-pressed={listState === state}
                style={listState === state ? T.btnPrimary : T.btnSecondary} onClick={() => changeList(state)}>
                {label}{data?.counts?.[state] ? ` (${data.counts[state]})` : ""}
              </button>
            ))}
            <button type="button" style={T.btnSecondary} onClick={changed}>Refresh</button>
          </div>
          {error && <p role="alert">{error}</p>}
          {data?.counts?.follow_ups > 0 && listState === "new" && (
            <p style={{ ...followUpTagStyle, display: "block", padding: "6px 10px", fontSize: 13 }}>
              {data.counts.follow_ups} member{data.counts.follow_ups === 1 ? "" : "s"} replied to the bot’s answer.
            </p>
          )}
          {!data && !error && <p role="status">Loading messages…</p>}
          {data && drafts.length === 0 && (
            <p style={T.sectionSub}>{listState === "new" ? "No new messages." : "Nothing replied yet."}</p>
          )}
          <ul style={{ display: "grid", gap: 8, paddingLeft: 0, listStyle: "none" }}>
            {drafts.map((item) => {
              const style = listState === "new" ? statusStyles[item.agent_status] : REPLY_KINDS[item.reply_kind];
              return (
                <li key={item.id}>
                  <button type="button" aria-current={selected === item.id}
                    style={{ ...T.btnSecondary, width: "100%", textAlign: "left", color: style?.color, borderColor: selected === item.id ? "#7eb8ff" : style?.borderColor }}
                    onClick={() => setSelected(item.id)}>
                    <span style={{ display: "block", fontSize: 11 }}>
                      {item.channel_name ? `#${item.channel_name}` : ""} · {item.author_name} · {when(item.created_at)}
                    </span>
                    <span style={{ display: "block", overflowWrap: "anywhere" }}>{item.trigger_preview || "(no text)"}</span>
                    {item.follow_up && listState === "new" && <span style={followUpTagStyle}>Replied to the bot’s answer</span>}
                    {style && <span style={{ display: "block", fontSize: 11 }}>{style.label}{item.replied_by && listState === "replied" ? ` · ${item.replied_by}` : ""}</span>}
                    {listState === "new" && !item.has_draft && <span style={{ display: "block", fontSize: 11, color: "#9ca3af" }}>Not drafted yet</span>}
                    {item.staff_replied_at && listState === "new" && <span style={staffTagStyle}>Staff spoke in the channel</span>}
                    {listState === "replied" && item.reply_preview && (
                      <span style={{ display: "block", fontSize: 11, color: "#d1d5db", overflowWrap: "anywhere" }}>↳ {item.reply_preview}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <section aria-label="Selected draft" style={{ ...T.card, minWidth: 0 }}>
          {!selected && <p style={T.sectionSub}>Select a message to answer it, or to see how it was answered.</p>}
          {selected && <DraftDetail key={selected} instanceId={instanceId} draftId={selected} onChanged={changed} />}
        </section>
      </div>
    </>
  );
}

export default function DiscordDrafts() {
  const { selectedInstance } = useAuth();
  return (
    <div>
      <h1 style={T.h1}>Discord Drafts</h1>
      <p style={{ ...T.sectionSub, marginBottom: 20 }}>
        Every member message in the watched Discord channels. Choose Answer this to have the Draft Agent draft a reply,
        checked against the Knowledge Base and live chain data; nothing is sent until you post it. A member replying to the
        bot’s answer comes back here as a follow-up.
      </p>
      {selectedInstance && <DraftQueue key={selectedInstance.id} instanceId={selectedInstance.id} />}
    </div>
  );
}
