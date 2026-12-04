# Inventory & Service

Phone-first web app for a service team:

- **Stock count** – live camera barcode scanning (GS1 DataMatrix / GS1-128 / EAN / QR), GTIN, lot, expiry and serial parsed automatically, shared list for the whole team.
- **Devices & service** – device register with service interval and next service date, service history, protocol uploads (PDF / photos).
- **Team & backup** – sign-up with admin approval (admin / technician roles), Excel exports, full JSON backup.

Static site (GitHub Pages) + Supabase (database, auth, file storage). Database schema: `schema.sql`. Connection settings: `config.js` (publishable key only; access is enforced by row level security).

Libraries bundled locally: `@supabase/supabase-js` 2.120.0, `@zxing/library` 0.21.3.
