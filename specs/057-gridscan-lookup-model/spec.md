# Spec 057: choose the model for on-chain lookups

## Problem
On-chain lookups run on the GridScan agent's own model setting (`AGENT_MODEL` in its `v2.env`,
Sonnet 5.5). Bot Settings' model (now Haiku 5.5) doesn't apply to them, and there is no way to
change the lookup model from BridgeBot. On 26 December 2026 lookups made up most Sonnet usage
after the bot itself moved to Haiku.

## Rule
A workspace chooses the model for its on-chain lookups on the API Integrations page:
"Agent default" (the GridScan agent's own setting) or one of BridgeBot's models (Haiku 5.5,
Sonnet 5.5, Opus 5.5). The choice applies to every lookup the GridScan agent answers with its model for the
workspace: web chat, Discord and the External API.

The Ticket Agent's on-chain check in Zendesk Drafts uses no model at all (decided 26 December
2026): it is a fixed sequence of reads, so it makes them itself as direct GridScan tool calls and
reads the results in code. In testing, Haiku failed that check when it was done by the model.

## GridScan agent (`gridscan-agent-v2/gridscan-agent-export`)
- `POST /api/chat` accepts an optional `model`. Allowed: `claude-haiku-5-5`, `claude-sonnet-5-5`,
  `claude-opus-5-5`; anything else is refused with 422. Missing or empty: the agent's own model.
- The model is held per request (a context variable, like `api_key`) and used for every model call
  in that request, routing included. The response's `model` is the model actually used.

## BridgeBot
- Bot settings field `gridscan_model`: "" (agent default) or one of `ALLOWED_MODELS` (older ids
  are mapped like `model`); anything else is refused with 400.
- `agent_connection.chat(..., model=)` sends it; `_agent_chat` passes the workspace's setting.
  Usage is logged with the model the agent reports, so cost by model stays right.
- The Ticket Agent request doesn't carry the setting (its check uses no model).
- API Integrations page, in the GridScan agent's key card: a "Model for on-chain lookups" select
  ("Agent default", "Claude Haiku 5.5", "Claude Sonnet 5.5", "Claude Opus 5.5") saved with Save.

## Ticket Agent (`zendesk-kb-agent`)
- The NIGHT receipt check no longer asks the GridScan agent's model. Through the agent's direct,
  read-only `/api/tools/{name}/call` endpoint it fetches the address's 20 newest transactions
  (`gridscan_address_transactions_api_addresses_address_transactions`, order desc), then each
  transaction's UTxOs (`gridscan_tx_utxos_api_txs_hash_utxos`, 5 at a time). A transaction is a
  NIGHT receipt when an output to the address contains the NIGHT unit; amounts are summed per
  transaction and the newest receipt is the latest. Its source is read from the UTxOs already
  fetched. A transaction list answering 404 means the address has no history. GridScan answers
  of 429/502/503/504 are retried once. Results keep the same shape and wording as before.
- The redemption-schedule tool call is unchanged.

## Compatibility
An older GridScan agent ignores the unknown `model` field. Deploy order: GridScan agent, Ticket
Agent, then BridgeBot. The Ticket Agent change needs only the direct tool endpoint, which the
running GridScan agent already has.

## Tests
- GridScan agent: per-request model used in model params and reported; invalid model refused;
  no model gives the agent default.
- BridgeBot: setting validated and saved; `_agent_chat` sends it; the Ticket Agent payload doesn't.
- Ticket Agent: receipts found and the latest picked in code; no chat call; errors named; one
  retry when GridScan is busy; no-history addresses; the key sent with every call.
- Live: a lookup with Haiku reports Haiku in the usage log; ticket 9665's address gives the
  latest receipt 2,229.157259 NIGHT on 2026-09-19 (tx cf0c2f5c…2c69) with no model.
