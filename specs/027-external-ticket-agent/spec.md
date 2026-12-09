# 027 — External Ticket Analysis Agent for Zendesk

A workspace can hand its Zendesk ticket summaries and suggested solutions to the separate Ticket
Analysis Agent (the `zendesk-kb-agent` service), instead of BridgeBot's built-in prompts.

## Why

The built-in summary and draft read the ticket separately and differently: the draft sees only the
subject, description and the requester's latest update, and long threads lose their middle. The
agent reads the whole thread once, in order (in chunks for long threads), keeps one account of it
(corrections, what the customer already supplied, what is resolved and what is still open), and
writes both the summary and the suggested solution from that account. It searches the same
Knowledge Base groups and returns exactly "Needs agent review" when no supported fix exists.

## Server setup (operator)

- `TICKET_AGENT_URL`: the agent's address, e.g. `http://127.0.0.1:8001`. Workspaces can't enter a
  URL. Without it the choice isn't offered and every workspace uses the built-in analysis.
- `TICKET_AGENT_ACCESS_KEY`: the same key the agent requires; sent as `X-Access-Key`.

## Workspace choice

- Zendesk Settings → **Zendesk Ticket Analysis**: **Built-in** (default) or **External agent**. The card
  only appears when the server has `TICKET_AGENT_URL`. (It was on Bot Settings until it moved with the
  other Zendesk settings.)
- Stored as `zendesk_ticket_engine` (`builtin` | `external`) in `bot_config`. `PUT
  /api/admin/bot-config` rejects other values, and `external` when the server has no agent.
- `GET /api/admin/bot-config` adds `ticket_agent_available`.
- A saved `external` choice is ignored (built-in is used) if the server's agent is later removed.

## What changes with the external agent

- **Summary** (`POST /zendesk/tickets/{id}/summary`): the agent's summary, on every ticket status.
  `solution` is always empty, so the "save solution to KB" box starts empty on solved tickets.
  `partial` is always false (the agent reads long threads in chunks instead of cutting them).
  Adds `engine: "external"`.
- **Draft** (`POST /zendesk/tickets/{id}/draft`): the agent's suggested solution, or exactly "Needs
  agent review". It never writes follow-up questions. `evidence` has the same groups as built-in
  drafts. Adds `engine`, `status` (`supported` | `needs_agent_review`) and `reason`.
- **One run per ticket state:** the summary and the draft share one agent run. Results are cached
  for 30 minutes per ticket thread, settings, linked KB entries and API key; a new comment, a
  settings change, a new link or a spam-review change starts a new run. Concurrent requests share a run in progress.
- **Sent to the agent:** the full comment history with each author's Zendesk role (`include=users`;
  end-users count as the customer), the bot's model, API key (the workspace key, else the server
  key), persona, name, custom instructions, summary instructions and the ticket's linked KB entries.
  Persona and custom instructions are Zendesk's own (spec 029), or the chat bot's until saved.
  Attachments are sent by file name only.
  When spam review (spec 010) has the ticket as `suspected` (AI flag) or `spam` (operator decision),
  it is sent as `spam: {state, reason}` so the agent can open the summary with a warning; `clear` and
  unchecked tickets send nothing. It is part of the cache key, so marking or clearing starts a new run.
- **Usage:** each agent run is logged in `llm_usage` (platform `zendesk`) with its total tokens.
- **Errors:** an unreachable agent, a wrong access key or an agent error returns 502 with a readable
  message; the built-in analysis isn't used as a silent fallback.
- Posting notes, spam review, KB links and saving solutions are unchanged.
