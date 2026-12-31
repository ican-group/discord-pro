# Spec 068: standard ticket summary, stage 1: ticket retrieval and normalisation

Status: approved 31 Dec 2026 with amendments (see Decisions).
- **Step 1:** done. `1b2e681` merged unchanged as ticket agent PR #31.
- **Step 2:** provisionally approved. It is ticket agent PR #32, `feature/068-stage1-normalisation`, and includes
  R9–R13.
- **Step 3:** implemented, in review as BridgeBot `feature/068-ticket-payload`. It covers retrieval and payload
  completeness only.
- **Steps 4–5:** wait for approval.

**Scope.** This spec covers stage 1 of the standard, domain-independent Zendesk ticket summary: fetching a ticket and
turning it into the ordered, labelled thread that the later stages read. Later stages (understanding, summary
writing, assembly), suggested replies, knowledge retrieval, MARS and the on-chain checks are out of scope.

**Reference implementation.** PVE 2's commit `1b2e681` ("Read the quoted email history in a follow-up ticket's
description (spec 063)"), exported as `0001-Read-the-quoted-email-history-in-a-follow-up-ticket-.patch`.
- **SHA-256:** `0243bb10f03ed70368102e980d3c2bbe9e2142abe0f46b57f5592a0b99dc0a5b`, which matches the expected value.
- **Size:** 15,176 bytes, not the 15,156 quoted. The hash matching means the file is exactly the exported one.

**Spec numbering.** That work was written up as "Spec 063" on the unmerged branch `feature/ticket-quoted-history`
(commit `2321930`, spec only). BridgeBot's `main` already has a different spec 063 (workspace KB API keys), so this
spec takes over the quoted-history work under 068.

## Requirements (approved)
- **R1** Retrieve the complete ticket description and all comments.
- **R2** Preserve chronological order, participant roles, timestamps and the public/internal distinction.
- **R3** Preserve unique information contained in the ticket description.
- **R4** Avoid duplicating information already present in comments.
- **R5** Distinguish quoted historical correspondence from the current conversation.
- **R6** Preserve customer-provided information and technical identifiers.
- **R7** Maintain traceable references to the original ticket content.
- **R8** Do not silently discard relevant information.

Added on 31 Dec 2026, with step 2:
- **R9** Description comparison supports non-Latin languages.
- **R10** Meaningful case-sensitive identifier and punctuation differences don't cause information loss.
- **R11** Unique description content isn't automatically assumed to be historical correspondence.
- **R12** Current issue information may come from the description as well as the comments. Current and historical
  information are distinguished using the available evidence.
- **R13** Regression tests cover R9–R12.

Historical address lookup eligibility and destination-address investigation stay deferred to the validation and
investigation stage. Stage 1 doesn't change which addresses are looked up.

## Current process (PVE 1: BridgeBot `main` 9fbbc9f, ticket agent `main` bd5c8b6)

1. **Ticket.** BridgeBot's `_zendesk_ticket_request` (`backend/server.py:5997`) calls
   `GET /api/v2/tickets/{id}.json`. BridgeBot passes on `id`, `subject`, `status`, `requester_id` and `description`
   (`ticket_agent_connection.build_payload`, `:110`).
2. **Comments.** `_zendesk_ticket_history` (`server.py:6272`) calls
   `GET /api/v2/tickets/{id}/comments.json?page[size]=100&sort=created_at&include=users` and follows the cursor to
   the end.
   - It refuses a repeated or missing cursor rather than stopping early.
   - Each comment becomes `{id, author_id, created_at, public, body (plain_body, else body), attachments (file
     names), role (from the sideloaded user)}`.
3. **Normalisation in the agent.** `normalize_comments` (`ticket_agent/thread.py:52`):
   - sorts by `created_at`, keeping Zendesk's order on ties;
   - assigns roles:
     - Customer: the requester or any end-user;
     - Agent: agents and admins;
     - "Agent (internal note)": private notes;
     - Zendesk's system user (`-1`) marks a chat transcript, whose customer lines are found by name;
   - checks Cardano and Ethereum address checksums;
   - lists attachments by name, type and size, never with their URLs;
   - gives each comment the reference `c<zendesk id>` and the number `#n`.
4. **Description.** The description is used **only when the ticket has no comments** (`thread.py:55-57`).
5. **Formatting.** `format_comment` (`thread.py:88`) heads each entry `[c<id>] #n · <created_at> · <role> · author
   <id>`. `highlights.readable_refs` later shows the references as "[#3, customer, 4 Dec]".

## Assessment

| Req | Today on PVE 1 | With patch 1b2e681 | Still missing |
|---|---|---|---|
| R1 | Full description and every comment fetched | No change | BridgeBot drops attachment type and size, the ticket's `created_at`, its channel (`via`) and a follow-up's source ticket (`via.source.from.ticket_id`). |
| R2 | Order, timestamps and public/internal kept. Roles kept | No change | (a) BridgeBot's own posted notes (`★ BridgeBot AI-generated ticket summary`, `★ BridgeBot AI suggested reply to customer`) are labelled "Agent (internal note)", so the model takes AI output as agent statements (ticket 9665). (b) Every end-user, CCs included, becomes "Customer". |
| R3 | **Not met.** The description is dropped whenever comments exist (ticket 9692) | **Met.** When the description holds any word the first comment lacks, it's added in full | — |
| R4 | Met only because the description is dropped | The whole description is added, so the text it shares with comment #1 appears twice, labelled as quoted history | Accepted (see Decisions, D1) |
| R5 | **Not met** | **Met for the description.** The entry is "Quoted history", reference `chistory`, placed first, with no number, author or timestamp. The understanding and summary prompts say it is earlier correspondence | Quotes **inside comment bodies** ("On … wrote:", `>` lines, "-----Original Message-----", "From: … Sent: …", forwarded messages) are still attributed to that comment's author |
| R6 | Bodies passed word for word, with address checks | Address checks also run on the quoted history | Attachment type and size (R1). The Customer-only downstream rules ignore quoted history, which belongs to later stages |
| R7 | `c<id>`, `#n`, timestamp, then readable references | `chistory`, shown as "[quoted history]" | The quoted-history head says "the customer's first email", which is wrong when an agent created the ticket. There's no date on the entry, although the ticket's `created_at` would give the date Zendesk received it |
| R8 | Description, attachment details, channel, follow-up source and ticket date are dropped without any mark | The description is no longer dropped | The remaining drops in R1. Attachment contents (screenshots) are never readable, and nothing says so |

### Patch `1b2e681` in detail
**Files:**
- `backend/ticket_agent/thread.py` (+41);
- `backend/ticket_agent/prompts.py` (+9: one rule in the understanding prompt, one sentence in the summary prompt);
- `backend/ticket_agent/highlights.py` (+2: the "[quoted history]" label);
- the new `backend/tests/test_quoted_history.py` (9 tests).

**How it decides:**
- `description_has_history(description, first_comment)` compares words: HTML entities decoded, lowercase, runs of
  letters and digits.
- It first removes the only two differences Zendesk introduces: emoji shortcodes (`:wave:`) and list numbers.
- It then aligns the two with `difflib.SequenceMatcher(autojunk=False)`. Any word in the description and not in the
  comment counts, with no size threshold.

**Fit with PVE 1:**
- `git apply --check` against PVE 1's ticket agent `main` (`bd5c8b6`) passes for all four files.
- The patch's base blobs equal `main`'s (`thread.py 26b18ff`, `prompts.py de67503`, `highlights.py 31c5f9a`): none
  of the three files has changed since PVE 2's base, so there are **no conflicts**.
- Spec 066's workspace-key changes don't touch these files.

**Safe for other code:**
- Every place that reads `n`, `role` or `author_id` handles the new entry:
  - `format_comment` and `_ref_label` are patched;
  - `customer_cardano_checks`, `addresses_to_check`, `mentions_secondfi` and the reply guard all filter on
    `role == "Customer"` or the system author, so they skip it;
  - `chunk_thread` splits it like any long comment.
- The entry is inserted after sorting, so it always comes first.

**Domain independence:** the code and the prompt text are general. The domain wording (NIGHT, ADA) appears in the
test data only.

**The nine tests, against this spec's acceptance tests:**

| Test in the patch | Covers |
|---|---|
| `test_follow_up_description_comes_first_as_quoted_history` | AT5, AT9, AT10 (numbering unchanged) |
| `test_lookup_eligibility_and_banner_are_unchanged` | A later-stage behaviour; kept as a guard |
| `test_description_equal_to_the_first_comment_adds_nothing` | AT4 |
| `test_spelled_out_emoji_and_list_numbers_add_nothing` | AT4 |
| `test_short_but_meaningful_extras_are_kept` | AT6 |
| `test_only_the_known_formatting_differences_are_ignored` | AT4, AT6 (times aren't taken for shortcodes) |
| `test_without_comments_the_description_is_used_as_before` | AT4 (no-comments case) |
| `test_long_history_is_kept_whole_and_chunked_like_any_comment` | AT8b (long history, no cap) |
| `test_history_entry_is_labelled_for_the_model_and_the_agent` | AT10, AT5 (labels) |

**Not covered by the patch's tests:** AT1, AT2, AT3, AT7, AT8a, AT11 and AT12.

The tests haven't been run on PVE 1 yet, because the patch isn't applied. Running them is step 1 of the plan.

## Design

### Reused unchanged (from `1b2e681`)
- The decision rule (`description_has_history`), the `chistory` entry, its place first, and its address checks.
- The "[quoted history]" label.
- The two prompt sentences, which later stages need to read the entry correctly.
- The nine tests.

The commit is applied with its authorship kept (`git am`).

### Added to the agent (`zendesk-kb-agent`)
0. **Description comparison (R3, R4, R9, R10): `adds_text(text, other)`**, which replaces `description_has_history`.
   - It keeps the spec 063 alignment (`SequenceMatcher`, no size threshold) and its two ignored Zendesk differences
     (emoji shortcodes, list numbers).
   - **Any script (R9).** Words are runs of letters and digits in any script, after HTML unescaping and NFC
     normalisation. The old rule, `[0-9a-z]+`, ignored every non-Latin character, so a Chinese or Russian
     description could never add anything. Scripts written without spaces (Chinese, Japanese, Thai, Lao, Khmer,
     Myanmar) are compared character by character.
   - **Case and punctuation (R10).**
     - Plain words ignore case. A token containing digits keeps its case, so an identifier differing only in case
       (a base58 address, a checksummed hex) counts.
     - Punctuation inside a token is kept: "1,000" ≠ "1.000", "0.5" ≠ "05", "10:30" ≠ "1030", and an email address
       stays whole.
     - The signs that carry meaning on their own count: currency signs, `%` and `#`.
     - Other punctuation (bullets, `*`, `!`, quotes, dashes) is treated as formatting.
1. **The description entries (R3, R5, R7, R11, R12): `description_entries`.**
   - When the description adds text to comment #1, it's cut at its first clear quote marker (the same markers as
     item 4). That gives up to two entries, both before the comments, which together keep the whole description:
     - **"Ticket description"** (`cdesc`): the text above the marker, or the whole description when there's no
       marker.
       - It's treated as current information, not history (R11, R12).
       - It's kept only if it adds text to comment #1, so the follow-up case doesn't repeat comment #1 (R4).
       - Its head carries the ticket's creation time and says it holds text that comment #1 doesn't.
     - **"Quoted history"** (`chistory`): the text below the marker.
       - Its head says "quoted in the ticket description, received <time>: earlier correspondence, not a comment of
         this ticket". That replaces "the customer's first email", which was wrong when an agent created the
         ticket.
   - **Evidence used:** a clear quote marker is the only thing that makes description text history. Being a
     follow-up ticket doesn't. The follow-up source is shown in the ticket details (item 5), so the model can weigh
     it, but the code doesn't decide on it.
   - This refines D1 under R11: the whole description is still kept, but only the part below a marker is called
     quoted history.
2. **BridgeBot's own notes (R2): provenance first, header text never proof on its own.**
   - **Confirmed:** the note carries BridgeBot's provenance metadata.
     - BridgeBot adds custom audit metadata (`metadata.custom.bridgebot = {kind, installation}`) to every note it
       posts; this is item 9.
     - The metadata travels with the ticket in Zendesk, so both installations can read it, including notes the
       other one posted.
     - Such a note gets the role **"BridgeBot (AI note)"**, shown as "[#5, BridgeBot AI note, 22 Dec]".
   - **Unconfirmed:** an internal note with no provenance metadata whose text starts with a BridgeBot header
     (`★ BridgeBot AI-generated ticket summary`, `★ BridgeBot AI suggested reply to customer`).
     - This covers every note posted before item 9, such as 9665's.
     - It keeps its agent role, with the label **"internal note, BridgeBot AI header (authorship not confirmed)"**.
     - The header alone is never taken as proof of authorship.
   - Zendesk's own comment details (`via.channel`, `metadata.system`) are recorded as supporting information only.
     - They show the note came through the API as the connected Zendesk user, not that BridgeBot wrote it.
     - **Checked on 31 Dec 2026** with a read-only call on 9665. Every comment comes back with `metadata.custom`,
       `metadata.system` and `via`.
       - BridgeBot's five notes show `via: api` and `system.client: python-httpx/…` (n8n and browsers show their
         own), and `custom` is empty.
       - So the provenance BridgeBot adds to the update (item 9) is read straight from the comments, with no audit
         lookup.
   - Only an internal note is confirmed by provenance. A public comment with the metadata, or metadata without a
     `kind`, confirms nothing.
   - A header in the middle of a note, or in a public comment, marks nothing.
   - **Prompts:** one sentence explains both labels. A confirmed BridgeBot note is earlier AI output, not evidence or
     an agent statement. A header-only note is probably earlier AI output, so it isn't to be relied on as an agent
     check.
3. **Other end-users (R2).**
   - An end-user who isn't the requester gets the role **"Other end-user"**. They may be a CC, a second address of
     the customer or someone else, so the label doesn't guess which.
   - **Correction to the first draft:** today every end-user counts as "Customer" in the downstream rules, so CCs'
     addresses are looked up. To keep lookup eligibility unchanged, as deferred, the rules now ask
     `customer_side(c)`, which is true for "Customer" and "Other end-user" alike. Only the label changes.
   - Without a known requester, end-users stay "Customer", as before.
4. **Quotes inside comments (R5): clear patterns only.**
   - A comment body is split only at an unambiguous quote marker:
     - a line of its own (or two, when the mail client wraps it) matching "On <…date…> <name> wrote:", and its
       French, German and Spanish forms ("Le … a écrit :", "Am … schrieb …:", "El … escribió:"); it must contain a
       digit, so "On Monday I wrote:" isn't one;
     - "-----Original Message-----";
     - an Outlook header block: consecutive "From:" and "Sent:" lines followed by "To:" or "Subject:";
     - "---------- Forwarded message ----------" and "Begin forwarded message:";
     - Zendesk's own "##- Please type your reply above this line -##";
     - a block of two or more lines starting with `>` that runs to the end of the comment. If a reply is written
       between quoted lines, that's ambiguous and nothing is split.
   - The text above the marker stays the comment. The rest becomes a quoted part of that same comment:
     - reference `c<id>q`, role "Quoted in #n", placed right after the comment;
     - it gets address checks but isn't counted as the comment author's words;
     - for the downstream rules it keeps its comment's role (`lookup_role`), so an address quoted in a customer's
       comment is still looked up, as today (deferred).
   - Chat transcripts (Zendesk's system user) are never split. A comment that is only a forward keeps its entry,
     with an empty body, followed by the quoted part.
   - **Ambiguous content is left as it is.** It stays in the comment, attributed as today, with no guessing. That
     covers a single `>` line, a "wrote:" in the middle of a sentence, a pasted message without headers, and a
     signature.
   - Nothing is deleted.
   - If no clear marker is found, the comment is unchanged.
5. **Ticket details (R1, R8).**
   - A header block before the thread holds: subject, status, the ticket's `created_at`, the channel (`via.channel`)
     and the follow-up's source ticket number.
   - Absent fields are omitted, never guessed.
   - Built as `ticket_details(ticket)`, read from Zendesk's own field shapes (`created_at`, `via.channel`,
     `via.source.from.ticket_id` or `via.source.rel == "follow_up"`).
   - Shown after subject and status in each understanding pass, and as `ticket_details` in the summary input.
   - The agent reads them as soon as BridgeBot sends them (item 8). Until then they're absent and omitted.
6. **Attachments (R8).**
   - Attachments are listed with name, type and size (the agent already supports this).
   - The line reads "Attachments (contents not read): …". Content URLs never reach the model.

### Added to BridgeBot (`discord-pro`)
**What is passed is limited to what the summary needs.** The selection is in `ticket_agent_connection.py`
(`attachment_details`, `comment_details`, `ticket_details`), so it can be tested without a server.

7. **`_zendesk_ticket_history`** keeps `attachments` as file names, which the Zendesk page shows, and adds three
   fields:
   - `attachment_details`: name, `content_type` and `size` only. The content URLs carry access tokens, and the
     thumbnails aren't needed, so neither is kept.
   - `via_channel`: the comment's channel (`email`, `web`, `api`, `any_channel`…).
   - `provenance`: only `kind` and `installation` from `metadata.custom.bridgebot`, when present.
   - **Not taken:**
     - `metadata.system`, which holds the IP address, location, coordinates and user agent;
     - `via.source`, which holds email addresses and names;
     - other apps' custom metadata, `html_body` and the comment type.
8. **`build_payload`** adds the ticket's `created_at` and a trimmed `via`.
   - The trimmed `via` holds `channel`, plus `source.rel` and `source.from.ticket_id` for a follow-up. Email
     addresses, names and integration details in `via.source` are dropped.
   - Each comment gets `attachments` with name, type and size (falling back to file names for older items),
     `via.channel`, and `metadata.custom.bridgebot` when BridgeBot's provenance is present.
   - Values of the wrong type, and absent values, are left out.
   - The analysis cache key covers the payload, so the new details start a new analysis.
9. **Provenance on posted notes. Not part of step 3.** By your instruction, no ticket-writing change is made yet.
   Until it is, every BridgeBot note is "authorship not confirmed". The design below is kept for a later step.
   - When BridgeBot posts an internal note (`zendesk_post_note`), the same Zendesk update carries
     `metadata.custom.bridgebot = {kind: "summary" | "suggested_reply", installation: "<pve1|pve2>"}`.
   - The note's text and its `public: false` are unchanged.
   - Which fields Zendesk returns with the comments is checked in step 2 first. If custom audit metadata isn't
     returned with comments, BridgeBot reads it from the ticket's audits instead.

### Not changed
- How comments are fetched (paging, ordering) and the `plain_body` choice.
  - Spec 063's findings show the quoted text isn't in `html_body` either, so `html_body` adds formatting only.
- The no-comments case.
- Which entries the customer-only downstream rules read (address lookups, the destination warning, SecondFi, the
  reply guard). They now ask `customer_side`, which gives the same answer as before for every entry: requester,
  other end-users, and quoted parts of their comments. The description entries stay excluded, as in `1b2e681`.
- Anything from stage 2 on, apart from prompt sentences that only explain the new labels and how to read them
  (D4).

## Acceptance tests (stage 1)
All with made-up data: no customer content, and the address is the CIP-19 test vector.

- **AT1. Complete retrieval** (BridgeBot). More than 100 comments across two Zendesk pages: all returned, in order,
  each with id, author, timestamp, public flag, role and attachment name, type and size. A repeated cursor raises an
  error instead of stopping early.
- **AT2. Order.** Comments given out of order, with two on the same timestamp: sorted, and the tie keeps Zendesk's
  order.
- **AT3. Roles:**
  - requester → Customer;
  - an end-user who isn't the requester → Other end-user;
  - agent and admin → Agent;
  - private note → Agent (internal note);
  - chat transcript (author −1) → its customer lines found;
  - an internal note with BridgeBot provenance metadata → BridgeBot (AI note), whatever its text;
  - an internal note with only the header text "★ BridgeBot AI-generated ticket summary" or "★ BridgeBot AI
    suggested reply to customer" and no metadata → stays an agent internal note, labelled "BridgeBot AI header
    (authorship not confirmed)";
  - a note with metadata but no header → still confirmed;
  - downstream Customer-only rules ignore other end-users and BridgeBot notes.
- **AT4. No false history.** No entry when the description:
  - equals the first comment;
  - differs only by emoji shortcodes or list numbers;
  - is absent.

  With no comments, the description is used as the requester's entry (`cdesc`), as now.
- **AT5. Quoted history.** A follow-up ticket's description holding earlier correspondence below a clear marker:
  - gives one "Quoted history" entry, first, with reference `chistory`;
  - its head carries no comment number;
  - the comments keep Zendesk's numbering.
- **AT6. Short extras count.** A one-line extra with an address, a transaction ID, a date, a correction, or a bare
  date each produce an entry. Without a quote marker, that's the "Ticket description" entry, not history. Times such as 02:15:04 are never taken for emoji shortcodes.
- **AT7. Duplication is labelled.** When the entry is added, text shared with comment #1 appears only inside the
  labelled quoted-history entry and comment #1. There's no third copy, and the shared text isn't presented as a new
  message.
- **AT8a. Quotes inside comments.** A comment with each recognised marker:
  - the current part keeps the comment's reference;
  - the quoted part becomes `c<id>q`, role "Quoted in #n", placed right after it;
  - nothing is lost, which the test checks by joining both parts back into the original body;
  - a comment without a marker is unchanged;
  - **ambiguous cases stay unchanged and attributed to the comment's author:** a single `>` line (e.g. "> 5 ADA"),
    "wrote:" inside a sentence, a "From:" line without "Sent:", a pasted message with no header, and a signature
    block.
- **AT8b. Long history.** A quoted history over 16,000 characters is kept whole and split into chunks like any
  comment, with its reference on every part.
- **AT9. Identifiers verbatim.** Addresses, 64-character hashes, amounts and email addresses in comments, quoted
  history and quoted parts keep their exact characters and get address checks.
- **AT10. Traceable references.** Every entry's reference leads back to a Zendesk comment ID, the description
  (`chistory`, `cdesc`) or a comment's quoted part (`c<id>q`). The readable forms are "[#3, customer, 4 Dec]",
  "[quoted history]", "[quoted in #3]" and "[#5, BridgeBot AI note, 22 Dec]".
- **AT11. Nothing dropped silently.** Attachments are listed with name, type and size, followed by the line saying
  their contents aren't read. Content URLs never appear.
- **AT12. Ticket details.** The header shows subject, status, ticket creation time, channel and follow-up source
  when Zendesk provides them, and omits each one that's absent.
- **AT14. Non-Latin descriptions (R9).** Chinese, Japanese, Russian, Arabic, Thai and Korean:
  - an identical description adds nothing;
  - an extra sentence produces the description entry;
  - one changed character in an unspaced script counts.
- **AT15. Case and punctuation (R10).**
  - These count: an identifier differing only in case (base58, hex), and "1,000"/"1.000", "€"/"$", "0.5"/"05",
    "50%"/"50", "#9692"/"9692", "a.b@…"/"ab@…" and "10:30"/"1030".
  - These don't: plain-word case, bullets, repeated `!`, typographic quotes and dashes, and `&amp;`.
- **AT16. Current and historical description text (R11, R12).**
  - Unmarked extra text is "Ticket description", never "Quoted history".
  - Current information found only in the description is kept with the ticket's creation time.
  - With a marker, extra current text comes first as `cdesc`, followed by `chistory`.
  - With a marker and no extra current text, only `chistory` appears, and comment #1's text appears once.
  - A follow-up ticket's unmarked text stays "Ticket description", and the follow-up source shows in the details.
- **AT17. Lookup eligibility unchanged (deferred).**
  - Other end-users' addresses and addresses quoted in a customer's comment are still looked up.
  - Addresses in an agent's quoted part or in the description entries still aren't.
  - BridgeBot notes are excluded.
- **AT13. Regression on real tickets** (PVE 1, `dry_run`, nothing saved, nothing posted to Zendesk):
  - **9692:** the understanding records the 8 Dec redemption and the open 9 Dec question.
  - **9665:**
    - notes #4, #5, #8, #14 and #15 were posted before provenance metadata existed, so they appear as "BridgeBot AI
      header (authorship not confirmed)";
    - the summary no longer cites them as independent checks or agent statements;
    - there is no quoted-history entry.

## Implementation plan
1. **Ticket agent PR 1 (reuse).**
   - On a branch from `main`, `git am` the `1b2e681` patch.
   - Run its 9 tests and the full suite. The 165 tests from spec 066 must still pass.
2. **Ticket agent PR 2 (gaps).** Implemented on `feature/068-stage1-normalisation`.
   - Items 0–6 of the Design.
   - `tests/test_ticket_normalisation.py` has 52 tests: AT2, AT3, AT7, AT8a, AT9–AT12 and AT14–AT17.
   - The spec 063 tests are updated where the approved behaviour changed: unmarked extras are "Ticket description",
     and the new head wording.
   - `test_review_fixes.py` expects "Other end-user" and checks `customer_side`.
   - Full suite: 226 passed (174 before, plus 52).
   - Structural check on the real tickets (read-only, structure only):
     - **9692:** only `chistory`, 3,612 characters below an Outlook marker, with no duplicate of comment #1; the
       details show the follow-up of #9585.
     - **9665:** the five BridgeBot notes are flagged "header, not confirmed", and the human note #13 isn't.
3. **BridgeBot PR.** Implemented on `feature/068-ticket-payload`.
   - Items 7–8. Item 9 is deferred.
   - `backend/tests/test_ticket_payload_unit.py` has 8 tests:
     - AT1: two pages of 150 comments in order, and a repeated cursor raising a 502;
     - the history fields and what is left out;
     - the payload fields and what is left out;
     - malformed values;
     - older history items;
     - the cache key;
     - an integration test.
   - **The integration test:**
     - A fake Zendesk serves Zendesk-shaped data. The real `_zendesk_ticket_request`, `_zendesk_ticket_history`,
       `_ticket_agent_analysis` and `analyze` send it over HTTP.
     - It checks the bytes sent. The ticket agent's own `AnalyzeRequest` then parses them, exactly as
       `/api/analyze` does, and its `normalize_comments` and `ticket_details` run on the result in the agent's
       Python environment.
     - It checks the details lines, the follow-up source, "Other end-user", "BridgeBot (AI note)" from provenance,
       the header-only flag, attachment type and size, and the description over 4,000 characters arriving whole.
     - It is skipped when no ticket agent checkout is found (`TICKET_AGENT_SRC`, `TICKET_AGENT_PYTHON`).
   - BridgeBot unit suite: 410 passed (402 before, plus 8).
   - Read-only structural check on 9692 and 9665:
     - The ticket details came through (9692: web, follow-up of #9585; 9665: `any_channel`), with every comment's
       channel.
     - No IP address, location, system metadata, email address or content URL went into either payload.
     - Neither ticket has attachments.
4. **PVE 1 check.**
   - Rebuild the ticket agent container and restart the BridgeBot backend.
   - Run AT13 as dry runs on 9692 and 9665.
   - Compare with the saved runs from before.

   Nothing is posted to Zendesk, and no ticket is changed.
5. PVE 2 and production follow under spec 067, once PVE 1 is verified.

## Decisions (approved 31 Dec 2026)
- **D1. Approved, refined by R11.** The whole description is kept and labelled, never cut down to the new words. Only
  the part below a clear quote marker is "Quoted history"; the rest is "Ticket description". Text identical to
  comment #1 isn't repeated.
- **D2. Approved with amendment.**
  - Role names: "BridgeBot (AI note)", "Other end-user" (not "Customer (CC)": a non-requester end-user isn't
    necessarily a CC) and "Quoted in #n".
  - BridgeBot notes are confirmed by provenance metadata. A header text alone is never definitive (Design item 2).
- **D3. Approved.** Split quotes inside comments in stage 1, recognising clear quotation patterns only. Ambiguous
  content is preserved without guessing attribution.
- **D4. Approved.** Prompt changes are limited to explaining the new labels and how to interpret them.

## Findings from step 3
**9692's 4,000-character description isn't truncated anywhere.** Read-only checks on 31 Dec 2026, looking only
at lengths and character shapes:
- **Zendesk:**
  - The API's `ticket.description` is 4,000 characters (4,005 UTF-8 bytes).
  - It ends with three complete Zendesk reference lines (shape `[9AA9AA-9999A]`), the usual end of a quoted
    Zendesk email, not a cut-off word.
  - Of the 500 most recently updated tickets, 2 have longer descriptions: 4,363 and 4,819 characters. Both are web
    follow-ups like 9692, and the 4,363 one ends the same way. Zendesk doesn't cap at 4,000.
  - The first comment is 428 characters (`plain_body`), 398 (`body`) and 1,417 (`html_body`), the same in the
    ticket's first audit. The quoted history is only in the description, as spec 063 found.
- **BridgeBot:** nothing shortens the description. `build_payload` passes it as it is. The only 4,000 limit
  nearby (`server.py:7020`) cuts the latest requester update for the built-in path's knowledge search query.
  The step 3 integration test sends a description of over 4,000 characters through every function.
- **Ticket agent:**
  - `Ticket.description` has no length limit.
  - Stage 1 keeps the history whole, splitting it into chunks only (AT8b).
  - The integration test checks the agent receives the full length and that the history ends with its last line.

**Limits of the description comparison** (recorded, not changed). Each limit matters only when it is the *only*
difference between the description and comment #1. Any other difference keeps the whole text.
- **Letters-only identifiers differing only in case** ("AbCdEfGh" / "abcdefgh") are ignored, because plain words
  ignore case.
  - Identifiers with a digit or inner punctuation ("XKQZ-ABCD", base58 and hex addresses) keep their case.
  - A possible small refinement: ignore case only in all-lower, all-upper or capitalised words, so mixed-case
    tokens count. The cost would be occasional extra description entries ("iPhone" / "iphone").
- **Punctuation standing apart from a word or number** is ignored: "?" against ".", a sign written before a number
  ("-5", "+5"), "<" and ">", "=" and "≠", "~", a slash with spaces round it, and "...".
  - Currency signs, `%` and `#` count. So does punctuation inside a token ("1,000", "0.5", "10:30", "don't",
    email addresses).
- **Quote markers** are recognised in English, French, German and Spanish only. Chinese ("写道："), Russian
  ("написал(а):"), Japanese and Dutch ("schreef") forms aren't.
  - Nothing is lost: the text stays as "Ticket description", treated as current information, and isn't marked
    as history.
- **The description is compared with comment #1 only**, not the whole thread. Text it shares with later comments
  can therefore appear twice, though labelled.

## Out of scope
- Fetching the earlier ticket of a follow-up through the Zendesk API. Only its number is carried.
- Splitting quoted history into separate messages by author.
- Reading attachment contents.
- Changing which addresses are looked up on chain, the destination warning, SecondFi or the reply guard.
- Stages 2 and later, and suggested replies, knowledge retrieval and MARS.
