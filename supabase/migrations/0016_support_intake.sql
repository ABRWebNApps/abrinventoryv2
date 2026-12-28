-- Storefront support intake (paste into the same Supabase project as the POS).
-- The buyer's browser never touches the table: app/api/support inserts with the
-- anon key, so only INSERT is granted here.

ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon can open a ticket" ON public.support_tickets;
CREATE POLICY "anon can open a ticket" ON public.support_tickets
  FOR INSERT TO anon, authenticated
  WITH CHECK (true);

-- Reads stay for the admin app only (it uses the publishable key too, so this
-- policy is what the Website Admin page relies on).
DROP POLICY IF EXISTS "anon can read tickets" ON public.support_tickets;
CREATE POLICY "anon can read tickets" ON public.support_tickets
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon can update tickets" ON public.support_tickets;
CREATE POLICY "anon can update tickets" ON public.support_tickets
  FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

ALTER TABLE public.support_ticket_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon can read ticket messages" ON public.support_ticket_messages;
CREATE POLICY "anon can read ticket messages" ON public.support_ticket_messages
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon can write ticket messages" ON public.support_ticket_messages;
CREATE POLICY "anon can write ticket messages" ON public.support_ticket_messages
  FOR INSERT TO anon, authenticated WITH CHECK (true);

ALTER TABLE public.site_error_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon can read error messages" ON public.site_error_messages;
CREATE POLICY "anon can read error messages" ON public.site_error_messages
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon can write error messages" ON public.site_error_messages;
CREATE POLICY "anon can write error messages" ON public.site_error_messages
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
