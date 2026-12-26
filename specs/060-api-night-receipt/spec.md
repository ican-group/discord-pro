# Spec 060: exact NIGHT receipt for "did this address receive NIGHT?" on the API and web chat

## Problem
On the external API (`POST /api/v1/chat`), "Has <address> received any NIGHT recently?" gets the GridScan agent's
answer only. On Haiku that answer is sometimes vague: it described the 2026-08-08 transaction as "received
1.68 ADA" with NIGHT "split between this address and another", without saying the address received
3,679.953218 NIGHT that day. In Discord the member can reply "yes" to get the exact answer from the redemption
check (spec 058, read in code, no model); the API has no such follow-up, so the caller is left with the vague
answer.

## Change
- When an API message asks whether an address received NIGHT (it names NIGHT and a receive word: received,
  receipt, got, arrived, sent to, deposit, payout, paid) and contains exactly one Cardano payment address, BridgeBot runs
  `redemption_check.night_receipt` (the same code-read check as Discord's "yes", spec 058: direct GridScan tool
  calls, no model) in parallel with the agent lookup.
- Its result is added to the lookup data as a "Verified NIGHT receipt check" block that the reply model is told
  to treat as authoritative for whether and when the address received NIGHT: latest receipt amount, date and
  full transaction hash, and how many receipts were in the newest 20 transactions; or that none were found
  in them; or that the address has never been used.
- From the same transaction reads (no extra calls), the block also gives the latest NIGHT sent out from the
  address (NIGHT on its inputs above what came back to it as change), or that none was sent. Found in testing:
  without it, Haiku once said the 2026-10-22 transaction "did not involve NIGHT" when it spent 3,679.953218
  NIGHT from the address. The block names the real number of transactions read when it is under 20.
- If the check can't run or fails, nothing is added (the agent's answer stands as before).
- Only when the workspace has API lookups on (spec 033), same as the agent lookup.
- API and web chat (`POST /api/chat/send`; added after the API, same check and block; the reply is still
  plain text). Discord keeps its offer-then-"yes" flow (spec 058: no redemption check unless the member
  confirms).

## Cost
No model tokens: 1 transaction-list call plus up to 20 transaction-detail calls to GridScan (5 at a time).

## Tests
Unit tests for question detection, the fact block (receipt, none, never used, failed check) and that
`external_chat` adds the block only for a NIGHT-receipt question with one address.
