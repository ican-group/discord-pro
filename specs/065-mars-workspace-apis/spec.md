# Spec 065: MARS in BridgeBot, with each workspace's own APIs

## Problem
BridgeBot's bots get live data from one agent: the "GridScan API Agent V2" (specs 024, 033, 057), now called MARS
(Multi API Router Service, repo `ntfreem/mars`, its spec 001). Today:

- **Fixed APIs:** every workspace gets the same APIs, the ones in MARS's own config: Gridscan, the knowledge base
  (bridgebot-kb-api) and Midnight. A workspace can't add its own. The direct API integrations of specs 015–019 that once
  allowed this were removed in spec 033.
- **Not deployed with BridgeBot:** MARS runs by hand from its own checkout. bridgebot-kb-api is in `docker-compose.yml`
  (spec 064), but MARS isn't.
- **Its own Anthropic key:** without an API Integrations key, a lookup uses the key in MARS's `.env`
  (`key_source: gridscan_own`). So BridgeBot's usage records don't show who paid, and MARS needs a key of its own.
- **Old names:** the UI and code call it "GridScan agent" / "Gridscan API Agent V2". The knowledge base's API id is
  `cardano_kb`, which MARS renamed to `bridgebot_kb` (MARS step 3).

## Goal
- **Deployment:** MARS is part of BridgeBot's deployment, like bridgebot-kb-api.
- **Workspace APIs:** each workspace has its own set of APIs, chosen in API Integrations. Nothing is shared by default: a
  workspace's bot uses only the APIs in its set. The set is made of:
  - **ready-made APIs** that MARS offers (Gridscan, Knowledge Base, Midnight, and any the operator adds to MARS's config), and
  - **its own APIs**, each with its OpenAPI description, base URL and key.
- **Anthropic key:** MARS always uses the Anthropic key BridgeBot sends. It has no key of its own.

## Change

### 1. Deployment
- **New compose service `mars`.**
  - **Build:** from `${MARS_SRC:-../mars/mars}`, a sibling checkout of `ntfreem/mars` (locally `~/projects/mars`). The MARS
    repo gets a `Dockerfile` (MARS spec 002).
  - **Port:** loopback only, `127.0.0.1:8099` (container port 8099).
  - **Config:** `MARS_CONFIG=config/cardano.yaml`, the ready-made APIs (section 3). Its keys come from BridgeBot's `.env`:
    `GRIDSCAN_API_KEY`, `BRIDGEBOT_KB_API_KEY_PUBLIC` and `BRIDGEBOT_KB_API_KEY_FULL`.
  - **Knowledge base:** `BRIDGEBOT_KB_URL=http://bridgebot-kb-api:8080`, inside the compose network.
  - **Callers file:** one caller, `bridgebot`. Its key is `MARS_TOKEN`; the file stores only its SHA-256, generated at start.
    It may use every ready-made API and every workspace, and it may manage workspace APIs (MARS spec 002).
  - **No `ANTHROPIC_API_KEY`.**
  - **`depends_on: bridgebot-kb-api`.**
- **BridgeBot settings:** `MARS_URL` (default `http://127.0.0.1:8099`) and `MARS_TOKEN`. The old names
  `GRIDSCAN_AGENT_URL` and `GRIDSCAN_AGENT_TOKEN` are still read when the new ones are unset, with a warning.
- **`docker compose up -d --build`** starts MongoDB, ParadeDB, bridgebot-kb-api and MARS. The BridgeBot backend and UI run as
  they do now.

### 2. The Anthropic key comes from BridgeBot
- **Key order:** every lookup sends a key, in this order:
  1. the API Integrations key (`gridscan_api_key`, spec 033);
  2. the workspace key (Bot Settings);
  3. BridgeBot's server key (`ANTHROPIC_API_KEY`).
- **Usage records:** each `llm_usage` row records which of these paid (`gridscan`, `workspace` or `server`). The
  `gridscan_own` source is no longer written. Old rows keep it and still show it as "MARS's own key (before spec 065)".
- **MARS refuses a chat without a key:** `400`, "this server needs the caller's Anthropic key". BridgeBot shows that as a
  failed lookup with that reason.
- **UI copy:** "Without it, lookups use the workspace key, then the server key." It no longer mentions the agent's own key.

### 3. Workspace APIs
**Who manages what.**
- **BridgeBot** owns each workspace's set: which ready-made APIs it uses, its own APIs, and their keys. BridgeBot already
  owns workspaces, administrators and encrypted secrets, and API Integrations is where admins work.
- **MARS** offers the ready-made APIs (its config file), loads each workspace's set when BridgeBot sends it, and runs the
  lookups. It keeps nothing about a workspace on disk.

**Ready-made APIs.** New bot config field `mars_apis`: the ready-made API ids this workspace uses.
- **New workspaces** start with their own Knowledge Base and nothing else. BridgeBot issues the workspace a
  Knowledge Base key for MARS ("<workspace> (MARS lookups)", `kb.read`, this workspace only), stores it encrypted and
  sends it as the workspace's key for `bridgebot_kb`; MARS keeps the Knowledge Base limits with it (MARS spec 002).
  A revoked key is replaced on the next push. Gridscan and Midnight are added by an admin. With nothing in its set a
  workspace makes no lookups at all.
- **Existing workspaces** with lookups on get the APIs they use today (`["gridscan", "bridgebot_kb", "midnight"]`), so
  nothing changes for them until an admin edits the set. Others get `["bridgebot_kb"]`.
- **Keys:** a ready-made API uses the key the operator set in MARS's config (Gridscan's `GRIDSCAN_API_KEY`). A workspace may
  instead enter its own key for it, stored like a workspace API's key and sent with the set. The Knowledge Base needs no
  key from the workspace: MARS reaches it with its server key and `X-Workspace-Id`, so it only ever sees that workspace's
  knowledge base (spec 063).

**Its own APIs, stored in BridgeBot.** New MongoDB collection `workspace_apis`, one document per API:

| field | |
|---|---|
| `id` | uuid |
| `instance_id` | the workspace |
| `api_id` | lowercase slug, `^[a-z][a-z0-9_]{0,30}$`, unique in the workspace, not a ready-made API's id. Tool names become `<api_id>_<operationId>`. |
| `name`, `description` | required. The description is what MARS's routing reads, so the form says so and asks for specifics. |
| `base_url` | `https://` only (section 5) |
| `openapi_url` or `openapi_document` | a URL, or an uploaded JSON or YAML file (≤ 2 MB, stored as text) |
| `auth_header`, `auth_prefix` | e.g. `Authorization` + `Bearer `, or `X-API-Key` + none. Empty: no auth. |
| `key_enc`, `key_last4` | the key, encrypted with Fernet. The cipher key is derived from `JWT_SECRET`, as for Zendesk, with its own label `bridgebot/workspace-apis/v1`. Never returned. |
| `operations` | the operation ids the bot may use, chosen from the description; GET only (section 5) |
| `enabled` | |
| `created_by`, `created_at`, `updated_at` | |

**Limits:** 10 APIs per workspace and 100 operations per API.

**Sent to MARS.**
- **Version:** each workspace's set has a `version`, a hash of its ready-made API ids and its enabled APIs (key changes
  included).
- **Every lookup** sends `workspace_apis_version`. MARS then uses only that workspace's set.
- **Resync:** if MARS doesn't have that version (just started, or the set changed), it answers `409`. BridgeBot then sends the
  set with `PUT /api/workspaces/{workspace}/apis` (keys decrypted for this call only, over loopback) and retries once.
- **Saving an API** pushes the set straight away, so the result shows on the page.
- **MARS keeps workspace sets in memory only.** After a restart the first lookup reloads them. Nothing is written to disk.

### 4. API Integrations page
- **Names:** "GridScan agent" / "Gridscan API Agent V2" becomes "MARS" everywhere on the page. Tab and route names stay.
- **New tab, "APIs":** everyone sees it, but only administrators can change it.
  - **Ready-made APIs:** the ones MARS offers (Gridscan, Knowledge Base, Midnight), from MARS's status. Each shows its
    description, its status (loaded, or unavailable with the reason) and whether this workspace uses it, with Add / Remove
    and an optional key of the workspace's own.
  - **Your APIs:** one card per API, showing name, id, base URL, how many operations, enabled, and MARS's result (loaded
    with N tools, or the reason it didn't load). Each card has Edit, Test and Delete (confirmed).
  - **Add API / Edit:**
    1. Name, id (suggested from the name), description.
    2. Base URL. The OpenAPI description as a URL or a file.
    3. Auth header, prefix and key. The key is write-only: "set, ends in 1a2b".
    4. **Load operations:** BridgeBot asks MARS to read the description (`POST /api/openapi/preview`). MARS answers with
       its operations: GET ones selectable, all selected by default; others listed greyed out, "not supported: changes
       data".
    5. Save.
  - **Test:** saves, pushes, and shows MARS's result for that API: the description loaded, the base URL is reachable, and
    the key is accepted if an operation is picked as the key check.
- **Recent lookups and usage:** API names come from the ready-made APIs and the workspace's own. `cardano_kb` in old log rows
  shows as "Knowledge Base".
- **Authentication card:** rows for BridgeBot → MARS (`MARS_TOKEN`), MARS → each ready-made API (the server's key, or the workspace's own), MARS →
  this workspace's APIs (keys stored encrypted in BridgeBot), and the Anthropic key order from section 2.

### 5. Safety (enforced by MARS for a workspace's own APIs, checked by BridgeBot as well)
A workspace's base URL and description URL point MARS at hosts chosen by a workspace user, from inside the server network.
- **HTTPS only.** No redirects are followed.
- **No private addresses:** a host that resolves to a loopback, private, link-local, multicast or reserved address is
  refused. MARS connects to the address it checked, so a DNS change between check and call doesn't get through. The operator
  can allow specific hosts with `MARS_ALLOWED_PRIVATE_HOSTS` (for an internal API on purpose).
- **Read-only:** GET operations only, so a workspace API can't change data through the bot.
- **Size and time limits:** a response is cut at 2 MB, with a 20 s timeout, and calls are limited to 30 a minute per API.
  The OpenAPI description must be ≤ 2 MB.
- **Isolation:** a workspace's APIs are used only for requests with its `X-Workspace-Id`. Another workspace's id never
  reaches them through routing, `use_more_apis` or a direct tool call. Direct tool calls aren't offered for workspace APIs.
- **Keys:** stored encrypted, sent only to MARS on loopback, never logged or returned by BridgeBot or MARS. MARS's call log
  shows the operation and status only.

### 6. Renames in BridgeBot
- **Module:** `agent_connection.py` stays as the module name. Its docstrings, labels, `DEFAULT_NAME` ("MARS") and `_SOURCES`
  are updated.
- **Knowledge base id:** `cardano_kb` becomes `bridgebot_kb`: tool prefixes, `API_NAMES`, lookup kinds and usage. Old rows
  are still read.
- **Unchanged identifiers:** `kind: gridscan_agent`, `gridscan_api_key` and `task: gridscan_lookup` stay as stored
  identifiers, so existing data needs no migration.

## Out of scope
- **Writes:** operations that change data (POST/PUT/PATCH/DELETE). They could be a later spec, with per-operation approval.
- **Other auth:** OAuth and signed requests. One header with a fixed key only.
- **Routing settings in the UI:** per-API `match` patterns and plug-ins. Workspace APIs are routed by their description
  (MARS's model call).
- **Persistence in MARS:** MARS keeps no copy of workspace APIs. BridgeBot is the only store.
- **BitBot Pro:** the `bitbotpro-v1.0.0` branch and its deployment are not touched.

## Tests
- **BridgeBot backend:**
  - **CRUD:** create, edit and delete a workspace API. A non-admin gets 403, and another workspace can't see or change it.
  - **Validation:** a bad id, an id that's a ready-made API's, `http://`, a private address (127.0.0.1, 10.x, 169.254.169.254,
    a name that resolves to one), and the size and count limits are all refused.
  - **Keys:** the key is never returned and is stored encrypted (not in the document as plain text). `key_last4` is shown.
  - **Lookups:** a lookup sends `workspace_apis_version`. On `409` BridgeBot pushes and retries once; a second
    `409` is a failed lookup with a reason.
  - **Anthropic key order:** API Integrations key, then workspace key, then server key. The `llm_usage` row has the right
    source.
  - **Ready-made APIs:** a new workspace's set is `["bridgebot_kb"]`, with its own key; existing workspaces keep what they use today;
    removing Gridscan means its tools are never offered to that workspace's bot; a workspace's own Gridscan key is sent in
    the set and never returned.
  - **Old names:** `GRIDSCAN_AGENT_URL` still works when `MARS_URL` is unset.
- **Frontend:** the APIs tab lists ready-made APIs and the workspace's own. Add API loads operations, saves and shows MARS's result. A non-admin sees no
  edit controls.
- **End to end (local compose):**
  - Add Open-Meteo forecast (no key) to one workspace, and ask its bot "will it rain in Galway tomorrow?". The answer
    comes from `forecast_getForecast`.
  - A second workspace's bot doesn't have it, and a workspace without Gridscan in its set never calls Gridscan.
  - Restart MARS: the next lookup reloads the APIs (`409`, push, answer).

## Order of work
Each step is its own PR (MARS repo, then BridgeBot), with the suites passing.
1. **MARS (spec 002):** the Dockerfile, the "caller's key only" setting, workspace API endpoints with versioning, the
   safety rules, and the OpenAPI preview endpoint.
2. **BridgeBot, deployment and key:** the compose service, `MARS_URL`/`MARS_TOKEN`, the Anthropic key order, and the
   renames.
3. **BridgeBot, workspace APIs:** the collection, endpoints, pushing and resync, ready-made API choices, and the APIs tab.

## Decisions
1. **How workspace APIs reach MARS:** BridgeBot pushes them, and MARS asks for them again with `409` when it doesn't have the
   current version. BridgeBot stays the only store and MARS needs no route back to BridgeBot.
2. **Each workspace has its own set.** Nothing is shared by default. Gridscan, Knowledge Base and Midnight are ready-made
   APIs a workspace adds; BridgeBot stores each workspace's set and MARS runs it.
3. **Who edits:** administrators (`superadmin`), like the rest of API Integrations' settings. Others can view.
4. **Operations:** GET only. Bots are read-only.
5. **MARS has no Anthropic key of its own.** With no key in BridgeBot, the lookup fails with a clear reason.
