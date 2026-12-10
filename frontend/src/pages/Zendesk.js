import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import api from "@/utils/api";
import { Bot, CheckCircle2, Clock, Headphones, Inbox, MailOpen, RefreshCw, Settings, ShieldAlert } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import { ACCENT, TAB_SCALE, PAGE_COLUMN, S, Pill, PageHeader, TabBar, SummaryItem, SummaryDivider, SummaryBar, OutlineButton } from "@/components/SettingsUI";

const reviewStyles = {
  needs_summary: { color: "#fecaca", borderColor: "#ef4444", label: "Needs summary" },
  summary_posted: { color: "#fed7aa", borderColor: "#f97316", label: "Summary posted" },
  note_posted: { color: "#fed7aa", borderColor: "#f97316", label: "Note posted" },
  solved: { color: "#bbf7d0", borderColor: "#22c55e", label: "Solved" },
  unavailable: { color: "#cbd5e1", borderColor: "#64748b", label: "Status unavailable" },
};

// The ticket conversation as a chat (spec: Zendesk Drafts look): the customer on the left, agents'
// public replies and internal notes on the right, each in its own colour, on a darker panel.
const CHAT_KINDS = {
  customer: { label: "Customer", initial: "C", bg: "#1f2937", border: "rgba(148,163,184,0.25)", text: "#e2e8f0", avatar: "#475569" },
  agent: { label: "Agent reply", initial: "A", bg: "rgba(10,108,245,0.22)", border: "rgba(96,165,250,0.45)", text: "#93c5fd", avatar: "#0A6CF5" },
  note: { label: "Internal note", initial: "N", bg: "rgba(245,158,11,0.14)", border: "rgba(245,158,11,0.45)", text: "#fcd34d", avatar: "#b45309" },
};
function chatKind(comment) {
  if (!comment.public) return "note";
  return comment.role === "end-user" || !comment.role ? "customer" : "agent";
}
const CHAT = {
  panel: { marginTop: 16, marginBottom: 4, backgroundColor: "#070c18", border: `1px solid ${colors.border.default}`, borderRadius: "14px",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.03)", overflow: "hidden" },
  header: { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", padding: "12px 18px",
    backgroundColor: colors.bg.surface, borderBottom: `1px solid ${colors.border.default}` },
  avatar: { width: "30px", height: "30px", borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
    fontFamily: fonts.body, fontSize: "12px", fontWeight: 700, color: "#fff" },
  bubble: { padding: "10px 14px", borderRadius: "14px", fontFamily: fonts.body, fontSize: "14px", lineHeight: 1.55, color: colors.text.primary },
};

function ZendeskTicketHistory({ instanceId, ticket, canPostNotes, onSummaryPosted, onSavedToKb }) {
  const [history, setHistory] = useState(null);
  const [summary, setSummary] = useState(null);
  const [historyError, setHistoryError] = useState("");
  const [summaryError, setSummaryError] = useState("");
  const [posting, setPosting] = useState(false);
  const [posted, setPosted] = useState(false);
  const [postError, setPostError] = useState("");
  const [solution, setSolution] = useState("");
  const [savingSolution, setSavingSolution] = useState(false);
  const [solutionMessage, setSolutionMessage] = useState("");
  const [solutionError, setSolutionError] = useState("");
  const solutionEdited = useRef(false);
  // The AI summary as it will be saved with the solution (spec 028); agents can edit it first.
  const [kbSummary, setKbSummary] = useState("");
  const kbSummaryEdited = useRef(false);
  const solved = SOLVED_STATUSES.includes(ticket.status);
  const canSaveSolution = SOLUTION_STATUSES.includes(ticket.status);

  useEffect(() => {
    const controller = new AbortController();
    const options = { headers: { "X-Instance-ID": instanceId }, signal: controller.signal };
    const path = `/zendesk/tickets/${ticket.id}`;

    api.get(`${path}/history`, options).then(({ data }) => {
      if (controller.signal.aborted) return;
      setHistory(data.comments);
      api.post(`${path}/summary`, null, options).then(({ data: result }) => {
        if (!controller.signal.aborted) {
          setSummary(result);
          if (!solutionEdited.current) setSolution(result.solution || "");
          if (!kbSummaryEdited.current) setKbSummary(result.summary || "");
        }
      }).catch((error) => {
        if (!controller.signal.aborted) setSummaryError(
          typeof error.response?.data?.detail === "string" ? error.response.data.detail : "Couldn’t summarize the ticket."
        );
      });
    }).catch(() => {
      if (!controller.signal.aborted) setHistoryError("Couldn’t load ticket history. Select the ticket again to retry.");
    });

    return () => controller.abort();
  }, [instanceId, ticket.id]);

  async function postSummary() {
    setPosting(true);
    setPostError("");
    const options = { headers: { "X-Instance-ID": instanceId } };
    const path = `/zendesk/tickets/${ticket.id}`;
    try {
      await api.post(`${path}/notes`, {
        body: summary.summary, summary: true, requester_comment_id: summary.requester_comment_id,
      }, options);
      setPosted(true);
      onSummaryPosted(ticket.id, solved ? "solved" : "summary_posted");
    } catch (error) {
      const detail = error.response?.data?.detail;
      setPostError(typeof detail === "string" ? detail : "Couldn’t confirm the summary was posted. Check Zendesk before retrying.");
      return;
    } finally {
      setPosting(false);
    }

    try {
      const { data } = await api.get(`${path}/history`, options);
      setHistory(data.comments);
    } catch {
      // Posting succeeded. Keep the conversation visible if refreshing it fails.
    }
  }

  async function saveSolution() {
    setSavingSolution(true);
    setSolutionMessage("");
    setSolutionError("");
    try {
      await api.post(`/zendesk/tickets/${ticket.id}/knowledge-source`, { solution, summary: kbSummary }, {
        headers: { "X-Instance-ID": instanceId },
      });
      setSolutionMessage(kbSummary.trim() ? "Summary and solution saved to the Knowledge Base."
        : "Solution saved to the Knowledge Base with the ticket description.");
      onSavedToKb?.(ticket.id);
    } catch (error) {
      const detail = error.response?.data?.detail;
      setSolutionError(typeof detail === "string" ? detail : "Couldn’t save the reviewed solution.");
    } finally {
      setSavingSolution(false);
    }
  }

  return (
    <>
      <section aria-label="Ticket conversation" data-testid="ticket-conversation" style={CHAT.panel}>
        <div style={CHAT.header}>
          <span style={{ fontFamily: fonts.heading, fontSize: "16px", fontWeight: 600, color: colors.text.primary }}>Conversation</span>
          <span style={{ fontFamily: fonts.body, fontSize: "13px", color: colors.text.secondary }}>
            {history?.length ? `${history.length} message${history.length === 1 ? "" : "s"}` : ""}
          </span>
          <span style={{ marginLeft: "auto", display: "flex", gap: "12px", fontFamily: fonts.body, fontSize: "12px", color: colors.text.secondary }}>
            {Object.values(CHAT_KINDS).map((k) => (
              <span key={k.label} style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: "10px", height: "10px", borderRadius: "3px", backgroundColor: k.bg, border: `1px solid ${k.border}` }} />{k.label}
              </span>
            ))}
          </span>
        </div>
        {historyError && <p role="alert" style={{ padding: "0 18px" }}>{historyError}</p>}
        {history === null && !historyError && <p role="status" style={{ padding: "0 18px", color: colors.text.secondary }}>Loading ticket history…</p>}
        {history?.length === 0 && <p style={{ ...T.sectionSub, padding: "0 18px" }}>No comments on this ticket.</p>}
        {history?.length > 0 && (
          <ol style={{ display: "grid", gap: 14, padding: "16px 18px 20px", margin: 0, listStyle: "none", maxHeight: "60vh", overflowY: "auto" }}>
            {history.map((comment) => {
              const kind = chatKind(comment);
              const k = CHAT_KINDS[kind];
              const mine = kind !== "customer";
              return (
                <li key={comment.id} data-testid={`chat-${kind}`}
                  style={{ display: "flex", gap: "10px", alignItems: "flex-end", flexDirection: mine ? "row-reverse" : "row" }}>
                  <span aria-hidden="true" style={{ ...CHAT.avatar, backgroundColor: k.avatar }}>{k.initial}</span>
                  <div style={{ maxWidth: "82%", minWidth: 0 }}>
                    <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.secondary, margin: "0 4px 4px",
                      textAlign: mine ? "right" : "left" }}>
                      <strong style={{ color: k.text }}>{k.label}</strong>
                      {comment.author_id && ` · #${comment.author_id}`}
                      {comment.created_at && ` · ${new Date(comment.created_at).toLocaleString()}`}
                    </p>
                    <div style={{ ...CHAT.bubble, backgroundColor: k.bg, border: `1px solid ${k.border}`,
                      borderBottomRightRadius: mine ? "4px" : "14px", borderBottomLeftRadius: mine ? "14px" : "4px" }}>
                      <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>{comment.body}</p>
                      {comment.attachments.length > 0 && (
                        <p style={{ fontSize: "12px", color: colors.text.secondary, margin: "8px 0 0", overflowWrap: "anywhere" }}>
                          📎 {comment.attachments.join(", ")}
                        </p>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
      {history !== null && (
        <section aria-label="AI ticket summary" style={{
          ...T.card, marginTop: 20, marginBottom: 20, background: "#14263d",
          borderColor: "#365b86", borderLeft: "4px solid #7eb8ff", color: "#e4efff",
        }}>
          <h4 style={{ ...T.sectionTitle, color: "#a9d0ff" }}>AI ticket summary</h4>
          {summaryError && <p role="alert">{summaryError}</p>}
          {!summary && !summaryError && <p role="status">Summarizing ticket…</p>}
          {summary?.partial && <p style={T.sectionSub}>Summary based on the beginning and latest part of this long conversation.</p>}
          {summary && (
            <>
              <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{summary.summary}</p>
              <button type="button" style={{ ...T.btnPrimary, marginTop: 12 }}
                disabled={!canPostNotes || posting || posted || !summary.summary.trim()}
                onClick={postSummary}>
                {posted ? "Summary posted" : posting ? "Posting summary…" : "Post summary as internal note"}
              </button>
              {!canPostNotes && <p style={T.sectionSub}>Reconnect Zendesk to grant ticket write access.</p>}
              {posted && <p role="status">Summary posted as an internal note to ticket #{ticket.id}.</p>}
              {postError && <p role="alert">{postError}</p>}
            </>
          )}
        </section>
      )}
      {canSaveSolution && (
        <section style={{ ...T.card, marginBottom: 20 }}>
          <h4 style={T.sectionTitle}>Solution</h4>
          <p style={T.sectionSub}>The summary and solution are saved together as one Knowledge Base entry and
            indexed for search. Remove customer names and account details before saving.</p>
          <label style={T.label}>AI summary to save
            <textarea style={T.textarea} rows={6} value={kbSummary} disabled={savingSolution}
              placeholder={summary || summaryError ? "No summary: the ticket description will be saved instead."
                : "Waiting for the AI summary…"}
              onChange={(event) => {
                kbSummaryEdited.current = true;
                setKbSummary(event.target.value);
                setSolutionMessage("");
              }} />
          </label>
          <label style={T.label}>Solution
            <textarea style={T.textarea} rows={6} value={solution} disabled={savingSolution}
              onChange={(event) => {
                solutionEdited.current = true;
                setSolution(event.target.value);
                setSolutionMessage("");
              }} />
          </label>
          <button type="button" style={T.btnPrimary}
            disabled={savingSolution || !solution.trim() || (!summary && !summaryError)}
            onClick={saveSolution}>
            {savingSolution ? "Saving solution…" : "Add to KB"}
          </button>
          {solutionMessage && <p role="status">{solutionMessage}</p>}
          {solutionError && <p role="alert">{solutionError}</p>}
        </section>
      )}
    </>
  );
}

const SOLVED_STATUSES = ["solved", "closed"];
const SOLUTION_STATUSES = ["new", "open", "pending", ...SOLVED_STATUSES];

// Ticket list tabs. New, Open and Pending each search one Zendesk status.
const LIST_MODES = [
  { mode: "new", label: "New", noun: "new", icon: Inbox },
  { mode: "open", label: "Open", noun: "open", icon: MailOpen },
  { mode: "pending", label: "Pending", noun: "pending", icon: Clock },
  { mode: "solved", label: "Recently solved", noun: "solved", icon: CheckCircle2 },
  { mode: "spam", label: "Spam", noun: "spam", icon: ShieldAlert },
];
const LIST_TABS = LIST_MODES.map(({ mode, label, icon }) => ({ id: mode, label, icon }));

// One ticket in the list: a full-width row, highlighted when it's the open ticket.
const ticketRow = (selected, appearance) => ({
  display: "block", width: "100%", textAlign: "left", padding: "12px 14px", cursor: "pointer", borderRadius: "10px",
  fontFamily: fonts.body, fontSize: "14px", fontWeight: 500, lineHeight: 1.45,
  color: appearance?.color || colors.text.primary,
  backgroundColor: selected ? "rgba(10,108,245,0.14)" : colors.bg.base,
  border: `1.5px solid ${selected ? ACCENT : appearance?.borderColor || colors.border.default}`,
});
// Tabs whose tickets get a spam check (spec 010). Solved tickets aren't checked.
const SPAM_CHECK_MODES = ["new", "open", "pending"];
// Whether a foldable card is unfolded, remembered per browser. Storage can be unavailable.
const LIST_OPEN_KEY = "bf_zendesk_ticket_list_open";
function readOpen(key) {
  try { return window.localStorage.getItem(key) !== "false"; } catch { return true; }
}
function writeOpen(key, open) {
  try { window.localStorage.setItem(key, String(open)); } catch { /* not remembered */ }
}

// Card header that folds and unfolds the element with id `controls`.
function FoldHeader({ title, summary, open, onToggle, controls, closedGap = 0 }) {
  return (
    <button type="button" aria-expanded={open} aria-controls={controls} onClick={onToggle}
      style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: 0, marginBottom: open ? 12 : closedGap,
        background: "none", border: "none", color: "inherit", cursor: "pointer", textAlign: "left", flexWrap: "wrap" }}>
      <span aria-hidden="true" style={{ display: "inline-block", fontSize: 12, transition: "transform 150ms",
        transform: open ? "rotate(90deg)" : "none" }}>▶</span>
      <h2 style={{ ...T.sectionTitle, margin: 0 }}>{title}</h2>
      <span style={{ ...T.sectionSub, margin: 0, marginLeft: "auto" }}>{summary}{open ? "" : " · show"}</span>
    </button>
  );
}
const tagStyle = { display: "inline-block", marginTop: 4, marginRight: 6, padding: "1px 6px", fontSize: 11, borderRadius: 4 };
const spamTagStyle = { ...tagStyle, color: "#fde68a", border: "1px solid #f59e0b" };

const KB_KIND_LABELS = { faq: "FAQ", tech_note: "Tech Note", ticket_solution: "Ticket solution", url: "Web page", document: "Document" };
// Suggested-reply source groups, in the priority order the server uses.
const SOURCE_GROUPS = [
  ["knowledge", "FAQs and Tech Notes"], ["ticket_solutions", "Past ticket solutions"],
  ["urls", "Web pages"], ["documents", "Documents"],
];
const kbKindStyle = { ...tagStyle, marginTop: 0, color: "#c4b5fd", border: "1px solid #8b5cf6" };

function KbKind({ entry }) {
  const label = KB_KIND_LABELS[entry.kind] || entry.kind;
  return <span style={kbKindStyle}>{entry.solution_ticket ? `${label} #${entry.solution_ticket}` : label}</span>;
}

// Links are stored in BridgeBot only; they never change the ticket in Zendesk.
function LinkedKbEntries({ instanceId, ticketId }) {
  const [links, setLinks] = useState(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const options = { headers: { "X-Instance-ID": instanceId } };

  useEffect(() => {
    const controller = new AbortController();
    api.get(`/zendesk/tickets/${ticketId}/kb-links`, {
      headers: { "X-Instance-ID": instanceId }, signal: controller.signal,
    }).then(({ data }) => setLinks(data.links)).catch(() => {
      if (!controller.signal.aborted) setError("Couldn’t load linked entries.");
    });
    return () => controller.abort();
  }, [instanceId, ticketId]);

  async function run(action) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (requestError) {
      const detail = requestError.response?.data?.detail;
      setError(typeof detail === "string" ? detail : "Knowledge Base link request failed.");
    } finally {
      setBusy(false);
    }
  }

  function search(event) {
    event.preventDefault();
    run(async () => {
      const { data } = await api.get("/zendesk/kb-entries", { ...options, params: { q: query.trim() } });
      setResults(data.entries);
    });
  }

  function link(entry) {
    run(async () => {
      const { data } = await api.post(`/zendesk/tickets/${ticketId}/kb-links`, { source_id: entry.source_id }, options);
      setLinks((current) => [...(current || []), data]);
    });
  }

  function unlink(entry) {
    run(async () => {
      await api.delete(`/zendesk/tickets/${ticketId}/kb-links/${encodeURIComponent(entry.source_id)}`, options);
      setLinks((current) => current.filter((item) => item.source_id !== entry.source_id));
    });
  }

  const linkedIds = new Set((links || []).map((item) => item.source_id));
  return (
    <section aria-label="Linked KB entries" style={{ ...T.card, marginTop: 16, marginBottom: 16, padding: 12 }}>
      <h4 style={T.sectionTitle}>Linked KB entries</h4>
      <p style={T.sectionSub}>Suggested replies give linked entries extra weight. Links are kept in BridgeBot, not Zendesk.</p>
      {links === null && !error && <p role="status">Loading linked entries…</p>}
      {links?.length === 0 && <p style={T.sectionSub}>No entries linked to this ticket.</p>}
      {links?.length > 0 && (
        <ul style={{ display: "grid", gap: 6, paddingLeft: 0, listStyle: "none" }}>
          {links.map((entry) => (
            <li key={entry.source_id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <KbKind entry={entry} />
              <span style={{ overflowWrap: "anywhere" }}>{entry.title || "Untitled entry"}</span>
              {!entry.is_active && <span style={T.sectionSub}>(inactive)</span>}
              <button type="button" style={T.btnSecondary} disabled={busy} onClick={() => unlink(entry)}>Unlink</button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={search} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        <input style={{ ...T.input, flex: "1 1 200px" }} value={query} maxLength={300}
          aria-label="Search the Knowledge Base" placeholder="Search FAQs, Tech Notes, pages and documents"
          onChange={(e) => setQuery(e.target.value)} disabled={busy} />
        <button type="submit" style={T.btnSecondary} disabled={busy}>Search</button>
      </form>
      {results?.length === 0 && <p style={T.sectionSub}>No matching Knowledge Base entries.</p>}
      {results?.length > 0 && (
        <ul style={{ display: "grid", gap: 6, paddingLeft: 0, listStyle: "none", marginTop: 8 }}>
          {results.map((entry) => (
            <li key={entry.source_id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <KbKind entry={entry} />
              <span style={{ overflowWrap: "anywhere" }}>{entry.title || "Untitled entry"}</span>
              <button type="button" style={T.btnSecondary} disabled={busy || linkedIds.has(entry.source_id)}
                onClick={() => link(entry)}>
                {linkedIds.has(entry.source_id) ? "Linked" : "Link"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

// Spam review is stored in BridgeBot only; these buttons never change the ticket in Zendesk.
function SpamReview({ instanceId, ticketId, spam, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const state = spam?.state;

  async function decide(isSpam) {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post(`/zendesk/tickets/${ticketId}/spam`, { spam: isSpam }, {
        headers: { "X-Instance-ID": instanceId },
      });
      onChange(ticketId, { ...data, reason: data.reason || spam?.reason || "" });
    } catch (requestError) {
      const detail = requestError.response?.data?.detail;
      setError(typeof detail === "string" ? detail : "Couldn’t update the spam review.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Spam review" style={{ ...T.card, marginTop: 16, marginBottom: 16, padding: 12 }}>
      {state === "suspected" && (
        <p role="status"><span style={spamTagStyle}>Suspected spam</span> {spam.reason}</p>
      )}
      {state === "spam" && (
        <p role="status">
          Marked as spam{spam.decided_by ? ` by ${spam.decided_by}` : ""}. It’s hidden from the other tabs.
          {spam.reason && ` AI reason: ${spam.reason}`}
        </p>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {state !== "spam" && (
          <button type="button" style={T.btnSecondary} disabled={busy} onClick={() => decide(true)}>
            {busy ? "Saving…" : "Mark as spam"}
          </button>
        )}
        {state === "suspected" && (
          <button type="button" style={T.btnSecondary} disabled={busy} onClick={() => decide(false)}>
            Not spam
          </button>
        )}
        {state === "spam" && (
          <button type="button" style={T.btnSecondary} disabled={busy} onClick={() => decide(false)}>
            {busy ? "Saving…" : "Restore"}
          </button>
        )}
      </div>
      <p style={T.sectionSub}>Spam review is kept in BridgeBot. The ticket isn’t changed in Zendesk.</p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function SaveToKnowledgeBase({ instanceId, ticketId, onSaved }) {
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const options = { headers: { "X-Instance-ID": instanceId } };

  async function run(action) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (requestError) {
      const detail = requestError.response?.data?.detail;
      setError(typeof detail === "string" ? detail : "Knowledge Base request failed.");
    } finally {
      setBusy(false);
    }
  }

  function prepare() {
    run(async () => {
      const { data } = await api.post(`/zendesk/tickets/${ticketId}/kb-draft`, null, options);
      setDraft({ title: data.title, content: data.content });
      setSaved(data.already_saved);
      if (data.already_saved) onSaved?.(ticketId);
    });
  }

  function save(event) {
    event.preventDefault();
    run(async () => {
      await api.post(`/zendesk/tickets/${ticketId}/kb`, draft, options);
      setSaved(true);
      onSaved?.(ticketId);
    });
  }

  return (
    <div style={{ marginTop: 20, display: "grid", gap: 12 }}>
      <h3 style={T.sectionTitle}>Save to Knowledge Base</h3>
      {error && <p role="alert">{error}</p>}
      {saved && (
        <p role="status">Ticket #{ticketId} is in the Knowledge Base. Manage it on the Knowledge Base page.</p>
      )}
      {!draft && (
        <button type="button" style={T.btnSecondary} onClick={prepare} disabled={busy}>
          {busy ? "Preparing…" : "Prepare entry"}
        </button>
      )}
      {draft && !saved && (
        <form onSubmit={save} style={{ display: "grid", gap: 12 }}>
          <p style={T.sectionSub}>
            Includes the customer’s question and public replies only. Internal notes are left out
            and email addresses are masked. Review and remove anything personal before saving:
            the bot can quote this to anyone.
          </p>
          <label style={T.label}>Title
            <input style={T.input} value={draft.title} maxLength={150} required disabled={busy}
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} />
          </label>
          <label style={T.label}>Content
            <textarea style={T.textarea} rows={12} value={draft.content} maxLength={20000} required
              disabled={busy} onChange={(e) => setDraft((d) => ({ ...d, content: e.target.value }))} />
          </label>
          <button type="submit" style={T.btnPrimary}
            disabled={busy || !draft.title.trim() || !draft.content.trim()}>
            {busy ? "Saving…" : "Save to Knowledge Base"}
          </button>
        </form>
      )}
    </div>
  );
}

function ZendeskTickets({ instanceId, canPostNotes }) {
  const [listMode, setListMode] = useState("open");
  const [listOpen, setListOpen] = useState(() => readOpen(LIST_OPEN_KEY));
  const [queuePage, setQueuePage] = useState(1);
  const [queueRefresh, setQueueRefresh] = useState(0);
  const [queue, setQueue] = useState(null);
  const [queueError, setQueueError] = useState("");
  const [reviewStates, setReviewStates] = useState({});
  const [savedToKb, setSavedToKb] = useState({});
  const [spamStates, setSpamStates] = useState({});
  const [ticketId, setTicketId] = useState("");
  const [ticket, setTicket] = useState(null);
  const [note, setNote] = useState("");
  const [evidence, setEvidence] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const options = { headers: { "X-Instance-ID": instanceId } };
  const listNoun = LIST_MODES.find(({ mode }) => mode === listMode).noun;

  useEffect(() => {
    const controller = new AbortController();
    const solved = listMode === "solved";
    const spam = listMode === "spam";
    api.get(spam ? "/zendesk/spam-tickets" : solved ? "/zendesk/solved-tickets" : "/zendesk/open-tickets", {
      headers: { "X-Instance-ID": instanceId },
      params: solved || spam ? undefined : { page: queuePage, status: listMode },
      signal: controller.signal,
    }).then(({ data }) => {
      setQueue(data);
      if (spam) {
        setSpamStates((current) => ({ ...current, ...Object.fromEntries(data.tickets.map((item) => [item.id, {
          state: "spam", reason: item.reason, decided_by: item.decided_by, decided_at: item.decided_at,
        }])) }));
      }
    }).catch((requestError) => {
      if (controller.signal.aborted) return;
      const detail = requestError.response?.data?.detail;
      setQueueError(typeof detail === "string" ? detail : `Couldn’t load ${listNoun} tickets.`);
    });
    return () => controller.abort();
  }, [instanceId, listMode, listNoun, queuePage, queueRefresh]);

  useEffect(() => {
    if (!queue?.tickets.length || !SPAM_CHECK_MODES.includes(listMode)) return;
    const controller = new AbortController();
    // Flags suspected spam; tickets not seen before are checked once and cached by the server.
    api.post("/zendesk/spam-states", { ids: queue.tickets.map(({ id }) => id) }, {
      headers: { "X-Instance-ID": instanceId }, signal: controller.signal,
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      setSpamStates((current) => ({ ...current, ...Object.fromEntries(
        Object.entries(data.states).map(([id, value]) => [Number(id), value])) }));
    }).catch(() => {});  // No flag is shown if the check fails; the next load retries.
    return () => controller.abort();
    // listMode is read with the queue it loaded; the queue changes whenever the tab does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId, queue]);

  useEffect(() => {
    if (!queue?.tickets.length || listMode === "spam") return;
    const controller = new AbortController();
    // Solved/closed tickets are labelled from their status; only open ones need a history check.
    const ids = queue.tickets.filter(({ status }) => !["solved", "closed"].includes(status)).map(({ id }) => id);
    if (ids.length) {
      api.post("/zendesk/ticket-review-states", { ids }, {
        headers: { "X-Instance-ID": instanceId }, signal: controller.signal,
      }).then(({ data }) => {
        if (!controller.signal.aborted) setReviewStates(data.states);
      }).catch(() => {
        if (!controller.signal.aborted) setReviewStates(Object.fromEntries(ids.map((id) => [id, "unavailable"])));
      });
    }
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId, queue]);

  function updateSpam(id, value) {
    setSpamStates((current) => ({ ...current, [id]: value }));
    // Confirmed spam leaves the normal tabs; a restored ticket leaves the Spam tab.
    const leavesList = listMode === "spam" ? value.state !== "spam" : value.state === "spam";
    if (leavesList) {
      setQueue((current) => current && { ...current, tickets: current.tickets.filter((item) => item.id !== id) });
    }
  }

  function markSavedToKb(id) {
    setSavedToKb((current) => ({ ...current, [id]: true }));
  }

  function changeListMode(mode) {
    if (mode === listMode) return;
    setReviewStates({});
    setQueue(null);
    setQueueError("");
    setQueuePage(1);
    setListMode(mode);
  }

  function changeQueuePage(page) {
    setReviewStates({});
    setQueue(null);
    setQueueError("");
    setQueuePage(page);
    if (page === queuePage) setQueueRefresh((value) => value + 1);
  }

  async function run(action) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (requestError) {
      const detail = requestError.response?.data?.detail;
      setError(typeof detail === "string" ? detail : "Zendesk request failed.");
    } finally {
      setBusy(false);
    }
  }

  function loadTicket(id) {
    setTicketId(String(id));
    setTicket(null);
    setNote("");
    setEvidence(null);
    run(async () => {
      const { data } = await api.get(`/zendesk/tickets/${id}`, options);
      setTicket(data);
      if (!spamStates[data.id]) {
        // Tickets opened by ID: load the stored spam review (and check unsolved ones once).
        api.post("/zendesk/spam-states", { ids: [data.id] }, options).then(({ data: result }) => {
          const value = result.states[String(data.id)];
          if (value) setSpamStates((current) => ({ ...current, [data.id]: current[data.id] || value }));
        }).catch(() => {});
      }
    });
  }

  function draftNote() {
    run(async () => {
      const { data } = await api.post(`/zendesk/tickets/${ticket.id}/draft`, null, options);
      setNote(data.draft);
      setEvidence(data.evidence || null);
    });
  }

  function postNote(event) {
    event.preventDefault();
    run(async () => {
      await api.post(`/zendesk/tickets/${ticket.id}/notes`, { body: note }, options);
      setNote("");
      if (!["solved", "closed"].includes(ticket.status)) {
        setReviewStates((current) => ({ ...current, [ticket.id]: "note_posted" }));
      }
      setNotice(`Internal note posted to ticket #${ticket.id}.`);
    });
  }

  return (
    <>
    <TabBar label="Ticket list" tabs={LIST_TABS} value={listMode} onChange={changeListMode} testPrefix="zendesk-list" />
    <div className="grid items-start gap-5 min-[950px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" style={{ marginTop: 30, ...TAB_SCALE }}>
      <section style={{ ...S.card, padding: "22px", minWidth: 0 }}>
      <FoldHeader title="Zendesk tickets" open={listOpen} controls="zendesk-ticket-list"
        onToggle={() => setListOpen((open) => { writeOpen(LIST_OPEN_KEY, !open); return !open; })}
        summary={LIST_MODES.find(({ mode }) => mode === listMode).label
          + (queue ? ` · ${queue.tickets.length} ticket${queue.tickets.length === 1 ? "" : "s"}` : "")} closedGap={16} />
      <div id="zendesk-ticket-list" hidden={!listOpen}>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
        <button type="button" style={T.btnGhost} onClick={() => changeQueuePage(queuePage)} data-testid="zendesk-list-refresh">
          <RefreshCw size={11} /> Refresh
        </button>
      </div>
      {listMode === "spam" && queue && (
        <p style={T.sectionSub}>Tickets marked as spam in BridgeBot, most recently marked first. Zendesk isn’t changed.</p>
      )}
      {listMode === "solved" && queue && (
        <p style={T.sectionSub}>Last {queue.tickets.length} solved or closed tickets, most recently updated first.</p>
      )}
      {queueError && <p role="alert">{queueError}</p>}
      {!queue && !queueError && (
        <p role="status">Loading {listNoun} tickets…</p>
      )}
      {queue && queue.tickets.length === 0 && (
        <p style={T.sectionSub}>{listMode === "solved" ? "No solved tickets found."
          : listMode === "spam" ? "No tickets marked as spam." : `No ${listNoun} tickets on this page.`}</p>
      )}
      {queue?.tickets.length > 0 && (
        <ul style={{ display: "grid", gap: 8, paddingLeft: 0, listStyle: "none" }}>
          {queue.tickets.map(({ id, subject, status, in_kb: inKb }) => {
            const state = ["solved", "closed"].includes(status) ? "solved" : listMode === "spam" ? undefined : reviewStates[id];
            const spam = spamStates[id];
            const appearance = reviewStyles[state];
            return (
              <li key={id}>
                <button type="button" style={ticketRow(ticket?.id === id, appearance)} disabled={busy} onClick={() => loadTicket(id)}
                  aria-current={ticket?.id === id ? "true" : undefined}>
                  #{id} {subject || "Untitled ticket"}
                  {appearance && <span style={{ display: "block", fontSize: 11 }}>{appearance.label}</span>}
                  {(inKb || savedToKb[id]) && (
                    <span style={{ ...tagStyle, marginLeft: 8, color: "#00F5FF", border: "1px solid #00F5FF" }}>Added to KB</span>
                  )}
                  {spam?.state === "suspected" && (
                    <span style={{ display: "block", fontSize: 11 }}>
                      <span style={spamTagStyle}>Suspected spam</span>{spam.reason}
                    </span>
                  )}
                  {listMode === "spam" && (
                    <span style={{ display: "block", fontSize: 11 }}>
                      {status && `Zendesk: ${status}. `}{spam?.decided_by && `Marked by ${spam.decided_by}. `}{spam?.reason}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {!["solved", "spam"].includes(listMode) && (queuePage > 1 || queue?.has_more) && (
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <button type="button" style={T.btnSecondary} disabled={queuePage === 1}
            onClick={() => changeQueuePage(queuePage - 1)}>Previous</button>
          <button type="button" style={T.btnSecondary} disabled={!queue?.has_more}
            onClick={() => changeQueuePage(queuePage + 1)}>Next</button>
        </div>
      )}
      </div>
      <form onSubmit={(event) => { event.preventDefault(); loadTicket(ticketId.trim()); }}
        style={{ display: "grid", gap: 12, marginTop: 18, paddingTop: 18, borderTop: `1px solid ${colors.border.subtle}` }}>
        <label style={T.label}>Ticket ID
          <input style={T.input} value={ticketId} onChange={(e) => setTicketId(e.target.value)}
            inputMode="numeric" pattern="[1-9][0-9]*" required disabled={busy} />
        </label>
        <button type="submit" style={T.btnPrimary} disabled={busy}>Read ticket</button>
      </form>
      </section>
      <section aria-label="Selected Zendesk ticket" style={{ ...S.card, padding: "22px", minWidth: 0 }}>
        {!ticket && !busy && !error && <p style={T.sectionSub}>Select a ticket to view its conversation.</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {ticket && (
        <div style={{ marginTop: 20 }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: "12px", flexWrap: "wrap" }}>
            <h3 style={{ fontFamily: fonts.heading, fontSize: "19px", fontWeight: 600, color: colors.text.primary, margin: 0, flex: 1, minWidth: 0 }}>
              #{ticket.id} {ticket.subject}
            </h3>
            <Pill tone={SOLVED_STATUSES.includes(ticket.status) ? "ok" : ticket.status === "pending" ? "warn" : "off"} testId="ticket-status-pill">
              {ticket.status ? ticket.status.charAt(0).toUpperCase() + ticket.status.slice(1) : "Unknown"}
            </Pill>
          </div>
          {/* The conversation first, then the AI summary and solution, then spam review and linked entries. */}
          <ZendeskTicketHistory key={ticket.id} instanceId={instanceId} ticket={ticket}
            canPostNotes={canPostNotes}
            onSummaryPosted={(id, state) => setReviewStates((current) => ({ ...current, [id]: state }))}
            onSavedToKb={markSavedToKb} />
          <SpamReview key={`spam-${ticket.id}`} instanceId={instanceId} ticketId={ticket.id}
            spam={spamStates[ticket.id]} onChange={updateSpam} />
          <LinkedKbEntries key={`links-${ticket.id}`} instanceId={instanceId} ticketId={ticket.id} />
          {SOLVED_STATUSES.includes(ticket.status) && (
            <SaveToKnowledgeBase key={ticket.id} instanceId={instanceId} ticketId={ticket.id}
              onSaved={markSavedToKb} />
          )}
          <form onSubmit={postNote} style={{ display: "grid", gap: 12 }}>
            <button type="button" style={T.btnPrimary} onClick={draftNote} disabled={busy}>
              Suggest solution or follow-up questions
            </button>
            {evidence && (
              <div style={T.sectionSub} aria-label="Sources considered">
                <p>Sources considered (searched in this order; the draft cites the ones it used):</p>
                {SOURCE_GROUPS.map(([group, label]) => (
                  <p key={group}>
                    {label}: {!evidence[group]?.length ? "none found" : evidence[group].map((entry) =>
                      `${entry.title || "Untitled"}${entry.linked ? " (linked)" : ""}`).join("; ")}
                  </p>
                ))}
                {evidence.linked_not_sent?.length > 0 && (
                  <p>
                    Linked but not relevant to this request, so not sent: {evidence.linked_not_sent.map((entry) =>
                      entry.title || "Untitled").join("; ")}. They stay linked to the ticket.
                  </p>
                )}
              </div>
            )}
            <label style={T.label}>Internal note
              <textarea style={T.textarea} rows={7} value={note}
                onChange={(e) => setNote(e.target.value)} disabled={busy} required />
            </label>
            {!canPostNotes && <p style={T.sectionSub}>Reconnect Zendesk to grant ticket write access.</p>}
            <button type="submit" style={T.btnPrimary}
              disabled={busy || !canPostNotes || !note.trim()}>
              Post internal note to ticket #{ticket.id}
            </button>
          </form>
        </div>
      )}
      </section>
    </div>
    </>
  );
}

function ZendeskDraftsPage({ instanceId }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState(null);
  const [agent, setAgent] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api.get("/zendesk", {
      headers: { "X-Instance-ID": instanceId }, signal: controller.signal,
    }).then(({ data }) => setStatus(data)).catch(() => {
      if (!controller.signal.aborted) setError("Couldn’t load the Zendesk connection.");
    });
    api.get("/zendesk/agent/status").then(({ data }) => setAgent(data)).catch(() => setAgent(null));
    return () => controller.abort();
  }, [instanceId]);

  const h = agent?.health || {};
  const agentFailedLast = agent?.last_failure && (!agent.last_success || agent.last_failure.timestamp > agent.last_success.timestamp);
  const agentPill = !agent ? <Pill tone="off" testId="zd-agent-pill">Checking…</Pill>
    : !agent.configured ? <Pill tone="bad" testId="zd-agent-pill">Not set up</Pill>
    : !h.ok ? <Pill tone="bad" testId="zd-agent-pill">Not healthy</Pill>
    : agentFailedLast ? <Pill tone="warn" testId="zd-agent-pill">Recent failure</Pill>
    : <Pill tone="ok" testId="zd-agent-pill">Healthy</Pill>;
  const connectionPill = !status ? null : status.connected && !status.expired ? <Pill tone="ok" testId="zendesk-connection-pill">Connected</Pill>
    : status.expired ? <Pill tone="warn" testId="zendesk-connection-pill">Token expired</Pill>
    : <Pill tone="off" testId="zendesk-connection-pill">Not connected</Pill>;

  return (
    <>
      <PageHeader icon={<Inbox size={40} color={colors.brand.lighter} />} title="Zendesk Drafts"
        subtitle="Review tickets, AI summaries and suggested replies, then post internal notes to Zendesk." />
      <SummaryBar testId="zendesk-drafts-summary">
        <SummaryItem icon={<Headphones size={24} color={colors.brand.lighter} />} label="Zendesk account"
          value={status?.subdomain ? `${status.subdomain}.zendesk.com` : "Not connected"} extra={connectionPill} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<Bot size={24} color={colors.text.primary} />} label="ZD agent" value={agentPill} />
        </div>
        <OutlineButton icon={Settings} onClick={() => navigate("/admin/zendesk-settings")} testId="open-zendesk-settings-btn">Zendesk settings</OutlineButton>
      </SummaryBar>
      {error ? <p role="alert" style={{ marginTop: 30 }}>{error}</p>
        : !status ? <p style={{ ...T.sectionSub, marginTop: 30 }}>Loading…</p>
        : (!status.connected || status.expired) ? (
          <div style={{ ...S.card, padding: "22px 26px", marginTop: 30 }}>
            <p style={{ fontFamily: fonts.body, fontSize: "15px", color: colors.text.secondary, margin: 0 }}>
              {status.expired ? "The Zendesk access token expired." : "Zendesk isn’t connected for this workspace."}{" "}
              {status.expired ? "Reconnect" : "Connect"} it in <Link to="/admin/zendesk-settings?tab=connection">Zendesk Settings</Link>.
            </p>
          </div>
        ) : <ZendeskTickets instanceId={instanceId} canPostNotes={status.can_post_notes} />}
    </>
  );
}

export default function Zendesk() {
  const { selectedInstance } = useAuth();
  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
      <div style={PAGE_COLUMN}>
        {selectedInstance && <ZendeskDraftsPage key={selectedInstance.id} instanceId={selectedInstance.id} />}
      </div>
    </div>
  );
}
