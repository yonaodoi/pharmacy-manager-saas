# One-time Cloud Migration Guide

OPTIONAL: ONE-TIME MIGRATION OF EXISTING CLOUD DATA

The offline app no longer connects to Supabase. If the old project contains records you need, export them once before abandoning that project. If you have no cloud data to keep, skip this guide.

1. Open ONE_TIME_CLOUD_EXPORT.sql in a text editor.
2. Sign in to the old Supabase dashboard, select the old Pharmacy Manager project, open SQL Editor, and run the query. It is a read-only export query.
3. The result is one JSON object. Use the SQL Editor result's copy/download control, if available, to save the full JSON value as a .json file. Ensure the saved file starts with { and contains the product value "Pharmacy Manager Cloud Export".
4. Install and open the Pharmacy Manager Offline Edition.
5. On the first-time setup screen, create the local administrator account. The old cloud password cannot be migrated; staff accounts must be recreated locally.
6. In Settings > Local Database & Backups, choose Restore Backup and select the JSON cloud-export file. Confirm the restore. The current local data is exported first as a safety backup.
7. Your local administrator account is preserved by the migration import. Sign in again if prompted, then verify settings, products, batches, stock, suppliers, customers, historical sales, purchases, expenses, stocktakes and reports. Compare counts and totals against the old system before using live data.

IMPORTANT:
- This is an optional one-time transfer; the offline app itself makes no connection to Supabase.
- Keep the old project intact until the import and reconciliation are verified. Do not delete cloud data as part of the export.
- Cloud staff password hashes are not exportable/reusable. Create local staff accounts with new passwords.
- If the SQL query fails because a table is absent, do not guess at a replacement query; send the error so the export can be adapted to the old schema.
