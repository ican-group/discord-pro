# 047 — Scrape URL reads PDFs (and refuses other binary files)

## Problem
Scrape URL treated every non-HTML response as text. A link to a PDF
(e.g. https://leios.cardano-scaling.org/leios-design.pdf, 69 pages) was decoded as text and saved
as ~578k characters of raw compressed PDF bytes (`%PDF-1.5 … stream xZKs…`), split into 811 junk
parts and embedded. That took minutes, pushed the backend to ~8 GB of memory, and put unreadable
content into the knowledge base where it could surface in answers.

## Behaviour
1. A scraped URL is a PDF when the response's content type is `application/pdf` **or** the body
   starts with the `%PDF-` signature (servers often send PDFs as `application/octet-stream`).
2. A PDF is read with the same reader and cleaning as an uploaded PDF (spec 042): text page by
   page, running headers/footers and page numbers removed. Parsing runs off the event loop.
3. Title: the title typed in the form, else the title stored in the PDF, else the URL.
4. A PDF with no text (scanned pages) is refused with 400 and the same explanation Upload gives.
5. Other binary files (images, audio, video, fonts, zip/gzip/tar/7z/rar, octet-stream that isn't a
   PDF, Word/Excel and other `application/vnd.*` files, or any body with NUL bytes in its first
   4 KB) are refused with 415 and a message listing what can be scraped. `application/vnd.*+json`
   and `+xml` remain text.
6. HTML, JSON and plain text behave exactly as before.

## Out of scope
- Following links inside a PDF; OCR of scanned PDFs; size limits on downloads.

## Tests
`backend/tests/test_kb_scrape_pdf_unit.py` — PDF by content type, PDF by signature with an
octet-stream type, title from the PDF vs. the form, scanned/empty PDF → 400, image and zip → 415,
JSON vendor type still saved as text.
