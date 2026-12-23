-- 0012_supplier_details.sql
-- Supplier Details: Phone 2, Tax ID, State. Additive and idempotent.
-- Paste into the Supabase SQL editor. Until then the app still saves suppliers
-- (createSupplier retries without the new columns) but the extra fields are lost.

ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS phone2 TEXT DEFAULT '';
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS tax_id TEXT DEFAULT '';
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS state  TEXT DEFAULT '';
