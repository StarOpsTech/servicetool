# Service Tool

Phone-first web app for a service team:

- **Stock Count** – live camera barcode scanning (GS1 DataMatrix / GS1-128 / EAN / QR), GTIN, lot, expiry and serial parsed automatically, shared list for the whole team.
- **Devices & service** – device register with service interval and next service date, service history, protocol uploads (PDF / photos).
- **List import** (admins) – customers' existing stock and device lists as Excel (.xlsx) or CSV: columns are recognised automatically (English / German / Turkish titles) and can be reassigned, every row is checked (new / update / error / duplicate) before saving, other columns are kept as extra info, and each import can be undone. Templates to download.
- **Bereiche CVI / DI** – stock, devices and their service records belong to one Bereich. A switch at the top (CVI / DI / All) filters every list and export and is remembered on the phone; new items, devices and imports go into the selected Bereich. Admins see both; for each technician the admin ticks which Bereiche they may see. Enforced by row level security in the database.
- **Stock out with a purpose** – every item taken out is recorded as either *sent to a customer* (customer number; free of charge or to be invoiced) or *used to repair a device* (picked from the device list, by search or by scanning its serial number). "To be invoiced" creates an invoice request for accounting: a list under Team & backup with the status Open → Sent to accounting → Invoiced (or Cancelled), an "Email open requests" button that opens the phone's email app with the list filled in, and an Excel export of the whole stock out log. A device page shows the parts used for it. Optional: `accountingEmail` in `config.js` fills in the accounting address.
- **Alerts** (home screen) – low stock (total of a product across all locations below its minimum level), service overdue, service due in the next 30 days and faulty devices, for the selected Bereich. A badge on the tab counts low stock and overdue service. Tap an alert to open the device or the stock rows.
- **Reports** (admins) – for a period (this month, last month, last 3 months, this or last year, all time or custom) and the selected Bereich: parts used per customer and per device, the value of parts given free of charge (at part cost), and invoice requests per month with their status. One Excel file with all tables and the stock out lines, and a print / PDF view for management. Admins set a **minimum stock level** and a **part cost (EUR)** per product here; products without a cost are flagged.
- **Team & backup** – sign-up with admin approval (admin / technician roles), Excel exports (stock: one file with every row and a product totals sheet), full JSON backup.

- **Brands (white label)** – name, logo, colours, font, icons and home screen manifest come from a brand, not from the code. Without one the app looks like Asteria. See `brands/README.md`.

Static site (GitHub Pages) + Supabase (database, auth, file storage). Database schema: `schema.sql`. Connection settings: `config.js` (publishable key only; access is enforced by row level security).

Libraries bundled locally: `@supabase/supabase-js` 2.120.0, `@zxing/library` 0.21.3.

## Database updates

New features may need a one-time SQL update. Run each file in `migrations/` once in the Supabase SQL editor (safe to run again):

- `migrations/2026-12-06-import.sql` – list import (imports table, `extra` and `import_id` columns).
- `migrations/2026-12-09-bereich.sql` – Bereiche CVI / DI (`bereich` column, `profiles.bereiche`, row level security). Existing rows become CVI. Until it has run, the app works as before without the switch.
- `migrations/2026-12-11-stock-out-purpose.sql` – stock out asks what the item is used for (`stock_moves` table, `take_out` function). Run after the Bereich update. Until it has run, stock out works as before without the question.

- `migrations/2026-12-11-alerts-reports.sql` – minimum stock and part cost per product (`product_levels` table; everyone reads their Bereiche, only admins change it). Run after the stock out update. Until it has run, alerts show service dates only and reports show no costs.

`schema.sql` always contains the complete current schema for new projects.
