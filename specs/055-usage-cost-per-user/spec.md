# Spec 055: No cost shown to regular users; administrators see each user's usage and cost

## Rule
- **Regular users**, for now: every cost in their usage views is 0. Requests and tokens are shown as
  usual, so their usage still goes up. Decided 22 December 2026; to be revisited.
- **Administrators** see the cost of every call and who started it: each user, or the bot by itself.

## Server
- `key_usage.activity_row` carries `user_id`; `_USAGE_FIELDS` reads it.
- `key_usage.without_cost(row)` sets a row's cost to 0. `_own_activity(..., show_cost=False)` applies
  it before totals, so a regular user's rows, totals and `by_model` all have cost 0, with real tokens.
  `GET /admin/key-activity` for a regular user (spec 053) and `GET /me/usage` for a regular user use
  it. An administrator's own My profile keeps real costs.
- `GET /admin/key-activity` for administrators adds:
  - `user` on each row: the user's username, else email; none for the bot's own work;
  - `by_user`: `key_usage.totals_by(activity, "user_id")` with each user's name, most expensive first,
    the bot's own work under `user_id: null`;
  - `?user=<user id>` (or `bot`) to filter the rows. Totals and breakdowns stay workspace-wide.
- `GET /admin/keys/{id}/activity` (API Keys page) adds `user` on each row.

## Pages
For administrators, the usage panel (Dashboard, Usage & activity tabs) adds a "Cost by user" table
under "Cost by model" (clicking a user filters the calls to them), a user filter, and a "Started by"
column ("Bot / not recorded" when there is no user: the bot's own work, or a call from before users were recorded). The API Keys activity table also has "Started by".
Regular users see $0.00 wherever a cost appears, with their tokens.

## Tests
`backend/tests/test_usage_user_cost_unit.py`: a regular user's rows, totals and per-model costs are 0
with real tokens (key activity and My usage); an administrator gets cost by user, names, the order,
the user and bot filters, and keeps real costs on their own profile.
