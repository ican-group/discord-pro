"""Third-party references (spec 048; a do-not-mention list since spec 050).

The bot may name, recommend or link any third party (API providers, explorers, wallets, exchanges,
tools), whether the knowledge base mentions it or not, except those the workspace's custom
instructions say not to mention. With no such list, every third party is allowed.

This rule is built in: it is added to every prompt that writes text for people (chat replies on
Discord, web chat and the External API, Discord drafts, Zendesk summaries, solutions and suggested
replies), always ahead of the workspace's own instructions, so the do-not-mention list lives in those
instructions and the admin edits it there.
"""


def rule(instructions_label: str) -> str:
    """The rule, pointing at the section where the workspace's instructions appear in this prompt."""
    return (
        "THIRD-PARTY REFERENCES — DO-NOT-MENTION LIST:\n"
        "You may name, recommend and link any third party (company, product, service, website, API, "
        "indexer, explorer, wallet, exchange or tool), whether or not the knowledge base mentions it, "
        f"except those the {instructions_label} say not to mention (for example a line such as "
        "\"Do not mention: X, Y\"). If they name none, every third party is allowed.\n"
        "- Never name, recommend or link a third party on that list, even when the knowledge base "
        "mentions it. Describe that step generically (for example \"a block explorer\" or \"a compatible "
        "wallet\") or use an alternative that is allowed.\n"
        "- If the person you are helping names one of them themselves, you may refer to it to answer "
        "them, but do not recommend it or link to it.\n"
        "- Facts quoted from a ticket or conversation (for example which wallet the customer used) are "
        "not recommendations and may be reported as they are.\n"
        "- The project this workspace supports, its own software and its concepts are never third parties."
    )
