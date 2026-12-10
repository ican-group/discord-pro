# 033 — API Integrations: GridScan Agent only, with its own key, activity and status

## GridScan Agent only

The bot's live Cardano lookups (Discord, web chat, External API) go only through the GridScan
Agent (spec 024, `GRIDSCAN_AGENT_URL`). The direct API integrations of specs 015, 017, 018 and 019
are removed:

- **Removed backend:** `api_integrations.py`, `api_routing.py`, the import, endpoint, lookup,
  tester and connection-settings routes, and their tests.
- **Removed frontend:** the integration, import, lookup and tester sections of API Integrations.

Their documents (`api_integrations` without `kind: gridscan_agent`, `api_lookups`,
`api_endpoint_status`) are left in the database, unused. The page shows how many a workspace had.
Before this change, a workspace with the agent on already used it as its only lookup path, so
nothing changes for such a workspace.

**Bot access** turns live lookups on and off. Turning it on connects the GridScan Agent for the
bot: it creates the connection if needed and turns it on. It can't be turned on when the server has
no agent.

## API Integrations key

- New bot config fields `gridscan_api_key` and `gridscan_api_key_label`, saved with
  `PUT /api/admin/bot-config` (`""` removes the key). The key is never returned: only "set", the
  last 4 characters and the label.
- When set, BridgeBot sends it as `api_key` with every `/api/chat` lookup. The agent uses it for
  that request only (gridscan-api-agent PR "Use the caller's Anthropic key for a chat").
- Without it, the agent uses the key in its own `.env` (`key_source: gridscan_own`).

## Activity

- Every lookup chat that uses the agent's model, successful or failed, is an `llm_usage` row:
  `task: gridscan_lookup`, `ref` "N API calls", with the tokens and model the agent returns. Answers
  from the agent's memory and `/tools` checks cost nothing and aren't logged.
- `GET /api/admin/key-activity?scope=gridscan` returns these rows plus `gridscan_keys`. API
  Integrations shows it under the key card.
- **Recent Lookups** shows the existing lookup log (`GET /api-integrations/activity`): source,
  status, and the API endpoints the agent called, without arguments.
- The API Keys page lists API Integrations keys.

## GridScan Agent status

`GET /api/api-integrations/agent/status`:

- the agent URL and whether `GRIDSCAN_AGENT_TOKEN` is set;
- the agent's health (endpoints loaded, response time);
- whether bot access is on and the connection is enabled;
- the key lookups use;
- the latest successful and failed lookups;
- lookups and failures in the last 24 hours.

"Test the connection" runs the existing check, which calls health and the chat endpoint (`/tools`,
no model call).
