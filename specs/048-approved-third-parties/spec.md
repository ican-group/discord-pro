# Spec 048: Approved third-party references

> **Superseded by spec 050:** every third party is now allowed except those the custom instructions say not to mention.

## Problem
The knowledge base is filled from public documentation, which names many third parties: API providers, indexers, explorers, wallets, exchanges and tools. The bot repeats whatever the knowledge base says, so it names and links third parties the workspace has not chosen to recommend. Until now the only way to stop that was a hand-written rule in the custom instructions, which every workspace had to think of and word correctly.

## Behaviour
- The knowledge base may contain any third party. Being in the knowledge base does **not** approve it.
- The bot names, recommends or links a third party **only** if the workspace's custom instructions approve it by name, for example with a line such as:
  `Approved third parties: GridScan, Cardanoscan`
- With no approved list, the bot names no third parties.
- If an answer depends on a third party that is not approved, the bot describes the step generically ("a block explorer", "a compatible wallet") or uses an approved one.
- No links to a third party's website unless it is approved.
- If the person names a third party themselves, the bot may refer to it to answer them, but does not recommend or link it unless it is approved.
- Facts from a ticket or conversation (for example which wallet the customer used) are reported as they are; they are not recommendations.
- "Third party" means anything not part of the project the workspace supports.

## Where the list is read from
| Output | Approved list comes from |
|---|---|
| Discord replies, Discord drafts, web chat, External API | Custom Instructions (Bot Settings → Chat replies) |
| Zendesk summaries, solutions, suggested replies, Ticket Analysis Agent | Custom instructions on Zendesk Settings (the chat ones until saved there) |

Zendesk summaries normally ignore the Zendesk custom instructions. They now receive them labelled "for the approved third parties only", so the list applies without the other rules shaping summaries.

## Implementation
- `backend/third_party_policy.py`: `rule(label)` returns the built-in rule text, naming the section of the prompt that holds the list.
- `build_system_prompt`: the rule is always added, directly before ADDITIONAL INSTRUCTIONS.
- `_zendesk_bot_settings_prompt` (summary, draft) and `_zendesk_reply_settings_prompt` (reply): the rule is always added, even when no persona or instructions are set.
- `ticket_agent_connection.build_payload`: `custom_instructions` sent to the Ticket Analysis Agent is the rule followed by the workspace rules, so the external agent applies it without changes on its side.
- UI: hints under both custom instructions fields, the rule shown in the chat prompt preview, and a Docs entry.

## Out of scope
- Rewriting third-party names in knowledge base text. The rule controls what the bot writes, not what is stored.
- The GridScan Agent's own lookup answers.
