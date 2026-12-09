# 031 — Discord API key, its activity, and the Drafts agent status

Discord Settings gets its own Anthropic key, an activity log for Discord work, and a status card for
the Discord Drafts agent.

## Discord key

- New Discord config fields `discord_api_key` and `discord_api_key_label`, saved with
  `PUT /api/discord/config` (`discord_api_key: ""` removes the key). `GET /api/discord/config` never
  returns the key: it returns `discord_api_key_set`, `discord_api_key_last4` and the label.
- When set, the key pays for **all Discord work**, overriding the workspace key (Bot Settings)
  and the server-wide key for Discord only:
  - **Discord replies:** `call_claude` uses it, logged with `key_source: "discord"`.
  - **Discord Drafts agent:** BridgeBot sends it as `api_key` with each `/api/draft` request,
    from both the automatic drafts and the "draft again" endpoint. The agent uses it for that run
    only (kb-discord-agent PR "Use the caller's Anthropic key").
- Without it, nothing changes: replies use the workspace or server key, and the agent uses the key in
  its own `.env`.
- Web chat and the External API keep using the workspace or server key.

## Activity

- Every Drafts agent run, successful or failed, is now an `llm_usage` row: `task: "discord_draft"`,
  `ref` is the channel name, with tokens and model from the agent's result. The key source is
  `discord`, or `agent_own` when the agent used its own key (its fingerprint isn't known to
  BridgeBot).
- `GET /api/admin/key-activity?scope=discord` returns Discord replies and draft runs only, plus
  `discord_keys` (which key replies and drafts use now). Discord Settings shows it as "Discord API
  Key Activity", under the key card.
- The API Keys page (spec 030) lists Discord keys and the workspaces using them.

## Drafts agent status

`GET /api/discord/draft-agent/status`: whether the agent is configured on this server, reachable and
healthy (its knowledge base and GridScan modes, default model, warnings, and whether it has a key
of its own), whether the Discord bot is online, whether drafting is on for the workspace, the key
drafts use, the latest successful and failed runs (with the failure's message while the server
has it), runs and failures in the last 24 hours, and drafts waiting for review. Discord Settings
shows it as "Discord Drafts Agent Status", above the Draft Agent section, with a "Check again"
button.
