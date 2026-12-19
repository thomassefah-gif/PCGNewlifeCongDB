-- DESTRUCTIVE, MANUAL OPERATION: permanently deletes legacy finance entries.
-- First download and verify a finance backup. Review the counts below.
-- This does not delete contributions or records with a sheet field.
-- Run only after deploying the three-sheet application.

SELECT record_type, count(*) AS legacy_entries_to_delete
FROM public.finance_entries
WHERE NOT (payload ? 'sheet')
GROUP BY record_type
ORDER BY record_type;

-- After reviewing the counts and verifying your backup, select and run this
-- statement separately in the Supabase SQL Editor:
-- DELETE FROM public.finance_entries WHERE NOT (payload ? 'sheet');
