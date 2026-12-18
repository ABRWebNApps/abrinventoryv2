-- 0011 — suppliers, receiving banks (POS transfers), server-side sessions
--
-- Three features in one migration so it is a single paste:
--   1. suppliers        — Inventory Manager can create suppliers (not customers)
--   2. receiving_banks  — cashier picks which bank received a Transfer payment
--   3. app_sessions     — 10-minute idle expiry enforced by the database, not
--                         only by the browser timer
-- Plus sales."receivingBank" so the chosen bank is stored on the sale.
--
-- All additive / idempotent. The client tolerates this file NOT being pasted
-- yet: suppliers/banks reads return [], a sale insert falls back to a row
-- without receivingBank, and session pings are skipped.

-- ── 1. Suppliers ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.suppliers (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  contact_name TEXT DEFAULT '',
  phone        TEXT DEFAULT '',
  email        TEXT DEFAULT '',
  address      TEXT DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_suppliers_name ON public.suppliers (lower(name));

-- ── 2. Receiving banks ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.receiving_banks (
  id             TEXT PRIMARY KEY,
  bank_name      TEXT NOT NULL,
  account_name   TEXT NOT NULL,
  account_number TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
-- Exact duplicates only: same bank + same account number (case-insensitive bank).
CREATE UNIQUE INDEX IF NOT EXISTS idx_receiving_banks_unique
  ON public.receiving_banks (lower(bank_name), account_number);

ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS "receivingBank" TEXT;

-- ── 3. Server-side sessions ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.app_sessions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  expires_at   TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_sessions_expires ON public.app_sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_app_sessions_user    ON public.app_sessions (user_id);

ALTER TABLE public.suppliers       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receiving_banks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_sessions    ENABLE ROW LEVEL SECURITY;

DO $pol$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['suppliers','receiving_banks','app_sessions']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_app_all', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL USING (true) WITH CHECK (true)',
                   t || '_app_all', t);
  END LOOP;
END $pol$;

-- A new session starts with a 10-minute expiry.
CREATE OR REPLACE FUNCTION public.start_session(p_id TEXT, p_user_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.app_sessions WHERE expires_at < now();
  INSERT INTO public.app_sessions (id, user_id, expires_at)
  VALUES (p_id, p_user_id, now() + interval '10 minutes');
  RETURN TRUE;
END $$;

-- Called on activity. Returns FALSE once the session has expired, so the
-- client can log out even if its own timer was tampered with.
CREATE OR REPLACE FUNCTION public.ping_session(p_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_exp TIMESTAMPTZ;
BEGIN
  SELECT expires_at INTO v_exp FROM public.app_sessions WHERE id = p_id;
  IF v_exp IS NULL OR v_exp < now() THEN
    DELETE FROM public.app_sessions WHERE id = p_id;
    RETURN FALSE;
  END IF;
  UPDATE public.app_sessions
     SET last_seen_at = now(), expires_at = now() + interval '10 minutes'
   WHERE id = p_id;
  RETURN TRUE;
END $$;

CREATE OR REPLACE FUNCTION public.end_session(p_id TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.app_sessions WHERE id = p_id;
END $$;

GRANT EXECUTE ON FUNCTION public.start_session(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ping_session(TEXT)       TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.end_session(TEXT)        TO anon, authenticated;
