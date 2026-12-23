-- 0013_brands.sql
-- Brand list scoped to a category, the items.brand column, and the
-- Phones/Smartphones merge. Idempotent: safe to re-run.
-- Paste into the Supabase SQL editor.

-- ── 1. Brand column on items ──────────────────────────────────────────────
ALTER TABLE public.items ADD COLUMN IF NOT EXISTS brand TEXT DEFAULT '';

-- ── 2. Brands table ───────────────────────────────────────────────────────
-- One row per (brand, category): "Infinix" under Phones is a different row from
-- "Infinix" under Accessories. `category` matches categories.name.
CREATE TABLE IF NOT EXISTS public.brands (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  category   TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (name, category)
);

-- Permissive on purpose: the app signs in against its own users table, so
-- auth.role() is always 'anon' (see 0000). Tighten before public launch.
ALTER TABLE public.brands ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brands_all ON public.brands;
CREATE POLICY brands_all ON public.brands FOR ALL USING (true) WITH CHECK (true);

-- ── 3. Merge "Smartphones" into "Phones" ──────────────────────────────────
UPDATE public.items
   SET category = 'Phones'
 WHERE lower(trim(category)) IN ('smartphones', 'smartphone');

INSERT INTO public.categories (name, slug) VALUES ('Phones', 'phones')
ON CONFLICT (name) DO NOTHING;

DELETE FROM public.categories
 WHERE lower(trim(name)) IN ('smartphones', 'smartphone');

-- ── 4. Seed the obvious phone brands ──────────────────────────────────────
INSERT INTO public.brands (name, category) VALUES
  ('Infinix', 'Phones'),
  ('Tecno',   'Phones'),
  ('iPhone',  'Phones'),
  ('Samsung', 'Phones'),
  ('Itel',    'Phones'),
  ('Oppo',    'Phones'),
  ('Nokia',   'Phones')
ON CONFLICT DO NOTHING;
