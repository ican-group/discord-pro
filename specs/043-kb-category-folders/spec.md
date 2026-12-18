# Spec 043: Knowledge Base category folders

## Problem
The Sources list showed categories as a row of tabs along the top, one per category. With many
categories the row scrolls sideways and it is hard to see what is filed where. New entries could
only be given a category afterwards, through Edit.

## What changes
1. **Sources list as expandable folders.** Each category is a collapsible section (named categories
   A-Z, then Uncategorized) showing its entry count and how many entries are switched off. Click a
   folder to open it. Its entries are listed in the usual table, highest priority first. "Expand all" /
   "Collapse all" opens or closes every folder. Folders start closed. The existing categories
   (`knowledge_sources_index.category`) are used as they are; no data migration.
2. **Category when adding.** Add FAQ / Tech Note, Scrape URL and Upload document each have a
   Category field: a list of the existing categories, Uncategorized, and "+ New category…", which shows
   a box for a new name. The chosen category stays selected for the next entry. A typed name that
   matches an existing category apart from case or spaces goes into that category. The Edit dialog
   uses the same picker.
3. **API.** `POST /knowledge/sources/faq` and `/knowledge/sources/url` take an optional `category`
   (JSON), and `/knowledge/sources/upload` takes it as a form field. Up to 80 characters, trimmed, with
   "" meaning Uncategorized. Without it, behaviour is unchanged.

## Invisible to the bot and agents
The category is housekeeping for the admin only. It is not part of the search parts, their
embeddings, the parts fingerprint, the system prompt or any retrieval query. BridgeBot search,
zendesk-kb-agent (`ticket_agent/kb.py`) and GridScan Agent V2 never select it. Changing a
category therefore never re-embeds an entry. A unit test checks that the parts and fingerprint are
identical with and without a category.

## Tests
`backend/tests/test_kb_category_unit.py`: category saved for FAQ, Tech Note, upload and scraped
URL; the 80-character limit; category absent from parts and fingerprint.
