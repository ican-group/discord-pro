# Spec 066: the Zendesk ticket agent as part of BridgeBot, with a key per workspace

## Problem
BridgeBot already knows how to use the Ticket Analysis Agent (repo `ntfreem/zendesk-kb-agent`) for Zendesk ticket
summaries and suggested solutions (specs 027 and 032, `backend/ticket_agent_connection.py`). The agent itself isn't
part of the deployment:
- **Not started with BridgeBot.** It isn't in `docker-compose.yml`, so it has to be started by hand.
- **No database login.** It reads the knowledge base straight from ParadeDB, but has no login of its own there.
- **One shared key.** The agent has a single access key (`TICKET_AGENT_ACCESS_KEY`) for everything. Whoever holds it
  can analyse for any workspace and read every workspace's saved runs, which contain whole customer conversations.
- **All or nothing.** Once a server has `TICKET_AGENT_URL`, every workspace's Zendesk analysis goes to the agent
  (spec 032). No workspace can be left out.

## Goal
The agent is a BridgeBot component like the KB API and MARS, and each workspace uses it the way it uses the KB API:
- **Starts with everything else.** `docker compose up -d` starts the agent along with MongoDB, ParadeDB, the KB API
  and MARS.
- **A key per workspace.**
  - A new workspace gets its own agent key when it's created, and existing workspaces get theirs at startup.
  - The key is stored in the same table as KB API keys (`kb_api_keys`), so it appears on the API Keys page and can be
    revoked or rotated there. Changes apply without a restart.
- **Workspaces are kept apart.** A workspace's key can analyse tickets, search the knowledge base and read saved runs
  for that workspace only.
- **On by default, switchable per workspace.** New and existing workspaces start with the agent on. A superadmin can
  turn it off for a workspace on Zendesk Settings; that workspace then uses BridgeBot's built-in analysis.

## Design

### Keys
- **Same table, new scope.** Agent keys are rows in `kb_api_keys` with the scope `ticket.analyze` and no `kb.*`
  scope. They use the same format, and the same SHA-256 hash, as other workspace keys (`bbkb_<key_id>_<secret>`).
- **The KB API refuses them.** It ignores scopes it doesn't know, and every KB API endpoint needs a `kb.*` scope, so
  an agent key gets 403 there.
- **Issued by BridgeBot**, as the MARS Knowledge Base key is (spec 065):
  - **When:**
    - when a workspace is created (`create_instance`);
    - at startup, for every workspace that has none;
    - again when its key has been revoked or has expired.
  - **Name:** "<workspace name> (Zendesk agent)".
  - **Storage:** `bot_config.ticket_agent_key = {key_enc, key_last4, key_id}`. It's encrypted with the same Fernet
    key as the workspace API keys. The raw key is never shown or logged.
- **On the API Keys page:**
  - Agent keys are listed with the scope "Zendesk agent".
  - A key can't be created with `ticket.analyze` by hand.
  - Revoking or rotating works as for other keys. A revoked key is replaced the next time BridgeBot needs it.
- **Deleting a workspace** disables all its keys, as today, so its agent key stops working at once.

### The agent (PR in `ntfreem/zendesk-kb-agent`)
- **Checking a key:** the agent reads `kb_api_keys` on every request, as the KB API does. A request is accepted when:
  - the key's hash matches, compared in constant time;
  - the key isn't disabled or expired;
  - it has the scope `ticket.analyze`.

  The existing lockout after 20 failures in 5 minutes stays.
- **Workspace checks:**
  - Every request that names a workspace must name one of the key's workspaces, or it gets 403. This covers
    `instance_id` on analyze, KB search, KB status, KB entries and health.
  - `/api/runs` and `/api/runs/{id}` return only runs for the key's workspaces.
- **Operator key:** `TICKET_AGENT_ACCESS_KEY` becomes optional.
  - When set, it's an operator key for the agent's own test page, and it sees every workspace, as today.
  - BridgeBot doesn't use it.
  - The agent starts without it, as long as it can read `kb_api_keys`.
  - Health reports whether workspace keys can be read.
- **Run table:** unchanged, but created in the agent's own schema (see "Database").
- **Deployment clean-up:**
  - **Dockerfile:** run as a non-root user, and add a `HEALTHCHECK`.
  - **The repo's own `docker-compose.yml`:**
    - mount the `local-db` volume at `/var/lib/postgresql`, because `paradedb:latest` is PostgreSQL 18;
    - publish ports on `127.0.0.1` only.
  - **Tests:** the 5 tests that assume plain Postgres accept ParadeDB too.
- **Tests:**
  - **Workspace keys:** a key is accepted for its own workspace; another workspace's ID gets 403; a disabled,
    expired or wrong-scope key gets 401; a KB API key with only `kb.*` scopes gets 401.
  - **Run history:** each key sees only its own workspace's runs.
  - **Operator key:** it still works as before.

### Database
`ticket-agent-db-init` is a one-off service like `kb-api-db-init` (spec 064). It runs
`docker/ticket-agent-db-init.sql`, which is idempotent. It:
- creates the login `bridgebot_ticket_agent` with its password from `TICKET_AGENT_DB_PASSWORD`;
- sets a connection limit of 10, `statement_timeout = '15s'` and `idle_in_transaction_session_timeout = '10s'`;
- creates the schema `ticket_agent`, owned by that login, and sets the login's `search_path` to
  `ticket_agent, public`, so the agent's run table lands in its own schema;
- grants:
  - `CONNECT` on the database;
  - `USAGE` on `public`, and on `paradedb` and `pdb` where they exist;
  - `SELECT` on `knowledge_sources_index`, `knowledge_chunks` and `kb_api_keys`, for the tables that already exist.

`kb_api_keys` holds only key hashes. The login gets nothing else, so it can't read `kb_revisions` or write any
`public` table.

BridgeBot's `init_paradedb` grants the same three tables to `TICKET_AGENT_DB_ROLE` (default
`bridgebot_ticket_agent`) when that role exists, as it does for the KB API. The grants are therefore right whichever
starts first.

### `docker-compose.yml`
- **`ticket-agent-db-init`:** as above. No profile, so it runs on every `docker compose up -d`.
- **`ticket-agent`:**
  - **Build context:** `TICKET_AGENT_SRC`, defaulting to the sibling checkout `../zendesk-kb-agent/backend`.
  - **Starts after:** ParadeDB is healthy and `ticket-agent-db-init` has finished. No profile.
  - **Port:** `127.0.0.1:8091` on the host, `8001` in the container.
  - **Environment:**

    | Variable | Value |
    | --- | --- |
    | `DATABASE_URL` | the `bridgebot_ticket_agent` login, `@paradedb:5432/postgres` |
    | `TICKET_AGENT_ACCESS_KEY` | `${TICKET_AGENT_ACCESS_KEY:-}`: optional, operator use only |
    | `CORS_ORIGINS` | `${TICKET_AGENT_CORS_ORIGINS:-http://localhost:3000}` |
    | `ANTHROPIC_API_KEY` | empty: BridgeBot sends a key with every run |
    | `GRIDSCAN_AGENT_URL`, `MIDNIGHT_THAW_URL` | empty: on-chain NIGHT checks and the direct Midnight fallback are off |
    | `TRUSTED_PROXY_HOPS` | `0` |

  - **Hardening, as for the KB API and MARS:**
    - non-root user;
    - read-only filesystem;
    - `tmpfs` on `/tmp`, with `HOME=/tmp`;
    - no capabilities;
    - `no-new-privileges`;
    - a 1 GB memory limit.
  - **Health check:** the server answers `GET /api/health`. A 401 counts as up, so the check holds no key.
- **Compose `.env`:** gains `TICKET_AGENT_DB_PASSWORD`, plus optional `TICKET_AGENT_SRC`,
  `TICKET_AGENT_ACCESS_KEY` and `TICKET_AGENT_CORS_ORIGINS`.

### BridgeBot
- **Settings:** `backend/.env` gains `TICKET_AGENT_URL=http://127.0.0.1:8091`. BridgeBot no longer needs
  `TICKET_AGENT_ACCESS_KEY`; it's still sent if set, for older agents.
- **Calls to the agent:** each analysis, and the status page's health check, sends the workspace's own agent key as
  `X-Access-Key`.
  - If the agent answers 401, BridgeBot replaces the key once and retries.
  - If the key can't be issued, the page shows "The Zendesk agent key for this workspace couldn't be issued".
- **Per-workspace switch:** `bot_config.ticket_agent_enabled`.
  - New workspaces start with `true`, and the startup backfill sets `true` on existing workspaces that have no value.
  - `ticket_agent_connection.uses_agent(config)` = the server has `TICKET_AGENT_URL` **and** the workspace's switch
    is on. This replaces spec 032's "every workspace" rule.
  - Zendesk Settings shows the switch to superadmins only, in the ZD agent status card. Everyone else sees whether it's on.
  - `PUT /api/admin/bot-config` accepts it from superadmins only.
- **Deleting a workspace:**
  - its keys are disabled (as today);
  - its rows in `ticket_agent.ticket_agent_runs` are deleted, when that table exists. BridgeBot connects as
    `postgres`, so it can do this without extra grants.
- **`CLAUDE.md`:** gains a "Companion service: Ticket Analysis Agent" section covering:
  - what it does;
  - its keys and its database login;
  - `TICKET_AGENT_URL`;
  - the per-workspace switch.
- **Tests:**
  - **Keys:**
    - a new workspace gets an agent key and the switch on;
    - the backfill covers existing workspaces;
    - a revoked key is replaced;
    - the key is never returned by any endpoint.
  - **Switch:** `uses_agent` follows the switch; non-superadmins can't change it.
  - **Retry:** a 401 from the agent replaces the key and retries once.
  - **Deleting a workspace:** it deletes the run rows, and carries on when the table is missing.
  - **Startup grants:** the grant in `init_paradedb` runs only when the role exists.

## Order of work
1. **Agent PR** (`ntfreem/zendesk-kb-agent`): workspace keys, workspace checks, the optional operator key and the
   deployment clean-up. It is safe on its own: with only an operator key, it behaves as it does today.
2. **BridgeBot PR:** compose services, database login, keys, the switch and the docs.

## Checks once both are merged
- **Fresh volumes:** `docker compose up -d` starts the agent with no extra flags. Its health check passes, and
  BridgeBot's ZD agent status shows it reachable, with BM25 `paradedb`, vector search on and the embedder ready.
- **Existing volumes:** running it again doesn't fail and keeps the grants.
- **Workspace keys:**
  - each existing workspace has an agent key on the API Keys page;
  - a new workspace gets one straight away;
  - after the workspace is deleted, its key gets 401.
- **Workspaces kept apart:**
  - workspace A's key gets 403 when it names workspace B;
  - A's KB search returns none of B's entries;
  - A's run list has none of B's runs.
- **Kept away from the KB API:** an agent key gets 403 there.
- **Database login:**
  - can read the three granted tables;
  - can't read `kb_revisions` or write any `public` table;
  - its runs land in `ticket_agent.ticket_agent_runs`.
- **Exposure:** nothing listens on anything other than `127.0.0.1:8091`.
- **Switch off:** that workspace's ticket summary uses the built-in analysis.
- **End to end, once a workspace has Zendesk, an Anthropic key and knowledge base content:**
  - its summary and draft come from the agent (`engine: "external"`);
  - a run row is saved;
  - deleting the workspace removes its run rows.

## Out of scope
- **On-chain NIGHT checks** through MARS. They need a MARS caller for the agent and `GRIDSCAN_API_KEY`; that's a
  later spec.
- **Knowledge through MARS** (`KB_RETRIEVAL_BACKEND=v2`).
- **Retention for saved runs:** they are kept until their workspace is deleted.
- **Making the Cardano-specific rules per-workspace settings:** the SecondFi incident handling and the
  destination-address warning stay built in.
