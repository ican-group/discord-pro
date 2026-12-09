# 034 — Discord Drafts as a feed: every message, Answer this, New / Replied, follow-ups

## Feed

- Every member message (not staff, not bots) in the Draft Agent's watched channels is stored on the
  Discord Drafts page as **New**, when Draft Agent is on and the server has the agent. **There's
  no agent run** when a message arrives: the automatic, debounced drafting of each message (the
  dispatcher, "answer after skip") is removed.
- **Answer this** (`POST /api/discord/drafts/{id}/answer`) runs the Draft Agent on that message, from
  the conversation as it is now in Discord. The reply, summary and sources appear for review. Staff
  edit and **post** it, as before, as a Discord Reply to the member's message. **Regenerate** and
  "answer another message in the conversation" work as before.
- **No reply needed** (the old dismiss, with an optional note) moves a message to Replied. **Move
  back to New** undoes it.
- When a staff member uses Discord's **Reply** on a member message, it moves to Replied as
  "Answered in Discord", with their name and text. A plain staff message in the channel only flags
  the channel's New messages, as before.
- **Hold bot replies for review** keeps its meaning: the bot doesn't answer member messages in the
  watched channels, and adds 👀 when it stores one. Greetings are handled as before.

## Lists

`GET /api/discord/drafts?state=new|replied`. The old names still work: pending is new, and posted or
dismissed is replied.

- **New:** states `new`, plus `pending`/`posting` (earlier automatic drafts), newest first. Each
  item says whether it's drafted yet, and whether it's a follow-up.
- **Replied:** `posted` (replied from BridgeBot), `answered` (answered in Discord) and `dismissed`
  (No reply needed; older "superseded" drafts show as such), most recent first. Each item shows
  how it was answered, by whom, and the start of the reply.

## Follow-ups and notifications

- A member message that is a Discord Reply to one of the bot's messages is a **follow-up**:
  `follow_up: true`, linked to the feed item whose posted answer it replies to (`follow_up_of`).
  It's New, tagged "Replied to the bot's answer".
- `GET /api/discord/drafts-counts` returns `{new, replied, follow_ups}`. The sidebar shows the New
  count on Discord Drafts, amber when follow-ups are waiting. It checks every minute, and shows a
  notification with an Open button when the follow-up count rises.
- **Context:** the payload sent to the agent now includes the message's reply chain (up to 10
  earlier messages, followed through Discord replies), even when it's older than the 40 messages of
  history. A follow-up's answer therefore takes the earlier question and the bot's answer into
  account.

## Data

Same collection (`discord_drafts`), one document per member message (`{instance_id}:{message_id}`),
with new fields `follow_up`, `follow_up_of`, `reference_id`, `answered_by`, `answered_at`,
`answered_text` and `answered_message_id`, and new states `new` and `answered`. Existing drafts keep
working: pending ones show as New, and posted or dismissed ones as Replied.
