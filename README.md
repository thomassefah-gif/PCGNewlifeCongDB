# PCG Newlife Congregation CMS

Church management application for **PCG Newlife Congregation**, Abeka District.

## Requirements

- Node.js 20 or newer
- Supabase project credentials

## Setup

1. Add the Supabase project URL and anon key to the root `.env` file.
2. Install dependencies with `npm install`.
3. Start the development server with `npm run dev`.
4. Run a production check with `npm run build`.

The database schema and row-level security policies are managed with the SQL migrations in `supabase/migrations`. Review migrations before applying them: the historical Contributions cleanup described below is destructive and must not be rerun.

## Contributions

Search the contributions list by a member's name, then select their name to see their complete contribution history and total. The history is matched by member ID and does not apply the list's search, category or date filters. Tithe is available as an individual member contribution; Welfare Dues, Sunday Offering and Harvest Seed are recorded in Finance Records. Existing individual entries remain visible and can still be edited.

Existing collective Sunday Offering and Welfare Dues entries remain visible and can be edited. New collective amounts are entered in Finance Records.

The **Contributions dashboard** reports a selected calendar year by payment date, independent of list filters. It shows monthly Sunday offering, welfare, tithe, other categories and total, plus category and payment-method breakdowns and a monthly CSV export. Total Offering includes all contribution categories; the monthly average divides the year's total by 12. The stored category `Welfare Dues` is displayed as Welfare.

After recording or editing a contribution, its receipt opens with print and individual PDF and Excel download options.

## Finance records

The **Finance Records** submenu has three sections based on the workbook: Sunday Financial Record, Welfare and Harvest Contributions. Each saved entry can be reopened, edited by staff, printed, or downloaded as PDF or Excel (.xls). No example figures are preloaded.

- Sunday records have first and second service receipts, cash out, denomination counts, other counted amounts and optional harvest returns. The 48/52 split applies to all Sunday receipts, with rounding allocated so the shares add up exactly. Harvest returns deduct expenses and 10% of total harvest proceeds. Enter a foreign currency's GHS equivalent and describe the exchange rate.
- Welfare records contain dated credits and debits, a running balance, and a cash count. Loan history is not included.
- Harvest records contain all seven day-born groups across dated contributions, appeals, revival proceeds, thanksgiving, cash count and mobile money. Reports rank nonzero day-born grand totals, with ties sharing a rank. The section displays totals for each day born; national return is 10% of total proceeds.

The Contributions page includes Finance Records in its totals. Sunday receipts and separately entered contributions are both counted, so the same money can be counted twice. Welfare credits count as giving and debits do not. Welfare transactions and harvest contributions use their individual dates; harvest appeals, revival and thanksgiving use the record date. Sheet amounts without a specified payment method are excluded from payment-method breakdowns.

Use **Print finance records by period** to preview and print the three-sheet records for a selected day, Monday-to-Sunday week, or calendar month. The report selects whole records by their entry date, regardless of the list filters; individual transaction dates may differ. Separate Contributions entries are not included.

Apply `supabase/migrations/20261118000000_finance_entries.sql` before using this page. Finance records are visible to admins, users and viewers; only admins and users can create or edit records, and only admins can delete them.

Legacy finance entries are hidden from the new Finance Records page but remain stored and counted in Contributions until removed. To perform the requested permanent removal, first download and verify a backup, then deploy the new app. In Supabase SQL Editor, run `supabase/manual/delete_legacy_finance_entries.sql` to review the counts; only after verifying the backup, separately select and run the commented `DELETE` statement. It targets only legacy finance entries without a `sheet` field and does not delete Contributions or new sheet records. It cannot be undone without a usable backup.

**Do not rerun** `supabase/migrations/20261219000000_remove_overlapping_contributions.sql`: it deletes Contributions categories, including Tithe. Manual SQL Editor execution may not be recorded in migration history, so do not run an indiscriminate `supabase db push`.

## Backups and recovery

- Apply `supabase/migrations/20261219010000_finance_backup.sql` in the Supabase SQL Editor. Do not rerun the destructive cleanup migration.
- An active admin can use **Finance Records → Download finance backup**. The JSON file contains all columns from `finance_entries` and `contributions` as a single database snapshot, independent of page filters. Confirm that the download exists and store dated copies securely off-site. It contains sensitive financial and personal information.
- This download is manual, not automatic. It does not contain members, profiles, users, database schema, storage objects, or project settings. It is not a full disaster-recovery backup. A database administrator must restore it manually, after checking schema compatibility and referenced members and users; restore to a separate test database first and do not overwrite newer records without review.
- Supabase Free does not provide automatic database backups. Regularly make separate full database dumps using Supabase's [backup and restore instructions](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore), keep encrypted off-site copies, and periodically test restoration. The CLI guide requires Docker and appropriate database access. Database dumps do not include Storage objects; back those up separately. Never paste passwords or access tokens into chat, source code, or backup instructions.
- A backup can only recover data that existed when it was made. It cannot recover records deleted before that backup. An application crash alone normally does not delete data already stored in Supabase.

## Google Sheets sync

Member form saves are mirrored to a separate `App Members` worksheet, not the Google Form responses tab. Standard form fields are sent as columns, and custom fields use `custom_field_` followed by their field key. Family and interest group name columns appear immediately before their corresponding ID columns; the parent relationship is stored by ID and arrays are stored as JSON. Existing sheet rows receive the group names when the member is next saved in the app. The app warns if the member was saved in Supabase but the sheet did not confirm the sync. To retry a failed create or update, edit and save that member again; a failed deletion must be reconciled in the sheet.

To enable this on Vercel:

1. In the spreadsheet's Apps Script project, replace the contents of `FormSync.gs` and `AppSync.gs` with the versions in this repository. Preserve the existing Supabase URL and key in the deployed `FormSync.gs`; do not commit keys to this repository.
2. Generate a long random secret, and add it as the script property `APP_SYNC_SECRET` under **Project Settings > Script Properties**.
3. Deploy a new version of the Apps Script web app, running as the spreadsheet owner and accessible to anyone. Copy its `/exec` URL. The secret authorizes app sync requests; do not share it.
4. In Vercel project settings, set `GOOGLE_SHEET_WEBHOOK_URL` to that `/exec` URL and `GOOGLE_SHEET_SYNC_SECRET` to the same secret. Ensure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are also available to the server function. Redeploy the app after setting variables.
5. Test a new member and an edit, including a custom field, and verify the corresponding row in `App Members`. Confirm a deletion removes the row. These changes do not backfill members saved before setup.

The relay runs as a Vercel serverless function; the Vite-only development server does not serve it. Use Vercel's local development environment with the same server variables to test syncing locally. A warning means the member may have been saved even though the sheet sync failed.
