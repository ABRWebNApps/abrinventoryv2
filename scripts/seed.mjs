// scripts/seed.mjs
// Idempotent seed of mock tech products into `items`.
// Upserts on the unique `sku` column, so re-running never duplicates and never
// wipes real data. Safe to run repeatedly.
//
//   npm run seed
//
// Field mapping to the real schema (supabase/migrations/0000_base_schema.sql):
//   brand        -> folded into `name` (no brand column exists in the schema;
//                   adding one would need a migration plus a productToDb change)
//   reorder_level-> reorder_point
//   created_at   -> set explicitly only for new rows, via the column default

import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
config({ path: path.join(root, '.env') });

const url = process.env.VITE_SUPABASE_URL;
const key = process.env.VITE_SUPABASE_ANON_KEY;
if (!url || !key) {
  console.error('FAIL: .env must define VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY');
  process.exit(1);
}

const supabase = createClient(url.replace(/\/$/, ''), key, {
  auth: { persistSession: false },
});

// 22 products across laptops, phones, tablets, monitors, keyboards, mice,
// headphones, storage, networking, cables/chargers, printers.
// Stock is deliberately mixed: 3 low-stock (at/below reorder_point) and 1
// out-of-stock, so alerts, filters and the storefront's sold-out state can be tested.
const P = (name, sku, category, price, cost, quantity, reorder_point, supplier, description) =>
  ({ name, sku, category, price, cost, quantity, reorder_point, supplier, description });

const PRODUCTS = [
  // laptops
  P('Dell Latitude 5440 Laptop',        'DELL-LAT5440-14', 'Laptops',    1250000, 1020000, 12, 4, 'Dell Technologies',  '14-inch business laptop, i5-1335U, 16GB RAM, 512GB SSD'),
  P('HP EliteBook 840 G10 Laptop',      'HP-EB840G10-14',  'Laptops',    1420000, 1180000,  7, 3, 'HP Nigeria',         '14-inch ultrabook, i7-1355U, 16GB RAM, 1TB SSD'),
  P('Lenovo ThinkPad E14 Laptop',       'LEN-TPE14-G5',    'Laptops',     980000,  810000, 15, 5, 'Lenovo Partner',     '14-inch ThinkPad, Ryzen 5 7530U, 8GB RAM, 256GB SSD'),
  P('MacBook Air 13 M3 Laptop',         'APL-MBA13-M3',    'Laptops',    1750000, 1520000,  3, 4, 'Apple Inc.',         '13-inch MacBook Air, M3, 8GB unified memory, 256GB SSD'),
  // phones
  P('Samsung Galaxy S24 Ultra Phone',   'SS-GS24U-512',    'Phones',     1050000,  920000, 18, 5, 'Samsung Electronics','6.8-inch flagship, 12GB RAM, 512GB, S Pen, 200MP camera'),
  P('iPhone 15 Pro Max Phone',          'APL-IP15PM-256',  'Phones',     1200000, 1050000, 25, 5, 'Apple Inc.',         '6.7-inch flagship, A17 Pro, 256GB, titanium'),
  P('Tecno Camon 30 Phone',             'TEC-CAM30-256',   'Phones',      285000,  235000, 40, 10,'Tecno Mobile',       '6.78-inch AMOLED, 8GB RAM, 256GB, 50MP camera'),
  P('Infinix Note 40 Phone',            'INF-NOTE40-128',  'Phones',      215000,  178000, 30, 10,'Infinix',            '6.78-inch AMOLED, 8GB RAM, 128GB, 45W fast charge'),
  // tablets
  P('iPad Air M2 Tablet',               'APL-IPAIR-M2',    'Tablets',     650000,  550000, 22, 5, 'Apple Inc.',         '11-inch Liquid Retina, M2, 128GB, Wi-Fi'),
  P('Samsung Galaxy Tab S9 FE Tablet',  'SS-GTS9FE-128',   'Tablets',     480000,  405000,  9, 4, 'Samsung Electronics','10.9-inch tablet, 6GB RAM, 128GB, S Pen included'),
  // monitors
  P('Samsung 49 Odyssey G9 Monitor',    'SS-ODG9-49',      'Monitors',    850000,  700000,  6, 3, 'Samsung Electronics','Ultra-wide 49-inch curved gaming monitor, 240Hz'),
  P('LG 27 4K UHD Monitor',             'LG-27UP850-27',   'Monitors',    420000,  345000, 11, 4, 'LG Electronics',     '27-inch 4K IPS, USB-C 96W, HDR400'),
  P('Dell 24 P2422H Monitor',           'DELL-P2422H-24',  'Monitors',    195000,  158000, 20, 6, 'Dell Technologies',  '24-inch FHD IPS monitor, height adjustable, HDMI/DP'),
  // keyboards + mice
  P('Logitech MX Keys S Keyboard',      'LOG-MXKEYS-S',    'Keyboards',   145000,  118000, 14, 5, 'Logitech',           'Wireless backlit keyboard, multi-device, USB-C'),
  P('Keychron K8 Pro Keyboard',         'KEY-K8PRO-TKL',   'Keyboards',   135000,  108000,  8, 4, 'Keychron',           'TKL mechanical keyboard, hot-swappable, Bluetooth'),
  P('Logitech MX Master 3S Mouse',      'LOG-MXM3S-BLK',   'Mice',        125000,   98000, 17, 5, 'Logitech',           'Wireless ergonomic mouse, 8K DPI, quiet clicks'),
  P('HP X500 Wired Mouse',              'HP-X500-MOUSE',   'Mice',         12000,    7500, 60, 15,'HP Nigeria',         'Wired optical mouse, 1600 DPI, USB-A'),
  // audio
  P('Sony WH-1000XM5 Headphones',       'SON-WHXM5-BLK',   'Headphones',  350000,  280000, 40, 8, 'Sony Corp',          'Industry-leading noise cancelling wireless headphones'),
  P('Apple AirPods Pro 2nd Gen',        'APL-AIRP-PRO2',   'Headphones',  180000,  145000, 55, 10,'Apple Inc.',         'Adaptive audio, USB-C, active noise cancellation'),
  // storage
  P('Samsung 980 PRO 1TB NVMe SSD',     'SS-980PRO-1TB',   'Storage',     145000,  118000, 26, 8, 'Samsung Electronics','PCIe 4.0 NVMe M.2 SSD, 7000MB/s read'),
  P('Seagate Barracuda 2TB HDD',        'SEA-BAR2TB-35',   'Storage',      98000,   76000,  4, 5, 'Seagate',            '3.5-inch 7200RPM SATA HDD, 256MB cache'),
  // networking
  P('TP-Link Archer AX55 Router',       'TPL-AX55-WIFI6',  'Networking',   95000,   72000, 13, 5, 'TP-Link',            'Wi-Fi 6 dual-band router, AX3000, 4 antennas'),
  P('Ubiquiti UniFi U6+ Access Point',  'UBI-U6PLUS-AP',   'Networking',  165000,  132000,  0, 3, 'Ubiquiti',           'Wi-Fi 6 ceiling access point, PoE, 3000 Mbps'),
  // cables + chargers
  P('Apple 20W USB-C Charger',          'APL-20W-USBC',    'Cables/Chargers', 32000, 24000, 75, 20,'Apple Inc.',       '20W USB-C power adapter, fast charge'),
  P('Anker PowerLine III USB-C Cable',  'ANK-PL3-USBC-2M', 'Cables/Chargers', 18000, 12500, 90, 25,'Anker',            '2m USB-C to USB-C cable, 60W, braided'),
  // printer
  P('HP LaserJet M209dwe Printer',      'HP-M209DWE-LJ',   'Printers',    310000,  262000,  5, 3, 'HP Nigeria',         'Monochrome wireless laser printer, duplex, A4'),
];

console.log(`seeding ${PRODUCTS.length} products into items (upsert on sku)...`);

const { error } = await supabase.from('items').upsert(PRODUCTS, { onConflict: 'sku' });
if (error) {
  console.error('FAIL:', error.code || '', error.message);
  if (error.code === '42P01') {
    console.error('The items table does not exist. Run supabase/migrations/0000_base_schema.sql first.');
  } else if (error.code === 'PGRST204' || error.code === '42703') {
    console.error('Column mismatch: the live items table differs from 0000_base_schema.sql.');
  }
  process.exit(1);
}

const { count, error: cErr } = await supabase
  .from('items').select('*', { count: 'exact', head: true });
if (cErr) { console.error('FAIL counting:', cErr.message); process.exit(1); }

console.log(`OK: items now holds ${count} rows`);
const { data: rows } = await supabase.from('items').select('quantity,reorder_point');
if (rows) {
  const lowStock = rows.filter(r => r.quantity > 0 && r.quantity <= r.reorder_point).length;
  const outOfStock = rows.filter(r => r.quantity === 0).length;
  console.log(`    low-stock=${lowStock}  out-of-stock=${outOfStock}`);
}
