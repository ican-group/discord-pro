# Spec 056: ZD agent analyses refresh when the Knowledge Base changes, and can be regenerated

## Problem
The ZD agent's analysis of a ticket (summary, suggested solution, on-chain check) is cached for
30 minutes (`ticket_agent_connection.CACHE_TTL_SECONDS`) and shared by the summary, the internal
note and the suggested customer reply. The cache key covers the ticket thread, bot settings,
linked entries and key (`cache_key`), but not the Knowledge Base. So a Knowledge Base fix doesn't
reach a ticket for up to 30 minutes, and every "Suggest reply" in that time is rebuilt from the old
analysis.

Seen on ticket 9665 (22 December 2026): the 21:41 UTC analysis marked the solution "needs agent
review" (no FAQ or Tech Note covered a redeemable thaw). A Tech Note added at 21:51 fixed that, but
the replies generated at 21:58 still used the 21:41 analysis and asked for error text and a PDF
receipt. The cache is also in memory, so only a backend restart cleared it.

## Rule
1. **A Knowledge Base change makes every cached analysis in that workspace stale.** The next
   summary or reply for any ticket runs a fresh analysis.
2. **Staff can regenerate.** A "Regenerate" action on a ticket runs a fresh analysis now, whatever
   the cache holds, and the summary and the next suggested reply use it.
3. **Staff can see how old an analysis is.** The summary shows when its analysis was made.

The 30-minute cache stays for everything else: opening the same ticket again, or the summary and
the reply sharing one run, must not cost a second analysis.

## Server
### Knowledge Base revision
- New Postgres table `kb_revisions (instance_id TEXT PRIMARY KEY, revision BIGINT NOT NULL,
  changed_at TEXT NOT NULL)`, created at startup like `knowledge_sources_index`.
- `_kb_bump_revision(instance_id)`: upsert, `revision = revision + 1`, `changed_at = now`.
- Called after every successful write in the three helpers all Knowledge Base changes go through:
  `upsert_knowledge_source_to_paradedb` (add, scrape, upload, import, Zendesk save-to-KB),
  `_pg_update_source` (edit, toggle, priority, opening lines and renames) and `_pg_delete_source`.
  A failure to bump is logged, never raised: the write itself has succeeded.
- `_kb_revision(instance_id)` reads it (0 when there is no row). Because it lives in the database,
  changes made by maintenance scripts through these helpers count too. Raw SQL that bypasses them
  doesn't, and the spec says so in a comment.
- Category renames (`/knowledge/categories/rename`) don't bump it: categories are housekeeping
  folders, never shown to the bot or agents (spec 043).

### Analysis cache
- `_ticket_agent_analysis(..., fresh=False)` adds `kb_revision` to the payload material that
  `ticketagent.cache_key` hashes. The revision is not sent to the Ticket Agent; it is added to the
  key material only.
- `fresh=True` skips the cache lookup, runs the agent, and stores the new result under the same
  key, so later summary and reply requests reuse it. A run already in progress for that key is
  not started twice: a fresh request waits for it, then runs once more.
- The result gets `analyzed_at` (UTC ISO time of the run) if the agent doesn't return one.

### Routes
- `POST /zendesk/tickets/{id}/summary?fresh=true` runs a fresh analysis (rule 2). The response
  adds `analyzed_at`.
- `POST /zendesk/tickets/{id}/reply` and `/draft` are unchanged: they use the cached analysis,
  which after a regenerate or a Knowledge Base change is the new one.

## Page (Zendesk Drafts, ticket view)
- Under the AI summary: "Analysis from 21:41" (local time), with a **Regenerate** button. Regenerate
  reloads the summary with `fresh=true` and clears any suggested reply already shown, so the next
  "Suggest reply" uses the new analysis.
- While it runs, the summary shows "Regenerating…" and the button is disabled.
- An edited summary (spec 040) is replaced only after the agent confirms with a prompt: "Replace
  your edited summary with the new one?"

## Cost
A Knowledge Base change makes the next view of each open ticket cost one analysis (about $0.06 on
Sonnet 5.5) instead of reusing the cached one. Imports and bulk edits bump the revision once per
entry, but analyses only run when a ticket is opened, so cost scales with tickets viewed, not with
entries changed. Posting a Zendesk note also saves it to the Knowledge Base (spec 041), so it counts
as a change too. In the week to 22 December 2026 there were 49 analyses across 21 tickets, so the
extra runs come to cents a day.

## Tests
`backend/tests/test_zd_analysis_fresh_unit.py`:
- each of the three helpers bumps the revision after a successful write, and not on a failed one;
- a different revision gives a different cache key; the same revision reuses the cached result;
- `fresh=True` runs the agent again and the next normal call reuses that new result;
- a fresh request during a run in progress doesn't start a duplicate run;
- the summary route passes `fresh` through and returns `analyzed_at`.
A browser check of the Regenerate button and the "Analysis from" time, as admin and regular user.
