# Spec 053: Regular users see only their own usage and activity

## Rule
An administrator (`role == "superadmin"`) sees a workspace's overall usage and activity: every
Claude call, its tokens and estimated cost, and which key paid. A regular user (`role == "user"`)
sees the same Usage & activity views, but only the Claude calls they started themselves, and
without key details. The API lookup log (the bot's lookups for members, which nobody started from
the dashboard) is for administrators only.

## Who started a call
`llm_usage` rows gain `user_id`: the dashboard user whose request made the Claude call. It is set
by `get_current_user` in a context variable that `_log_llm_usage` reads, so every call made while
answering a signed-in request is attributed (Zendesk summary, suggested reply, customer reply,
spam check and privacy check; Discord "Answer this" / regenerate; any later feature). Calls the bot
makes by itself (Discord replies, web chat, the External API, pollers) have no `user_id`.
`start_shared_discord_bot` clears the variable, because a request that (re)starts the Discord bot
would otherwise hand its user to every later Discord reply.

Rows logged before this change have no `user_id`, so a regular user's views start empty.

## Server (enforced)
- `GET /admin/key-activity` (Dashboard, the Usage & activity tabs): administrators get every call as
  before. A regular user gets only rows with their `user_id`, with totals, task and model filters,
  `"mine": true`, and no key fields (no `key`, `*_keys`, `key_source`, `key_last4`, `key_label`).
- `GET /me/usage` (My profile, any signed-in user): the user's own calls in the last 30 days across
  the workspaces they can still access, with each row's workspace name and no key details.
- `GET /api-integrations/usage` and `GET /api-integrations/activity` (the lookup log): new dependency
  `get_admin_instance_access`, 403 ("Only an administrator can see usage and activity.") for regular
  users.
- `GET /admin/keys` and `GET /admin/keys/{id}/activity` are already admin-only.

## Pages
- **Usage & activity tabs** (Bot, Discord, Zendesk Settings, API Integrations) and the **Dashboard**:
  shown to everyone. For a regular user they are titled "My … usage & activity" / "My usage" /
  "My spend today", list only their own calls, and have no key column or "now uses key" text. Bot
  Settings' button reads "View my usage".
- **API Integrations**, for regular users: no Recent Lookups tab, and no lookup counts on the Usage &
  activity tab.
- **My profile** (`/admin/profile`, every user), opened from the name at the bottom of the sidebar:
  name, email, role and assigned workspaces, then "My usage & activity" across their workspaces.

Administrators see every page as before, plus their own My profile.

## Tests
`backend/tests/test_usage_admin_only_unit.py` checks that:
- the lookup-log routes carry the admin check, and a regular user gets 403 while an admin passes;
- key activity gives a regular user only their own calls without key details, and an admin all;
- `_log_llm_usage` records the signed-in user and records none outside a request;
- starting the Discord bot clears the user;
- `/me/usage` returns only the caller's rows and only for workspaces they can access.
