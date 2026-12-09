# 030 — API key activity

Shows which Anthropic key pays for each Claude call, what the call did, and its estimated cost.

## Why

A workspace can use its own Anthropic key (Bot Settings) or fall back to the server-wide key
(`ANTHROPIC_API_KEY`). Nothing showed which one was in use, which account it belongs to, or what
it was spent on.

## Recording

Every Claude call already writes an `llm_usage` row. Each row now also records:

| Field | Value |
|---|---|
| `key_source` | `workspace` (Bot Settings key) or `server` (`ANTHROPIC_API_KEY`) |
| `key_id` | First 12 hex characters of the key's SHA-256. **Never the key itself.** |
| `key_last4` | The key's last 4 characters |
| `task` | `discord_reply`, `web_chat`, `api_chat`, `zendesk_spam_check`, `zendesk_summary`, `zendesk_draft`, `ticket_agent` |
| `ref` | The ticket number (Zendesk and ZD agent), number of tickets (spam check), or `DM` (Discord) |

Rows logged before this change have no key fields: they show as "Not recorded", and their task is
worked out from the platform and session id. The ZD agent run is logged with the key BridgeBot
sent it. The Discord Drafts and GridScan agents use their own keys and aren't covered.

## Key labels

- Workspace key: new bot config field `api_key_label`, edited next to the key on Bot Settings.
- Server-wide key: `ANTHROPIC_API_KEY_LABEL` in the backend's `.env` (default "Server key").

An Anthropic key doesn't reveal its account through the API, so the label names the account.

## Views

- **Bot Settings → Anthropic API Key** shows the key in use now (label and last 4, own or
  server-wide) and the label field. `GET /api/admin/bot-config` adds `key_in_use`,
  `api_key_last4` and `api_key_label`, and still never returns the key.
- **Bot Settings → API Key Activity** (`GET /api/admin/key-activity?task=&model=`, any user with
  access to the workspace): totals for today, 7 days and 30 days (requests, tokens, estimated
  cost), filters by agent or feature and by model, and the latest 200 calls: date and time, work
  done, model, tokens in/out, estimated cost, key, and failures or fallbacks.
- **API Keys** (super admins, `/admin/api-keys`; `GET /api/admin/keys`,
  `GET /api/admin/keys/{key_id}/activity`): every key on the server, which workspaces use it
  now, its 30-day usage and last use; select a key for its activity across workspaces.

## Cost

`key_usage.MODEL_PRICES` holds Anthropic first-party prices per million tokens (Claude Haiku 5.5's
long-prompt rate above 100K input tokens included). A model without a price shows "—" and is
counted as unpriced. These are estimates; the Anthropic Console has the bill.
