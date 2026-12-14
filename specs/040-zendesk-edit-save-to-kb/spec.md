# 040 — Zendesk Drafts: edit the AI summary and reply, save them to the Knowledge Base

## Problem

The AI ticket summary is read-only, and the suggested reply to the customer (spec 038) is
lost once the agent has used it. Edited summaries and replies are good worked examples for
later tickets, but nothing keeps them.

## Behaviour

- The AI ticket summary is an editable text box. The edited text is used everywhere the
  summary is used: **Post summary as internal note**, **Suggest reply** (the reply is built on
  it) and the **Add Solution to KB** popup, which now edits the same text.
- The suggested reply stays editable, as before.
- These buttons also save to the ticket's Knowledge Base entry, which is indexed (BM25 and
  embeddings) like any other entry:
  - **Suggest reply** saves the summary as shown.
  - **Post internal note** (suggested reply) saves the summary and the reply as shown, after
    the note is posted.
  - **Post summary as internal note** saves the summary, after the note is posted.
- A short status line says whether the save worked. A failed save doesn't undo the note or the
  reply.
- Each ticket keeps one Knowledge Base entry (the one Add Solution to KB uses, keyed by the
  ticket's Zendesk URL). Saving updates its parts and keeps the others:
  `Ticket summary`, then `Suggested reply to customer`, then `Reviewed solution`. Add Solution to
  KB keeps a saved reply; saving a reply keeps a reviewed solution.
- Saving marks the ticket as in the Knowledge Base in the ticket list.
- Tags: `zendesk-suggested-reply` when the entry has a reply; `zendesk-reviewed-solution` only
  when it has a reviewed solution.
- Emails are redacted as for saved solutions. Same ticket statuses as Add Solution to KB.

## Using the entries

- Saved entries are found by the "ticket solutions" search when replies are suggested for other
  tickets. An entry with a reply and no reviewed solution is labelled
  `[Agent-approved reply from Zendesk ticket #N: …]`, not "Saved solution".
- A ticket's own entry is left out of its own suggested reply's evidence, so a saved reply
  doesn't feed back into itself.

## API

`POST /zendesk/tickets/{ticket_id}/kb-entry` with `{summary?, reply?}`. A field left out keeps
what's saved. Summary at most 20,000 characters, reply at most 30,000. At least one must be
given; a blank summary falls back to the ticket description, as for Add Solution to KB.
Returns `{id}`.
