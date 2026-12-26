# Spec 059: prompt caching for GridScan lookups

## Problem
GridScan lookups are nearly all of BridgeBot's model spend: in the week to 26 December 2026, 232
Sonnet lookups used 19.0M input tokens (about $41), against about $3 for everything else in
production. Measured: a lookup takes 2 or 3 rounds of about 32,000 input tokens, of which about
30,000 are the same 90 tool definitions, resent every round of every lookup. The GridScan agent
used no prompt caching, so that fixed block was billed at the full input price each time.

## Change
### GridScan agent (`gridscan-agent-v2/gridscan-agent-export`)
- On the Anthropic path, each model request marks two cache breakpoints (`cache_control`
  ephemeral, 5-minute lifetime): the last tool definition (the tools are the same for every lookup
  routed to the same APIs) and the system prompt (the same for every round of one lookup). The
  model gets exactly the same input, so answers don't change.
- The 5-minute lifetime: in the past week 94% of lookups started within 5 minutes of the previous
  one and 97% within an hour, so the 1-hour lifetime (writes at 2x) wouldn't pay for itself.
- `tokens_used` adds `cache_read` and `cache_write` (both already included in `input`).
- The Emergent proxy path is unchanged (no markers).

### BridgeBot
- Lookup usage rows store `cache_read_tokens` and `cache_write_tokens` when present.
- `key_usage.estimate_cost` prices them: cache reads at 0.05x the input price on Sonnet 5.5 and
  Opus 5.5, 0.025x on Fable 5.2, 0.1x elsewhere; cache writes at 1.25x. The rest of the input is
  priced as before. Rows without cache fields are unchanged.

## Measured (three lookups back to back, Haiku 5.5)
- First lookup: 31,389 tokens written to the cache, then read in round 2.
- Next lookups: 29,664 tokens of tool definitions read from the cache in round 1, and the whole
  prompt read from it in later rounds; only about 2,000 tokens written per lookup.
- Cost of a typical lookup, at the measured tokens: Sonnet 5.5 $0.131 -> $0.016; Haiku 5.5
  $0.0066 -> $0.0011. A lookup after more than 5 quiet minutes saves about a third.

## Tests
- GridScan agent: markers on the last tool and the system prompt; the agent's lists unchanged; no
  markers on the Emergent path; existing tests pass.
- BridgeBot: cache tokens priced at their rates; activity rows use them; lookups log them; rows
  without them unchanged.

## Follow-up: Haiku's price tier per request
Claude Haiku 5.5 costs more for a request over 100,000 input tokens. A lookup's usage row sums its
rounds, so a 3-round lookup (about 34,000 tokens each, 103,000 in all) was priced on the higher tier,
about 4 to 5 times its likely cost. The GridScan agent now also reports `largest_prompt` (the biggest
single request's input tokens); BridgeBot stores it as `largest_prompt_tokens` and uses it, not the
summed input, to choose the tier. Rows without it (older lookups, and single-request rows such as the
bot's own replies) are priced as before.
