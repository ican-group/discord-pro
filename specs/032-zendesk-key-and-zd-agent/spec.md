# 032 — Zendesk uses only the ZD agent; Zendesk API key, activity and agent status

## Zendesk uses only the ZD agent

On a server with `TICKET_AGENT_URL`, every Zendesk ticket summary and suggested reply comes from
the ZD agent (Ticket Analysis Agent, spec 027). The per-workspace Built-in / External choice is
gone from Zendesk Settings, and `ticket_agent_connection.uses_agent` no longer reads
`zendesk_ticket_engine`. A saved "builtin" is ignored. If the agent fails, the request shows the
error, with no fallback to built-in, as before. BridgeBot's built-in analysis runs only on a server
without `TICKET_AGENT_URL`.

The queue's spam check (spec 010) stays in BridgeBot: the agent has no spam check. Its verdict is
already sent to the agent, which highlights spam in the summary.

## Zendesk key

- New bot config fields `zendesk_api_key` and `zendesk_api_key_label`, saved with
  `PUT /api/admin/bot-config` (`""` removes the key). `GET /api/admin/bot-config` never returns
  the key: it returns `zendesk_api_key_set`, `zendesk_api_key_last4` and the label.
- When set, it pays for **all Zendesk work**: the ZD agent (sent as `api_key` with each analysis),
  the spam check, and the built-in summary and draft on servers without the agent. Usage is logged
  with `key_source: "zendesk"`. Without it, Zendesk uses the workspace key, else the server key,
  as before.

## Activity

- Failed ZD agent runs are now logged too (`task: ticket_agent`, `success: false`). A result reused
  from the short-lived cache isn't charged and isn't logged.
- `GET /api/admin/key-activity?scope=zendesk`: ZD agent analyses and spam checks only, plus
  `zendesk_keys` (the key Zendesk uses now). Zendesk Settings shows it under the key card.
- The API Keys page lists Zendesk keys.

## ZD agent status

`GET /api/zendesk/agent/status` shows how Zendesk is wired to the agent and whether it works:

- the agent URL (`TICKET_AGENT_URL`) and whether `TICKET_AGENT_ACCESS_KEY` is set;
- the agent's health: knowledge base database, BM25 mode and vector search, default model, whether
  it has its own key, warnings, and the GridScan agent's reachability;
- the connected Zendesk subdomain;
- the key and model BridgeBot sends;
- the latest successful and failed runs (with the failure's message while the server has it);
- runs and failures in the last 24 hours.

Zendesk Settings shows it as "ZD Agent (Ticket Analysis Agent)", at the top of the right column,
with "Check again".

## Layout

Zendesk Settings is two columns. Left: Zendesk connection, persona, custom instructions, summary
instructions, save. Right: ZD agent status, Anthropic API Key for Zendesk, and Zendesk API Key
Activity. The key card is shared with Discord Settings (`IntegrationKeySettings`).
