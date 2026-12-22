# Spec 054: Cost per model in the usage views

## Rule
Every usage view shows, next to the overall totals, the requests, tokens and estimated cost of each
model (Haiku, Sonnet, Opus, …) for today, the last 7 days and the last 30 days, so the cost of the
different models can be told apart.

Bot Settings stay shared by the workspace: when any user changes the model or another setting, it
applies to everyone (decided 22 December 2026). Each call's own model is already shown in the
activity table and is what the breakdown groups by.

## Server
`key_usage.totals_by_model(rows)`: `totals()` for each model, most expensive over 30 days first.
Calls with no model recorded are grouped under `null` ("Not recorded").
Added as `by_model` to `GET /admin/key-activity` (administrators and, for a regular user, their own
calls only, spec 053) and `GET /me/usage`. Like `totals`, it covers all calls in the view's scope,
not only the rows that match the task or model filter.

## Pages
The usage panel (Dashboard, the Usage & activity tabs, My profile) shows a "Cost by model" table
under the totals: one row per model, with cost, requests and tokens for each period. Clicking a
model filters the calls below to it; clicking it again shows every model.

## Tests
`backend/tests/test_usage_cost_per_model_unit.py` checks the per-model split, its order, the
"not recorded" group, unpriced calls, and that both endpoints return `by_model`.
