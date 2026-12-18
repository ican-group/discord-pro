# Spec 044: Move Knowledge Base entries between categories

Follows spec 043 (category folders). Moving an entry used to need the Edit dialog.

## What changes
1. **Drag and drop.** Every row in the Sources list can be dragged (grip handle, grab cursor). Drop it on
   any folder, open or closed, including Uncategorized. The folder under the pointer is highlighted
   with a dashed cyan outline. Only Knowledge Base rows are accepted (a private drag data type), so text
   or files dragged from elsewhere are ignored.
2. **Move to… menu.** A folder button in each row's Actions opens a menu listing the categories, with the
   current one ticked and disabled, then Uncategorized, then "New category…". New category opens a small
   dialog for the name. A name matching an existing category apart from case or spaces goes into that
   category (as in spec 043).
3. Both send `PUT /knowledge/sources/{id}` with only `{category}`. The list updates immediately and
   reverts with an error message if the save fails. A success message names the destination.

A category exists only while it has entries, so moving the last entry out of a folder removes that
folder from the list.

## Invisible to the bot
A category-only update doesn't touch title or content, so `_pg_update_source` does not rebuild the
entry's search parts or embeddings (spec 043: category is never part of them).

## Tests
`backend/tests/test_kb_category_unit.py::test_moving_to_a_category_changes_only_the_category`. A
headless browser check against a mock API covers drag to a closed folder, Move to… Uncategorized and
Move to a new category.
