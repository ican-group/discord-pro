# Spec 068: standard ticket summary, stage 1: ticket retrieval and normalisation

Status: **stage 1 closed on PVE 1, 31 Dec 2026.** Approved with amendments (see Decisions); the description
comparison limitations stay open as follow-up items (see Outstanding follow-ups).
- **Step 1:** done. `1b2e681` merged unchanged as ticket agent PR #31.
- **Step 2:** done. Ticket agent PR #32 (`feature/068-stage1-normalisation`, merged as `6aeaa63`), including
  R9–R13.
- **Step 3:** done. BridgeBot PR #107 (`feature/068-ticket-payload`, merged as `48789c9`). It covers retrieval and
  payload completeness only.
- **Step 4:** done. PVE 1 integrated test run on 31 Dec 2026 (results below); stage 1 approved for closure.
- **Step 5:** PVE 2 and production wait, under spec 067. Nothing beyond PVE 1 is deployed.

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

## PVE 1 integrated test (step 4)
### Versions before the update (recorded 31 Dec 2026, 16:2x GMT)
| Component | Running | How it was established |
|---|---|---|
| Ticket agent container `bridgebot-ticket-agent` | image `ticket-agent:local` `sha256:9d8d7480df99…`, built 31 Dec 00:10, from agent commit `bd5c8b6` | `thread.py`, `prompts.py`, `highlights.py`, `api.py` in the image match `bd5c8b6` |
| BridgeBot backend (`bridgebot-backend.service`) | commit `9fbbc9f`, running since 31 Dec 13:31 GMT | the main reflog at the start time |
| BridgeBot frontend, MARS, KB API, Mongo, ParadeDB | unchanged by this update | — |

The update brings the agent to `6aeaa63` (PRs #31 and #32) and BridgeBot to `48789c9` (PR #107). The frontend
doesn't change: the Zendesk page reads only the attachment names, as before.

### Rollback
The two halves are compatible in either combination: the agent keeps unknown fields, and older BridgeBot sends
none. So either half can be rolled back alone.

1. **Ticket agent.** The old image is kept as `ticket-agent:pre-068`.
   ```
   docker tag ticket-agent:pre-068 ticket-agent:local
   docker compose -p bridgebot-dev -f docker-compose.yml -f <loopback override> up -d --no-deps --no-build ticket-agent
   ```
2. **BridgeBot backend.**
   ```
   git -C ~/projects/discord-pro checkout 9fbbc9f -- backend/server.py backend/ticket_agent_connection.py
   systemctl --user restart bridgebot-backend
   ```
   Afterwards, restore the files with `git checkout main -- …` once the fix is merged.
3. **Cached analyses.** BridgeBot's analysis cache is held in memory, so the restart clears it. Runs saved by the
   new agent stay in `ticket_agent.ticket_agent_runs` and do no harm.

### Update (31 Dec 2026, 16:13 GMT)
- **Ticket agent:** rebuilt alone (`up -d --build --no-deps ticket-agent`). It is healthy, and `thread.py`,
  `prompts.py` and `highlights.py` in the image match `6aeaa63`.
- **BridgeBot backend:** restarted on `48789c9`. `/api/` answers 200 locally and at pve1.bridgebot.tech, with no
  errors in the log.
- **Untouched:** MARS, the KB API, both databases, the frontend and PVE 2.
- **Merged code equals the tested code:** there is no diff between `a84b66c` and `6aeaa63` (agent), or between
  `9556bf7` and `48789c9` (BridgeBot `backend/`).

### Results
- **Automated acceptance tests** (AT1–AT12, AT14–AT17):
  - BridgeBot unit suite on `main`: 410 passed, none skipped. That includes the integration test against the
    merged agent code.
  - Ticket agent suite: 226 passed on the identical tree.
- **AT13, dry runs** (`dry_run: true`):
  - They follow BridgeBot's own path (`build_payload` with the workspace's settings, the workspace's agent key,
    the workspace Anthropic key `…hgAA`; the server key is still empty).
  - Saved runs were 1 before and 1 after.
  - Only GET requests were made to Zendesk. No notes were posted and no ticket changed.
  - The first attempt was refused (401) because the test script had no agent key. `_ticket_agent_key` returns
    nothing when BridgeBot's ParadeDB pool isn't open, which is the case outside the server. The live server
    isn't affected.
- **9692: passes.**
  - The thread is `chistory` (3,612 characters), then #1 Customer and #2 Agent, with no duplicate of comment #1.
  - The model received "Ticket created", "Ticket channel: web" and "Follow-up of ticket #9585".
  - The understanding records the 8 Dec redemption and the NIGHT not being visible, and the open 9 Dec question
    ("the customer's answer is not in the thread"), both cited to the quoted history. The current request (moving
    off Yoroi) is cited to #1.
  - The summary presents the 8 and 9 Dec messages as earlier correspondence ("[quoted history]").
  - Haiku: 3 calls, 28k tokens in and 7k out.
- **9665: improved, one miss.**
  - There's no quoted-history entry. Notes #4, #5, #8, #14 and #15 are flagged "BridgeBot AI header (authorship
    not confirmed)", and the human note #13 isn't.
  - **Before** (saved run `0fe1e797`): the notes were cited as plain "internal note", and #14 was presented as "a
    later on-chain check".
  - **After:** every citation of them carries the unconfirmed-header label. #14 is "a BridgeBot-headed summary",
    and #4 is "an AI-suggested internal note, not confirmed".
  - **Miss:** one sentence still reads "The agent gave 11,145.786283 NIGHT [#8, internal note, BridgeBot AI header
    (not confirmed)]". The label is right, but the summary attributes the figure to the agent.
  - Haiku: 4 calls, 58k tokens in and 19k out.

### Findings for later stages (not stage 1)
These are carried forward as regression requirements (RR1–RR4, below). They are kept here as found.
1. **The 3,000-character cap cut 9665's summary in its last citation** ("…BridgeBot AI header (not…"). The longer
   readable label (about 45 characters per citation) uses up the space. Either shorten the label (for example
   "BridgeBot AI note?") or apply the cap before the references are made readable. This belongs to assembly
   (stage 3+).
2. **Attributing BridgeBot notes in the summary.** The stage 1 label reached the model, but one sentence still
   says "the agent". This belongs to the summary prompt (stage 2). Notes posted with provenance (Design item 9,
   deferred) would get the clearer "BridgeBot (AI note)" role.
3. **9692's destination banner** says the customer gave no address, while the summary lists the address from the
   quoted history. That's expected while historical lookup eligibility is deferred to the validation stage.
4. **The 9692 summary uses "his"** for the customer: a gendered pronoun the ticket doesn't state. This belongs to
   the summary prompt.

## Outstanding follow-ups (stage 1)
Stage 1 closes with these known limits of the description comparison open. Each is documented in "Findings from
step 3" and loses nothing (the text is kept as "Ticket description", labelled), but each can show content twice:
- **F1.** Letters-only identifiers differing only in case are treated as equal. Candidate fix: ignore case only in
  all-lower, all-upper or capitalised words.
- **F2.** Standalone punctuation differences ("?"/".", a sign before a number, "<", ">", "=", "≠", "~", a spaced
  slash, "...") are treated as equal.
- **F3.** Quote markers are recognised in English, French, German and Spanish only, not Chinese, Russian, Japanese
  or Dutch.
- **F4.** The description is compared with comment #1 only, not the whole thread.

Also deferred from stage 1: provenance markers on notes BridgeBot posts (Design item 9).

## Regression requirements carried forward
Each later stage must add a regression test for its item, using 9665 and 9692 (or equivalent fixtures), and must
not close until it passes.
- **RR1. Attribution** (stage 2, Structured Ticket Understanding, and summary generation). A figure or statement
  from a BridgeBot-headed or BridgeBot-provenance note is never attributed to "the agent" or a person. 9665: "The
  agent gave 11,145.786283 NIGHT [#8 …]" must not recur.
- **RR2. No unsupported gender** (stage 2 and summary generation). The customer and other participants are not
  given gendered pronouns the ticket doesn't state. 9692: "his" must not recur.
- **RR3. Historical address warning** (validation and investigation). The destination-address warning and the
  summary must agree about addresses found in quoted history. 9692: the warning says no address was given while
  the summary lists one.
- **RR4. Citation truncation** (summary generation and assembly). No evidence reference is ever cut. 9665: the
  summary ended "…BridgeBot AI header (not…".

## Summary length investigation (31 Dec 2026)
Read-only review of both repos and their history. **Neither limit is a technical requirement.** Both are design
decisions in the ticket agent, made on 11 Dec 2026.

**Origin.**
- **3,000-character assembly cap** (`SUMMARY_MAX_CHARS`, `highlights.py`). Agent commit `fdfb6f8` capped the
  summary at 1,500 characters; no reason for the figure is recorded. `ab2ed48`, 80 minutes later, raised it to 3,000
  and moved GridScan's checks, the spam banner and the address warning outside the cap, because the on-chain
  section was squeezing the summary (ticket 9576's model was told to stay under 205 characters).
- **2,300-character instruction.** Not a setting: `prompts.summary_length()` computes `int(3000 × 0.8) − 100`. The
  headroom exists because comment refs are expanded into longer readable labels after the model writes.

**Real limits downstream** (all far above 3,000):
| Where | Limit |
|---|---|
| Zendesk internal note | 65,535 bytes of HTML (`server.py`, `zendesk_post_note`), Zendesk's 64 KB comment limit |
| BridgeBot suggested reply | `summary` ≤ 20,000 characters (`ZendeskReplyRequest`) |
| BridgeBot KB entry | `summary` ≤ 20,000 characters (`ZendeskKbEntry`) |
| Ticket agent model output | `max_tokens` 16,000 (tens of thousands of characters) |
| Storage | JSONB runs in ParadeDB, BridgeBot's in-memory cache, chunked KB content: no practical limit |
| Frontend | scrolling 10-row textarea, no `maxLength` |

**Every place the summary is shortened or loses content.**
1. The length instruction tells the model to stay under 2,300, cite "only the most important" refs and "drop
   background", with no record of what was dropped.
2. `cap_summary`/`shorten` cut the written summary at a word break at 3,000 characters, ending in "…". Refs are
   expanded first, so the cut can land in a citation (RR4).
3. Tech Notes get only the room the summary leaves; with fewer than 60 characters left the section is dropped
   with no indication.
4. Workspace summary instructions take precedence on "length, structure, or what to include"
   (`settings_prompt`). The Cardano workspace's summary instructions are customer-reply instructions ("one sentence
   per section by default").
5. Threads over 60,000 characters (`SUMMARY_THREAD_MAX_CHARS`): the summary model reads the ticket account only.
   An input limit, not an output one.
6. Spam tickets: a deliberate one-line description of up to 300 characters.
7. Code-added sections abbreviate identifiers: the latest NIGHT receipt's transaction as 8…4 characters
   (`onchain._short_tx`), and failed destination addresses as 12…8, at most 3 (`highlights.destination_address`).
8. BridgeBot's built-in path (agent off) drops the middle of threads over 48,000 characters and flags the result
   `partial`; its prompt asks for a "concise summary".

BridgeBot does not shorten the agent's summary on its way to the UI, Zendesk or the KB.

**Effects of removing the limits.** Tech Notes would be unbounded (they're appended as full text); a summary over
20,000 characters would be refused, not cut, by the reply and KB endpoints; more output tokens on long tickets;
`tests/test_highlights.py` checks the cap and would change. Nothing else depends on 3,000.

## Decisions for the standard ticket summary (approved 31 Dec 2026)
Recorded now; implemented in the summary generation stage, not stage 1.
- **S1.** Summary length is proportional to the ticket's complexity.
- **S2.** Completeness and accuracy take precedence over brevity.
- **S3.** The 2,300-character prompt instruction and the 3,000-character assembly cap are removed in the summary
  generation stage.
- **S4.** They are not replaced by another arbitrary character cap.
- **S5.** Genuine model and platform safeguards stay (output tokens, Zendesk's 64 KB note, the 20,000-character
  reply and KB inputs), and reaching one is handled explicitly and shown, never by silent truncation.
- **S6.** Evidence references and relevant technical identifiers are never truncated, including those added in
  code (item 7 above).
- **S7.** Supporting Tech Notes and documentation don't compete with the ticket summary for space.
- **S8.** The summary includes the relevant findings and supporting references, not full documentation appended
  automatically.
- **S9.** Workspace custom instructions cannot override the mandatory accuracy, attribution or completeness
  requirements.
- **S10.** Customer reply instructions stay separate from ticket summary instructions.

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
