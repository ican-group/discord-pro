# 038 — Suggested reply to customer

On **Zendesk Drafts**, the "Suggest solution or follow-up questions" button, the Internal note box
and the "Post internal note" button are replaced by a **Suggested reply to customer** section. It
writes a reply the agent can edit and copy into Zendesk. The reply builds on the AI ticket summary,
so it matches what the summary says has happened and what is still open.

## Why

Agents answer customers, not other agents. The internal note told them what to do, but they still
had to turn it into a customer reply by hand, and it didn't use the AI summary that was already on
the screen.

## Behaviour

### The section

- It's shown at the end of the ticket view, under the Add Solution to KB and spam links (spec 037),
  in place of the old form.
- **Suggest reply** is enabled once the AI summary has arrived (or failed), so the reply can use it.
  While the reply is written it reads "Writing reply…".
- The reply appears in an editable box. **Copy** copies the box's current text to the clipboard and
  shows "Copied". Nothing is posted to Zendesk: the agent pastes it into their reply.
- **Suggest reply** can be pressed again to replace the text, for example after the customer
  replies. Selecting another ticket clears it.
- "Sources considered" (the Knowledge Base entries searched for the suggestion) stays under the
  reply in small text, as before.

### The reply

`POST /zendesk/tickets/{id}/reply` with `{summary}`: the AI summary as shown (optional, at most
20,000 characters, else 422).

1. The suggested solution is worked out exactly as before (`/draft`: the ZD agent's run, which is
   shared with the summary and cached, or the built-in analysis on servers without the agent).
   It's used as internal guidance only.
2. One more Claude call writes the customer reply from:
   - the AI summary (the request's, or the agent run's when the request has none);
   - the ticket's public conversation (internal notes are left out);
   - the suggested solution and whether the evidence supports it.
3. The reply follows a fixed template for **structure and tone only**: no content from another
   ticket is given to the model.

   ```
   Hello,

   <one line acknowledging what the customer last sent or asked>

   <a short, plain explanation, as far as the ticket and guidance establish it>

   <when the customer has something to do: a one-line lead-in, then numbered steps>

   <any short extra point the customer asked about>

   <one line saying what to send or do if the problem continues>
   ```

   - Parts that don't apply are left out.
   - It deals with the current open issue only. It never asks for anything the customer already
     provided, and it doesn't reopen resolved issues.
   - Facts only. Real details from the summary, the conversation or the suggested solution (URLs,
     product names, amounts, steps) are included exactly as given. Nothing is invented: no
     addresses, transaction IDs, amounts, URLs, dates, policies or promises.
   - No placeholders, bracketed gaps or lists of values it can't see, such as the contents of an
     attachment. If something it can't see matters, it says so in plain words.
   - When the suggested solution isn't supported by the evidence ("Needs agent review"), the reply
     doesn't propose a fix. It acknowledges the message, says the team is looking into it, and asks
     only for information the ticket shows is missing.
   - It never mentions internal notes, AI, the Knowledge Base, comment references, or tools and
     systems that the workspace rules don't allow. Plain text: no Markdown.
   - The workspace's Zendesk persona and custom instructions apply (Zendesk Settings) and take
     precedence on content. The Summary instructions don't apply.
4. The sign-off is added in code: "Best Regards," followed by the new **Reply sign-off** setting on
   its own line (e.g. "NIGHT Support (Redeem)"). Without the setting, only "Best Regards," is added.

The response is `{reply, evidence, status, engine}`. Usage is logged as the new key-activity task
"Zendesk customer reply" (`zendesk_reply`), paid by the same key as other Zendesk work.

### Reply sign-off setting

- Zendesk Settings gets a **Reply sign-off** field, the team name shown under "Best Regards,". It's
  stored as `zendesk_reply_signoff` (at most 200 characters, a single line; else 400). Blank removes
  it.

### Removed

- The "Suggest solution or follow-up questions" button, the Internal note box and "Post internal
  note to ticket #…". `POST /zendesk/tickets/{id}/draft` and `/notes` stay on the server: `/draft`
  is used by `/reply`, and `/notes` is still used by "Post summary as internal note".

## Out of scope

- Posting the reply to Zendesk (public reply or draft). The agent copies it.
- Changes to the ZD agent.

> Spec 065 (2026-12-31): the acknowledgement line is removed from the template, the "not supported" reply no longer acknowledges the message or says the team is looking into it, and workspace rules decide tone and opening wording. See `specs/065-zendesk-reply-no-acknowledgement/spec.md`.
