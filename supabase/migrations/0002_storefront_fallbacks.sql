-- 0002_storefront_fallbacks.sql
-- PHASE 2 — Fix #1: fallback inventory details on publish.
-- Idempotent: safe to re-run. Paste into the Supabase SQL editor of the
-- production project (anon key has no DDL rights, so this must be run by hand).
--
-- WHY THIS EXISTS
--   The old `published_items` view used COALESCE(web_title, name). If the admin
--   saved an empty web title the value stored was '' (empty string, not NULL),
--   so COALESCE kept '' and the website showed a blank name/description. The
--   view also never fell back to the inventory image at all, so a published
--   product with no web images showed a placeholder tile.
--
-- WHAT CHANGES
--   title/description : NULLIF(x,'') makes a blank string behave like NULL, so
--                       the inventory name/description is used automatically.
--   web_images        : falls back to the inventory image_url when no web images
--                       were supplied, so a published product always has a photo.
--   Everything else (held/available/stock maths) is unchanged.

CREATE OR REPLACE VIEW public.published_items AS
SELECT
  i.id,
  -- Web title wins only when it is a real value; otherwise the inventory name.
  COALESCE(NULLIF(i.web_title, ''), i.name)              AS title,
  -- Same for the customer-facing description.
  COALESCE(NULLIF(i.web_description, ''), i.description) AS description,
  i.slug,
  i.category,
  i.price,
  i.compare_at_price,
  -- Use the web images if any were given, else wrap the inventory image into a
  -- one-element array, else an empty array (storefront then shows its logo).
  CASE
    WHEN COALESCE(array_length(i.web_images, 1), 0) > 0 THEN i.web_images
    WHEN COALESCE(i.image_url, '') <> ''                THEN ARRAY[i.image_url]
    ELSE '{}'::text[]
  END                                                     AS web_images,
  i.quantity,
  COALESCE(h.held, 0)                                     AS held,
  GREATEST(i.quantity - COALESCE(h.held, 0), 0)           AS available,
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
