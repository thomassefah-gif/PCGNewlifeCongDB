CREATE OR REPLACE FUNCTION public.export_finance_backup()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  backup text;
BEGIN
  IF public.current_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an active administrator can export a finance backup'
      USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'format', 'pcg-finance-backup',
    'version', 1,
    'exported_at', now(),
    'tables', jsonb_build_object(
      'finance_entries', COALESCE(
        (SELECT jsonb_agg(to_jsonb(entry) ORDER BY entry.id) FROM public.finance_entries AS entry),
        '[]'::jsonb
      ),
      'contributions', COALESCE(
        (SELECT jsonb_agg(to_jsonb(contribution) ORDER BY contribution.id) FROM public.contributions AS contribution),
        '[]'::jsonb
      )
    )
  )::text INTO backup;

  RETURN backup;
END;
$$;

REVOKE ALL ON FUNCTION public.export_finance_backup() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.export_finance_backup() TO authenticated;
