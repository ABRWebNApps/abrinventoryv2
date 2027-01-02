import { supabase, isSupabaseConfigured } from '../services/supabase';

// Storefront data layer. Reads the public `published_items` view (anon-readable,
// stock already net of live holds) and places orders through the `place_order`
// RPC so the browser never touches `orders` directly.

export interface StoreProduct {
  id: string;
  title: string;
  description?: string;
  slug: string;
  category: string;
  price: number;
  compareAtPrice?: number | null;
  images: string[];
  available: number;
  allowOversell?: boolean;
}

export interface StoreCategory {
  slug: string;
  name: string;
  count: number;
  sample: string[];
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
};

export const slugify = (s: string): string =>
  s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const rowToProduct = (r: any): StoreProduct => ({
  id: str(r.id),
  title: str(r.title) || 'Untitled',
  description: str(r.description),
  slug: str(r.slug),
  category: str(r.category) || 'Gadgets',
  price: num(r.price),
  compareAtPrice: r.compare_at_price == null ? null : num(r.compare_at_price),
  images: Array.isArray(r.web_images) ? r.web_images.filter(Boolean) : [],
  available: num(r.available),
  allowOversell: !!r.allow_oversell,
});

export async function fetchProducts(): Promise<StoreProduct[]> {
  if (!isSupabaseConfigured()) return [];
  const { data, error } = await supabase
    .from('published_items')
    .select('id,title,description,slug,category,price,compare_at_price,web_images,available,allow_oversell')
    .order('updated_at', { ascending: false });
  if (error) { console.error('[shop] products', error.message); return []; }
  return (data || []).map(rowToProduct).filter(p => p.slug);
}

export function groupCategories(products: StoreProduct[]): StoreCategory[] {
  const map = new Map<string, StoreCategory>();
  for (const p of products) {
    const slug = slugify(p.category);
    const entry = map.get(slug) || { slug, name: p.category, count: 0, sample: [] };
    entry.count += 1;
    if (entry.sample.length < 3 && p.images[0]) entry.sample.push(p.images[0]);
    map.set(slug, entry);
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

export const money = (n: number): string =>
  '₦' + Math.round(n).toLocaleString('en-NG');

export const discountPct = (p: StoreProduct): number => {
  if (!p.compareAtPrice || p.compareAtPrice <= p.price) return 0;
  return Math.round(((p.compareAtPrice - p.price) / p.compareAtPrice) * 100);
};

// ── cart + wishlist (localStorage, merged across tabs) ───────────────
const CART_KEY = 'abr.cart.v1';
const WISH_KEY = 'abr.wishlist.v1';

export type CartLine = { id: string; qty: number };

const read = (key: string): any => {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
};
const write = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
};

export const getCart = (): CartLine[] => {
  const raw = read(CART_KEY);
  return Array.isArray(raw) ? raw.filter((l: any) => l && typeof l.id === 'string' && l.qty > 0) : [];
};
export const setCart = (lines: CartLine[]): void => write(CART_KEY, lines);
export const addToCart = (id: string, qty = 1): CartLine[] => {
  const lines = getCart();
  const found = lines.find(l => l.id === id);
  if (found) found.qty = Math.min(found.qty + qty, 20); else lines.push({ id, qty });
  setCart(lines);
  return lines;
};
export const cartCount = (): number => getCart().reduce((n, l) => n + l.qty, 0);

export const getWishlist = (): string[] => {
  const raw = read(WISH_KEY);
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
};
export const toggleWishlist = (id: string): string[] => {
  const list = getWishlist();
  const next = list.includes(id) ? list.filter(x => x !== id) : [...list, id];
  write(WISH_KEY, next);
  return next;
};

// ── customer accounts ────────────────────────────────────────────────
export async function currentUser() {
  if (!isSupabaseConfigured()) return null;
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
}

export async function signUpCustomer(email: string, password: string, name: string) {
  return supabase.auth.signUp({ email, password, options: { data: { full_name: name } } });
}

export async function signInCustomer(email: string, password: string) {
  return supabase.auth.signInWithPassword({ email, password });
}

export async function signOutCustomer() {
  return supabase.auth.signOut();
}

// ── checkout ─────────────────────────────────────────────────────────
export interface CheckoutInput {
  name: string;
  email: string;
  phone: string;
  address: string;
  lines: CartLine[];
}

export interface CheckoutResult {
  ok: boolean;
  reference?: string;
  total?: number;
  error?: string;
}

export async function placeStoreOrder(input: CheckoutInput): Promise<CheckoutResult> {
  if (!input.lines.length) return { ok: false, error: 'Your cart is empty.' };
  if (!isSupabaseConfigured()) return { ok: false, error: 'Store is not configured.' };
  const payload = input.lines.map(l => ({ item_id: l.id, quantity: l.qty }));
  const { data, error } = await supabase.rpc('place_order', {
    p_items: payload,
    p_customer_name: input.name,
    p_customer_email: input.email,
    p_customer_phone: input.phone,
    p_address: input.address,
    p_shipping: 0,
  });
  if (error) {
    const msg = error.message || 'Could not place the order.';
    if (msg.includes('INSUFFICIENT_STOCK')) return { ok: false, error: 'One item just went out of stock. Please adjust your cart.' };
    if (msg.includes('ITEM_NOT_PUBLISHED')) return { ok: false, error: 'An item is no longer available.' };
    return { ok: false, error: msg };
  }
  const row: any = Array.isArray(data) ? data[0] : data;
  setCart([]);
  return { ok: true, reference: str(row?.reference), total: num(row?.total) };
}

export async function myOrders() {
  if (!isSupabaseConfigured()) return [];
  const { data } = await supabase
    .from('orders')
    .select('id,reference,status,total,created_at')
    .order('created_at', { ascending: false })
    .limit(20);
  return data || [];
}
