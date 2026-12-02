# 028 — Save the AI ticket summary with the reviewed solution

Solution → **Add to KB** saves the ticket's **AI summary** and the **reviewed solution** as one
Knowledge Base entry, instead of the raw ticket description and the solution (spec 025).

## Why

The ticket description is the customer's first message: often vague, sometimes missing what was
found later in the thread. The AI summary describes the whole ticket (issue, what was tried,
outcome), so the saved entry matches similar tickets better and gives the reviewed fix context.

## Behaviour

- The Solution section has two boxes: **AI summary to save** (pre-filled with the AI summary, from
  the built-in analysis or the external Ticket Analysis Agent) and **Solution**. Both can be edited;
  edits are kept if the summary arrives later. A note asks agents to remove customer names and
  account details.
- **Add to KB** is enabled once the summary has arrived (or failed) and a solution is entered.
- `POST /zendesk/tickets/{id}/knowledge-source` takes `{solution, summary}`; `summary` is optional
  (≤ 20,000 characters, else 422). Stored content:
  - with a summary: `Ticket summary:\n<summary>\n\nReviewed solution:\n<solution>`
  - without one (blank or missing): `Ticket description:\n<description>\n\nReviewed solution:\n<solution>`
    as before.
- Unchanged from spec 025: one entry per ticket (saving again updates it, replacing a
  description-format entry), title = subject, emails become `[email]`, tags `zendesk`,
  `zendesk-ticket-<id>`, `zendesk-reviewed-solution`, the ticket isn't changed in Zendesk. A summary
  containing the `Reviewed solution:` separator can't fake a second solution.
- Indexing is the normal Knowledge Base path: the entry is split into parts with embeddings and
  BM25, so the summary and solution are both searchable from suggested replies, Discord and the web
  widget.

## Suggested replies

- A matched saved solution is sent as its issue text plus reviewed solution: summary up to 2,000
  characters, description up to 1,000 (older entries), solution up to 2,200.
- The draft prompt now says to compare the ticket summary or description with the current issue;
  only the reviewed solution is the fix.
- The external Ticket Analysis Agent (`zendesk-kb-agent`) needs the matching change to pair
  summary-format entries (separate PR in that repository).

## Existing entries

Left as they are. Saving a ticket again with Add to KB rewrites it in the new format.
