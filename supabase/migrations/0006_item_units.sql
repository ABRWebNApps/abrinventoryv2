-- 0006_item_units.sql
-- Optional per-unit tracking: each physical unit of a product gets its own row,
-- its own IMEI/serial and its own scannable Unit ID.
--
-- ADDITIVE ONLY. One nullable-by-default boolean on items, one new table.
-- Products that do not need unit tracking keep track_units = false and behave
-- exactly as before. No data rewrite, no drops, no NOT NULL on existing rows.
--
-- Run it in the Supabase dashboard -> SQL Editor (same place 0000-0005 were run).
-- Safe to re-run.

ALTER TABLE public.items ADD COLUMN IF NOT EXISTS track_units BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.items.track_units IS
  'When true, quantity is driven by the in-stock rows in item_units, not typed by hand.';

-- ─────────────────────────────────────────────────────────────────────
-- item_units — one row per physical item (phone, laptop, printer, ...).
-- id is the Unit ID printed/scanned on the label; the app generates it.
-- status: 'in_stock' | 'sold'. Sold rows are kept as history.
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.item_units (
  id         TEXT PRIMARY KEY,
  item_id    TEXT NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  imei1      TEXT,
  imei2      TEXT,
  serial     TEXT,
  status     TEXT NOT NULL DEFAULT 'in_stock',
  sale_id    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  sold_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_item_units_item   ON public.item_units(item_id);
CREATE INDEX IF NOT EXISTS idx_item_units_status ON public.item_units(status);

-- IMEI and serial are unique across the WHOLE inventory. NULLs are excluded so
-- any number of units may omit the fields that do not apply to them.
CREATE UNIQUE INDEX IF NOT EXISTS idx_item_units_imei1
  ON public.item_units(imei1) WHERE imei1 IS NOT NULL AND imei1 <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_item_units_imei2
  ON public.item_units(imei2) WHERE imei2 IS NOT NULL AND imei2 <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_item_units_serial
  ON public.item_units(serial) WHERE serial IS NOT NULL AND serial <> '';

-- ─────────────────────────────────────────────────────────────────────
-- RLS — same permissive policy as every other table in this app (see the
-- long note in 0000_base_schema.sql). The app authenticates with its own
-- users table, so auth.role() is always 'anon'.
-- ─────────────────────────────────────────────────────────────────────
ALTER TABLE public.item_units ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS item_units_app_all ON public.item_units;
CREATE POLICY item_units_app_all ON public.item_units
  FOR ALL USING (true) WITH CHECK (true);

-- ─────────────────────────────────────────────────────────────────────
-- items.quantity always matches the in-stock unit count for tracked
-- products, whatever wrote the unit row (till, admin, or a future import).
-- Untracked products are left alone.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.sync_tracked_item_quantity() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  target_id TEXT := COALESCE(NEW.item_id, OLD.item_id);
  live      INTEGER;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.items WHERE id = target_id AND track_units) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT count(*) INTO live FROM public.item_units
   WHERE item_id = target_id AND status = 'in_stock';

  UPDATE public.items SET quantity = live WHERE id = target_id;
  RETURN COALESCE(NEW, OLD);
END $$;

DROP TRIGGER IF EXISTS item_units_sync_quantity ON public.item_units;
CREATE TRIGGER item_units_sync_quantity
  AFTER INSERT OR UPDATE OR DELETE ON public.item_units
  FOR EACH ROW EXECUTE FUNCTION public.sync_tracked_item_quantity();
