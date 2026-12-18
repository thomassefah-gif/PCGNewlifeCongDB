CREATE TABLE IF NOT EXISTS public.finance_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_type TEXT NOT NULL CHECK (record_type IN ('sunday_cash', 'welfare', 'harvest', 'day_born', 'tithe')),
  event_date DATE NOT NULL,
  title TEXT NOT NULL CHECK (length(btrim(title)) > 0),
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS finance_entries_event_date_idx
  ON public.finance_entries (event_date DESC, created_at DESC);

ALTER TABLE public.finance_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.finance_entries FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.finance_entries TO authenticated;

CREATE POLICY finance_entries_select_staff
  ON public.finance_entries
  FOR SELECT
  TO authenticated
  USING (public.current_role() IN ('admin', 'user', 'viewer'));

CREATE POLICY finance_entries_insert_staff
  ON public.finance_entries
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.current_role() IN ('admin', 'user')
    AND created_by = auth.uid()
  );

CREATE POLICY finance_entries_update_staff
  ON public.finance_entries
  FOR UPDATE
  TO authenticated
  USING (public.current_role() IN ('admin', 'user'))
  WITH CHECK (public.current_role() IN ('admin', 'user'));

CREATE POLICY finance_entries_delete_admin
  ON public.finance_entries
  FOR DELETE
  TO authenticated
  USING (public.current_role() = 'admin');

CREATE OR REPLACE FUNCTION public.finance_entries_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER finance_entries_updated_at
  BEFORE UPDATE ON public.finance_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.finance_entries_set_updated_at();
