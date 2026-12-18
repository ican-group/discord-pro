# Spec 045: Rename and remove Knowledge Base categories

Follows specs 043 (category folders) and 044 (move between categories).

## What changes
1. **Rename.** Each named folder header in Sources has a rename button. A dialog shows the current
   name to edit, and the new name is applied to every entry in the folder at once. If the name matches
   another existing category (ignoring case and extra spaces), the dialog warns that the two will be
   merged and the button reads "Merge". A case-only change, such as "guides" to "Guides", is a plain
   rename. An open folder stays open under its new name.
2. **Remove.** A remove button asks for confirmation, then moves the folder's entries to
   Uncategorized. No entry is deleted.
3. Uncategorized has neither button.

## API
`POST /knowledge/categories/rename` with `{"from": "<category>", "to": "<new name>"}`, where `to: ""`
means remove. One `UPDATE` sets `category` and `updated_at` for that workspace's entries in the
category and returns `{moved, from, to}`. Names are up to 80 characters, with whitespace collapsed.
An unknown category gives 404, and the same name is a no-op.

## Invisible to the bot
Only `category` changes, never title or content, so no search parts or embeddings are rebuilt.
Other workspaces are untouched: the update is scoped by `instance_id`.

## Tests
`backend/tests/test_kb_category_unit.py`: rename, which changes only this workspace and only the
category column; merge; remove; unknown and same name; validation. A headless browser check
against a mock API covers rename, merge with the warning, and remove.
