"""Approved third-party references (spec 048).

The knowledge base can hold documentation that names any number of third parties (API providers,
explorers, wallets, exchanges, tools). The bot may name, recommend or link a third party only when
the workspace's custom instructions approve it by name. With no approved list, it names none.

This rule is built in: it is added to every prompt that writes text for people (chat replies on
Discord, web chat and the External API, Discord drafts, Zendesk summaries, solutions and suggested
replies), always ahead of the workspace's own instructions, so the approved list lives in those
instructions and the admin edits it there. The project's own components (spec 049, e.g. cardano-node,
cardano-db-sync) are listed there too and are never treated as third parties.
"""


def rule(instructions_label: str) -> str:
    """The rule, pointing at the section where the workspace's instructions appear in this prompt."""
    return (
        "THIRD-PARTY REFERENCES — APPROVED LIST ONLY:\n"
        "A third party is any company, product, service, website, API, indexer, explorer, wallet, "
        "exchange or tool that is not part of the project this workspace supports. The knowledge base "
        "may mention many third parties; that does not approve them.\n"
        "- Project components are NOT third parties: the project's own software, tools and protocols, "
        f"as listed in the {instructions_label} (for example a line such as \"Project components: "
        "X, Y\"). Name, explain and link them freely, and never describe them as third parties. A name "
        "that resembles the project's name does not by itself make something a project component; any "
        "other product, service, website or tool in neither list is treated as a third party. The project "
        "itself, its token and its concepts (for example staking or governance) are never third parties.\n"
        f"- Name, recommend or link a third party only if the {instructions_label} approve it by name "
        "(for example a line such as \"Approved third parties: X, Y\"). If they approve none, name none.\n"
        "- If an answer depends on a third party that is not approved, describe that step generically "
        "(for example \"a block explorer\" or \"a compatible wallet\") without naming it, or use an "
        "approved one where it fits.\n"
        "- Never include a link to a third party's website unless that third party is approved.\n"
        "- If the person you are helping names a third party themselves, you may refer to it to answer "
        "them, but do not recommend it or link to it unless it is approved.\n"
        "- Facts quoted from a ticket or conversation (for example which wallet the customer used) are "
        "not recommendations and may be reported as they are."
    )
