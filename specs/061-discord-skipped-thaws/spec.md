# Spec 061: skipped thaws in the Discord redemption check

## Problem
A skipped thaw is not redeemed on its own: its NIGHT rolls into the next thaw, and the Midnight redemption API
reports that next thaw's amount with the skipped NIGHT included. Ticket 9670 (Zendesk) shows the shape: thaws of
22,942 / 45,884 / 68,826 / 91,768 NIGHT, the first three skipped, the last confirmed and received in full (one
redemption paid the whole allocation). The Discord redemption check (spec 036/058) lists each thaw as
`• date: amount, skipped` with nothing more, so a member (or staff reading it) sees three "skipped" balances
that look unclaimed and can add the amounts up to far more than the allocation. The Ticket Agent had the same
fault and was fixed in zendesk-kb-agent PR #27.

## Change
- Each skipped thaw in the schedule says where its NIGHT went:
  `(not redeemed separately: rolled into the <date> thaw, whose amount includes it)`, or
  `(no later thaw listed)` when it is the last one.
- When the schedule has a skipped thaw that rolled over, one line after the schedule gives the allocation worked
  out in code: every thaw except a skipped one with a later thaw. For 9670: `Skipped thaws aren't extra NIGHT:
  each one rolled into the next thaw. Allocation: 91,768.627209 NIGHT.`
- When every counted thaw is redeemed (confirmed or redeemed), the line adds `Nothing is left to redeem.` That is
  shown whether or not any thaw was skipped, since it answers the usual question directly.
- Written in code like the rest of the report (spec 058); no model, no extra calls. Applies wherever
  `schedule_lines` is used: the address check and the wallet / stake / transaction checks.

## Tests
Unit tests: 9670's schedule (notes on each skipped line, allocation 91,768.627209, nothing left), a skipped last
thaw (counted, no "nothing left"), a schedule with an upcoming thaw (no "nothing left"), and a plain fully
redeemed schedule (no allocation line, "Nothing is left to redeem").
