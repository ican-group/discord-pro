# Spec 062: a redeemable thaw that was already redeemed (known portal issue)

## Problem
There is a known issue where the redemption portal shows an allocation as redeemable when it has in fact already
been redeemed. The member then gets an error ("transaction failed please try again later") when they claim it,
including with the manual redemption steps. The Discord redemption check (spec 036/058/061) lists the thaw as
`redeemable` and nothing more, so it reads as NIGHT still to claim.

Ticket 9665 shows it: thaws of 2,229.157256 NIGHT (confirmed, confirmed), 2,229.157256 (skipped) and 4,458.314515
(redeemable). On chain the address had received 4 redemption payouts totalling 8,916.629027 NIGHT, the whole
allocation, including one of exactly 2,229.157256 NIGHT on 2026-06-29 that the schedule doesn't list (the
"skipped" thaw) and one on 2026-09-19. The bot and support suggested manual redemption twice before the payouts
were found by hand.

## Change
- `night_receipt` already reads every transaction's UTxOs (spec 058). It also keeps each transaction's time and
  whether the whole history was read (fewer than 20 transactions). The `night` result is unchanged.
- `check_address` derives the **redemption payouts**: NIGHT receipts paid only from script addresses (what a
  redemption payout looks like), from those same reads. No extra calls.
- When a thaw is **redeemable**, the schedule gets one more line comparing the payouts with the schedule:
  - **Already redeemed**: the payouts cover the whole allocation (every thaw except a skipped one with a later
    thaw, spec 061), or the payouts the schedule doesn't list cover the redeemable amount. The line says the
    NIGHT is already at the address, that this is a known portal issue, and that a manual redemption will fail
    and isn't needed.
  - **Not paid out**: otherwise. The line says no payout covers it, so it still needs redeeming (and when only
    the newest 20 transactions were read, that older ones weren't).
- A **skipped** thaw that an unlisted payout matches exactly (same amount, on or after the thaw's date) says the
  chain shows it redeemed (amount, date, tx) instead of the rolled-over note.
- Same check as the Ticket Agent's (zendesk-kb-agent, same branch name). Written in code, no model.

## Tests
Unit tests: already redeemed (whole allocation; unlisted payout covering the redeemable thaw), not paid out (all
transactions read; only the newest 20), no redeemable thaw (no line), wallet-paid receipts not counted as
payouts, 9665's matched skipped thaw.
