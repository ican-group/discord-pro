# Spec 064: bridgebot-kb-api in BridgeBot's docker compose

## Problem
bridgebot-kb-api (repo `ntfreem/bridgebot-db-api`, folder `bridgebot-kb-api`) is now part of BridgeBot: it is how other
agents read a workspace's knowledge base, with keys BridgeBot issues (spec 063). It isn't in BridgeBot's
`docker-compose.yml`, so it has to be started by hand. Its read-only database login also has to be created and
granted by hand. The grant can only happen after BridgeBot has created the knowledge tables.

## Change
- **`docker-compose.yml`** gets two services:
  - **`kb-api-db-init`** runs once after ParadeDB is healthy, using ParadeDB's own image. It runs
    `docker/kb-api-db-init.sql`, which:
    - creates the `bridgebot_kb_api` login if missing and sets its password from `KB_API_DB_PASSWORD`;
    - makes it read-only, with statement and idle timeouts;
    - grants `CONNECT`, `USAGE` on `public` and `paradedb`, and `SELECT` on `knowledge_sources_index`,
      `knowledge_chunks` and `kb_api_keys`, for the tables that already exist.

    It is idempotent.
  - **`bridgebot-kb-api`** is built from the separate repo.
    - Build context: `KB_API_SRC`, defaulting to a sibling checkout `../bridgebot-db-api/bridgebot-kb-api`. It can also be
      the GitHub URL `https://github.com/ntfreem/bridgebot-db-api.git#main:bridgebot-kb-api`.
    - It connects to `paradedb:5432` as `bridgebot_kb_api` and is published on `127.0.0.1:8090` only.
    - Keys come from BridgeBot (spec 063). Operator keys can be passed as `KB_API_KEYS_JSON`.
    - It keeps the hardening from the API's own compose file: read-only filesystem, no capabilities, and
      `no-new-privileges`.
- **BridgeBot `init_paradedb`**: after creating its tables, if the role `KB_API_DB_ROLE` (default `bridgebot_kb_api`)
  exists, BridgeBot grants it `SELECT` on `knowledge_sources_index`, `knowledge_chunks` and `kb_api_keys`. The grants are
  therefore correct whichever starts first, the containers or BridgeBot. A failed grant is logged as a warning and
  doesn't stop BridgeBot, for example where BridgeBot doesn't own the tables.
  - `kb_revisions` and every other table stay ungranted.
- **`CLAUDE.md`** describes bridgebot-kb-api as BridgeBot's companion service.

## Tests
- Fresh volumes: `docker compose up -d`, then start BridgeBot. bridgebot-kb-api's readiness check passes with no notes, and a
  workspace key from BridgeBot works.
- Existing volumes: rerunning `docker compose up -d` doesn't fail and keeps the grants.
- The role cannot write, and cannot read `kb_revisions`.
