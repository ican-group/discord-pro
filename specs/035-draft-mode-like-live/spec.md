# 035 · Draft mode works exactly like the live bot

## Why
In draft mode the bot should behave the same as it does live (greetings, tone, persona, knowledge
base, live lookups, model, key, speed). The only difference: staff choose **Answer this**, see the
reply, and post it.

## What changes
- **Answer this / Regenerate** call the live bot's own reply function (`server._discord_reply`) instead
  of the separate Discord Drafts agent (kb-discord-agent). The result is the reply the bot would have
  posted; staff can edit it before posting.
  - Same session memory of the member (`discord_<author id>`). The draft is **not** kept in that memory
    (`call_claude(remember=False)`); the text staff post is added when it's posted
    (`_remember_discord_exchange`), as a live reply would be.
  - Follow-ups: when a member replies to the bot's answer, that earlier question and answer are added
    to the memory first if they aren't there (`call_claude(seed=…)`), e.g. after a restart.
  - Passive mode: when the bot would stay silent, the item says so ("Bot would stay silent") and staff
    write a reply or choose No reply needed.
  - Usage is logged by `call_claude` as task `discord_draft`, with the same key as replies.
- **Greetings** ("hi", "anyone here?") are no longer answered automatically while replies are held
  (no 👋 reaction or fixed "How can I help?" reply). They arrive in the feed like any other message;
  Answer this gives the bot's normal greeting.
- The Drafts agent connection (HTTP client, health check, per-workspace draft model) is removed from
  BridgeBot. `DISCORD_DRAFT_AGENT_URL` is no longer needed; drafting only needs Draft Mode turned on.
- Discord Settings: "Draft Agent" is now **Draft Mode**; the status card checks the bot, the settings,
  the model and key, and recent drafts.
- `key_usage.discord_keys_in_use`: drafts use the same key as replies.

## Unchanged
New / Replied feed, No reply needed, staff Discord replies, follow-up badge and notifications, 👀 on
held messages, posting as a Discord Reply to the member's message.
