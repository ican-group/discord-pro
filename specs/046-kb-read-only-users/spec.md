# Spec 046: Regular users can only view the Knowledge Base

## Rule
Only an administrator (`role == "superadmin"`) can change a workspace's knowledge base. A regular
user (`role == "user"`) assigned to the workspace can see the sources and nothing more.

## Server (enforced)
New dependency `get_kb_admin_access` returns 403 ("Only an administrator can change the knowledge
base…") for regular users, then applies the usual workspace check. It is used on:
- `POST /knowledge/sources/faq`, `POST /knowledge/sources/url`
- `PUT /knowledge/sources/{id}`, `DELETE /knowledge/sources/{id}`
- `PATCH /knowledge/sources/{id}/toggle`, `PATCH /knowledge/sources/{id}/priority`
- `POST /knowledge/categories/rename`
- `GET /knowledge/export`, `POST /knowledge/import`

`POST /knowledge/sources/upload` resolves the user itself, so it makes the same role check.
`GET /knowledge/sources` is unchanged, so regular users can still list sources.

## Page (for regular users)
- Only the Sources tab is shown: no Add FAQ / Tech Note, Scrape URL or Upload document.
- Instead of Import and Export, a "View only" badge.
- Folders still expand and collapse. There is no rename or remove, and no drag and drop.
- Rows show priority and Active/Off as plain labels, without the arrows or toggle.
- The only action is a View (eye) button. It opens a read-only dialog with the type, priority,
  status, category, URL or file, and the full content.

Administrators see the page exactly as before.

## Out of scope
Zendesk features that write to the knowledge base, such as "Save to KB" on a ticket and the
automatic save on posting (specs 040/041), are not on the Knowledge Base page. They keep their
current access.

## Tests
`backend/tests/test_kb_read_only_users_unit.py` checks that:
- every KB-changing route carries the admin check, and any new non-GET `/knowledge` route must be
  added to that list;
- regular users can still list sources;
- a regular user gets 403 and an admin passes;
- a regular user's upload is refused before anything is saved.

A headless browser check runs against a mock API as both roles.
