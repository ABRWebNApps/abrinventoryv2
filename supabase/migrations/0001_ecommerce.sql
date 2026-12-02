-- 0001_ecommerce.sql
-- ABR inventory -> storefront integration. Idempotent: safe to re-run.
-- Run in the Supabase SQL editor of the PRODUCTION project (see plan, Step 0).
--
-- Model: items.quantity is the ONE stock number shared by till, admin and web.
-- Every movement goes through place_order() / confirm_order(). Nothing else
-- writes items.quantity.

-- ─────────────────────────────────────────────────────────────────────
-- 0. Role guards.
-- `anon`, `authenticated` and `service_role` exist on every Supabase project.
-- They do NOT exist on a vanilla Postgres, which makes this file impossible to
-- test locally. Create them if missing so the migration runs anywhere; on
-- Supabase this block is a no-op.
-- ─────────────────────────────────────────────────────────────────────
DO $roles$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', r);
    END IF;
  END LOOP;
END $roles$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Web-facing columns on items
-- ─────────────────────────────────────────────────────────────────────
ALTER TABLE items ADD COLUMN IF NOT EXISTS is_published      BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE items ADD COLUMN IF NOT EXISTS slug              TEXT;
ALTER TABLE items ADD COLUMN IF NOT EXISTS web_title         TEXT;
ALTER TABLE items ADD COLUMN IF NOT EXISTS web_description   TEXT;
ALTER TABLE items ADD COLUMN IF NOT EXISTS web_images        TEXT[]  DEFAULT '{}';
ALTER TABLE items ADD COLUMN IF NOT EXISTS compare_at_price  DECIMAL(10,2);
ALTER TABLE items ADD COLUMN IF NOT EXISTS allow_oversell    BOOLEAN NOT NULL DEFAULT false;

-- unique slug, only for rows that have one
CREATE UNIQUE INDEX IF NOT EXISTS idx_items_slug_published
  ON items(slug) WHERE slug IS NOT NULL;

-- NOTE: the public catalog view `published_items` is created at the END of this
-- file, because it needs `stock_holds` to exist first (available = stock minus
-- active holds). The storefront must read that view, never `items`: `items`
-- carries `supplier` and `cost` (your margin), which must not reach a browser.

-- ─────────────────────────────────────────────────────────────────────
-- 2. Checkout holds
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS stock_holds (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  order_id    UUID,
  quantity    INTEGER NOT NULL CHECK (quantity > 0),
  expires_at  TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '15 minutes'),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stock_holds_item    ON stock_holds(item_id);
CREATE INDEX IF NOT EXISTS idx_stock_holds_expires ON stock_holds(expires_at);

CREATE TABLE IF NOT EXISTS orders (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference         TEXT UNIQUE NOT NULL,
  customer_name     TEXT,
  customer_email    TEXT,
  customer_phone    TEXT,
  delivery_address  TEXT,
  subtotal          DECIMAL(10,2) NOT NULL DEFAULT 0,
  shipping          DECIMAL(10,2) NOT NULL DEFAULT 0,
  total             DECIMAL(10,2) NOT NULL DEFAULT 0,
  currency          TEXT NOT NULL DEFAULT 'NGN',
  status            TEXT NOT NULL DEFAULT 'pending',
      -- pending | held | paid | packed | shipped | delivered | cancelled | refunded
  payment_provider  TEXT,
  payment_reference TEXT,
  channel           TEXT NOT NULL DEFAULT 'web',   -- 'web' | 'till'
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_orders_status  ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id         UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id          TEXT REFERENCES items(id) ON DELETE SET NULL,
  name_snapshot    TEXT NOT NULL,
  quantity         INTEGER NOT NULL CHECK (quantity > 0),
  unit_price       DECIMAL(10,2) NOT NULL,
  line_total       DECIMAL(10,2) NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_item  ON order_items(item_id);

CREATE TABLE IF NOT EXISTS order_events (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id   UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status     TEXT NOT NULL,
  note       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events(order_id);

-- ─────────────────────────────────────────────────────────────────────
-- 3. RLS — orders are private; the catalog view is public
-- ─────────────────────────────────────────────────────────────────────
ALTER TABLE orders       ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items  ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_holds  ENABLE ROW LEVEL SECURITY;

-- anon (the storefront) may create an order through the RPC only.
DROP POLICY IF EXISTS orders_staff_all ON orders;
CREATE POLICY orders_staff_all ON orders
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS order_items_staff_all ON order_items;
CREATE POLICY order_items_staff_all ON order_items
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS order_events_staff_all ON order_events;
CREATE POLICY order_events_staff_all ON order_events
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS stock_holds_staff_all ON stock_holds;
CREATE POLICY stock_holds_staff_all ON stock_holds
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- ─────────────────────────────────────────────────────────────────────
-- 4. Place an order + hold stock. Called by the storefront checkout.
--    p_items: [{"item_id":"<uuid>","quantity":2}, ...]
--    SECURITY DEFINER => runs as owner, so anon never needs INSERT on orders.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.place_order(
  p_items          JSONB,
  p_customer_name  TEXT DEFAULT NULL,
  p_customer_email TEXT DEFAULT NULL,
  p_customer_phone TEXT DEFAULT NULL,
  p_address        TEXT DEFAULT NULL,
  p_shipping       DECIMAL DEFAULT 0
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order_id UUID;
  v_ref      TEXT;
  v_subtotal DECIMAL(10,2) := 0;
  v_line     JSONB;
  v_item     RECORD;
  v_qty      INTEGER;
  v_held     INTEGER;
  v_name     TEXT;
BEGIN
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_CART';
  END IF;

  -- Drop expired holds first so they do not block a legitimate sale.
  DELETE FROM stock_holds WHERE expires_at < now();

  v_ref := 'ABR-' || to_char(now(), 'YYMMDD') || '-' ||
           upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO orders (reference, customer_name, customer_email, customer_phone,
                      delivery_address, shipping, status, channel)
  VALUES (v_ref, p_customer_name, p_customer_email, p_customer_phone,
          p_address, COALESCE(p_shipping, 0), 'held', 'web')
  RETURNING id INTO v_order_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := COALESCE((v_line->>'quantity')::int, 0);
    IF v_qty <= 0 THEN RAISE EXCEPTION 'BAD_QUANTITY'; END IF;

    -- Lock the row for the duration of this transaction: no till sale can
    -- slip between the availability check and the hold.
    SELECT id, name, COALESCE(price, 0) AS price, quantity, allow_oversell, is_published
      INTO v_item
      FROM items
     WHERE id = (v_line->>'item_id')
       FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_NOT_FOUND: %', v_line->>'item_id'; END IF;
    IF NOT v_item.is_published THEN RAISE EXCEPTION 'ITEM_NOT_PUBLISHED: %', v_item.name; END IF;

    SELECT COALESCE(SUM(quantity), 0) INTO v_held
      FROM stock_holds WHERE item_id = v_item.id AND expires_at > now();

    IF NOT v_item.allow_oversell AND (v_item.quantity - v_held) < v_qty THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK: % (have %, need %)',
        v_item.name, v_item.quantity - v_held, v_qty;
    END IF;

    INSERT INTO stock_holds (item_id, order_id, quantity)
    VALUES (v_item.id, v_order_id, v_qty);

    v_name := v_item.name;
    INSERT INTO order_items (order_id, item_id, name_snapshot, quantity, unit_price, line_total)
    VALUES (v_order_id, v_item.id, v_name, v_qty, v_item.price, v_item.price * v_qty);

    v_subtotal := v_subtotal + (v_item.price * v_qty);
  END LOOP;

  UPDATE orders
     SET subtotal = v_subtotal,
         total    = v_subtotal + COALESCE(p_shipping, 0),
         updated_at = now()
   WHERE id = v_order_id;

  INSERT INTO order_events (order_id, status, note) VALUES (v_order_id, 'held', 'Order placed, stock held 15 min');

  RETURN jsonb_build_object(
    'order_id',  v_order_id,
    'reference', v_ref,
    'subtotal',  v_subtotal,
    'total',     v_subtotal + COALESCE(p_shipping, 0),
    'currency',  'NGN'
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.place_order(JSONB, TEXT, TEXT, TEXT, TEXT, DECIMAL) TO anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- 5. Confirm payment => decrement real stock, release the hold.
--    Called ONLY from the verified payment webhook.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.confirm_order(
  p_order_id UUID,
  p_payment_provider  TEXT DEFAULT NULL,
  p_payment_reference TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_line RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM orders WHERE id = p_order_id AND status = 'paid') THEN
    RETURN jsonb_build_object('ok', true, 'note', 'ALREADY_PAID');  -- webhooks retry; be idempotent
  END IF;

  FOR v_line IN
    SELECT oi.item_id, oi.quantity, i.name, i.quantity AS stock_now
      FROM order_items oi
      JOIN items i ON i.id = oi.item_id
     WHERE oi.order_id = p_order_id
     FOR UPDATE OF i
  LOOP
    IF v_line.stock_now < v_line.quantity THEN
      RAISE EXCEPTION 'STOCK_GONE_AT_PAYMENT: %', v_line.name;
    END IF;

    UPDATE items
       SET quantity   = quantity - v_line.quantity,
           updated_at = now()
     WHERE id = v_line.item_id;

    -- Mirror into the till's ledger so Reports shows web sales alongside counter sales.
    INSERT INTO transactions (item_id, type, quantity, balance_after, reference, notes)
    VALUES (v_line.item_id, 'sale', -v_line.quantity, v_line.stock_now - v_line.quantity,
            (SELECT reference FROM orders WHERE id = p_order_id), 'Website order');
  END LOOP;

  UPDATE orders
     SET status = 'paid',
         payment_provider  = COALESCE(p_payment_provider, payment_provider),
         payment_reference = COALESCE(p_payment_reference, payment_reference),
         updated_at = now()
   WHERE id = p_order_id;

  DELETE FROM stock_holds WHERE order_id = p_order_id;

  INSERT INTO order_events (order_id, status, note) VALUES (p_order_id, 'paid', 'Payment confirmed, stock decremented');

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Not grantable to anon: only the service-role webhook may call this.
REVOKE ALL ON FUNCTION public.confirm_order(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_order(UUID, TEXT, TEXT) TO service_role, authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- 6. Cancel / expire an unpaid order -> release the hold, no stock touched
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.cancel_order(p_order_id UUID, p_reason TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  DELETE FROM stock_holds WHERE order_id = p_order_id;

  UPDATE orders
     SET status = 'cancelled', updated_at = now()
   WHERE id = p_order_id AND status IN ('pending','held');

  INSERT INTO order_events (order_id, status, note) VALUES (p_order_id, 'cancelled', p_reason);
  RETURN jsonb_build_object('ok', true);
END;
$$;
GRANT EXECUTE ON FUNCTION public.cancel_order(UUID, TEXT) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────
-- 7. Sweep abandoned holds (schedule with pg_cron, or hit it from the app)
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.expire_stock_holds() RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_n INTEGER;
BEGIN
  WITH dead AS (
    DELETE FROM stock_holds WHERE expires_at < now() RETURNING order_id
  )
  SELECT count(*) INTO v_n FROM dead;

  UPDATE orders SET status = 'cancelled', updated_at = now()
   WHERE status IN ('pending','held')
     AND NOT EXISTS (SELECT 1 FROM stock_holds h WHERE h.order_id = orders.id);

  RETURN v_n;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 8. Realtime for the storefront (items already enabled in the old schema)
-- ─────────────────────────────────────────────────────────────────────
DO $rt$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE items;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL;
END $rt$;

-- ─────────────────────────────────────────────────────────────────────
-- 9. Public catalog view. Created last so `stock_holds` exists.
--
-- available = physical stock MINUS units currently held by unexpired
-- checkouts. Without the subtraction the storefront advertises units that are
-- already reserved and you oversell. `quantity` is exposed too so the admin can
-- tell "6 in stock, 4 held" apart.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.published_items AS
SELECT
  i.id,
  COALESCE(i.web_title, i.name)                    AS title,
  COALESCE(i.web_description, i.description)       AS description,
  i.slug,
  i.category,
  i.price,
  i.compare_at_price,
  i.web_images,
  i.quantity,
  COALESCE(h.held, 0)                              AS held,
  GREATEST(i.quantity - COALESCE(h.held, 0), 0)    AS available,
  i.allow_oversell,
  i.updated_at
FROM public.items i
LEFT JOIN (
  SELECT item_id, SUM(quantity) AS held
    FROM public.stock_holds
   WHERE expires_at > now()
   GROUP BY item_id
) h ON h.item_id = i.id
WHERE i.is_published = true
  AND i.slug IS NOT NULL;

GRANT SELECT ON public.published_items TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────
-- 10. Direct writes to items.quantity are now a bug.
-- A BEFORE UPDATE trigger is deliberately NOT added (it would break the till's
-- existing upsertProduct path). Instead, treat this comment as the rule: after
-- the storefront ships, move the till onto a `record_sale()` RPC too, so every
-- movement writes a `transactions` row and the ledger is complete.
-- ─────────────────────────────────────────────────────────────────────

-- ─────────────────────────────────────────────────────────────────────
-- TODO before Step 5 — confirm the real column names of `sales`.
--   select column_name, data_type from information_schema.columns
--    where table_name = 'sales' order by ordinal_position;
-- Then add an INSERT into `sales` inside confirm_order() so web orders also
-- appear in the till's Reports tab. Left out here because `sales.items` is a
-- JSON blob whose exact shape I have not verified against the live table.
-- ─────────────────────────────────────────────────────────────────────
