# Spec 063: Ticket Agent reads the quoted history in a ticket's description

## Problem
When a customer replies by email to an earlier request, Zendesk creates a new ticket. Its first comment holds only
the new message, with the quoted email history stripped out, while the ticket's `description` keeps the whole
message, including the earlier correspondence. The Ticket Agent (zendesk-kb-agent, spec 027) reads the description
only when the ticket has no comments (`normalize_comments`, `ticket_agent/thread.py`). So for these follow-up
tickets the earlier history never reaches the model.

Ticket 9692 shows it. Its only comment (428 characters) asks how to move funds out of Yoroi, used with a Ledger.
The description also quotes the earlier request #9585: on 8 Dec the customer redeemed NIGHT to their Ledger address
and gave that address in full; on 9 Dec our agent confirmed the allocation arrived at the correct address and asked
whether the Ledger is used through Lace, Eternl or Ledger's own app, which was never answered. The run's
understanding said "No asset, amount, or destination wallet is named", and the suggested solution treated the NIGHT
as unredeemed and advised a new wallet with a new recovery phrase.

## Findings: is ticket content lost?
- **9692's 4,000-character description is complete.** Zendesk's own `description` field is 4,000 characters
  (fetched directly, 31 Dec), and it quotes every public email of #9585 back to the first one (8 Dec 02:25) and ends
  on Zendesk's reference markers. #9585's internal notes and its first chat transcript were never emailed, so they
  aren't quoted. Neither BridgeBot nor the Ticket Agent shortens the description. 4,000 is a coincidence: of the
  99 tickets with stored runs, no other description is 4,000 characters.
- **The comment fields don't hold the history.** For 9692 the comment's `body` (398), `plain_body` (428, what
  BridgeBot sends) and `html_body` (1,417) all lack it. The description is the only place it is.
- **The description and the first comment normally differ slightly.** Of the 109 tickets with stored runs, 99 were
  fetched from Zendesk (10 hit its rate limit). 90 have the description contained in the first comment (letters and
  digits compared). In 8 more the description has 1 to 4 extra words, because Zendesk writes emoji as shortcodes
  (`:wave:`, `:waning_crescent_moon:`) and numbers list items in the description. Only 9692 has quoted history:
  547 words missing from its comment.
- 9507's stored run has a 4,047-character description against 4,363 in Zendesk: that copy is the privacy-scrubbed
  one (`[name]`, `[email]`), not a cut.

## Change
Conversation normalisation only, in zendesk-kb-agent. BridgeBot already sends the full description
(`ticket_agent_connection.build_payload`) and the analysis cache key already covers it, so BridgeBot doesn't change.

**`normalize_comments` (`ticket_agent/thread.py`):**
- With comments and a description, the description is compared with the first comment (earliest), word by word:
  HTML entities decoded, lowercase, runs of letters and digits, aligned in order. The two formatting differences
  Zendesk introduces are removed first: emoji shortcodes (`:wave:`) and list-item numbers (`1. `, `2) `). If any
  description word is then missing from the first comment, the description holds text the comments don't, and it
  is added as its own entry. There is no size threshold: a short extra such as a quoted one-line reply with an
  address, a transaction ID, a date or a correction counts. (A 20-word threshold was tried first and rejected: it
  discarded exactly those.) Re-normalising the 109 stored requests gives the entry to 9692 only; without the
  formatting step, 7 of the 8 formatting-only tickets would get a duplicate entry.
- The entry comes **first**, before the comments, and holds the description in full (no cap): ref `chistory`, role
  `Quoted history` (neither Customer nor Agent: quoted email mixes both), no comment number, no timestamp.
- Address checks run on it as on any comment, so the model sees each address with its checksum result.
- The comments keep their own numbers (#1, #2 … as Zendesk lists them).
- With no comments, the description is used as today (an entry from the requester).

**Long threads:** no new limit. The entry goes through the existing long-thread processing: `chunk_thread` splits a
long entry into labelled parts and reads the thread in chronological chunks, and the summary uses the raw thread
under `SUMMARY_THREAD_MAX_CHARS` and the account above it, as for any thread.

**Labels:** `format_comment` heads the entry `[chistory] · Quoted history (…)`, saying it is the ticket's
description with earlier correspondence; `readable_refs` turns `[chistory]` into `[quoted history]`.

**Prompts (minimal):**
- Understanding: one rule saying what the Quoted history entry is, that it is background whose statements are
  attributed to the customer or the agent as the quote shows, that the current issue comes from this ticket's
  comments (the history can settle or narrow it), and that quoting doesn't make a claim verified.
- Summary: present quoted history as earlier correspondence, not as new messages in this ticket.

**Unchanged (to review separately):** which addresses get a live lookup (`onchain.addresses_to_check`), the
destination-address banner (`highlights.customer_cardano_checks`), the SecondFi trigger (`mentions_secondfi`) and
the re-request guard's regex (`guard.supplied_identifiers`) all read Customer comments only, so they don't use the
quoted history. For 9692 that means its address is checked and seen by the model but not looked up on chain.

## Not in scope
- Address lookup eligibility, the destination-address banner and the other Customer-only rules above.
- Fetching the earlier ticket (#9585) through the Zendesk API.
- Splitting the quoted history into separate messages by author.

## Tests
Unit tests in zendesk-kb-agent, with synthetic text and synthetic valid addresses (no customer data from 9692):
- description equal to the first comment, and differing only by spelled-out emoji and list numbers: no entry;
- no comments: description used as today;
- follow-up ticket (stripped comment, description with quoted history): `chistory` entry first with its address
  check, comment numbering unchanged, `addresses_to_check` and `customer_cardano_checks` unchanged (empty);
- short but meaningful extras (a one-line quoted reply with an address, a transaction ID, a date, a correction):
  entry added;
- only emoji shortcodes and list numbers are ignored; times such as 02:15:04 aren't taken for shortcodes;
- long history: kept whole and split by `chunk_thread` like any long comment;
- labels: entry head, `[chistory]` → `[quoted history]`.

Then: every stored run's request re-normalised (only 9692 gets the entry), and a dry run of the Ticket Agent on
9692 from the working tree, checking that the understanding records the 8 Dec redemption and the open 9 Dec
question.
