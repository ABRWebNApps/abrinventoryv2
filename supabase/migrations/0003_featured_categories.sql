-- 0003_featured_categories.sql
-- Adds the pieces the storefront's new sections need:
--   * items.is_featured        — the "Featured on website" switch
--   * public.categories        — a real category list the admin can manage
--   * published_items gains is_featured + sold (best-selling)
-- Idempotent: safe to re-run. Paste into the Supabase SQL editor.

-- ── 1. Featured flag ──────────────────────────────────────────────────────
ALTER TABLE public.items ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false;

-- ── 2. Categories ─────────────────────────────────────────────────────────
-- One row per category, so the inventory can create and assign them instead of
-- typing free text. `name` is what the admin sees; `slug` is the URL-safe form.
CREATE TABLE IF NOT EXISTS public.categories (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT UNIQUE NOT NULL,
  slug       TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Permissive on purpose: the app authenticates with its own users table, so
-- auth.role() is always 'anon' (see 0000). Tighten before public launch.
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS categories_all ON public.categories;
CREATE POLICY categories_all ON public.categories FOR ALL USING (true) WITH CHECK (true);

-- Backfill from whatever categories the products already use.
INSERT INTO public.categories (name, slug)
SELECT DISTINCT category, lower(regexp_replace(category, '[^a-zA-Z0-9]+', '-', 'g'))
FROM public.items
WHERE category IS NOT NULL AND category <> ''
ON CONFLICT (name) DO NOTHING;

-- ── 3. Catalog view: add is_featured + sold ───────────────────────────────
-- `sold` = units moved, read from the transactions ledger (type = 'sale'),
-- which both the till and website orders now write to.
CREATE OR REPLACE VIEW public.published_items AS
SELECT
  i.id,
  COALESCE(NULLIF(i.web_title, ''), i.name)              AS title,
  COALESCE(NULLIF(i.web_description, ''), i.description) AS description,
  i.slug,
  i.category,
  i.price,
  i.compare_at_price,
  CASE
    WHEN COALESCE(array_length(i.web_images, 1), 0) > 0 THEN i.web_images
    WHEN COALESCE(i.image_url, '') <> ''                THEN ARRAY[i.image_url]
    ELSE '{}'::text[]
  END                                                     AS web_images,
  i.quantity,
  COALESCE(h.held, 0)                                     AS held,
  GREATEST(i.quantity - COALESCE(h.held, 0), 0)           AS available,
  i.allow_oversell,
  i.updated_at,
  -- New columns MUST be appended at the END: CREATE OR REPLACE VIEW cannot
  -- reorder or rename existing columns (Postgres raises 42P16 otherwise).
  i.is_featured,
  COALESCE(s.sold, 0)                                     AS sold
FROM public.items i
LEFT JOIN (
  SELECT item_id, SUM(quantity) AS held
    FROM public.stock_holds
   WHERE expires_at > now()
   GROUP BY item_id
) h ON h.item_id = i.id
LEFT JOIN (
  SELECT item_id, SUM(-quantity) AS sold
    FROM public.transactions
   WHERE type = 'sale'
   GROUP BY item_id
) s ON s.item_id = i.id
WHERE i.is_published = true
  AND i.slug IS NOT NULL;

GRANT SELECT ON public.published_items TO anon, authenticated, service_role;
