# Spec 063: a bridgebot-kb-api key for each workspace, issued by BridgeBot

## Problem
Other agents read a workspace's knowledge base through bridgebot-kb-api (separate repo, `bridgebot-db-api`). Its keys are
made by hand with `scripts/generate_api_key.py` and kept in a JSON file on the API's host. A workspace created in BridgeBot
has no key, so no agent can use the API for it until someone runs the script on that host.

BridgeBot's own external keys (`external_api_keys` in MongoDB, `bbk_...`) are for BridgeBot's chat API. bridgebot-kb-api
can't read MongoDB (it only has read-only access to the knowledge base database), so it can't use them.

## Change
**Where the keys live.** A new table `kb_api_keys` in the knowledge base database (ParadeDB), created by BridgeBot's
`init_paradedb` next to the knowledge tables:

| column | |
|---|---|
| `key_id` text primary key | alphanumeric, `w` + 12 hex characters |
| `key_sha256` text | SHA-256 of the raw key; the raw key is never stored |
| `instance_ids` text[] | the workspace (one, for these keys) |
| `scopes` text[] | default `kb.read`, `kb.internal` |
| `name`, `created_by`, `created_at` | |
| `expires_at` timestamptz null | |
| `disabled` boolean default false | |

BridgeBot writes it, and bridgebot-kb-api reads it with its read-only role (`GRANT SELECT` added to
`sql/read_only_role.sql`).

**Key format.** It's the same as now: `bbkb_<key_id>_<secret>`, so other agents need no change.

**BridgeBot (this repo).**
- Creating a workspace also creates its first KB API key. The create response carries the raw key once, and the UI shows
  it once with a copy button.
- Admin endpoints, superadmin only for now:
  - `GET /admin/instances/{id}/kb-keys` lists the keys, never the hash or the raw key.
  - `POST /admin/instances/{id}/kb-keys` creates a key, taking a name and optional scopes (`kb.read`, `kb.internal`,
    `kb.restricted`, `kb.export`). It returns the raw key once.
  - `POST /admin/kb-keys/{key_id}/rotate` disables the old key and returns a new one.
  - `DELETE /admin/kb-keys/{key_id}` disables the key. The row is kept for audit.
- Deleting a workspace disables its KB keys. It also deactivates its chat API keys (`external_api_keys`), which today stay
  active after the workspace is gone.
- Existing workspaces (MIEA) get no key automatically. The admin presses "Create key" once.
- UI: a "Knowledge base API" section on the existing API Keys page, per workspace, with list, create, rotate and revoke.
  The raw key is shown once.

**bridgebot-kb-api (separate repo).**
- On each request it looks for the key in the key file first, then by `key_id` in `kb_api_keys` (a primary key lookup).
  New, rotated and revoked keys therefore apply on the next request, without a restart.
- A database key gets exactly the workspaces and scopes in its row, with the same checks as file keys (403 for a
  workspace not granted, 404 for an entry id in another workspace).
- If the table doesn't exist or can't be read, only file keys work, and readiness reports it as a note.
- File keys stay as they are, for operators and break-glass access.

## Tests
- BridgeBot:
  - Creating a workspace returns a key that bridgebot-kb-api accepts.
  - The list never shows the hash or the raw key.
  - After a rotate, the old key gets 401 and the new one works.
  - After a revoke, the key gets 401.
  - Deleting a workspace disables its KB keys and chat API keys.
  - A non-admin gets 403.
- bridgebot-kb-api:
  - A key from the table works without a restart and sees only its workspace.
  - A disabled or expired row gets 401.
  - With the table missing, file keys still work.
- Live: two workspaces, each with its own key. Each key sees only its workspace's knowledge base.

## Out of scope
- Self-service keys for workspace admins, plans, metering and usage counts. bridgebot-kb-api is read-only, so it can't
  record `last_used_at`. These belong in the plans and metering spec.
