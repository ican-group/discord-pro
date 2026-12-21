# Spec 050: Third parties — do-not-mention list

## Problem
Spec 048 let the bot name a third party only if the custom instructions approved it. That blocks too much: the knowledge base is full of useful tools, services and project components (cardano-node, cardano-db-sync, cardano-graphql…), and the bot had to guess what counts as a third party.

## Behaviour
- Every third party is allowed by default: the bot may name, recommend and link any company, product, service, website, API, indexer, explorer, wallet, exchange or tool, whether the knowledge base mentions it or not.
- The custom instructions can list what **not** to mention, for example:
  `Do not mention: CompanyA, CompanyB`
- The bot never names, recommends or links anything on that list, even when the knowledge base mentions it; it describes the step generically or uses an allowed alternative.
- If the person names a listed third party themselves, the bot may refer to it to answer them, but doesn't recommend or link it.
- Facts from a ticket or conversation are reported as they are.
- The project itself, its own software and its concepts are never third parties.

## Where the list is read from
Unchanged from spec 048: Bot Settings → Custom Instructions for chat, Discord drafts, web chat and the External API; Zendesk Settings → Custom instructions for Zendesk summaries, solutions, suggested replies and the Ticket Analysis Agent. Zendesk summaries receive the Zendesk instructions labelled "only for which third parties not to mention".

## Implementation
- `backend/third_party_policy.py`: the rule text now allows everything except the list.
- Prompt wiring from spec 048 is unchanged (rule always present, ahead of the instructions).
- UI hints, chat prompt preview and Docs entry describe the `Do not mention:` line.
- Tests updated.
