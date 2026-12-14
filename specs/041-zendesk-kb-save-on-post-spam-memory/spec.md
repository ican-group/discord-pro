# 041 — Zendesk Drafts: save to the KB only on post; spam is never saved and is remembered

Follows spec 040.

## Saving to the Knowledge Base

- **Suggest reply** and **Suggest again** no longer save anything to the Knowledge Base.
- Only these save to the ticket's Knowledge Base entry, after the note posts:
  - **Post summary as internal note** (AI ticket summary): the summary as edited.
  - **Post internal note** (suggested reply): the summary and the reply as edited.
- A ticket marked as spam is never saved to the Knowledge Base, by these buttons or by Add Solution to
  KB. The server refuses with 409. The page says "Marked as spam, so not saved to the Knowledge Base"
  and hides the Add Solution to KB link while the ticket is marked.
- The note itself still posts; only the KB save is skipped.
- An entry saved before the ticket was marked is left as it is; admins can remove it in the Knowledge
  Base.

## Remembering spam

Marking a ticket as spam already stores the decision (who and when) in `zendesk_spam`; Restore
clears it. Marking now also stores what's needed to recognise it again:

- the requester's Zendesk user ID and the sender's email address (lower-cased, from the ticket's
  `via.source.from.address`), and
- the first 1,500 characters of the description.

When the queue's unchecked tickets are screened (spam-states):

- **Same sender:** a ticket from a requester ID or sender address with a confirmed spam ticket is
  flagged as suspected spam without an AI call, with the reason "Same sender as ticket #N, which was
  marked as spam".
- **Similar content:** the 10 most recent confirmed spam tickets (subject and the first 300 characters)
  are sent to the spam check as examples of what this team treats as spam. They're untrusted data,
  like the tickets.
- Both only flag a ticket as **suspected**; an agent still confirms it, and Not spam or Restore
  works as before. A restored ticket no longer counts as a confirmed example or sender.
