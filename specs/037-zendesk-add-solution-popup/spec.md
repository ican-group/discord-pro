# 037 — Add Solution to KB popup and a smaller spam control

The ticket view on **Zendesk Drafts** gets shorter. The Solution, Linked KB entries and the
solved-ticket Save to Knowledge Base sections leave the page. An **Add Solution to KB** link at
the end of the ticket opens a popup with the summary, the solution and entry linking. The large
spam card becomes a small link.

## Why

Under the conversation, the ticket view stacked four cards: the AI summary, Solution, Spam review
and Linked KB entries, plus a Save to Knowledge Base section on solved tickets. Most tickets need
none of them, yet agents had to scroll past all of them to reach the suggested-reply form. The KB
work belongs together in one place that opens only when it's needed.

## Behaviour

### Add Solution to KB link

- Once the ticket conversation has loaded, a small **Add Solution to KB** link appears at the end
  of the ticket, after the AI summary card. It appears for every ticket status that could save a
  solution before (new, open, pending, solved, closed).
- Clicking it opens a popup (Radix dialog, `components/ui/dialog`) titled
  **Add Solution to KB — #<id>** with:
  1. **AI summary to save**: pre-filled with the AI summary, editable. It shows "Waiting for the
     AI summary…" until the summary arrives, as before.
  2. **Solution**: pre-filled with the AI-proposed solution, editable.
  3. **Linked KB entries**: the existing search, link and unlink controls (spec 012), unchanged in
     behaviour.
  4. **Add to KB** and **Cancel** buttons.
- The note asking agents to remove customer names and account details stays in the popup.
- Edits are kept while the ticket stays selected, so closing and reopening the popup doesn't lose
  them. Selecting another ticket starts fresh, as before.
- **Add to KB** calls `POST /zendesk/tickets/{id}/knowledge-source` with `{solution, summary}`,
  exactly as spec 028. It's enabled under the same conditions: the summary has arrived (or
  failed) and the solution isn't blank. On success the popup closes, the page shows "Summary and
  solution saved to the Knowledge Base." and the ticket gets the **Added to KB** tag in the list,
  as it does today. On failure the popup stays open and shows the error.
- There's no separate draft save. Closing the popup without Add to KB saves nothing to the KB.
  Link and unlink still take effect at once, as before.

### Removed from the page

- The **Solution** card (moved into the popup).
- The **Linked KB entries** card (moved into the popup).
- The solved-ticket **Save to Knowledge Base** section (Prepare entry → title/content form). The
  popup is the only way to add a ticket to the KB from this page. Entries it created before are
  unaffected, and `POST /zendesk/tickets/{id}/kb-draft` and `/kb` stay on the server.

### Spam

- The Spam review card, with its large buttons, status text and "Spam review is kept in
  BridgeBot…" note, is replaced by one small text link next to Add Solution to KB:
  - **Mark as spam** when the ticket isn't marked as spam (including suspected spam);
  - **Restore** when it is marked as spam (tickets opened from the Spam tab).
- The suspected-spam reason and the Not spam button are no longer shown in the ticket view. The
  Suspected spam tag in the ticket list is unchanged.
- Errors are shown inline next to the link. The calls and storage are unchanged from spec 010:
  `POST /zendesk/tickets/{id}/spam`, kept in BridgeBot only. Marking a ticket as spam still
  removes it from the current tab, and restoring one removes it from the Spam tab.

## Out of scope

- No backend changes.
- The AI summary card, Post summary as internal note, and the suggested-reply and internal-note
  form are unchanged.
