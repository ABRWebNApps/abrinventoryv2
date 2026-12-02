-- 0004_supervisor_stockmanager.sql
-- Adds the two new roles (SALES_SUPERVISOR, STOCK_MANAGER) to the app's own
-- users table, a server-side low-stock notification pipeline, and a
-- role-forcing RPC so a sales supervisor can only ever create sales reps.
--
-- WHERE TO RUN: Supabase dashboard -> SQL Editor -> paste -> Run.
-- (Or `supabase db push` if you use the CLI.) Idempotent: safe to re-run.
--
-- NOTE ON ROLE ENFORCEMENT
-- users.role is TEXT (not an enum), so the two new roles need no column
-- change — existing ADMIN/SALES_REP/INVENTORY_REP rows are untouched.
--
-- The app holds its session in localStorage and never opens a Supabase auth
-- session, so auth.role() is always 'anon' and RLS cannot tell one app role
-- from another. True per-role RLS is therefore impossible on this stack until
-- the app moves onto Supabase auth (see the header of 0000_base_schema.sql).
-- What IS enforced server-side here, regardless of the client:
--   * create_sales_rep() hardcodes role='SALES_REP' — the supervisor path
--     cannot mint any other role even if the request is tampered with.
--   * the low-stock trigger writes notifications in the DB, not the client.

-- ─────────────────────────────────────────────────────────────────────
-- notifications — one row per (user, low-stock event). Read by the stock
-- manager dashboard; written by the trigger below.
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.notifications (
  id         TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  user_id    TEXT REFERENCES public.users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL DEFAULT 'LOW_STOCK',
  title      TEXT NOT NULL,
  message    TEXT,
  item_id    TEXT,
  is_read    BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications(user_id, is_read, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notifications_app_all ON public.notifications;
CREATE POLICY notifications_app_all ON public.notifications FOR ALL USING (true) WITH CHECK (true);

-- ─────────────────────────────────────────────────────────────────────
-- Low-stock trigger. Fires on insert and on quantity change; when the new
-- quantity is at or below reorder_point it drops one unread notification per
-- active STOCK_MANAGER. No duplicate while an unread one for that item exists.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.notify_low_stock() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE mgr RECORD;
BEGIN
  -- Only when low, and only on the transition into low (not on every edit).
  IF NEW.quantity > NEW.reorder_point THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.quantity <= OLD.reorder_point THEN RETURN NEW; END IF;

  FOR mgr IN SELECT id FROM public.users
             WHERE role = 'STOCK_MANAGER' AND "isActive" = true
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = mgr.id AND n.item_id = NEW.id
        AND n.type = 'LOW_STOCK' AND n.is_read = false
    ) THEN
      INSERT INTO public.notifications (user_id, type, title, message, item_id)
      VALUES (
        mgr.id, 'LOW_STOCK',
        'Low stock: ' || NEW.name,
        NEW.name || ' has ' || NEW.quantity || ' left (threshold ' || NEW.reorder_point || ')',
        NEW.id
      );
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS items_low_stock_notify ON public.items;
CREATE TRIGGER items_low_stock_notify
  AFTER INSERT OR UPDATE OF quantity ON public.items
  FOR EACH ROW EXECUTE FUNCTION public.notify_low_stock();

-- ─────────────────────────────────────────────────────────────────────
-- create_sales_rep — the ONLY way the supervisor dashboard creates staff.
-- role is set to 'SALES_REP' inside the function, never from the argument,
-- so the client cannot escalate. SECURITY DEFINER so it works under anon.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_sales_rep(
  p_name TEXT, p_email TEXT, p_password TEXT
) RETURNS public.users
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_user public.users;
BEGIN
  IF p_name IS NULL OR length(trim(p_name)) = 0 THEN
    RAISE EXCEPTION 'Name is required';
  END IF;
  IF p_email IS NULL OR p_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    RAISE EXCEPTION 'A valid email is required';
  END IF;
  IF p_password IS NULL OR length(p_password) < 4 THEN
    RAISE EXCEPTION 'Password must be at least 4 characters';
  END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE lower(u.email) = lower(trim(p_email))) THEN
    RAISE EXCEPTION 'That email is already in use';
  END IF;

  INSERT INTO public.users (id, name, email, password, role, "isActive")
  VALUES (gen_random_uuid()::text, trim(p_name), lower(trim(p_email)), p_password, 'SALES_REP', true)
  RETURNING * INTO new_user;

  RETURN new_user;
END $$;

GRANT EXECUTE ON FUNCTION public.create_sales_rep(TEXT, TEXT, TEXT) TO anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- Test accounts for both new roles (password: 'password' — CHANGE THEM).
-- ─────────────────────────────────────────────────────────────────────
INSERT INTO public.users (id, name, email, password, role, "isActive") VALUES
  ('u4', 'Ada Supervisor', 'supervisor@abrtechnologies.ng', 'password', 'SALES_SUPERVISOR', true),
  ('u5', 'Musa Stockroom', 'stockroom@abrtechnologies.ng',   'password', 'STOCK_MANAGER',    true)
ON CONFLICT (id) DO NOTHING;
