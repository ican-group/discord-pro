# Spec 049: Project components are not third parties

## Problem
Spec 048 lets the bot name a third party only if the custom instructions approve it. "Third party" was defined as anything not part of the project the workspace supports, which leaves the bot to guess where the project ends. Components such as cardano-node, cardano-db-sync and cardano-graphql are the project's own software, but a model can read them as external APIs or indexers and avoid naming them, or answer around them.

## Behaviour
- Project components are **not** third parties. They are the project's own software, tools and protocols, listed in the same custom instructions, for example:
  `Project components: cardano-node, cardano-db-sync, cardano-graphql`
- The bot names, explains and links listed components freely and never describes them as third parties.
- A name that resembles the project's name does not by itself make something a component (for example an explorer named after the chain). Any other product, service, website or tool in neither list is a third party.
- The project itself, its token and its concepts (staking, governance and so on) are never third parties.
- Spec 048's approved-list rule is otherwise unchanged.

## Implementation
- `backend/third_party_policy.py`: the rule gains the project-components clause, ahead of the approved-list clause, pointing at the same instructions section.
- UI hints under both custom instructions fields, the chat prompt preview and the Docs entry explain the `Project components:` line.
- Test: `test_project_components_are_not_third_parties`.

## Workspace setup
Admins add a `Project components:` line next to `Approved third parties:` in Bot Settings → Custom Instructions and in Zendesk Settings → Custom instructions.
