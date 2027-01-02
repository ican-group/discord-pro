# Spec 069: standard ticket summary, stage 2: structured ticket understanding

Status: approved 31 Dec 2026, with amendments (see Decisions). Implementation on the ticket agent's
`feature/069-ticket-account`; offline acceptance and compatibility tests to be reported before merge or deployment.

**Scope.** Stage 2 of the standard, domain-independent Zendesk ticket summary: the structured account of the ticket
(the "ticket account", `understanding`) that the ticket agent builds from stage 1's normalised thread, and from which
the summary, the suggested solution and the knowledge search are written. It extends the existing account; it
doesn't redesign the agent.

**Out of scope** (later stages): summary length and assembly (Spec 068 S1–S10), validation and investigation rules
(including the destination-address warning and historical address lookups, RR3), knowledge retrieval and
`kb_search_query`, suggested replies, MARS, BridgeBot and production. Stage 1 normalisation is unchanged.

**Depends on.** Spec 068 (stage 1, closed on PVE 1): the entry roles ("Customer", "Other end-user", "Agent",
"BridgeBot (AI note)", the BridgeBot header flag), the origins (`cdesc` ticket description, `chistory` quoted history,
`c<id>q` quoted in #n), timestamps and the ticket details lines.

## Current implementation (agent `6aeaa63`)
- `agent.build_understanding` reads the normalised thread in one call up to 16,000 characters (`chunk_chars`), else
  in chronological chunks. Each chunk's call receives the account carried forward and must return the whole updated
  account. Structured output is enforced by `prompts.UNDERSTANDING_SCHEMA`; workspace instructions are not sent.
- Fields and consumers:

| Field | Content | Read by |
|---|---|---|
| `customer_requests[]` | text, refs, status resolved/open/superseded | summary |
| `resolved_issues[]` | text, refs | summary, draft |
| `current_issue` | text, refs, `has_open_issue` | summary, draft, KB query fallback, Tech Notes, gating |
| `unverified[]` | text, refs | draft only (left out of the summary input, `agent.py:81`) |
| `key_facts[]` | fact, refs, kind (9 kinds) | summary, draft |
| `provided_by_customer[]` | item, refs, verified | summary, draft, re-request guard (`guard.py`) |
| `corrections[]` | text, earlier_ref, later_ref | summary, draft |
| `conflicts[]` | text, refs | summary, draft |
| `kb_search_query` | keywords | knowledge search |
| `needs_destination_address` | boolean | destination-address warning (`highlights.py`) |

  The agent's Operator page (`frontend/src/components/Understanding.js`) displays the account; saved runs store it.
  BridgeBot does not read it.

## Baseline (read-only dry runs, 31 Dec 2026)
Eight dry runs on PVE 1 through BridgeBot's own path (`dry_run: true`): 4 of 9692 and 4 of 9665, Haiku, the
workspace key. Only GET requests to Zendesk; saved runs stayed at 1; the run data was deleted after analysis.

| Check | 9692 (1 pass) | 9665 (2 chunks, 14,950 + 10,587 chars) |
|---|---|---|
| Gendered pronouns in the **account** | 0 of 4 | 0 of 4 |
| Gendered pronouns in the **summary** | **3 of 4** ("he", "his") | 0 of 4 |
| BridgeBot-note figures attributed to "the agent", account | — | 0 of 4 |
| Same, summary | — | 0 of 4 (Stage 1 run: 1 of 1) |
| Identifiers in the account not found verbatim in the thread | 0 | 0 |
| Identifiers lost between chunk 1 and the final account | — | 0 of 3 |
| Summary cut by the 3,000 cap | 0 of 4 | 4 of 4 (2,992–2,997) |

**Where the errors originate.**
- **Gender (RR2): summary generation.** The account always says "the customer"; three of four summaries add "he"
  or "his". One summary also named the customer by full name, taken from the quoted email's signature, which the
  account never does.
- **Attribution (RR1): not reproduced** in 4 accounts or 4 summaries. The Stage 1 run's account was deleted, so the
  origin of "The agent gave 11,145.786283 NIGHT" can't be proven. The likely origin is the summary: the account
  records attribution only in free text, inconsistently ("BridgeBot-authored notes", "BridgeBot-header note", "an
  on-chain check (not an agent)", "per the BridgeBot note"), so the summary must re-derive who said what from refs.

**Other account weaknesses observed.**
- **B1. Reported shown as established.** Figures from BridgeBot notes are described as "the on-chain check" or "the
  BridgeBot on-chain check", and one summary heads them "On-chain check (29 Dec)". They are an AI note's report of a
  check, not a check made by this system (decision 5).
- **B2. Pseudo-references in text.** 9665's account writes "Agent's c11 reply", "(c12)", "c13"–"c15": comment
  positions, not refs, so they aren't validated or made readable. One summary repeated "the c11 reply".
- **B3. Open issues are unstable.** 9665's `customer_requests` were [resolved, resolved], [open, open] and [resolved]
  in three runs, while `has_open_issue` was always true and `current_issue` packed four separate open points
  (portal display, second address, unconfirmed follow-up, unanswered internal query) into one text.
- **B4. Quoted-history facts carry no marker.** 9692's account cites `chistory` but nothing says the address and
  the 8 and 9 Dec events are historical except prose ("Earlier request (#9585)").
- **B5. Duplication.** The same claim appears in `key_facts`, `unverified` and `conflicts` (9665: the 11,145 total
  in all three).

## Requirements
**Content.** The account captures, each item with valid refs:
- **U1.** The original problem as first reported, separately from the current problem when they differ.
- **U2.** The customer's objective: what they ultimately want, as distinct from each request made along the way.
- **U3.** The current situation: every open issue, including several unrelated ones at once.
- **U4.** Relevant history: earlier correspondence and prior tickets, marked historical.
- **U5.** Actions taken (by whom) and their outcomes.
- **U6.** All resolved issues.
- **U7.** Information supplied, by whom.
- **U8.** Corrections, conflicts and unverified claims, each labelled.
- **U9.** Genuinely missing information: what is needed and not in the ticket, never something already supplied.

**Attributes (decision 3).** Each item carries four distinct attributes:
- **A1. Source** (`said_by`): who stated it: `customer`, `other_end_user`, `agent`, `bridgebot_note` (a BridgeBot AI
  note by provenance or header), `system` (this agent's own checks), `quoted` (earlier correspondence; the quoted
  speaker given when the quote shows it), `unknown`.
- **A2. Origin**: where it is written: `comment`, `internal_note`, `ticket_description`, `quoted_history`,
  `quoted_in_comment`, `system_check`.
- **A3. Temporal context**: `current` (this ticket's thread) or `historical` (earlier correspondence or a prior
  ticket), and the date of the referenced entry. Derived in code.
- **A3b. Current relevance** (`relevance`, amendment 2), separate from A3: `current` (bears on an open issue now) or
  `background`. Historical origin does not imply background: an address supplied in earlier correspondence can be
  `historical` and `current` relevance at once. Given by the model.
- **A4. Verification** (decision 5): `stated` (claimed, no check reported), `reported_checked` (a human agent
  reports checking it), `established` (independently established by this system's deterministic checks in this
  run: address checks, live on-chain lookups), `ai_note_only` (appears only in BridgeBot AI notes), `disputed`
  (conflicting statements), `unsupported` (no valid reference remains).
  - An AI-generated note never raises verification above `ai_note_only`.
  - `established` only where the system check exists for that item.

**Derived from metadata (decision 4).** Origin, temporal context, dates and the participant roles are computed in
code from the refs and stage 1's entry metadata, not asked of the model. The model gives `said_by` only where the
metadata can't decide it (inside quoted history, which mixes customer and agent text). Code checks the model's
`said_by` against the refs' roles and records any mismatch.

**Resolution evidence (amendments 4 and 5).** An issue is resolved only when ticket evidence supports it: the
customer confirms it, or a human agent reports the action as completed with its result. A proposed solution, an
agent's expectation ("this should arrive"), a BridgeBot AI note or a header-only note doesn't establish resolution.
- Each resolved issue gives `resolution_basis` (`customer_confirmed` or `agent_reported_done`) and
  `resolution_refs`.
- Code checks the basis against the refs' roles: `customer_confirmed` needs a customer-side entry;
  `agent_reported_done` needs a human agent's entry (not a BridgeBot note, not a header-only note).
- An issue that fails the check is kept as an open issue with `resolution: "unconfirmed"` and the reason recorded.
  Where resolution can't be established either way, the uncertainty is kept (`unclear`), never resolved by guess.
- A customer request marked `resolved` needs a supported resolved issue sharing a ref; otherwise it becomes
  `unclear`.

**Participants (decision 10, amendment 7).** A `participants` list built in code from the entries: role, number
of distinct authors, entry count, refs. No names, genders or relationships. The account and the summary refer to
participants by role ("the customer", "an agent", "another end-user") and never infer gender. Gender, identity and relationships are never inferred: no gendered pronoun unless the ticket itself
uses that pronoun for that person, no names beyond what an item needs to quote, and no assumed link between
participants (an "Other end-user" is not assumed to be the customer).

**Validation (decision 7).** Deterministic, recorded in `account_checks`, never silent:
- **V1. References.** Every ref must name an entry of this ticket. Invalid refs are removed from the item's refs and
  listed with the item. An item left with no valid ref is kept, marked `unsupported`, and not presented as fact.
- **V2. In-text pseudo-references** such as "c11" or "#11" that aren't refs are detected and recorded.
- **V3. Identifiers.** Technical identifiers in the account (hashes, addresses, order and reference numbers, codes
  with digits and letters, as stage 1's tokeniser finds them) must appear verbatim in the thread text or a system
  check line. A mismatch is recorded with the nearest thread token. The item is marked `unsupported` for that
  identifier and the original value from the thread is kept alongside it.
- **V4. Consistency.** `has_open_issue` must agree with the open issues. When they disagree, the open side wins
  (an open issue is never dropped) and the disagreement is recorded.
- **V5. Issue links.** Items link to issues by id (`issues`); unknown ids are removed and recorded.
- **V6. Attribution.** The model's `said_by` is checked against the roles of the refs (V-checks derive the roles
  from metadata). A mismatch is recorded and the derived role used. `verification` is capped: refs only in BridgeBot
  notes give at most `ai_note_only`; `reported_checked` needs a human agent's ref; `established` needs a system
  check on that item's identifier in a referenced entry.

**Chunked reading (decision 8, amendment 1).** After each chunk, code compares the new account with the one
carried in, item by item. A carried item counts as:
- **kept** when an item in the same list (or its successor list: open issue → resolved issue, unverified → key
  fact) shares a ref with it and all its identifiers are still in the account;
- **legitimately changed** when a later correction names one of its refs as `earlier_ref`, a request or issue citing
  its refs is now `superseded` or resolved with supported evidence, or a conflict cites it;
- **lost** otherwise: it is restored by code (`restored: true`).

All three outcomes for dropped or rewritten items are recorded in `account_checks.chunks`, so accidental loss is
told apart from legitimate corrections and superseded facts.

**Unverified claims (decision 6).** Relevant unverified claims stay in the account and go into the summary input,
labelled by their verification. The summary prompt only explains the attributes (as Spec 068 D4); it isn't otherwise
changed in this stage.

**Domain fields (decision 9).** `needs_destination_address` stays, marked as a custom domain extension
(`extensions.needs_destination_address`, with the top-level field kept as an alias for compatibility).
`kb_search_query` is unchanged until the knowledge retrieval stage.

## Design
**Schema.** Extended, compatible: every existing field keeps its name and meaning, so the draft, guard, highlights,
Operator page and saved runs keep working.

| Field | Change |
|---|---|
| issue ids | **new**: `original_issue`, `open_issues` and `resolved_issues` items carry `id` (`i1`, `i2`…); other items carry `issues` |
| `original_issue` | **new**: text, refs, attributes (U1) |
| `customer_objective` | **new**: text, refs, attributes (U2) |
| `open_issues[]` | **new**: text, refs, attributes (U3); `current_issue` stays, the latest open issue, and `has_open_issue` is derived from `open_issues` |
| `missing_information[]` | **new**: what is needed, why, refs (U9) |
| `participants[]` | **new**, built in code |
| `account_checks` | **new**, built in code: invalid refs, pseudo-refs, identifier mismatches, attribution mismatches, restored items, consistency |
| `customer_requests`, `resolved_issues`, `key_facts`, `provided_by_customer`, `conflicts`, `unverified` | items gain `said_by`, `verification`, `relevance`, `issues` (model, checked), `sources`, `origin`, `temporal`, `dates` (code) |
| `resolved_issues` | also `resolution_basis`, `resolution_refs` |
| `customer_requests.status` | gains `unclear` |
| `key_facts.kind` | gains `outcome` (U5) |
| `provided_by_customer.verified` | kept, derived: true only for `reported_checked` or `established` |
| `corrections` | unchanged, plus the attributes of the later ref |
| `kb_search_query` | unchanged |
| `needs_destination_address` | unchanged; also under `extensions` |

**No duplication without loss (B5, amendment 3).** A claim appears once, in the list for what it is (fact, request,
issue, supplied item), carrying its verification, so `unverified` holds only claims that fit no other list.
`conflicts` relates items and cites their refs rather than restating them. Items link to issues by id, so
relationships survive deduplication. Code merges items in the same list whose text is identical once whitespace
and case are normalised, uniting their refs and issue links; it never merges differing text.

**Prompt changes.** `UNDERSTANDING_SYSTEM`: the new fields, the attribute definitions, refer by role, no gender or
identity inference, refs only in the refs array (no "c11" in text), the one-place rule, the resolution evidence
rule. `CHUNK_NOTE`: keep every open item, identifier, correction and conflict unless a later ref resolves it.
`SUMMARY_SYSTEM`: one sentence that explains the attributes (`ai_note_only` and `stated` items are reports, not
checked facts) and, per Q1, that people are referred to by role and gender is never inferred.

**Unchanged consumers.** The suggested-solution draft receives the account in its existing shape (the new
attributes stripped), so its behaviour doesn't change beyond the account's content. `kb_search_query`,
`needs_destination_address`, the guard and the destination warning read the same fields as before.

**Code.** `thread.py` supplies the per-ref metadata (role, origin, date, BridgeBot flags) it already has;
a new `account.py` derives attributes and participants and runs V1–V4 and the chunk check; `agent.py` calls it after
each pass and passes `unverified` to the summary input. No new parsing infrastructure: identifiers reuse stage 1's
tokeniser.

## Acceptance tests
Offline tests with fixtures and a scripted model (`tests/test_ticket_account.py`); AT-B are dry runs on PVE 1.

| # | Covers | Test |
|---|---|---|
| AT1 | Human vs AI note attribution | A figure only in a BridgeBot-provenance note, one only in a header-only note and one in a human agent's note: the first two get `said_by: bridgebot_note`, `ai_note_only`; the third `agent`. A model output saying `agent` for the first is recorded as an attribution mismatch. |
| AT2 | Current vs historical | A follow-up with quoted history (9692 shape): items citing only `chistory` are `historical`, `quoted_history`; items citing #1 are `current`; a description item is `current`, `ticket_description`. |
| AT3 | Multiple unrelated open issues | Two unrelated open problems: both in `open_issues`; `current_issue` is the latest; `has_open_issue` true. |
| AT4 | Original vs current problem | A ticket whose ask changes: `original_issue` keeps the first problem, `current_issue` the latest, the first request `superseded`. |
| AT5 | Customer objective | The objective differs from the immediate request (wants funds in a new wallet; asks how to export a key): both recorded separately. |
| AT6 | No gender assumptions | A ticket that never states gender: no gendered pronoun in the account; participants have roles only. A ticket where the customer states a pronoun keeps it. |
| AT7 | Invalid source references | A scripted output citing a ref not in the ticket and a "c11" in text: the ref is removed and listed; the pseudo-ref recorded; an item left without refs is `unsupported` and kept. |
| AT8 | Altered identifiers | A scripted output with one character changed in a transaction hash and an address: recorded with the thread's value; the item marked; nothing dropped. |
| AT9 | Reported vs independently verified | An agent saying "I checked the address" → `reported_checked`; the code's address check → `established`; a BridgeBot note's on-chain figures → `ai_note_only`. |
| AT10 | Long conversations | A thread over three chunks where a scripted later pass omits an identifier, an open issue and a correction: all restored and recorded as lost; an item corrected by a later `earlier_ref`, a superseded request and an issue resolved with supported evidence are not restored and are recorded as legitimate changes. |
| AT11 | Non-Latin text | Thai, Chinese and Russian comments with identifiers: identifiers validated verbatim; attributes derived; no false mismatches. |
| AT12 | Compatibility | Existing consumers (`guard.supplied_identifiers`, `highlights.destination_address`, `kb_query`, draft input, Operator page fields) work with the extended account; the full existing suite passes. |
| AT13 | Unverified in the summary input | `unverified` items reach `summary_input` with their verification labels. |
| AT14 | Resolution evidence | A resolution resting on a proposed solution, on a BridgeBot note and on a customer's confirmation: only the last stays resolved; the others become open with `resolution: "unconfirmed"`; a request resting on them becomes `unclear`. |
| AT15 | Historical origin vs current relevance | An address only in quoted history that the current request concerns: `historical` and relevance `current`. |
| AT16 | Deduplication | Two identical facts with different refs merge into one with both refs and both issue links; similar but different texts don't merge. |
| AT17 | Deterministic processing | The same model output processed twice gives an identical account. |
| AT-B3 | Repeated-run consistency | 3 dry runs per ticket: each issue's open/resolved classification and `has_open_issue` agree across runs. Differences are reported per issue. |
| AT-B1 | 9665 | 3 dry runs: every BridgeBot-note figure `ai_note_only`; no figure attributed to an agent in the account; the open points listed separately in `open_issues`; no pseudo-refs; `account_checks` clean or explained. |
| AT-B2 | 9692 | 3 dry runs: quoted-history items `historical`; the current request `current`; no gendered pronoun in the account; participants by role. |

RR1 and RR2 (Spec 068) are checked at account level here (AT1, AT6, AT-B1, AT-B2). Their summary-level regression
tests stay with summary generation, where the baseline shows RR2 originates; AT-B2 also checks the summary for
gendered pronouns, as the Q1 sentence is in this stage.

## Implementation plan
1. **Agent PR (one branch, `feature/069-ticket-account`).**
   - Schema and prompt changes as above.
   - `account.py`: attribute derivation, participants, V1–V4, chunk preservation, `account_checks`.
   - `agent.py`: call it per pass; `unverified` into the summary input; one explanatory sentence in the summary
     prompt.
   - Operator page: show the new fields and `account_checks` (display only).
   - Tests AT1–AT17; full suite.
2. **PVE 1** (after approval). Rebuild the ticket agent only (rollback: tag the current image
   `ticket-agent:pre-069`). Run AT-B1–AT-B3 as dry runs. Nothing posted, no ticket changed, no BridgeBot change.
3. **Report** for approval before closing stage 2.

## Decisions (approved 31 Dec 2026)
1. Extend the existing schema, preserving compatibility with current consumers.
2. Support multiple simultaneous open issues; keep `current_issue` for compatibility.
3. Source attribution, information origin, temporal context and verification status are distinct attributes.
4. Participant roles and source attribution come from normalised ticket metadata wherever possible, not model
   inference alone.
5. Reported verification is distinct from independently established verification. An AI-generated note is not
   independently verified evidence.
6. Relevant unverified claims are included in the account and the summary input, clearly labelled.
7. References and technical identifiers are validated deterministically; invalid references and altered identifiers
   are recorded explicitly. Unsupported information is neither presented as reliable fact nor silently discarded.
8. Important facts, unresolved issues, identifiers, corrections and evidence references are preserved through
   chunked processing.
9. Domain-specific fields stay for compatibility; `needs_destination_address` is marked a custom domain extension;
   `kb_search_query` is unchanged until the knowledge retrieval stage.
10. Gender, identity and participant relationships unsupported by the ticket are never inferred.

**Amendments (approved with the spec, 31 Dec 2026).**
1. Preserve information across chunks, distinguishing accidental loss from legitimate corrections and superseded
   facts.
2. Historical origin is distinct from current relevance; earlier correspondence can still bear on the current issue.
3. Deduplicate claims without losing evidence, references or relationships between issues.
4. An issue is resolved only when ticket evidence supports it. A proposed solution or AI-generated note does not
   establish resolution.
5. Preserve uncertainty where resolution can't be established.
6. Test the consistency of issue classification across repeated runs.
7. Refer to participants by role and never infer gender. (Q1 approved: stated in the summary prompt too.)

## Notes
- **Q1 (approved).** The baseline puts RR2 in the summary (3 of 4 runs), so the summary prompt's explanatory
  sentence also says to refer to people by role and never infer gender. RR2's summary-level regression test still
  belongs to summary generation.
- **Q2. Model for the account.** It uses the workspace's model (Haiku here). No change proposed; noted because
  attribution quality depends on it.
