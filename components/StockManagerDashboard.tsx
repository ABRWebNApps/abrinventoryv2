import React, { useMemo, useState } from 'react';
import { Product, Sale, AppNotification } from '../types';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { AlertCircle, Package, Search, TrendingUp, Plus, History, Bell, Check, X } from 'lucide-react';

interface Props {
  products: Product[];
  sales: Sale[];
  notifications: AppNotification[];
  movements: any[];
  currentUser: { id: string; name: string };
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onAddStockEntry: (product: Product, quantity: number, note: string) => Promise<void>;
}

interface StockForm { productId: string; quantity: string; note: string; }

const isLow = (p: Product) => p.stock <= (p.lowStockThreshold ?? 10);

// Stock Manager dashboard: inventory only. No cost prices, no sales revenue,
// no admin settings — just what a stockroom lead needs.
export const StockManagerDashboard: React.FC<Props> = ({
  products, sales, notifications, movements, onMarkRead, onMarkAllRead, onAddStockEntry
}) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [entryOpen, setEntryOpen] = useState(false);
  const [form, setForm] = useState<StockForm>({ productId: '', quantity: '', note: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const lowStock = useMemo(
    () => products.filter(p => p.enableLowStockAlert !== false && isLow(p))
      .sort((a, b) => (a.stock / (a.lowStockThreshold || 10)) - (b.stock / (b.lowStockThreshold || 10))),
    [products]
  );

  const categories = useMemo(
    () => ['ALL', ...[...new Set(products.map(p => p.category).filter(Boolean))].sort()],
    [products]
  );

  const filteredProducts = useMemo(() => products.filter(p => {
    const matchSearch = `${p.name} ${p.sku}`.toLowerCase().includes(search.toLowerCase());
    const matchCat = category === 'ALL' || p.category === category;
    return matchSearch && matchCat;
  }), [products, search, category]);

  // Best sellers by units sold, from the till's sales ledger.
  const bestSellers = useMemo(() => {
    const units = new Map<string, { name: string; qty: number }>();
    sales.forEach(s => s.items.forEach(i => {
      const row = units.get(i.productId) || { name: i.productName, qty: 0 };
      row.qty += i.quantity;
      units.set(i.productId, row);
    }));
    return [...units.values()].sort((a, b) => b.qty - a.qty).slice(0, 6);
  }, [sales]);

  const unread = notifications.filter(n => !n.is_read).length;

  const openEntry = (product?: Product) => {
    setForm({ productId: product?.id || '', quantity: '', note: '' });
    setError('');
    setEntryOpen(true);
  };

  const submitEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const product = products.find(p => p.id === form.productId);
    const qty = parseInt(form.quantity, 10);
    if (!product) return setError('Pick a product.');
    if (!Number.isFinite(qty) || qty <= 0) return setError('Enter a quantity greater than zero.');
    setSaving(true);
    try {
      await onAddStockEntry(product, qty, form.note);
      setEntryOpen(false);
    } catch (err: any) {
      setError(err?.message || 'Could not record the stock entry.');
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-6 animate-fade-in pb-8">
      {/* Actions */}
      <div className="flex flex-wrap gap-3">
        <button onClick={() => openEntry()}
          className="flex items-center gap-2 px-4 py-2.5 bg-brand-gold text-brand-navy rounded-xl text-sm font-bold hover:bg-brand-gold-dark transition-colors">
          <Plus size={18} /> Add Stock Entry
        </button>
      </div>

      {/* Notifications */}
      <div className="bg-brand-surface rounded-2xl border border-gray-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-800 flex items-center justify-between">
          <h3 className="font-semibold text-brand-text flex items-center gap-2">
            <Bell size={18} className="text-brand-gold" /> Low Stock Notifications
            {unread > 0 && <span className="px-2 py-0.5 rounded-full bg-red-500 text-white text-[10px] font-bold">{unread} new</span>}
          </h3>
          {unread > 0 && (
            <button onClick={onMarkAllRead} className="text-xs text-brand-gold hover:underline flex items-center gap-1">
              <Check size={14} /> Mark all read
            </button>
          )}
        </div>
        <div className="max-h-64 overflow-y-auto custom-scrollbar divide-y divide-gray-100 dark:divide-gray-700">
          {notifications.length === 0 && <p className="px-5 py-8 text-center text-brand-muted text-sm">No notifications.</p>}
          {notifications.map(n => (
            <div key={n.id} className={`px-5 py-3 flex items-start gap-3 ${n.is_read ? '' : 'bg-brand-gold/5'}`}>
              <AlertCircle size={16} className={`mt-0.5 shrink-0 ${n.is_read ? 'text-gray-400' : 'text-red-500'}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-brand-text">{n.title}</p>
                <p className="text-xs text-brand-muted">{n.message}</p>
                <p className="text-[10px] text-gray-400 mt-0.5">{new Date(n.created_at).toLocaleString()}</p>
              </div>
              {!n.is_read && (
                <button onClick={() => onMarkRead(n.id)} title="Mark as read" className="text-brand-muted hover:text-brand-gold shrink-0">
                  <Check size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Low stock overview */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-brand-surface p-5 rounded-2xl border border-gray-800 lg:col-span-2">
          <h3 className="text-lg font-semibold text-brand-text mb-4 flex items-center gap-2">
            <AlertCircle size={20} className="text-red-500" /> Running Low ({lowStock.length})
          </h3>
          {lowStock.length === 0 ? (
            <p className="text-brand-muted text-sm">All products are above their reorder point.</p>
          ) : (
            <div className="space-y-3 max-h-72 overflow-y-auto custom-scrollbar pr-1">
              {lowStock.map(p => (
                <div key={p.id} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-brand-text truncate">{p.name}</p>
                    <p className="text-xs text-brand-muted">{p.category || 'Uncategorised'} · threshold {p.lowStockThreshold ?? 10}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className={`text-sm font-bold ${p.stock === 0 ? 'text-red-500' : 'text-amber-500'}`}>{p.stock} left</span>
                    <button onClick={() => openEntry(p)}
                      className="px-3 py-1.5 rounded-lg bg-brand-gold/10 text-brand-gold text-xs font-medium hover:bg-brand-gold/20 flex items-center gap-1">
                      <Plus size={14} /> Restock
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Best sellers */}
        <div className="bg-brand-surface p-5 rounded-2xl border border-gray-800">
          <h3 className="text-lg font-semibold text-brand-text mb-4 flex items-center gap-2">
            <TrendingUp size={20} className="text-emerald-500" /> Best Sellers
          </h3>
          <div className="h-56 w-full">
            {bestSellers.length === 0 ? (
              <p className="text-brand-muted text-sm">No sales recorded yet.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={bestSellers.map(b => ({ name: b.name.length > 12 ? b.name.slice(0, 12) + '…' : b.name, qty: b.qty }))} layout="vertical" margin={{ left: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#374151" />
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="name" width={90} tick={{ fontSize: 10, fill: '#9ca3af' }} />
                  <Tooltip contentStyle={{ borderRadius: 12, border: 'none', backgroundColor: '#111754', color: '#fff' }} />
                  <Bar dataKey="qty" fill="#10b981" radius={[0, 4, 4, 0]} barSize={14} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Product list */}
      <div className="bg-brand-surface rounded-2xl border border-gray-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-800 flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
          <h3 className="font-semibold text-brand-text flex items-center gap-2"><Package size={18} /> Products ({filteredProducts.length})</h3>
          <div className="flex gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-56">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search products…"
                className="w-full pl-9 pr-3 py-2 bg-gray-50 dark:bg-gray-700 border border-gray-700 rounded-xl text-sm outline-none focus:border-brand-gold text-brand-text" />
            </div>
            <select value={category} onChange={e => setCategory(e.target.value)}
              className="px-3 py-2 bg-gray-50 dark:bg-gray-700 border border-gray-700 rounded-xl text-sm outline-none focus:border-brand-gold text-brand-text">
              {categories.map(c => <option key={c} value={c}>{c === 'ALL' ? 'All Categories' : c}</option>)}
            </select>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 dark:bg-gray-700/50 text-brand-muted border-b border-gray-800">
              <tr>
                <th className="px-5 py-3 font-medium">Product</th>
                <th className="px-5 py-3 font-medium">SKU</th>
                <th className="px-5 py-3 font-medium">Category</th>
                <th className="px-5 py-3 font-medium">Stock</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {filteredProducts.map(p => (
                <tr key={p.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                  <td className="px-5 py-3 text-brand-text font-medium">{p.name}</td>
                  <td className="px-5 py-3 text-brand-muted">{p.sku || '—'}</td>
                  <td className="px-5 py-3 text-brand-muted">{p.category || '—'}</td>
                  <td className="px-5 py-3 text-brand-text font-semibold">{p.stock}</td>
                  <td className="px-5 py-3">
                    <span className={`px-2 py-1 rounded text-[10px] font-bold uppercase ${
                      isLow(p) ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                               : 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                    }`}>{isLow(p) ? 'Low' : 'OK'}</span>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button onClick={() => openEntry(p)} className="text-brand-gold text-xs font-medium hover:underline">Add stock</button>
                  </td>
                </tr>
              ))}
              {filteredProducts.length === 0 && (
                <tr><td colSpan={6} className="px-5 py-12 text-center text-brand-muted">No products match.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Stock entry history */}
      <div className="bg-brand-surface rounded-2xl border border-gray-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-800">
          <h3 className="font-semibold text-brand-text flex items-center gap-2"><History size={18} /> Stock Entry History</h3>
        </div>
        <div className="overflow-x-auto max-h-80 overflow-y-auto custom-scrollbar">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 dark:bg-gray-700/50 text-brand-muted border-b border-gray-800 sticky top-0">
              <tr>
                <th className="px-5 py-3 font-medium">Date</th>
                <th className="px-5 py-3 font-medium">Product</th>
                <th className="px-5 py-3 font-medium">Type</th>
                <th className="px-5 py-3 font-medium">Qty</th>
                <th className="px-5 py-3 font-medium">Balance</th>
                <th className="px-5 py-3 font-medium">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {movements.map(m => {
                const product = products.find(p => p.id === m.item_id);
                return (
                  <tr key={m.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                    <td className="px-5 py-3 text-brand-muted whitespace-nowrap">{new Date(m.created_at).toLocaleString()}</td>
                    <td className="px-5 py-3 text-brand-text">{product?.name || m.item_id}</td>
                    <td className="px-5 py-3 text-brand-muted capitalize">{m.type}</td>
                    <td className={`px-5 py-3 font-semibold ${m.quantity < 0 ? 'text-red-500' : 'text-green-500'}`}>
                      {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                    </td>
                    <td className="px-5 py-3 text-brand-text">{m.balance_after ?? '—'}</td>
                    <td className="px-5 py-3 text-brand-muted">{m.notes || '—'}</td>
                  </tr>
                );
              })}
              {movements.length === 0 && (
                <tr><td colSpan={6} className="px-5 py-12 text-center text-brand-muted">No stock entries yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add stock entry modal */}
      {entryOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-brand-surface w-full max-w-md rounded-2xl shadow-2xl animate-fade-in-up">
            <div className="px-6 py-4 border-b border-gray-800 flex justify-between items-center">
              <h3 className="text-lg font-bold text-brand-text">Add Stock Entry</h3>
              <button onClick={() => setEntryOpen(false)} className="text-gray-400 hover:text-gray-600"><X size={24} /></button>
            </div>
            <form onSubmit={submitEntry} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-brand-text/80 mb-1">Product</label>
                <select required value={form.productId} onChange={e => setForm({ ...form, productId: e.target.value })}
                  className="w-full px-4 py-3 bg-gray-50 dark:bg-gray-700 border border-gray-700 rounded-xl outline-none focus:border-brand-gold text-brand-text">
                  <option value="">Select a product…</option>
                  {products.map(p => <option key={p.id} value={p.id}>{p.name} ({p.stock} in stock)</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-brand-text/80 mb-1">Quantity Received</label>
                <input required type="number" min={1} value={form.quantity} onChange={e => setForm({ ...form, quantity: e.target.value })}
                  className="w-full px-4 py-3 bg-gray-50 dark:bg-gray-700 border border-gray-700 rounded-xl outline-none focus:border-brand-gold text-brand-text" />
              </div>
              <div>
                <label className="block text-sm font-medium text-brand-text/80 mb-1">Note (optional)</label>
                <input value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder="e.g. New delivery from supplier"
                  className="w-full px-4 py-3 bg-gray-50 dark:bg-gray-700 border border-gray-700 rounded-xl outline-none focus:border-brand-gold text-brand-text" />
              </div>
              {error && <p className="text-sm text-red-500">{error}</p>}
              <button type="submit" disabled={saving}
                className="w-full py-3.5 bg-brand-gold text-brand-navy rounded-xl font-bold hover:bg-brand-gold-dark transition-colors disabled:opacity-60">
                {saving ? 'Recording…' : 'Record Stock Entry'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
