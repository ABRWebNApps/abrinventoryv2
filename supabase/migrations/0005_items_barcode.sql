-- 0005_items_barcode.sql
-- Scan-to-assign / scan-to-sell barcodes.
--
-- ADDITIVE ONLY: one nullable column + one partial unique index. No drops, no
-- data rewrite, no NOT NULL. Products that have no barcode yet keep NULL, and
-- NULLs are excluded from the unique index so any number of products can be
-- un-registered at once.
--
-- Run it in the Supabase dashboard -> SQL Editor (same place 0000-0004 were run).
-- Safe to re-run.

ALTER TABLE public.items ADD COLUMN IF NOT EXISTS barcode TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_items_barcode
  ON public.items (barcode)
  WHERE barcode IS NOT NULL;

COMMENT ON COLUMN public.items.barcode IS
  'Physical product barcode: EAN-8 (8), UPC-A (12) or EAN-13 (13) digits. NULL = not registered yet.';