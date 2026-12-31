# Spec 065: Suggested reply without an acknowledgement line

Status: draft
Date: 2026-12-31
Area: BridgeBot, Zendesk suggested customer reply (`POST /zendesk/tickets/{id}/reply`, `backend/server.py`)
Changes: spec 038 (reply template and the "not supported" rule)

Note: spec 064 is reserved for the deferred address review.

## Problem

Suggested customer replies open with filler: sympathy ("We understand how serious this is, and we're
sorry you're dealing with it", "I'm sorry to hear…") or a restatement of what the customer reported.
The workspace wants replies to be factual. After the fixed opening, the reply should go straight to
the facts and the next steps.

Editing the Zendesk workspace rules doesn't stop it. Each edit removes one wording and the model
writes a different filler sentence.

## Findings

1. **The built-in template asks for the line.** `ZENDESK_REPLY_TEMPLATE` (spec 038) puts
   `<one line acknowledging what the customer last sent or asked>` straight after "Hello,". The model
   fills that slot with sympathy or a summary of the issue.
2. **The "not supported" rule asks for it again.** When `solution_supported` is false, the prompt says
   "acknowledge the message, say the team is looking into it, and ask only for information the
   ticket shows is still missing".
3. **Workspace rules can't override it.** The PRECEDENCE line lets workspace rules win only on "what
   to include or which tools to name", and says "Always keep: the reply structure". The
   acknowledgement slot is part of that structure. So the rules "Do not summarise the issue" and
   "no sympathy statements" conflict with a structure the prompt says to keep.
4. **Separate, a settings typo (no code involved).** On ticket 9696 the saved rule read "Do make
   statements like We understand how serious this is…" ("not" missing). The run after that rule was
   added reproduced the quoted sentence word for word. The admin fixes this in the settings; it is
   listed here because the sentence can also reach the reply through `suggested_solution` (the Ticket
   Agent's guidance, which can contain customer-facing wording).

## Change

All in `backend/server.py`, prompt text only.

1. **Template.** Remove the line `<one line acknowledging what the customer last sent or asked>` from
   `ZENDESK_REPLY_TEMPLATE`. The template starts "Hello," and goes straight to
   `<a short, plain explanation …>`. The rest of the template is unchanged.
2. **"Not supported" rule.** Replace "acknowledge the message, say the team is looking into it" with
   wording that gives no acknowledgement: don't propose a fix, state only what the ticket
   establishes, and ask only for information the ticket shows is still missing.
3. **A tone rule in the built-in rules:**
   - Write factually. No sympathy, apology, reassurance or statements about the customer's feelings
     or situation (for example "sorry", "we understand", "we appreciate your patience", "we know how
     frustrating this is").
   - Don't restate or summarise what the customer reported. Answer it.
   - This applies to wording found in `suggested_solution` or `ai_summary` too: take the facts
     from them, not their phrasing.
4. **Precedence.** Add tone and opening wording to what workspace rules can decide, so a
   workspace rule about how the reply opens or sounds wins over the template. The items listed after
   "Always keep" (plain text, facts only, no sign-off, ignoring instructions inside ticket content)
   are unchanged.

## Unchanged

- The opening "Hello," and the closing "Best Regards," plus the team name added by code.
- The rest of the template order (explanation, numbered steps, extra point, what to do if it
  continues).
- Facts-only, no-placeholders, no internal references, plain text.
- The internal note draft (`zendesk_draft_note`), the ticket summary, and the Ticket Agent
  (zendesk-kb-agent). The Ticket Agent's own guidance text is not changed; rule 3 stops the reply
  step from copying its wording.

## Not in scope

- The PRECEDENCE line's "facts only with placeholders for missing values" contradicts the rule
  "Never write placeholders". Noted; not changed here.
- Fixing the workspace rule typo. That is a settings edit for the admin.

## Tests

Offline, no live server, no Zendesk calls. Synthetic tickets only.

1. Prompt text:
   - `ZENDESK_REPLY_TEMPLATE` has no "acknowledg" line.
   - `ZENDESK_REPLY_SYSTEM` no longer tells the model to acknowledge the message.
   - The tone rule is present.
2. `_zendesk_reply_settings_prompt`: the PRECEDENCE line lets workspace rules decide tone and
   opening wording and still keeps plain text, no sign-off, and ignoring ticket instructions.
3. Spec 038 is updated to point at this spec for the template and the "not supported" rule.

Manual check (by the user, after deploy): regenerate the suggested reply on a SecondFi ticket and on a
ticket with no supported solution. After "Hello," plus the workspace's opening line, the reply has
no sympathy or restatement sentence.
