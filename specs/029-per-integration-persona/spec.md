# 029 — Persona and instructions for each integration

Persona, custom instructions and tone training move off **Bot Settings**. Discord and Zendesk each
have their own, on **Discord Settings** and **Zendesk Settings**.

## Why

Chat replies and Zendesk notes have different readers: Discord users get answers in the bot's
voice, while Zendesk summaries and suggested replies are written for support agents. A single
persona and one set of rules had to suit both.

## Behaviour

| Prompt | Persona | Custom Instructions | Tone training | Zendesk Summary Instructions |
|---|---|---|---|---|
| Chat reply (Discord, web chat, External API) | `persona` | `custom_instructions` | yes | no |
| Zendesk ticket summary | `zendesk_persona` | no | no | yes |
| Zendesk suggested reply (draft) | `zendesk_persona` | `zendesk_custom_instructions` | no | no |

The external Ticket Analysis Agent (spec 027) is sent `zendesk_persona` and
`zendesk_custom_instructions` as its `persona` and `custom_instructions`.

- **Chat settings:** the existing `persona`, `custom_instructions`, `tone_instructions` and
  `manual_tone_examples` fields. They're now edited on **Discord Settings** under "Persona,
  Instructions and Tone" (with the prompt preview), and they also apply to web chat and the External
  API. Nothing is migrated.
- **Zendesk settings:** new optional bot config fields `zendesk_persona` and
  `zendesk_custom_instructions`, edited on **Zendesk Settings** and saved with its other fields.
  **Until a field has been saved, Zendesk uses the chat value** (`ticket_agent_connection.zendesk_setting`),
  so existing workspaces keep their behaviour. A saved empty value stays empty. Zendesk Settings
  shows the chat values as the starting text.
- **Bot Settings** keeps the bot name, model, effort, Knowledge Base Focus and the Anthropic API key.
  It links to the two pages for persona and instructions.
- **Saving is per page:** each page sends only its own fields to `PUT /api/admin/bot-config`
  (partial updates), so no page overwrites another's settings.
- Tone training stays chat-only. Zendesk prompts don't use it, as before.
