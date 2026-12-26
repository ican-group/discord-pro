# Spec 058: Discord answers questions about addresses and transactions; redemption checks without a model

## Problem
1. Spec 036 skips the GridScan lookup whenever a Discord message contains an address, stake address
   or transaction hash, and only offers a redemption portal check. So a question such as "what's the
   fee of tx …?" gets no lookup, and the bot tells the member to use a block explorer.
2. The redemption check (after the member says yes) finds NIGHT receipts by asking the GridScan
   agent's model to follow a fixed recipe. Since spec 057 that model is the workspace's lookup
   model. With Haiku (set on 26 December 2026) the check fails: "NIGHT receipts: not checked (the
   GridScan agent's answer wasn't in the expected form)". The Ticket Agent had the same failure and
   now reads the chain directly with no model.

## Rule (from the user, 26 December 2026)
No redemption check runs unless the member asks for it or confirms it. The bot may ask whether to
check, but it checks only after the member says yes.

## Change
### Discord: answer the question, then ask
- A message with an address, stake address or transaction hash gets the normal GridScan lookup
  (unless passive mode skips lookups anyway), so the bot answers what the member asked.
- The reply still ends with the offer question. The redemption check itself still runs only when
  the member says yes to it (spec 036 steps 2 to 5 unchanged).
- The bot's hint changes when a lookup ran: answer what the member asked from the lookup, but don't
  run or describe a redemption portal check (NIGHT receipts, thaws, redemption status) unless they
  asked about it, and don't ask whether to check: that question is added after the reply. Without
  a lookup, the spec 036 hints are unchanged.

### Redemption check: direct GridScan reads, no model
All GridScan reads go through the agent's direct, read-only `/api/tools/{name}/call` endpoint
(`agent_connection.call_tool`), read in code:
- NIGHT receipts: the address's 20 newest transactions
  (`gridscan_address_transactions_api_addresses_address_transactions`, order desc), then each
  transaction's UTxOs (`gridscan_tx_utxos_api_txs_hash_utxos`, 5 at a time). A transaction is a
  receipt when an output to the address carries the NIGHT unit; the newest is the latest. A 404
  list means the address has never been used.
- The receipt's source: from the UTxOs already fetched.
- A wallet's addresses: `gridscan_account_addresses_api_accounts_stake_address_addresses`.
- A transaction's receivers: `gridscan_tx_utxos_api_txs_hash_utxos`.
- GridScan answers of 429/502/503/504 are retried once.
- The redemption schedule call is unchanged (it already uses no model).
No model is called, so the check doesn't depend on the lookup model, has no token cost and isn't
logged in LLM usage.

## Out of scope
Web chat and the External API (they never had the offer and already look things up).

## Tests
- Discord: a message with a tx hash or address gets a lookup and ends with the offer; nothing is
  checked until yes; passive messages still skip lookups.
- Redemption check: receipts found and the latest picked in code; amounts summed per tx; no
  history; errors named; one retry when busy; wallet addresses and tx receivers read directly.
- Live: the ticket 9665 address gives the latest receipt 2,229.157259 NIGHT on 2026-09-19 with
  Haiku set as the lookup model.
