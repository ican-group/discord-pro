# 039 — Post the suggested reply as an internal note, and links at the bottom

Two changes to the ticket view on **Zendesk Drafts**, following specs 037 and 038.

## Post internal note

- A **Post internal note** button sits beside **Copy** under the suggested reply to the customer.
- It posts the reply, as currently edited, to the ticket as an internal (private) note headed
  **★ BridgeBot AI suggested reply to customer**. The customer doesn't see it; it's there for the
  agent to send or adapt in Zendesk.
- It uses `POST /zendesk/tickets/{id}/notes` with `reply: true`. Other notes keep their headers:
  summaries "★ BridgeBot AI-generated ticket summary", others "★ BridgeBot AI-generated response".
- After posting, the button reads **Posted** and a line confirms it. The ticket is marked **Note
  posted** in the list (unless it's solved), and the conversation is reloaded so the note shows.
  Editing the reply or suggesting again enables the button again.
- The ticket list's review state treats the new header like the other response notes: **Note
  posted** until the customer replies.
- Disabled, with "Reconnect Zendesk to grant ticket write access.", when the Zendesk connection
  can't post notes. A failed post shows "Couldn't confirm the note was posted. Check Zendesk
  before retrying."

## Links at the bottom

- The **Add Solution to KB** and **Mark as spam** / **Restore** links move from above the suggested
  reply to the bottom of the ticket view, below it. They work as in spec 037.

## Out of scope

- Posting the reply publicly to the customer.
