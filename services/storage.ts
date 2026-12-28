import { Product, Customer, Sale, AppSettings, User, ActivityLog, Category, Brand, AppNotification, ItemUnit, Message, MessageType, Supplier, ReceivingBank } from '../types';
import { supabase, isSupabaseConfigured } from './supabase';
import { can, normalizeRole } from './permissions';
import { saveAvatar } from './avatars';
import { readSessionUser, getStoredSessionId, setStoredSessionId } from './session';

// Capability re-check inside the write paths. The UI already hides what a role
// cannot do; this is the second layer so a tampered client calling api.*
// directly still gets refused. NOTE: this is client-side (the app signs in
// against its own `users` table with a session-scoped session, see 0000 RLS
// note) — it stops a modified bundle, not a raw PostgREST call with the
// publishable key. Real server-side ACLs need Supabase auth.
const sessionRole = (): string | null => {
  try {
    const role = readSessionUser<any>()?.role;
    return role ? normalizeRole(role) : null;
  } catch {
    return null;
  }
};

const requireCap = (cap: Parameters<typeof can>[1], message: string) => {
  const role = sessionRole();
  if (role && can(role, cap)) return;
  throw new Error(message);
};

const CANONICAL_COMPANY_NAME = 'ABR Technologies Limited';
const CANONICAL_ADDRESS = 'NO 65 OTHURO ROAD OPPOSITE MADAM GHANA, OGHAREFE DELTA STATE NIGERIA';

const normalizeSettingsBranding = (settings: AppSettings): AppSettings => {
  const legacy = [
    'KRINAS TECH INVENTORY', 'Krinas Tech System', 'Krinas Tech',
    'ABR Technologies', 'ABR TECHNOLOGIES',
    'ABR Technologies Inventory', 'ABR TECH INVENTORY', 'ABR TECHNOLOGIES INVENTORY',
  ];
  const legacyAddresses = ['15, Victoria Island, Lagos, Nigeria'];
  const companyName = legacy.includes(settings.companyName) ? CANONICAL_COMPANY_NAME : settings.companyName;
  const address = !settings.address || legacyAddresses.includes(settings.address) ? CANONICAL_ADDRESS : settings.address;
  const logoUrl = settings.logoUrl ? settings.logoUrl : '/abrlogo.png';
  return { ...settings, companyName, address, logoUrl };
};

// URL-safe slug for the storefront. Derived from the name when the admin
// leaves the slug blank, so a published product always has a stable URL.
export const slugify = (s: string): string =>
  s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

// Merged categories: "Smartphones" and "Phones" are ONE category. Applied on
// read so a row saved before the merge still shows and files under Phones.
const MERGED_CATEGORIES: Record<string, string> = { smartphones: 'Phones', smartphone: 'Phones' };
export const normalizeCategory = (c?: string | null): string => {
  const raw = (c || '').trim();
  return MERGED_CATEGORIES[raw.toLowerCase()] || raw;
};

// Map Product to DB columns (items table)
const productToDb = (p: Product) => ({
  id: p.id,
  name: p.name,
  sku: p.sku || p.id,
  barcode: p.barcode && p.barcode.trim() ? p.barcode.trim() : null,
  description: p.description || '',
  category: p.category || '',
  ...(p.brand ? { brand: p.brand } : {}),
  quantity: p.stock,
  price: p.price || 0,
  cost: p.vendorPrice || 0,
  supplier: p.supplier || '',
  image_url: p.imageUrl || '',
  reorder_point: p.lowStockThreshold || 10,
  created_at: p.stockDate || new Date().toISOString(),

  // Web-facing columns. Omitting them here silently blanks them (the columns
  // exist, so the write succeeds and nothing looks wrong).
  is_published: !!p.isPublished,
  slug: (p.slug && p.slug.trim()) ? slugify(p.slug) : slugify(p.name || ''),
  // Blank web fields MUST be NULL, never ''. The published_items view resolves
  // them with COALESCE(web_title, name): an empty string wins over that fallback
  // and the website renders nothing. Same reason for description and images.
  web_title: p.webTitle && p.webTitle.trim() ? p.webTitle.trim() : null,
  web_description: p.webDescription && p.webDescription.trim() ? p.webDescription.trim() : null,
  web_images: Array.isArray(p.webImages) && p.webImages.length ? p.webImages : null,
  compare_at_price: p.compareAtPrice || null,
  allow_oversell: !!p.allowOversell,
  is_featured: !!p.isFeatured,

  // Unit tracking, sent ONLY when it is switched on. Keeping the key out of an
  // untracked save means the payload is byte-for-byte what it was before this
  // feature existed, so a normal product save never depends on the 0006
  // migration having been run.
  ...(p.trackUnits ? { track_units: true } : {})
});

// Map DB columns back to Product (from items table)
export const dbToProduct = (item: any): Product => ({
  id: item.id,
  name: item.name,
  sku: item.sku || '',
  barcode: item.barcode || '',
  category: normalizeCategory(item.category),
  brand: item.brand || '',
  price: item.price || 0,
  stock: item.quantity || 0,
  lowStockThreshold: item.reorder_point || 10,
  enableLowStockAlert: true,
  supplier: item.supplier || '',
  description: item.description || '',
  imageUrl: item.image_url || '',
  vendorPrice: item.cost || 0,
  stockDate: item.created_at || undefined,

  isPublished: !!item.is_published,
  slug: item.slug || '',
  webTitle: item.web_title || '',
  webDescription: item.web_description || '',
  webImages: Array.isArray(item.web_images) ? item.web_images : [],
  compareAtPrice: item.compare_at_price ?? undefined,
  allowOversell: !!item.allow_oversell,
  isFeatured: !!item.is_featured,
  trackUnits: !!item.track_units
});

// ── Unit tracking mapping (item_units) ────────────────────────────────
// Column names are snake_case in the DB, camelCase in the app.
const unitToDb = (u: ItemUnit) => ({
  id: u.id,
  item_id: u.itemId,
  imei1: u.imei1 && u.imei1.trim() ? u.imei1.trim() : null,
  imei2: u.imei2 && u.imei2.trim() ? u.imei2.trim() : null,
  serial: u.serial && u.serial.trim() ? u.serial.trim() : null,
  status: u.status || 'in_stock',
  sale_id: u.saleId || null,
  sold_at: u.soldAt || null,
});

export const dbToUnit = (row: any): ItemUnit => ({
  id: row.id,
  itemId: row.item_id,
  imei1: row.imei1 || undefined,
  imei2: row.imei2 || undefined,
  serial: row.serial || undefined,
  status: row.status === 'sold' ? 'sold' : 'in_stock',
  saleId: row.sale_id || undefined,
  createdAt: row.created_at || undefined,
  soldAt: row.sold_at || undefined,
});

// ── Is the unit-tracking migration applied yet? ──────────────────────
// item_units is an OPTIONAL table. Its absence must never block the rest of
// the app (products, till, storefront), so nothing probes it on startup: the
// check happens only when a unit action is attempted, and the error names the
// fix instead of leaving a silent failure on screen.
const MISSING_RELATION_CODES = ['42P01', '42703', 'PGRST205', 'PGRST204'];

export const isMissingRelation = (e: any): boolean =>
  !!e && (MISSING_RELATION_CODES.includes(e.code) || e.status === 404);

export const UNIT_MIGRATION_HINT =
  'Unit tracking is not set up on this database yet. Run supabase/migrations/0006_item_units.sql ' +
  'in the Supabase SQL editor, then save again.';

// Two products may legitimately share a name ("Adapter 2A" stocked twice), but
// every row gets a slug and items.slug is globally unique — the second save
// used to die with 23505 / idx_items_slug_published and lose the whole product.
// Suffix the newcomer (-2, -3, ...) instead of failing the save.
const withUniqueSlug = async (payload: any): Promise<any> => {
  if (!payload.slug) return payload;
  try {
    const { data } = await supabase.from('items').select('id, slug').like('slug', `${payload.slug}%`);
    const taken = new Set(
      ((data as any[]) || []).filter(row => row.id !== payload.id).map(row => row.slug)
    );
    if (!taken.has(payload.slug)) return payload;
    let suffix = 2;
    while (taken.has(`${payload.slug}-${suffix}`)) suffix += 1;
    return { ...payload, slug: `${payload.slug}-${suffix}` };
  } catch (e) {
    console.warn('Slug check failed, saving as-is', e);
    return payload;
  }
};

// --- API Implementation ---
export const api = {
  // Check if tables exist
  async checkDatabaseSchema(): Promise<boolean> {
    if (!isSupabaseConfigured()) return false;
    try {
        const { error } = await supabase.from('items').select('id').limit(1);
        if (!error) return true;

        // Supabase/PostgREST report a missing table as PGRST205 (HTTP 404),
        // NOT the raw Postgres 42P01. Treating only 42P01 as "missing" made
        // this return true on an un-migrated project, so the Database Setup
        // screen never appeared and every screen silently loaded empty.
        const code = (error as any).code;
        const status = (error as any).status;
        const missingTable =
          code === '42P01' ||
          code === 'PGRST205' ||
          code === 'PGRST204' ||
          status === 404;
        return !missingTable;
    } catch(e) {
        return false;
    }
  },

  // Database Seeding — seed default users only
  async seedDatabase(): Promise<void> {
    if (!isSupabaseConfigured()) return;
    try {
      const { data: uData } = await supabase.from('users').select('id').limit(1);
      if (!uData || uData.length === 0) {
        console.log("Seeding default users...");
        await supabase.from('users').insert([
          { id: 'u1', name: 'System Admin', email: 'admin@abrtechnologies.ng', password: 'password', role: 'ADMIN', isActive: true },
          { id: 'u2', name: 'John Sales', email: 'sales@abrtechnologies.ng', password: 'password', role: 'SALES_REP', isActive: true },
          { id: 'u3', name: 'Sarah Stock', email: 'stock@abrtechnologies.ng', password: 'password', role: 'INVENTORY_REP', isActive: true },
          { id: 'u4', name: 'Ada Supervisor', email: 'supervisor@abrtechnologies.ng', password: 'password', role: 'SALES_SUPERVISOR', isActive: true },
          { id: 'u5', name: 'Musa Stockroom', email: 'stockroom@abrtechnologies.ng', password: 'password', role: 'STOCK_MANAGER', isActive: true },
          { id: 'u6', name: 'Grace Manager', email: 'manager@abrtechnologies.ng', password: 'password', role: 'SALES_MANAGER', isActive: true }
        ]);
      }
    } catch (err) {
      console.warn("User seeding skipped or failed", err);
    }
  },

  // Products
  async getProducts(): Promise<Product[]> {
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase.from('items').select('*');
        if (!error && data) {
           return (data as any[]).map(dbToProduct);
        }
      } catch (err) {
        console.warn("Failed to fetch products from DB");
      }
      return [];
    }
    return [];
  },

  // Barcode lookup for the till. Exact match only: a partial match would sell
  // the wrong item. Returns null when nothing is registered under that code.
  async findProductByBarcode(code: string): Promise<Product | null> {
    if (!isSupabaseConfigured()) return null;
    try {
      const { data, error } = await supabase.from('items').select('*').eq('barcode', code).maybeSingle();
      if (error) throw error;
      return data ? dbToProduct(data) : null;
    } catch (e) {
      console.warn('Barcode lookup failed', e);
      return null;
    }
  },

  async upsertProduct(product: Product): Promise<Product> {
    const dbProduct = { ...product };
    const payload: any = await withUniqueSlug(productToDb(dbProduct));

    if (isSupabaseConfigured()) {
      const write = async (row: any) => {
        const { data: existing } = await supabase.from('items').select('id').eq('id', dbProduct.id).maybeSingle();
        if (existing) {
          requireCap('products.edit', 'Your role cannot edit product details or pricing.');
          const { error } = await supabase.from('items').update(row).eq('id', dbProduct.id);
          if (error) throw error;
        } else {
          requireCap('products.add', 'Your role cannot add products.');
          const { error } = await supabase.from('items').insert(row);
          if (error) throw error;
        }
      };
      try {
        try {
          await write(payload);
        } catch (e: any) {
          // 0013 not pasted yet -> the `brand` column does not exist. Retry
          // without it so a branded product never blocks the whole save.
          const code = e?.code;
          if ((code === 'PGRST204' || code === '42703') && 'brand' in payload) {
            const { brand: _b, ...legacy } = payload;
            await write(legacy);
          } else {
            throw e;
          }
        }
      } catch (e) {
         console.warn("DB write failed for product", e);
         throw e; // propagate so UI shows the error
      }
    }
    return dbProduct;
  },

  async deleteProduct(id: string): Promise<void> {
    if (isSupabaseConfigured()) {
      try {
        requireCap('products.delete', 'Your role cannot delete products.');
        const { error } = await supabase.from('items').delete().eq('id', id);
        if (error) throw error;
      } catch (e) { 
        console.warn("DB delete failed for product", e);
        throw e;
      }
    }
  },

  // ── Unit tracking ───────────────────────────────────────────────────
  // Every physical unit of a tracked product. Sales/audit history stays even
  // after the product is deleted (FK cascade removes it with the product).

  // All units, optionally narrowed to one product. Small shop, so the whole
  // table is a fine read and keeps the till's in-stock checks offline-free.
  async getUnits(itemId?: string): Promise<ItemUnit[]> {
    if (!isSupabaseConfigured()) return [];
    try {
      let q = supabase.from('item_units').select('*');
      if (itemId) q = q.eq('item_id', itemId);
      const { data, error } = await q;
      if (!error && data) return (data as any[]).map(dbToUnit);
    } catch (e) { console.warn('Failed to fetch units', e); }
    return [];
  },

  // Resolve a scanned value to the exact unit. Used by the till: an IMEI, a
  // serial or a printed Unit ID all land on the same row.
  async findUnit(code: string): Promise<ItemUnit | null> {
    const value = (code || '').trim();
    if (!isSupabaseConfigured() || !value) return null;
    try {
      const { data, error } = await supabase.from('item_units').select('*')
        .or(`id.eq.${value},imei1.eq.${value},imei2.eq.${value},serial.eq.${value}`)
        .limit(1);
      if (error) throw error;
      const row = (data as any[])?.[0];
      return row ? dbToUnit(row) : null;
    } catch (e) { console.warn('Unit lookup failed', e); return null; }
  },

  // Persist the units the product form is holding. Units that were removed and
  // are still in stock are deleted; sold units are never deleted (they are the
  // audit trail of which IMEI went out on which sale). Everything else is
  // upserted, then items.quantity is left to the DB trigger to keep in step.
  async saveProductUnits(itemId: string, units: ItemUnit[]): Promise<void> {
    if (!isSupabaseConfigured()) return;
    try {
      const { data: existing } = await supabase.from('item_units')
        .select('id, status').eq('item_id', itemId);
      const keep = new Set(units.map(u => u.id));
      const doomed = ((existing as any[]) || [])
        .filter(r => !keep.has(r.id) && r.status !== 'sold')
        .map(r => r.id);

      if (doomed.length) {
        const { error } = await supabase.from('item_units').delete().in('id', doomed);
        if (error) throw error;
      }
      if (units.length) {
        const { error } = await supabase.from('item_units')
          .upsert(units.map(u => ({ ...unitToDb(u), item_id: itemId })));
        if (error) throw error;
      }
    } catch (e) {
      if (isMissingRelation(e)) throw new Error(UNIT_MIGRATION_HINT);
      console.warn('DB write failed for units', e);
      throw e; // propagate so the form can name the duplicate
    }
  },

  // A unit has been sold: flip it and stamp the sale it went out on.
  async markUnitsSold(unitIds: string[], saleId: string): Promise<void> {
    if (!isSupabaseConfigured() || unitIds.length === 0) return;
    try {
      const { error } = await supabase.from('item_units')
        .update({ status: 'sold', sale_id: saleId, sold_at: new Date().toISOString() })
        .in('id', unitIds);
      if (error) throw error;
    } catch (e) { console.warn('DB write failed marking units sold', e); }
  },

  // Put a unit back on the shelf (undo a sale or a mis-scan).
  async markUnitsInStock(unitIds: string[]): Promise<void> {
    if (!isSupabaseConfigured() || unitIds.length === 0) return;
    try {
      const { error } = await supabase.from('item_units')
        .update({ status: 'in_stock', sale_id: null, sold_at: null })
        .in('id', unitIds);
      if (error) throw error;
    } catch (e) { console.warn('DB write failed restocking units', e); }
  },

  // Customers
  async getCustomers(): Promise<Customer[]> {
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase.from('profiles').select('*');
        if (!error && data) {
           return (data as any[]).map(p => ({
             id: p.id,
             name: p.full_name || p.email || 'Unknown',
             email: p.email || '',
             phone: '',
             totalSpent: 0
           }));
        }
      } catch (e) { console.warn("Failed to fetch customers from DB"); }
      return [];
    }
    return [];
  },

  async upsertCustomer(customer: Customer): Promise<Customer> {
    // Inventory Manager (STOCK_MANAGER) cannot create customers. Every role
    // that could add a customer before still can.
    requireCap('customers.create', 'Your role cannot add customers.');
    if (isSupabaseConfigured()) {
       try { 
         const { error } = await supabase.from('profiles').upsert({ 
           id: customer.id, 
           full_name: customer.name, 
           email: customer.email 
         }); 
         if (error) throw error;
       } catch(e) {
         console.warn("DB write failed for customer", e);
       }
    }
    return customer;
  },

  async deleteCustomer(id: string): Promise<void> {
    requireCap('customers.delete', 'Your role cannot remove customers.');
    if (isSupabaseConfigured()) {
      try { 
        const { error } = await supabase.from('profiles').delete().eq('id', id);
        if (error) throw error;
      } catch(e) {
        console.warn("DB delete failed for customer", e);
      }
    }
  },

  // Sales
  async getSales(): Promise<Sale[]> {
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase.from('sales').select('*');
        if (!error && data) {
            return data as Sale[];
        }
      } catch(e) { console.warn("Failed to fetch sales from DB"); }
      return [];
    }
    return [];
  },

  async createSale(sale: Sale): Promise<Sale> {
    if (isSupabaseConfigured()) {
      try {
        // customerAddress is a display-only field on Sale with no matching
        // column in public.sales; strip it so the insert never fails.
        const { customerAddress: _customerAddress, ...row } = sale;
        let { error } = await supabase.from('sales').insert(row);
        // receivingBank ships in 0011. Until that migration is pasted, retry
        // without the column so a transfer sale still persists.
        if (error && (error as any).code && ['PGRST204', '42703'].includes((error as any).code)) {
          const { receivingBank: _receivingBank, ...legacy } = row as any;
          ({ error } = await supabase.from('sales').insert(legacy));
        }
        if (error) throw error;
      } catch (err) {
        console.warn("DB write failed for sale", err);
      }
    }
    return sale;
  },

  // ── Suppliers (0011) ──────────────────────────────────────────────
  async getSuppliers(): Promise<Supplier[]> {
    if (!isSupabaseConfigured()) return [];
    try {
      const { data, error } = await supabase.from('suppliers').select('*').order('name');
      if (!error && data) {
        return (data as any[]).map(row => ({
          id: row.id,
          name: row.name,
          contactName: row.contact_name || '',
          phone: row.phone || '',
          phone2: row.phone2 || '',
          email: row.email || '',
          taxId: row.tax_id || '',
          address: row.address || '',
          state: row.state || '',
          banks: Array.isArray(row.banks) ? row.banks : [],
          createdAt: row.created_at || undefined,
        }));
      }
    } catch (e) { console.warn('Failed to fetch suppliers'); }
    return [];
  },

  async createSupplier(payload: { name: string; contactName?: string; phone?: string; phone2?: string; email?: string; taxId?: string; address?: string; state?: string; banks?: { bankName: string; accountNumber: string; accountName: string }[] }): Promise<Supplier> {
    requireCap('suppliers.create', 'Your role cannot add suppliers.');
    const cleanName = (payload.name || '').trim();
    if (!cleanName) throw new Error('Supplier name is required.');
    const phone = (payload.phone || '').trim();
    const address = (payload.address || '').trim();
    if (!phone) throw new Error('Phone 1 is required.');
    if (!address) throw new Error('Address is required.');
    const supplier: Supplier = {
      id: `sup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      contactName: (payload.contactName || '').trim(),
      phone,
      phone2: (payload.phone2 || '').trim(),
      email: (payload.email || '').trim(),
      taxId: (payload.taxId || '').trim(),
      address,
      state: (payload.state || '').trim(),
      // Only accounts with all three fields filled are kept.
      banks: (payload.banks || [])
        .map(b => ({
          bankName: (b.bankName || '').trim(),
          accountNumber: (b.accountNumber || '').trim(),
          accountName: (b.accountName || '').trim(),
        }))
        .filter(b => b.bankName && b.accountNumber && b.accountName),
    };
    if (!isSupabaseConfigured()) return supplier;
    const row: Record<string, any> = {
      id: supplier.id,
      name: supplier.name,
      contact_name: supplier.contactName,
      phone: supplier.phone,
      phone2: supplier.phone2,
      email: supplier.email,
      tax_id: supplier.taxId,
      address: supplier.address,
      state: supplier.state,
      banks: supplier.banks,
    };
    let { error } = await supabase.from('suppliers').insert(row);
    // 0014 not pasted yet -> retry without `banks`, then without 0012's columns.
    if (error && ((error as any).code === 'PGRST204' || (error as any).code === '42703')) {
      const { banks: _bk, ...noBanks } = row;
      ({ error } = await supabase.from('suppliers').insert(noBanks));
    }
    // 0012 not pasted yet -> retry without the new columns so saving still works.
    if (error && ((error as any).code === 'PGRST204' || (error as any).code === '42703')) {
      const { phone2: _p2, tax_id: _tax, state: _st, ...legacy } = row;
      ({ error } = await supabase.from('suppliers').insert(legacy));
    }
    if (error) {
      if ((error as any).code === '23505') throw new Error('A supplier with that name already exists.');
      if (isMissingRelation(error)) throw new Error('Suppliers are not set up on this database yet. Run supabase/migrations/0011_security_suppliers_banks.sql in the Supabase SQL editor.');
      throw new Error(error.message || 'Failed to save supplier.');
    }
    return supplier;
  },

  async updateSupplier(id: string, payload: { name: string; contactName?: string; phone?: string; phone2?: string; email?: string; taxId?: string; address?: string; state?: string; banks?: { bankName: string; accountNumber: string; accountName: string }[] }): Promise<void> {
    requireCap('suppliers.create', 'Your role cannot edit suppliers.');
    if (!isSupabaseConfigured()) return;
    const row: Record<string, any> = {
      name: (payload.name || '').trim(),
      contact_name: (payload.contactName || '').trim(),
      phone: (payload.phone || '').trim(),
      phone2: (payload.phone2 || '').trim(),
      email: (payload.email || '').trim(),
      tax_id: (payload.taxId || '').trim(),
      address: (payload.address || '').trim(),
      state: (payload.state || '').trim(),
      banks: (payload.banks || [])
        .map(b => ({
          bankName: (b.bankName || '').trim(),
          accountNumber: (b.accountNumber || '').trim(),
          accountName: (b.accountName || '').trim(),
        }))
        .filter(b => b.bankName && b.accountNumber && b.accountName),
    };
    let { error } = await supabase.from('suppliers').update(row).eq('id', id);
    // Same tolerance as createSupplier: a missing `banks` column must not block edits.
    if (error && ((error as any).code === 'PGRST204' || (error as any).code === '42703')) {
      const { banks: _bk, ...noBanks } = row;
      ({ error } = await supabase.from('suppliers').update(noBanks).eq('id', id));
    }
    if (error) {
      if ((error as any).code === '23505') throw new Error('A supplier with that name already exists.');
      throw new Error(error.message || 'Failed to update supplier.');
    }
  },

  // ── Receiving banks for Transfer payments (0011) ──────────────────
  async getReceivingBanks(): Promise<ReceivingBank[]> {
    if (!isSupabaseConfigured()) return [];
    try {
      const { data, error } = await supabase.from('receiving_banks').select('*').order('created_at');
      if (!error && data) {
        return (data as any[]).map(row => ({
          id: row.id,
          bankName: row.bank_name,
          accountName: row.account_name,
          accountNumber: row.account_number,
          createdAt: row.created_at || undefined,
        }));
      }
    } catch (e) { console.warn('Failed to fetch receiving banks'); }
    return [];
  },

  async createReceivingBank(payload: { bankName: string; accountName: string; accountNumber: string }): Promise<ReceivingBank> {
    const bankName = (payload.bankName || '').trim();
    const accountName = (payload.accountName || '').trim();
    const accountNumber = (payload.accountNumber || '').trim();
    if (!bankName || !accountName || !accountNumber) {
      throw new Error('Bank name, account name and account number are required.');
    }
    const bank: ReceivingBank = {
      id: `bank-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bankName, accountName, accountNumber,
    };
    if (!isSupabaseConfigured()) return bank;
    // Exact duplicate check (same bank + account number, case-insensitive bank),
    // backed by idx_receiving_banks_unique in 0011.
    const { data: dup } = await supabase.from('receiving_banks').select('id')
      .ilike('bank_name', bankName).eq('account_number', accountNumber).limit(1);
    if (dup && dup.length) throw new Error('This bank account is already saved.');
    const { error } = await supabase.from('receiving_banks').insert({
      id: bank.id,
      bank_name: bankName,
      account_name: accountName,
      account_number: accountNumber,
    });
    if (error) {
      if ((error as any).code === '23505') throw new Error('This bank account is already saved.');
      if (isMissingRelation(error)) throw new Error('Receiving banks are not set up on this database yet. Run supabase/migrations/0011_security_suppliers_banks.sql in the Supabase SQL editor.');
      throw new Error(error.message || 'Failed to save bank.');
    }
    return bank;
  },

  // ── Server-side sessions (0011: app_sessions) ─────────────────────
  // Returns the session id when the database accepted the row; '' when the
  // migration has not been pasted (client still enforces the idle timeout).
  async startSession(userId: string): Promise<string> {
    if (!isSupabaseConfigured()) return '';
    const id = `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      const { error } = await supabase.rpc('start_session', { p_id: id, p_user_id: userId });
      if (error) throw error;
      setStoredSessionId(id);
      return id;
    } catch (e) {
      console.warn('Server session not started (0011 not applied yet?)', e);
      return '';
    }
  },

  // Returns true = still valid, false = expired/removed on the server,
  // null = could not check (offline / migration missing) — keep the session.
  async pingSession(): Promise<boolean | null> {
    const id = getStoredSessionId();
    if (!id || !isSupabaseConfigured()) return null;
    try {
      const { data, error } = await supabase.rpc('ping_session', { p_id: id });
      if (error) return null;
      return data === true;
    } catch {
      return null;
    }
  },

  async endSession(): Promise<void> {
    const id = getStoredSessionId();
    if (!id || !isSupabaseConfigured()) return;
    try {
      await supabase.rpc('end_session', { p_id: id });
    } catch { /* best effort */ }
    setStoredSessionId('');
  },

  // Users
  async getUsers(): Promise<User[]> {
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase.from('users').select('*');
        if (!error && data && data.length > 0) {
            // avatarUrl only exists once 0010 has been pasted; a missing column
            // simply reads back undefined, it never fails the query.
            return (data as any[]).map(r => ({
              ...r,
              avatarUrl: r.avatarUrl && String(r.avatarUrl).trim() ? String(r.avatarUrl) : undefined,
            })) as User[];
        }
      } catch(e) {}
    }
    // Database empty or unreachable — fall back to the demo accounts so sign-in works.
    return DEMO_USERS;
  },

  async upsertUser(user: User): Promise<User> {
    if (isSupabaseConfigured()) {
      // avatarUrl is stripped from the row payload: the column ships in 0010 and
      // an un-pasted migration would otherwise fail EVERY staff save with
      // PGRST204. The picture goes through saveAvatar(), which tolerates that.
      const { avatarUrl, ...row } = user as any;
      try {
        const { error } = await supabase.from('users').upsert(row);
        if (error) throw error;
      } catch(e) {
        console.warn("DB write failed for user", e);
      }
      if (avatarUrl !== undefined) await saveAvatar(user.id, avatarUrl || null);
    }
    return user;
  },

  async deleteUser(id: string): Promise<void> {
    if (isSupabaseConfigured()) {
      try { 
        const { error } = await supabase.from('users').delete().eq('id', id);
        if (error) throw error;
      } catch(e) {
        console.warn("DB delete failed for user", e);
      }
    }
  },

  // Settings
  async getSettings(): Promise<AppSettings> {
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase.from('settings').select('*').limit(1);
        if (!error && data && data.length > 0) {
            return normalizeSettingsBranding(data[0] as AppSettings);
        }
      } catch(e) {}
    }
    return normalizeSettingsBranding({
      companyName: CANONICAL_COMPANY_NAME,
      email: 'admin@abrtechnologies.ng',
      phone: '+234 800 123 4567',
      address: CANONICAL_ADDRESS,
      currencySymbol: '₦',
      taxRate: 7.5,
      logoUrl: '/abrlogo.png',
      receiptPrefix: 'REC',
      receiptIdDigits: 6
    });
  },

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    const normalized = normalizeSettingsBranding(settings);
    if (isSupabaseConfigured()) {
      try { 
        const { error } = await supabase.from('settings').upsert({ id: 1, ...normalized });
        if (error) throw error;
      } catch(e) {
        // The Daily Summary flag lives in a column added by 0008_daily_summary.sql.
        // On a DB where that migration has not been pasted, retry without it so a
        // normal settings save never fails because of the new feature.
        const { dailySummaryEnabled: _dailySummary, ...legacy } = normalized as any;
        try {
          const { error: retryError } = await supabase.from('settings').upsert({ id: 1, ...legacy });
          if (retryError) throw retryError;
        } catch(e2) {
          console.warn("DB write failed for settings", e2);
        }
      }
    }
    return normalized;
  },

  // Logs
  async getLogs(): Promise<ActivityLog[]> {
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase.from('activity_logs').select('*').order('timestamp', { ascending: false }).limit(1000);
        if (!error && data) {
            return data as ActivityLog[];
        }
      } catch(e) {}
    }
    return [];
  },

  async createLog(log: ActivityLog): Promise<void> {
    if (isSupabaseConfigured()) {
      try { 
        const { error } = await supabase.from('activity_logs').insert(log);
        if (error) throw error;
      } catch(e) {
        console.warn("DB write failed for log", e);
      }
    }
  },

  // Categories — one shared list the admin can create and assign.
  async getCategories(): Promise<Category[]> {
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase.from('categories').select('*').order('name');
        if (!error && data) {
          // Merged categories collapse to one row (Phones wins over Smartphones).
          const seen = new Map<string, Category>();
          (data as Category[]).forEach(c => {
            const name = normalizeCategory(c.name);
            if (!seen.has(name)) seen.set(name, { ...c, name });
          });
          return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
        }
      } catch(e) { console.warn("Failed to fetch categories"); }
    }
    return [];
  },

  // ── Brands (0013) — a brand belongs to a category ─────────────────
  async getBrands(category?: string): Promise<Brand[]> {
    if (!isSupabaseConfigured()) return [];
    try {
      let query = supabase.from('brands').select('*').order('name');
      if (category) query = query.eq('category', category);
      const { data, error } = await query;
      if (!error && data) return data as Brand[];
    } catch(e) { console.warn("Failed to fetch brands"); }
    return [];
  },

  async upsertBrand(name: string, category: string): Promise<Brand | null> {
    const clean = name.trim();
    const cat = normalizeCategory(category);
    if (!clean || !cat) return null;
    if (isSupabaseConfigured()) {
      try {
        const { data: found } = await supabase.from('brands').select('*').eq('name', clean).eq('category', cat).maybeSingle();
        if (found) return found as Brand;
        const { data, error } = await supabase.from('brands').insert({ name: clean, category: cat }).select().single();
        if (error) throw error;
        return data as Brand;
      } catch(e) { console.warn("DB write failed for brand", e); }
    }
    return { id: `brand-${slugify(cat)}-${slugify(clean)}`, name: clean, category: cat };
  },

  async upsertCategory(name: string): Promise<Category | null> {
    const clean = name.trim();
    if (!clean) return null;
    const slug = slugify(clean);
    if (isSupabaseConfigured()) {
      try {
        // Return the existing row if the name is already there (idempotent create).
        const { data: found } = await supabase.from('categories').select('*').eq('name', clean).maybeSingle();
        if (found) return found as Category;
        const { data, error } = await supabase.from('categories').insert({ name: clean, slug }).select().single();
        if (error) throw error;
        return data as Category;
      } catch(e) { console.warn("DB write failed for category", e); }
    }
    return { id: slug, name: clean, slug };
  },

  async deleteCategory(id: string): Promise<void> {
    if (isSupabaseConfigured()) {
      try {
        const { error } = await supabase.from('categories').delete().eq('id', id);
        if (error) throw error;
      } catch(e) { console.warn("DB delete failed for category", e); }
    }
  },

  // Stock ledger — one row per sold unit group. Drives the storefront's
  // "Best-selling". Both the till and website orders write here.
  async recordStockMovements(rows: {
    item_id: string; type: string; quantity: number;
    balance_after?: number | null; reference: string; notes: string;
  }[]): Promise<void> {
    if (!isSupabaseConfigured() || rows.length === 0) return;
    try {
      const { error } = await supabase.from('transactions').insert(rows);
      if (error) throw error;
    } catch(e) { console.warn("DB write failed for stock movements", e); }
  },

  // Stock entry history for the stock manager dashboard (transactions ledger,
  // newest first).
  async getStockMovements(limit = 200): Promise<any[]> {
    if (!isSupabaseConfigured()) return [];
    try {
      const { data, error } = await supabase.from('transactions')
        .select('*').order('created_at', { ascending: false }).limit(limit);
      if (!error && data) return data as any[];
    } catch(e) { console.warn("Failed to fetch stock movements"); }
    return [];
  },

  // ── Notifications (stock manager) ─────────────────────────────────────
  // Rows are created server-side by the items_low_stock_notify trigger, one
  // per active STOCK_MANAGER. The app only reads them and toggles is_read.
  async getNotifications(userId: string): Promise<AppNotification[]> {
    if (!isSupabaseConfigured()) return [];
    try {
      const { data, error } = await supabase.from('notifications')
        .select('*').eq('user_id', userId)
        .order('created_at', { ascending: false }).limit(100);
      if (!error && data) return data as AppNotification[];
    } catch(e) { console.warn("Failed to fetch notifications"); }
    return [];
  },

  async markNotificationRead(id: string): Promise<void> {
    if (!isSupabaseConfigured()) return;
    try { await supabase.from('notifications').update({ is_read: true }).eq('id', id); }
    catch(e) { console.warn("Failed to mark notification read"); }
  },

  async markAllNotificationsRead(userId: string): Promise<void> {
    if (!isSupabaseConfigured()) return;
    try {
      await supabase.from('notifications').update({ is_read: true })
        .eq('user_id', userId).eq('is_read', false);
    } catch(e) { console.warn("Failed to mark all notifications read"); }
  },

  // Sales supervisor → create a sales rep. Goes through the create_sales_rep
  // RPC so the role is forced server-side: even a tampered client cannot mint
  // an ADMIN/STOCK_MANAGER/etc. account through this path.
  async createSalesRep(payload: { name: string; email: string; password: string }): Promise<User> {
    // Only the Director creates accounts. The RPC also hardcodes the role it
    // creates, so a tampered request cannot mint anything but a sales rep.
    requireCap('staff.manage', 'Only the Director can create staff accounts.');
    if (isSupabaseConfigured()) {
      const { data, error } = await supabase.rpc('create_sales_rep', {
        p_name: payload.name, p_email: payload.email, p_password: payload.password
      });
      if (error) throw error;
      return data as User;
    }
    return { id: Date.now().toString(), name: payload.name, email: payload.email,
             password: payload.password, role: 'SALES_REP', isActive: true };
  },

  // Factory reset — wipe all transactional data so the system is clean for
  // production. Keeps settings; re-seeds the default users so sign-in works.
  async resetAllData(): Promise<void> {
    if (!isSupabaseConfigured()) return;
    // Order matters only loosely; deletes are independent here.
    const tables = ['item_units','transactions','stock_holds','order_items','order_events','orders','sales','activity_logs','items','profiles'];
    const NIL = '00000000-0000-0000-0000-000000000000';
    for (const t of tables) {
      // A filter that matches every row; PostgREST refuses an unfiltered delete.
      const { error } = await supabase.from(t).delete().neq('id', NIL);
      if (error) console.warn(`reset: failed to clear ${t}`, error.message);
    }
    await this.seedDatabase();
  },

  // ── Messaging (admin -> users; users reply; broadcasts) ───────────────
  // Reads go through get_inbox(), which filters in SQL: a user only ever gets
  // rows addressed to them, sent by them, or broadcast to their role.
  async getInbox(userId: string, role: string): Promise<Message[]> {
    if (!isSupabaseConfigured()) return [];
    const { data, error } = await supabase.rpc('get_inbox', { p_user_id: userId, p_role: role });
    if (error) throw error;
    return (data || []) as Message[];
  },

  // Lightweight unread total for the nav badge, so it is correct before the
  // user ever opens the Messages page. Same rule as Messages.tsx: count rows
  // not sent by me that have no read receipt.
  async getUnreadCount(userId: string, role: string): Promise<number> {
    if (!isSupabaseConfigured()) return 0;
    try {
      const [msgs, reads] = await Promise.all([
        this.getInbox(userId, role),
        this.getMessageReadIds(userId),
      ]);
      const seen = new Set(reads);
      return msgs.filter(m => m.sender_id !== userId && !seen.has(m.id)).length;
    } catch {
      return 0;
    }
  },

  async getMessageReadIds(userId: string): Promise<string[]> {
    if (!isSupabaseConfigured()) return [];
    const { data, error } = await supabase.from('message_reads')
      .select('message_id').eq('user_id', userId);
    if (error) return [];
    return (data || []).map((r: any) => r.message_id as string);
  },

  async markMessagesRead(userId: string, messageIds: string[]): Promise<void> {
    if (!isSupabaseConfigured() || messageIds.length === 0) return;
    const rows = messageIds.map(id => ({ message_id: id, user_id: userId }));
    const { error } = await supabase.from('message_reads')
      .upsert(rows, { onConflict: 'message_id,user_id', ignoreDuplicates: true });
    if (error) console.warn('Failed to mark messages read', error.message);
  },

  // Read receipts for a set of messages (admin: who has opened the broadcast).
  async getReadReceipts(messageIds: string[]): Promise<{ message_id: string; user_id: string }[]> {
    if (!isSupabaseConfigured() || messageIds.length === 0) return [];
    const { data, error } = await supabase.from('message_reads')
      .select('message_id,user_id').in('message_id', messageIds);
    if (error) return [];
    return (data || []) as { message_id: string; user_id: string }[];
  },

  // The single write path. Non-admins can only send type 'reply'.
  async sendMessage(payload: {
    type: MessageType; sender: User; recipientId?: string | null;
    parentId?: string | null; title?: string | null; body: string;
    targetRoles?: string[] | null;
    bodyHtml?: string | null; fontStyle?: string | null;
    reportRequested?: boolean;
    reportType?: string | null; reportData?: Record<string, any> | null;
    reportRequestId?: string | null;
  }): Promise<Message> {
    const body = (payload.body || '').trim();
    if (!body) throw new Error('Message body is required.');
    if (body.length > 2000) throw new Error('Message is too long (2000 characters max).');
    if (payload.type === 'broadcast' && payload.sender.role !== 'ADMIN') {
      throw new Error('Only the Director can send a broadcast.');
    }
    if (payload.type === 'direct' && !payload.recipientId) {
      throw new Error('Pick a recipient for a direct message.');
    }
    if (payload.reportType && payload.sender.role === 'ADMIN') {
      throw new Error('The Director does not submit reports.');
    }
    const sent: Message = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: payload.type,
      sender_id: payload.sender.id,
      sender_name: payload.sender.name,
      sender_role: payload.sender.role,
      recipient_id: payload.recipientId || null,
      parent_id: payload.parentId || null,
      title: (payload.title || '').trim() || null,
      body,
      target_roles: payload.type === 'broadcast' ? (payload.targetRoles && payload.targetRoles.length ? payload.targetRoles : ['ALL']) : null,
      body_html: payload.bodyHtml || null,
      font_style: payload.fontStyle || null,
      report_requested: !!payload.reportRequested,
      report_type: payload.reportType || null,
      report_data: payload.reportData || null,
      report_request_id: payload.reportRequestId || null,
      created_at: new Date().toISOString(),
    };

    if (!isSupabaseConfigured()) return sent;

    const { data, error } = await supabase.rpc('send_message', {
      p_id: sent.id,
      p_type: sent.type,
      p_sender_id: sent.sender_id,
      p_sender_name: sent.sender_name,
      p_sender_role: sent.sender_role,
      p_recipient_id: sent.recipient_id,
      p_parent_id: sent.parent_id,
      p_title: sent.title,
      p_body: sent.body,
      p_target_roles: sent.target_roles,
      p_body_html: sent.body_html,
      p_font_style: sent.font_style,
      p_report_requested: sent.report_requested,
      p_report_type: sent.report_type,
      p_report_data: sent.report_data,
      p_report_request_id: sent.report_request_id,
    });
    if (error) throw new Error(error.message || 'Failed to send message.');
    return (data || sent) as Message;
  }
};

export const DEMO_USERS: User[] = [
  { id: 'u1', name: 'System Admin', email: 'admin@abrtechnologies.ng', password: 'password', role: 'ADMIN', isActive: true },
  { id: 'u2', name: 'John Sales', email: 'sales@abrtechnologies.ng', password: 'password', role: 'SALES_REP', isActive: true },
  { id: 'u3', name: 'Sarah Stock', email: 'stock@abrtechnologies.ng', password: 'password', role: 'INVENTORY_REP', isActive: true },
  { id: 'u4', name: 'Ada Supervisor', email: 'supervisor@abrtechnologies.ng', password: 'password', role: 'SALES_SUPERVISOR', isActive: true },
  { id: 'u5', name: 'Musa Stockroom', email: 'stockroom@abrtechnologies.ng', password: 'password', role: 'STOCK_MANAGER', isActive: true },
  // Added with the six-role map: the only role that had no existing account.
  { id: 'u6', name: 'Grace Manager', email: 'manager@abrtechnologies.ng', password: 'password', role: 'SALES_MANAGER', isActive: true },
];

// Older addresses the demo accounts have been seeded with — accepted so sign-in
// keeps working against databases that still hold a pre-rebrand email.
export const DEMO_EMAIL_ALIASES: Record<string, string> = {
  'admin@abrinventory.ng': 'admin@abrtechnologies.ng',
  'admin@krinastech.com': 'admin@abrtechnologies.ng',
  'sales@abrinventory.ng': 'sales@abrtechnologies.ng',
  'sales@krinastech.com': 'sales@abrtechnologies.ng',
  'stock@abrinventory.ng': 'stock@abrtechnologies.ng',
  'stock@krinastech.com': 'stock@abrtechnologies.ng',
};

export const DEFAULTS = {
  PRODUCTS: [],
  CUSTOMERS: [],
  SALES: [],
  SETTINGS: {
    companyName: 'ABR Technologies Limited',
    email: 'admin@abrtechnologies.ng',
    phone: '+234 800 123 4567',
    address: 'NO 65 OTHURO ROAD OPPOSITE MADAM GHANA, OGHAREFE DELTA STATE NIGERIA',
    currencySymbol: '₦',
    taxRate: 7.5,
    logoUrl: '/abrlogo.png',
    receiptPrefix: 'REC',
    receiptIdDigits: 6
  },
  USERS: DEMO_USERS
};

export const logActivity = async (user: User, action: string, details: string) => {
  const newLog: ActivityLog = {
    id: Date.now().toString(),
    userId: user.id,
    userName: user.name,
    action,
    details,
    timestamp: new Date().toISOString()
  };
  await api.createLog(newLog);
};