# 036 · Redemption portal checks in Discord chat

Discord only (live replies and Answer this drafts). The ZD agent and web/API chats are unchanged.
Always on, no setting.

## Steps
1. **A member's message contains a Cardano mainnet address.** No redemption check runs for that
   message. (Changed by spec 058: the normal GridScan lookup does run, so the bot answers what was
   asked; it is told not to do or describe a redemption check.) The bot ends its reply with an offer:
   "Would you like me to check `addr1…` on the Midnight redemption portal? … Reply **yes** and I'll check."
2. **The member says yes** (a short yes/sure/ok/go ahead, within 15 minutes). The bot checks:
   - the redemption (thaw) schedule from the Midnight redemption API;
   - the latest NIGHT receipt among the address's last 20 transactions (GridScan, read directly with
     no model since spec 058);
   - where that NIGHT came from: a script address (a redemption payout) or a wallet (a transfer).
   The result is written in code, not by the model, so amounts and dates can't be reworded.
3. **If the address has a stake key**, the result ends with an offer to check the wallet's other
   addresses. An enterprise address has none, so there's no offer.
4. **The member says yes**: up to 5 other addresses of the wallet (GridScan `/accounts/{stake}/addresses`)
   get the redemption schedule and NIGHT receipt check, and the bot lists them.
5. **Anything other than yes** cancels the open offer and the bot answers normally.

## Details
- Open offers: Mongo `discord_redemption_offers`, one per workspace, channel and member, 15-minute expiry.
  An offer opens once the reply that makes it is sent (live) or posted from Discord Drafts. If staff
  delete the offer question from a draft before posting, no offer opens.
- In draft mode, the member's "yes" arrives in New; Answer this runs the check.
- GridScan agent calls use the API Integrations key when set and appear in its activity log
  (gridscan_lookup). Without the GridScan agent, only the redemption schedule is checked, and there's
  no wallet offer.
- Code: `backend/redemption_check.py`, ported from zendesk-kb-agent's `ticket_agent/addresses.py` and
  `ticket_agent/onchain.py`.
