
// AUTO-GENERATED from supabase/migrations/0000_base_schema.sql by the ABR storefront
// integration work. Edit the .sql file and regenerate — do not hand-edit the string below.
// This replaced the previous version, whose products INSERT listed 13 columns but supplied
// 14 values, so running it aborted the whole script and created no tables at all.
export const SUPABASE_SCHEMA_SQL = `-- 0000_base_schema.sql
-- ABR Technologies Limited — canonical base schema.
--
-- WHY THIS FILE EXISTS
-- The repo had two conflicting schema sources and NEITHER matched the code:
--   services/schema.ts   -> creates products, customers, sales, users, settings, activity_logs
--   supabase_schema.sql  -> creates items, profiles, transactions, audit_log, notifications, settings
-- storage.ts actually queries: items, profiles, sales, settings, users, activity_logs.
-- schema.ts also could never run: its products INSERT lists 13 columns but supplies
-- 14 values ("description" is missing from the column list), so the whole script
-- aborted and created nothing.
--
-- This file creates exactly the six tables the code reads and writes, with the
-- exact column names the code uses, and nothing else. If you add a column here
-- that storage.ts does not send, it will sit empty forever — so do not.
--
-- ID TYPES ARE ALL TEXT, ON PURPOSE.
-- The app generates ids inconsistently: crypto.randomUUID() for products
-- (Inventory.tsx:175) but Date.now().toString() for customers, users, sales and
-- barcode-scanned products (Customers.tsx:20, Staff.tsx:76, PointOfSale.tsx:411,
-- Inventory.tsx:284). A UUID column or an FK to auth.users would reject most of
-- those. Do not "fix" this to UUID without changing every id generator first.
--
-- Idempotent: safe to re-run.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ─────────────────────────────────────────────────────────────────────
-- items — the ONE stock table. till, admin and storefront all read this.
-- Column names must match productToDb() in services/storage.ts.
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.items (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  sku            TEXT NOT NULL,
  description    TEXT DEFAULT '',
  category       TEXT DEFAULT '',
  quantity       INTEGER NOT NULL DEFAULT 0,        -- the stock number
  price          NUMERIC(12,2) NOT NULL DEFAULT 0,  -- selling price
  cost           NUMERIC(12,2) NOT NULL DEFAULT 0,  -- vendorPrice; never expose to the web
  supplier       TEXT DEFAULT '',
  image_url      TEXT DEFAULT '',
  reorder_point  INTEGER NOT NULL DEFAULT 10,       -- lowStockThreshold
  created_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_items_sku  ON public.items(sku);
CREATE INDEX        IF NOT EXISTS idx_items_name ON public.items(name);
CREATE INDEX        IF NOT EXISTS idx_items_cat  ON public.items(category);

-- ─────────────────────────────────────────────────────────────────────
-- profiles — the app uses this as its CUSTOMERS table (storage.ts:131,150).
-- id is TEXT with NO foreign key: the app writes Date.now() ids here.
-- Column names must match the getCustomers / upsertCustomer mapping:
--   name <-> full_name, email <-> email  (phone and totalSpent are NOT persisted)
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.profiles (
  id         TEXT PRIMARY KEY,
  full_name  TEXT,
  email      TEXT,
  avatar_url TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- ─────────────────────────────────────────────────────────────────────
-- sales — the till's ledger. Quoted camelCase names: createSale() inserts the
-- raw TS Sale object, so the column names must match types.ts exactly.
-- items is a JSONB blob (SaleItem[]) — this is why the storefront gets its own
-- relational orders/order_items tables in 0001.
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.sales (
  id             TEXT PRIMARY KEY,
  date           TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  "customerId"   TEXT,
  "customerName" TEXT,
  "customerPhone" TEXT,          -- present in types.ts Sale; was missing from schema.ts
  items          JSONB NOT NULL DEFAULT '[]'::jsonb,
  "totalAmount"  NUMERIC(12,2) NOT NULL DEFAULT 0,
  "amountPaid"   NUMERIC(12,2) NOT NULL DEFAULT 0,
  balance        NUMERIC(12,2) NOT NULL DEFAULT 0,
  "paymentMethod" TEXT,
  status         TEXT,
  "dueDate"      TEXT,
  notes          TEXT,
  "staffId"      TEXT,
  "staffName"    TEXT
);
CREATE INDEX IF NOT EXISTS idx_sales_date   ON public.sales(date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_status ON public.sales(status);

-- ─────────────────────────────────────────────────────────────────────
-- users — the app's OWN login, separate from Supabase auth.
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.users (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL UNIQUE,
  password   TEXT NOT NULL,
  role       TEXT NOT NULL,        -- ADMIN | SALES_REP | INVENTORY_REP
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "lastLogin" TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- ─────────────────────────────────────────────────────────────────────
-- settings — single row, id = 1. saveSettings() upserts { id: 1, ... }.
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.settings (
  id              INTEGER PRIMARY KEY DEFAULT 1,
  "companyName"   TEXT,
  email           TEXT,
  phone           TEXT,
  address         TEXT,
  "currencySymbol" TEXT DEFAULT '₦',
  "taxRate"       NUMERIC DEFAULT 7.5,
  "logoUrl"       TEXT,
  "receiptPrefix" TEXT DEFAULT 'REC',
  "receiptIdDigits" INTEGER DEFAULT 6
);

-- ─────────────────────────────────────────────────────────────────────
-- activity_logs — written by logActivity() / createLog().
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id        TEXT PRIMARY KEY,
  "userId"  TEXT,
  "userName" TEXT,
  action    TEXT,
  details   TEXT,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
CREATE INDEX IF NOT EXISTS idx_activity_logs_ts ON public.activity_logs(timestamp DESC);

-- ─────────────────────────────────────────────────────────────────────
-- transactions — the stock-movement ledger. Created here because
-- 0001_ecommerce.sql's confirm_order() writes website sales into it so they
-- appear next to counter sales in Reports.
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.transactions (
  id            TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  item_id       TEXT REFERENCES public.items(id) ON DELETE CASCADE,
  type          TEXT NOT NULL,        -- 'sale' | 'purchase' | 'adjustment'
  quantity      INTEGER NOT NULL,     -- negative for a sale out
  balance_after INTEGER NOT NULL,
  reference     TEXT,
  notes         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
CREATE INDEX IF NOT EXISTS idx_transactions_item ON public.transactions(item_id);
CREATE INDEX IF NOT EXISTS idx_transactions_ts   ON public.transactions(created_at DESC);

-- ─────────────────────────────────────────────────────────────────────
-- RLS
--
-- READ THIS BEFORE DEPLOYING. The app authenticates with its OWN users table
-- and holds the session in localStorage; it never creates a Supabase auth
-- session. So auth.role() is always 'anon' — the policies in the old
-- supabase_schema.sql (INSERT/UPDATE/DELETE requiring 'authenticated') would
-- silently block every write the app makes. This is why permissive policies
-- are used here.
--
-- CONSEQUENCE YOU MUST ACCEPT OR FIX: with these policies and a publishable
-- key, anyone who reads the bundle can read and write items, sales, AND
-- public.users — including the plaintext password column. That is fine while
-- this is a single-shop internal tool on a key you can rotate. It is NOT fine
-- the moment the storefront ships, because the storefront key is public by
-- definition. Before Step 3 of the plan, move the admin/POS app onto Supabase
-- auth (or behind a server-side API with a secret key) and delete the public
-- policies on users/items/sales/profiles.
-- ─────────────────────────────────────────────────────────────────────
ALTER TABLE public.items         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions  ENABLE ROW LEVEL SECURITY;

DO $pol$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['items','profiles','sales','users','settings','activity_logs','transactions']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_app_all', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL USING (true) WITH CHECK (true)',
                   t || '_app_all', t);
  END LOOP;
END $pol$;

-- updated_at maintenance
CREATE OR REPLACE FUNCTION public.touch_updated_at() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = timezone('utc'::text, now());
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS items_touch_updated_at ON public.items;
CREATE TRIGGER items_touch_updated_at
  BEFORE UPDATE ON public.items
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ─────────────────────────────────────────────────────────────────────
-- SEED — same ten products as before, corrected into the \`items\` shape.
-- The old seed had the description and image_url values in the WRONG ORDER
-- relative to its column list; here description is text and image_url is a URL.
-- ON CONFLICT (sku) so re-running never duplicates.
-- ─────────────────────────────────────────────────────────────────────
INSERT INTO public.items (id, name, sku, category, price, quantity, reorder_point, supplier, description, image_url, cost)
VALUES
  (gen_random_uuid()::text, 'iPhone 15 Pro Max',        'APL-IP15PM-256',  'Smartphones', 1200000.00, 25, 5,  'Apple Inc.',          'Latest Apple flagship with A17 Pro chip, titanium design',        'https://images.unsplash.com/photo-1695048133142-1a20484d2569?auto=format&fit=crop&q=80&w=400', 1050000.00),
  (gen_random_uuid()::text, 'Samsung Galaxy S24 Ultra', 'SS-GS24U-512',    'Smartphones', 1050000.00, 18, 5,  'Samsung Electronics', 'Premium Android with S Pen, 200MP camera',                        'https://images.unsplash.com/photo-1610945265064-0e34e5519bbf?auto=format&fit=crop&q=80&w=400',  920000.00),
  (gen_random_uuid()::text, 'MacBook Pro 16 M3 Max',    'APL-MBP16-M3',    'Laptops',     2500000.00, 10, 3,  'Apple Inc.',          'Ultimate pro laptop with 16-core CPU, 40-core GPU',               'https://images.unsplash.com/photo-1517336714731-489689fd1ca8?auto=format&fit=crop&q=80&w=400', 2200000.00),
  (gen_random_uuid()::text, 'Sony WH-1000XM5',          'SON-WHXM5-BLK',   'Audio',        350000.00, 40, 8,  'Sony Corp',           'Industry-leading noise cancellation wireless headphones',         'https://images.unsplash.com/photo-1618366712010-f4ae9c647dcb?auto=format&fit=crop&q=80&w=400',  280000.00),
  (gen_random_uuid()::text, 'iPad Air M2',              'APL-IPAIR-M2',    'Tablets',      650000.00, 22, 5,  'Apple Inc.',          'Powerful tablet with M2 chip, 11-inch Liquid Retina display',     'https://images.unsplash.com/photo-1544244015-0df4b3ffc6b0?auto=format&fit=crop&q=80&w=400',  550000.00),
  (gen_random_uuid()::text, 'Dell XPS 15',              'DELL-XPS15-9530', 'Laptops',     1800000.00,  7, 3,  'Dell Technologies',   'Premium Windows laptop with OLED display',                        'https://images.unsplash.com/photo-1593642702821-c8da6771f0c6?auto=format&fit=crop&q=80&w=400', 1550000.00),
  (gen_random_uuid()::text, 'AirPods Pro 2nd Gen',      'APL-AIRP-PRO2',   'Audio',        180000.00, 55, 10, 'Apple Inc.',          'Adaptive audio, USB-C, improved noise cancellation',              'https://images.unsplash.com/photo-1603351154351-5e2d0600bb77?auto=format&fit=crop&q=80&w=400',  145000.00),
  (gen_random_uuid()::text, 'PlayStation 5 Slim',       'SON-PS5-SLIM',    'Gaming',       450000.00, 12, 4,  'Sony Interactive',    'Next-gen gaming console with 1TB SSD',                            'https://images.unsplash.com/photo-1606813907291-d86efa9b94db?auto=format&fit=crop&q=80&w=400',  380000.00),
  (gen_random_uuid()::text, 'Canon EOS R50',            'CN-EOSR50-24',    'Cameras',      750000.00,  9, 3,  'Canon Inc.',          'Mirrorless camera with 24.2MP APS-C sensor, 4K video',            'https://images.unsplash.com/photo-1516035069371-29a1b244cc32?auto=format&fit=crop&q=80&w=400',  620000.00),
  (gen_random_uuid()::text, 'Samsung 49 Odyssey G9',    'SS-ODG9-49',      'Monitors',     850000.00,  6, 3,  'Samsung Electronics', 'Ultra-wide 49-inch curved gaming monitor, 240Hz',                 'https://images.unsplash.com/photo-1527443224154-c4a3942d3acf?auto=format&fit=crop&q=80&w=400',  700000.00)
ON CONFLICT (sku) DO NOTHING;

-- the app's own staff accounts. CHANGE THESE PASSWORDS.
INSERT INTO public.users (id, name, email, password, role, "isActive") VALUES
  ('u1', 'System Admin', 'admin@abrtechnologies.ng', 'password', 'ADMIN',         true),
  ('u2', 'John Sales',   'sales@abrtechnologies.ng', 'password', 'SALES_REP',     true),
  ('u3', 'Sarah Stock',  'stock@abrtechnologies.ng', 'password', 'INVENTORY_REP', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.settings (id, "companyName", email, phone, address, "currencySymbol", "taxRate", "receiptPrefix", "receiptIdDigits")
VALUES (1, 'ABR Technologies Limited', 'admin@abrtechnologies.ng', '+234 800 123 4567',
        'NO 65 OTHURO ROAD OPPOSITE MADAM GHANA, OGHAREFE DELTA STATE NIGERIA', '₦', 7.5, 'REC', 6)
ON CONFLICT (id) DO NOTHING;

-- ─────────────────────────────────────────────────────────────────────
-- 0006_item_units.sql — optional per-unit tracking (IMEI / serial / Unit ID).
-- Appended by hand alongside the file above; it is ADDITIVE and safe to
-- re-run. Products that do not need it keep track_units = false and behave
-- exactly as before.
-- ─────────────────────────────────────────────────────────────────────
ALTER TABLE public.items ADD COLUMN IF NOT EXISTS track_units BOOLEAN NOT NULL DEFAULT false;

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

CREATE UNIQUE INDEX IF NOT EXISTS idx_item_units_imei1
  ON public.item_units(imei1) WHERE imei1 IS NOT NULL AND imei1 <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_item_units_imei2
  ON public.item_units(imei2) WHERE imei2 IS NOT NULL AND imei2 <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_item_units_serial
  ON public.item_units(serial) WHERE serial IS NOT NULL AND serial <> '';

ALTER TABLE public.item_units ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS item_units_app_all ON public.item_units;
CREATE POLICY item_units_app_all ON public.item_units
  FOR ALL USING (true) WITH CHECK (true);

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
`;
