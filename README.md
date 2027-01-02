# Swiss Invoice Reader

[![Tests](https://github.com/gpastoraltarriba/swiss-invoice-reader/actions/workflows/test.yml/badge.svg)](https://github.com/gpastoraltarriba/swiss-invoice-reader/actions/workflows/test.yml)

Small businesses forward their invoices to a Gmail inbox. Every five minutes a Google Apps Script picks up new attachments, has Gemini read them, files the document in Drive and adds a row to a spreadsheet. Rows that don't add up are flagged in red for a human to check.

Built for Swiss small businesses: invoices in German, Italian, French, Spanish, Portuguese or English, Swiss VAT (MWST / IVA / TVA) and Swiss number formats such as `1'234.50`.

> The spreadsheet, menus and in-code names are in Spanish, the language of the first users. A Spanish version of this README is in [README.es.md](README.es.md).

## The problem

Owners of small businesses get invoices and receipts as PDFs, email attachments and phone photos. Each month someone types them into a spreadsheet for the accountant (*Treuhänder*): supplier, date, number, net amount, VAT rate, VAT, total. It is slow, easy to get wrong, and payment deadlines get missed.

## What it does

1. Finds Gmail messages with attachments that are not yet labelled `facturas-procesadas`.
2. Skips tiny images (logos, signatures) and keeps PDF, JPG, PNG, WEBP and HEIC files, including phone photos that Gmail delivers with a generic file type.
3. Sends each file to Gemini and asks for structured JSON: supplier, date, invoice number, net, VAT rates, VAT, total, due date or payment terms, whether it is already paid, currency, language and a confidence score from 0 to 1.
4. Runs its own validation rules (below) and decides whether the row needs review.
5. Saves the file to Drive in a `YYYY-MM` folder, with a name like `2026-11-05_Muller_Holz_AG_2026-0142.pdf`.
6. Appends a row to the sheet. Flagged rows turn red and list every reason.
7. Optionally emails a summary, sends a monthly CSV report, and every morning at 08:00 warns about unpaid invoices that are due soon or overdue.
8. Optionally uploads the invoices to [bexio](https://www.bexio.com/), a Swiss accounting tool, through a separate OAuth connector.

If Gemini is overloaded (HTTP 429 or 5xx), the email stays unlabelled and is picked up on a later run. If the daily quota is used up, processing pauses until it resets, and the menu has an option to resume. Permanent failures are recorded with their reason and labelled as errors, so nothing loops forever.

## How it works

```mermaid
flowchart LR
    A[Invoice email<br/>PDF or photo] --> B[Gmail inbox]
    B -->|every 5 min| C[Apps Script<br/>Servicios.gs]
    C -->|file| D[Gemini API]
    D -->|JSON| C
    C --> E[Validation rules<br/>Logica.gs]
    E --> F[Google Sheet<br/>one row per invoice]
    C --> G[Google Drive<br/>YYYY-MM folders]
    F --> H[Email: alerts, due dates,<br/>monthly CSV]
    F -.optional.-> I[bexio connector<br/>OAuth web app]
```

There is no server and no database: everything runs inside the Google account that owns the sheet.

| Part | Role |
| --- | --- |
| `src/Logica.gs` | Pure logic: Swiss and European number parsing, dates, duplicate detection, review rules, the shape of the JSON. Makes no Google calls, so it is tested locally. |
| `src/Servicios.gs` | Talks to Gmail, Drive, the sheet and the Gemini API. |
| `src/Menu.gs` | The sheet menu, `setup`, and the 5-minute and daily triggers. |
| `conector-bexio/` | Standalone Apps Script web app: the single OAuth redirect registered with bexio, shared by every client sheet. |
| `test/`, `conector-bexio/test/` | Tests with Node's built-in `node:test`. |
| `samples/` | Five invented invoices in four languages, one with a wrong total on purpose, plus a phone photo. |

## Why the model isn't trusted blindly

The LLM reads the document; deterministic code decides whether the result is believable. A row is flagged when **any** of these is true:

- Net + VAT doesn't equal the total (5 cent tolerance by default).
- A VAT rate is not one of the Swiss rates 8.1 %, 2.6 % or 3.8 % (0 % is always flagged).
- The same invoice already exists: same supplier (ignoring case, spacing and suffixes such as AG, GmbH, SA or Sagl), same number and same total.
- A corrected version may have arrived: same supplier and number as an earlier row, but a different total. The row quotes the earlier total so a person can drop the outdated one.
- The date or the supplier is missing.
- The invoice date is not in the same month as the email.
- Gemini's confidence is below 0.7, or its note says something is unclear.
- The currency is not CHF or EUR, or the file could not be read.

Thresholds and allowed rates are editable in the sheet's Config tab. The same rules are covered by the tests.

## Run the tests

Requires Node 18 or newer. No install, no API key, no Google account.

```bash
node --test
```

101 tests cover Swiss and European amount formats (`1'234.50`, `1.234,50`), every review rule, duplicates, file-type handling for phone photos, due-date reminders, the monthly summary, the bexio connector and a simulated Gemini response.

## Install it in a Google account

Step-by-step guide (in Spanish): [GUIA-INSTALACION.md](GUIA-INSTALACION.md). In short: create a sheet, paste the code (or use [clasp](https://github.com/google/clasp) with `.clasp.json.example`), store `GEMINI_API_KEY` in the script properties, run `setup` and forward one of the sample invoices. The sheet columns and settings are described in [PLANTILLA.md](PLANTILLA.md).

The API key lives only in the script properties, never in the code or the repository.

## Limitations

- Spanish-only interface and Spanish identifiers in the code.
- Extraction quality depends on the model; that is why every row goes through the review rules instead of being trusted.
- Tied to Google: Gmail, Drive, Sheets and Apps Script quotas apply.
- Gemini's free tier has rate limits and, in some regions, allows Google to use submitted data. For real client invoices the paid tier should be used; see [Gemini API terms](https://ai.google.dev/gemini-api/terms).
- One sheet per business; there is no multi-tenant web app.
- The bexio upload needs your own bexio OAuth app (client ID and secret).

## What I learned

- **Test demand before building.** I took this from idea to a working product, then contacted more than 100 Swiss businesses and found no customers. Talking to users first would have saved most of the build.
- **Keep the logic pure.** Putting every rule in a file with no Google calls made it possible to test the important part offline, fast, and without credentials.
- **Real installations find real bugs.** The first install in a real Google account surfaced problems the tests had not: the default model returned 404 for new accounts, `getLastRow()` counted the empty checkbox rows so new invoices landed at the bottom of the sheet, replies in already-processed threads were missed, and the API key was being sent in the URL instead of a header. Each fix came with new tests.
- **Real-world files are messy.** Gmail can deliver iPhone photos as `application/octet-stream`, and Gemini rejects several MIME aliases, so the script normalizes file types before calling the API.

## Status

Feature-complete and tested. It has no paying customers and is kept as a portfolio project.
