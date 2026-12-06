# Service Tool

Phone-first web app for a service team:

- **Stock count** – live camera barcode scanning (GS1 DataMatrix / GS1-128 / EAN / QR), GTIN, lot, expiry and serial parsed automatically, shared list for the whole team.
- **Devices & service** – device register with service interval and next service date, service history, protocol uploads (PDF / photos).
- **List import** (admins) – customers' existing stock and device lists as Excel (.xlsx) or CSV: columns are recognised automatically (English / German / Turkish titles) and can be reassigned, every row is checked (new / update / error / duplicate) before saving, other columns are kept as extra info, and each import can be undone. Templates to download.
- **Team & backup** – sign-up with admin approval (admin / technician roles), Excel exports, full JSON backup.

Static site (GitHub Pages) + Supabase (database, auth, file storage). Database schema: `schema.sql`. Connection settings: `config.js` (publishable key only; access is enforced by row level security).

Libraries bundled locally: `@supabase/supabase-js` 2.120.0, `@zxing/library` 0.21.3.

## Database updates

New features may need a one-time SQL update. Run each file in `migrations/` once in the Supabase SQL editor (safe to run again):

- `migrations/2026-12-06-import.sql` – list import (imports table, `extra` and `import_id` columns).

`schema.sql` always contains the complete current schema for new projects.
