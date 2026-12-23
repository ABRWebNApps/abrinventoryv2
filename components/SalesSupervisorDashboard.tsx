import React, { useMemo, useState } from 'react';
import { Sale, User, Product, AppSettings } from '../types';
import { ShoppingCart, UserPlus, FileText, TrendingUp, Calendar, Users, X, Download } from 'lucide-react';
import jsPDF from 'jspdf';
import { formatCurrency as sharedFormatCurrency } from '../services/format';
import { can } from '../services/permissions';
import { Avatar } from './Avatar';

interface Props {
  sales: Sale[];
  users: User[];
  products: Product[];
  settings: AppSettings;
  currentUser: User;
  onAddSalesRep: (payload: { name: string; email: string; password: string }) => Promise<void>;
  onNewSale: () => void;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const startOfWeek = (d: Date) => { const s = startOfDay(d); s.setDate(s.getDate() - s.getDay()); return s; };

// Sales Supervisor dashboard: everything sales, nothing admin. No cost prices,
// no revenue-vs-cost analytics, no settings/staff management beyond adding reps.
export const SalesSupervisorDashboard: React.FC<Props> = ({
  sales, users, settings, currentUser, onAddSalesRep, onNewSale
}) => {
  // Report exports and staff creation are capability-gated: a Sales Supervisor
  // sees the summary but cannot generate the report or add accounts.
  const canExport = can(currentUser.role, 'reports.sales');
  const canAddStaff = can(currentUser.role, 'staff.manage');
  const [range, setRange] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [isRepModalOpen, setIsRepModalOpen] = useState(false);
  const [repForm, setRepForm] = useState({ name: '', email: '', password: '' });
  const [repError, setRepError] = useState('');
  const [saving, setSaving] = useState(false);

  const money = (n: number) => sharedFormatCurrency(n || 0, settings.currencySymbol);
  const now = new Date();

  const inRange = useMemo(() => (s: Sale) => {
    const t = new Date(s.date).getTime();
    if (range.from && t < new Date(range.from).getTime()) return false;
    if (range.to && t > new Date(range.to).getTime() + 86_399_999) return false;
    return true;
  }, [range]);

  const filtered = useMemo(() => sales.filter(inRange), [sales, inRange]);

  const sum = (list: Sale[]) => list.reduce((a, s) => a + (s.totalAmount || 0), 0);
  const todaySales = sales.filter(s => new Date(s.date) >= startOfDay(now));
  const weekSales = sales.filter(s => new Date(s.date) >= startOfWeek(now));
  const monthSales = sales.filter(s => new Date(s.date) >= new Date(now.getFullYear(), now.getMonth(), 1));

  const byStaff = useMemo(() => {
    const map = new Map<string, { name: string; count: number; total: number }>();
    filtered.forEach(s => {
      const key = s.staffId || s.staffName || 'unknown';
      const row = map.get(key) || { name: s.staffName || 'Unknown', count: 0, total: 0 };
      row.count += 1; row.total += s.totalAmount || 0;
      map.set(key, row);
    });
    return [...map.values()].sort((a, b) => b.total - a.total);
  }, [filtered]);

  const reps = users.filter(u => u.role === 'SALES_REP');

  const handleAddRep = async (e: React.FormEvent) => {
    e.preventDefault();
    setRepError(''); setSaving(true);
    try {
      await onAddSalesRep({ ...repForm });
      setIsRepModalOpen(false);
      setRepForm({ name: '', email: '', password: '' });
    } catch (err: any) {
      setRepError(err?.message || 'Could not create the sales rep.');
    } finally { setSaving(false); }
  };

  const exportCsv = () => {
    const head = ['Receipt', 'Date', 'Items', 'Customer', 'Amount', 'Status', 'Initiated By'];
    const rows = filtered.map(s => [
      s.id, new Date(s.date).toLocaleString(),
      s.items.map(i => `${i.productName} x${i.quantity}`).join('; '),
      s.customerName || 'Walk-in',
      s.totalAmount, s.status, s.staffName || ''
    ]);
    const csv = [head, ...rows]
      .map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `sales_report_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const exportPdf = () => {
    const doc = new jsPDF();
    doc.setFontSize(16); doc.text(`${settings.companyName} — Sales Report`, 14, 18);
    doc.setFontSize(10);
    doc.text(`Range: ${range.from || 'all'} to ${range.to || 'now'}`, 14, 25);
    doc.text(`Total: ${money(sum(filtered))}   Sales: ${filtered.length}`, 14, 31);
    let y = 40;
    doc.setFontSize(11);
    filtered.slice(0, 40).forEach(s => {
      if (y > 280) { doc.addPage(); y = 20; }
      doc.text(
        `${new Date(s.date).toLocaleDateString()}  ${s.id}  ${money(s.totalAmount)}  ${s.status}  ${s.staffName || ''}`,
        14, y
      );
      y += 7;
    });
    doc.save(`sales_report_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  const StatCard = ({ label, value, sub, icon: Icon, tone }: any) => (
    <div className="bg-brand-surface p-4 rounded-2xl shadow-sm border border-gray-800 flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-brand-muted text-xs font-medium truncate">{label}</p>
        <h3 className="text-lg font-bold text-brand-text break-words">{value}</h3>
        <p className="text-[11px] text-brand-muted truncate">{sub}</p>
      </div>
      <div className={`p-2 rounded-lg shrink-0 ${tone}`}><Icon size={16} /></div>
    </div>
  );

  return (
    <div className="space-y-6 animate-fade-in pb-8">
      {/* Actions */}
      <div className="flex flex-wrap gap-3">
        <button onClick={onNewSale}
          className="flex items-center gap-2 px-4 py-2.5 bg-brand-gold text-brand-navy rounded-xl text-sm font-bold hover:bg-brand-gold-dark transition-colors">
          <ShoppingCart size={18} /> New Sale
        </button>
        {canAddStaff && (
        <button onClick={() => setIsRepModalOpen(true)}
          className="flex items-center gap-2 px-4 py-2.5 bg-gray-900 dark:bg-white text-white dark:text-gray-900 rounded-xl text-sm font-medium hover:opacity-90 transition-opacity">
          <UserPlus size={18} /> Add Sales Rep
        </button>
        )}
        {canExport && (
        <button onClick={exportCsv}
          className="flex items-center gap-2 px-4 py-2.5 bg-brand-surface border border-gray-700 rounded-xl text-sm font-medium text-brand-text hover:border-brand-gold transition-colors">
          <Download size={18} /> CSV
        </button>
        )}
        {canExport && (
        <button onClick={exportPdf}
          className="flex items-center gap-2 px-4 py-2.5 bg-brand-surface border border-gray-700 rounded-xl text-sm font-medium text-brand-text hover:border-brand-gold transition-colors">
          <FileText size={18} /> PDF
        </button>
        )}
      </div>

      {/* Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Today" value={money(sum(todaySales))} sub={`${todaySales.length} sales`} icon={TrendingUp} tone="text-brand-gold bg-brand-gold/10" />
        <StatCard label="This Week" value={money(sum(weekSales))} sub={`${weekSales.length} sales`} icon={Calendar} tone="text-emerald-500 bg-emerald-500/10" />
        <StatCard label="This Month" value={money(sum(monthSales))} sub={`${monthSales.length} sales`} icon={Users} tone="text-brand-gold bg-brand-gold/10" />
      </div>

      {/* Range filter */}
      <div className="bg-brand-surface p-4 rounded-2xl border border-gray-800 flex flex-wrap items-end gap-4">
        <div>
          <label className="block text-xs font-medium text-brand-muted mb-1">From</label>
          <input type="date" value={range.from} onChange={e => setRange(r => ({ ...r, from: e.target.value }))}
            className="px-3 py-2 bg-gray-50 dark:bg-gray-700 border border-gray-700 rounded-xl text-sm outline-none focus:border-brand-gold text-brand-text" />
        </div>
        <div>
          <label className="block text-xs font-medium text-brand-muted mb-1">To</label>
          <input type="date" value={range.to} onChange={e => setRange(r => ({ ...r, to: e.target.value }))}
            className="px-3 py-2 bg-gray-50 dark:bg-gray-700 border border-gray-700 rounded-xl text-sm outline-none focus:border-brand-gold text-brand-text" />
        </div>
        <button onClick={() => setRange({ from: '', to: '' })} className="text-sm text-brand-muted hover:text-brand-text px-2 py-2">
          Clear
        </button>
      </div>

      {/* Sales by staff */}
      <div className="bg-brand-surface p-5 rounded-2xl border border-gray-800">
        <h3 className="text-lg font-semibold text-brand-text mb-4">Sales by Staff</h3>
        {byStaff.length === 0 ? (
          <p className="text-brand-muted text-sm">No sales in range.</p>
        ) : (
          <div className="space-y-3">
            {byStaff.map(s => {
              const max = byStaff[0].total || 1;
              return (
                <div key={s.name}>
                  <div className="flex justify-between text-sm mb-1">
                    <span className="text-brand-text font-medium">{s.name}</span>
                    <span className="text-brand-muted">{money(s.total)} · {s.count}</span>
                  </div>
                  <div className="h-2 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
                    <div className="h-full bg-brand-gold rounded-full" style={{ width: `${(s.total / max) * 100}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Sales table */}
      <div className="bg-brand-surface rounded-2xl border border-gray-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 dark:bg-gray-700/50 text-brand-muted border-b border-gray-800">
              <tr>
                <th className="px-5 py-3 font-medium">Date</th>
                <th className="px-5 py-3 font-medium">Transaction ID</th>
                <th className="px-5 py-3 font-medium">Item</th>
                <th className="px-5 py-3 font-medium">Amount</th>
                <th className="px-5 py-3 font-medium">Initiated By</th>
                <th className="px-5 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {filtered.slice().reverse().map(s => (
                <tr key={s.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                  <td className="px-5 py-3 text-brand-muted whitespace-nowrap">{new Date(s.date).toLocaleString()}</td>
                  <td className="px-5 py-3 font-mono text-xs text-brand-muted whitespace-nowrap">{s.id}</td>
                  <td className="px-5 py-3 text-brand-text">
                    {s.items.map(i => `${i.productName} ×${i.quantity}`).join(', ') || '—'}
                  </td>
                  <td className="px-5 py-3 font-semibold text-brand-text whitespace-nowrap">{money(s.totalAmount)}</td>
                  <td className="px-5 py-3 text-brand-text whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <Avatar user={users.find(u => u.id === s.staffId || u.name === s.staffName) || { id: s.staffId, name: s.staffName }} size={24} />
                      <span>{s.staffName || '—'}</span>
                    </div>
                  </td>
                  <td className="px-5 py-3">
                    <span className={`px-2 py-1 rounded text-[10px] font-bold uppercase ${
                      s.status === 'PAID' ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                      : s.status === 'FAILED' ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                      : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                    }`}>{s.status}</span>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={6} className="px-5 py-12 text-center text-brand-muted">No sales in range.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Existing reps */}
      <div className="bg-brand-surface p-5 rounded-2xl border border-gray-800">
        <h3 className="text-lg font-semibold text-brand-text mb-3">Sales Reps ({reps.length})</h3>
        <div className="flex flex-wrap gap-2">
          {reps.map(r => (
            <span key={r.id} className="flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 text-sm text-brand-text">
              <Avatar user={r} size={26} />
              {r.name} <span className="text-brand-muted">· {r.email}</span>
            </span>
          ))}
          {reps.length === 0 && <p className="text-brand-muted text-sm">No sales reps yet.</p>}
        </div>
      </div>

      {/* Add rep modal */}
      {isRepModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-brand-surface w-full max-w-md rounded-2xl shadow-2xl animate-fade-in-up">
            <div className="px-6 py-4 border-b border-gray-800 flex justify-between items-center">
              <h3 className="text-lg font-bold text-brand-text">Add Sales Rep</h3>
              <button onClick={() => setIsRepModalOpen(false)} className="text-gray-400 hover:text-gray-600"><X size={24} /></button>
            </div>
            <form onSubmit={handleAddRep} className="p-6 space-y-4">
              <p className="text-xs text-brand-muted">New accounts are always created with the Sales Representative role.</p>
              <div>
                <label className="block text-sm font-medium text-brand-text/80 mb-1">Full Name</label>
                <input required value={repForm.name} onChange={e => setRepForm({ ...repForm, name: e.target.value })}
                  className="w-full px-4 py-3 bg-gray-50 dark:bg-gray-700 border border-gray-700 rounded-xl outline-none focus:border-brand-gold text-brand-text" />
              </div>
              <div>
                <label className="block text-sm font-medium text-brand-text/80 mb-1">Login Email</label>
                <input required type="email" value={repForm.email} onChange={e => setRepForm({ ...repForm, email: e.target.value })}
                  className="w-full px-4 py-3 bg-gray-50 dark:bg-gray-700 border border-gray-700 rounded-xl outline-none focus:border-brand-gold text-brand-text" />
              </div>
              <div>
                <label className="block text-sm font-medium text-brand-text/80 mb-1">Password</label>
                <input required type="text" value={repForm.password} onChange={e => setRepForm({ ...repForm, password: e.target.value })}
                  className="w-full px-4 py-3 bg-gray-50 dark:bg-gray-700 border border-gray-700 rounded-xl outline-none focus:border-brand-gold text-brand-text" />
              </div>
              {repError && <p className="text-sm text-red-500">{repError}</p>}
              <button type="submit" disabled={saving}
                className="w-full py-3.5 bg-brand-gold text-brand-navy rounded-xl font-bold hover:bg-brand-gold-dark transition-colors disabled:opacity-60">
                {saving ? 'Creating…' : 'Create Sales Rep'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
