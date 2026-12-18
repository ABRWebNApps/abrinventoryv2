import React, { useState, useMemo, useEffect } from 'react';
import { AppSettings, Sale, Product } from '../types';
import { 
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend 
} from 'recharts';
import { FileText, Download, Printer, Calendar, Filter, TrendingUp, DollarSign, ShoppingBag, Eye, XCircle, CheckCircle, AlertCircle, X, Boxes } from 'lucide-react';
import { ReceiptModal } from './ReceiptModal';
import { formatCurrency as sharedFormatCurrency } from '../services/format';

interface ReportsProps {
  sales: Sale[];
  products?: Product[];
  isDarkMode?: boolean;
  settings?: AppSettings;
  // Which report kinds this role may open/generate. Sales Supervisor gets the
  // summary views but NOT the downloadable sales report, so the kind selector
  // and the Download button are both filtered by this list.
  allowedKinds?: ReportKind[];
}

type RangeKey = 'day' | 'week' | 'month' | 'custom';
type ReportKind = 'sales' | 'daily' | 'inventory';

const pad2 = (n: number) => String(n).padStart(2, '0');
// yyyy-mm-dd for <input type="date">, in local (Africa/Lagos) time.
const inputDate = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseInputDate = (value: string): Date | null => {
  const [y, m, d] = (value || '').split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, 0, 0, 0, 0);
};
const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

export const Reports: React.FC<ReportsProps> = ({ sales, products, isDarkMode, settings, allowedKinds }) => {
  // The role's permitted report kinds, in display order. Director gets all.
  const kinds: ReportKind[] = (allowedKinds && allowedKinds.length ? allowedKinds : ['sales', 'daily', 'inventory']);
  const [rangeKey, setRangeKey] = useState<RangeKey>('day');
  const [reportKind, setReportKind] = useState<ReportKind>(kinds[0]);
  // A role that lands on a kind it cannot generate falls back to its first one.
  useEffect(() => {
    if (!kinds.includes(reportKind)) setReportKind(kinds[0]);
  }, [kinds.join(','), reportKind]);
  const [customStart, setCustomStart] = useState(inputDate(new Date()));
  const [customEnd, setCustomEnd] = useState(inputDate(new Date()));
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  // Resolve the selected range to [start, end]. WAT has no DST, so the browser's
  // local midnight is the same day boundary the rest of the app uses.
  const { start, end, rangeError } = useMemo(() => {
    const now = new Date();
    if (rangeKey === 'day') {
      return { start: new Date(now.getFullYear(), now.getMonth(), now.getDate()), end: endOfDay(now), rangeError: '' };
    }
    if (rangeKey === 'week') {
      const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
      return { start: s, end: endOfDay(new Date(s.getFullYear(), s.getMonth(), s.getDate() + 6)), rangeError: '' };
    }
    if (rangeKey === 'month') {
      const s = new Date(now.getFullYear(), now.getMonth(), 1);
      return { start: s, end: endOfDay(new Date(now.getFullYear(), now.getMonth() + 1, 0)), rangeError: '' };
    }
    const s = parseInputDate(customStart);
    const e = parseInputDate(customEnd);
    if (!s || !e) return { start: null as any, end: null as any, rangeError: 'Pick a start and end date.' };
    if (e.getTime() < s.getTime()) {
      return { start: s, end: endOfDay(s), rangeError: 'End date cannot be before the start date.' };
    }
    return { start: s, end: endOfDay(e), rangeError: '' };
  }, [rangeKey, customStart, customEnd]);

  const reportLabel = rangeKey === 'custom'
    ? `${customStart} → ${customEnd}`
    : rangeKey.toUpperCase();

  const filteredSales = useMemo(() => {
    if (!start || !end) return [];
    return sales
      .filter(sale => {
        const t = new Date(sale.date).getTime();
        return t >= start.getTime() && t <= end.getTime();
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [sales, start, end]);

  // The daily summary always covers exactly one day: the first day of whatever
  // range is selected. Manual generation works whether or not the Settings
  // toggle is on.
  const summaryDaySales = useMemo(() => {
    if (!start) return [];
    const s = start.getTime();
    const e = endOfDay(start).getTime();
    return sales.filter(sale => {
      const t = new Date(sale.date).getTime();
      return t >= s && t <= e;
    });
  }, [sales, start]);

  const validSales = filteredSales.filter(s => s.status !== 'FAILED');
  const totalRevenue = validSales.reduce((acc, s) => acc + s.totalAmount, 0); // Gross revenue
  const totalCollected = validSales.reduce((acc, s) => acc + (s.amountPaid || s.totalAmount), 0); // Actual cash flow
  const totalOrders = filteredSales.length;
  const averageOrderValue = validSales.length > 0 ? totalRevenue / validSales.length : 0;

  const dailyValid = summaryDaySales.filter(s => s.status !== 'FAILED');
  const dailyRevenue = dailyValid.reduce((acc, s) => acc + s.totalAmount, 0);
  const dailyCollected = dailyValid.reduce((acc, s) => acc + (s.amountPaid || s.totalAmount), 0);
  const dailyItemsSold = dailyValid.reduce((acc, s) => acc + s.items.reduce((n, i) => n + i.quantity, 0), 0);

  // Inventory summary — existing fields only, no new inputs.
  const inventory = useMemo(() => {
    const list = products || [];
    const lowThreshold = (p: Product) => p.lowStockThreshold ?? 10;
    const byCategory: Record<string, { count: number; qty: number; value: number }> = {};
    let totalQty = 0;
    let totalValue = 0;
    let lowStock = 0;
    let outOfStock = 0;
    list.forEach(p => {
      const qty = p.stock || 0;
      const value = qty * (p.price || 0);
      totalQty += qty;
      totalValue += value;
      if (qty <= 0) outOfStock += 1;
      else if (qty <= lowThreshold(p)) lowStock += 1;
      const key = p.category || 'Uncategorised';
      byCategory[key] = byCategory[key] || { count: 0, qty: 0, value: 0 };
      byCategory[key].count += 1;
      byCategory[key].qty += qty;
      byCategory[key].value += value;
    });
    return {
      totalItems: list.length,
      totalQty,
      totalValue,
      lowStock,
      outOfStock,
      byCategory: Object.entries(byCategory).sort((a, b) => b[1].value - a[1].value),
      rows: list.slice().sort((a, b) => (a.stock || 0) - (b.stock || 0)),
    };
  }, [products]);

  // Chart Data Preparation
  const chartData = useMemo(() => {
    const data: Record<string, number> = {};
    const singleDay = start && end && start.toDateString() === new Date(end).toDateString();
    validSales.forEach(sale => {
      const d = new Date(sale.date);
      const dateKey = singleDay
        ? `${pad2(d.getHours())}:00`
        : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
      data[dateKey] = (data[dateKey] || 0) + sale.totalAmount;
    });
    return Object.keys(data).map(key => ({ name: key, revenue: data[key] })).reverse();
  }, [validSales, start, end]);

  const formatCurrency = (amount: number) => sharedFormatCurrency(amount, '₦');

  const downloadCSV = (filename: string, headers: string[], rows: (string | number)[][]) => {
    const csvContent = "data:text/csv;charset=utf-8," 
      + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const stamp = new Date().toISOString().split('T')[0];

  const downloadSalesCSV = () => {
    const headers = ['Sale ID', 'Date', 'Customer', 'Staff', 'Status', 'Payment Method', 'Receiving Bank', 'Paid', 'Balance', 'Total'];
    const rows = filteredSales.map(s => [
      s.id,
      new Date(s.date).toLocaleString().replace(',', ''),
      `"${s.customerName || 'Walk-in'}"`,
      `"${s.staffName || 'Unknown'}"`,
      s.status || 'PAID',
      `"${s.paymentMethod || ''}"`,
      `"${s.receivingBank || ''}"`,
      s.amountPaid || s.totalAmount,
      s.balance || 0,
      s.totalAmount
    ]);
    downloadCSV(`abr_inventory_sales_report_${rangeKey}_${stamp}.csv`, headers, rows);
  };

  const downloadDailyCSV = () => {
    const day = start ? inputDate(start) : stamp;
    const headers = ['Metric', 'Value'];
    const rows: (string | number)[][] = [
      ['Date', day],
      ['Total Sales Value', dailyRevenue],
      ['Cash Collected', dailyCollected],
      ['Transactions', summaryDaySales.length],
      ['Items Sold', dailyItemsSold],
      ['Average Order Value', dailyValid.length ? dailyRevenue / dailyValid.length : 0],
    ];
    downloadCSV(`abr_daily_summary_${day}.csv`, headers, rows);
  };

  const downloadInventoryCSV = () => {
    const headers = ['Item', 'SKU', 'Category', 'Stock', 'Unit Price', 'Stock Value', 'Status'];
    const rows = inventory.rows.map(p => {
      const status = (p.stock || 0) <= 0 ? 'OUT OF STOCK'
        : (p.stock || 0) <= (p.lowStockThreshold ?? 10) ? 'LOW STOCK' : 'OK';
      return [
        `"${p.name}"`,
        p.sku,
        `"${p.category || ''}"`,
        p.stock || 0,
        p.price || 0,
        (p.stock || 0) * (p.price || 0),
        status,
      ];
    });
    downloadCSV(`abr_inventory_summary_${stamp}.csv`, headers, rows);
  };

  const hasData = reportKind === 'inventory' ? inventory.rows.length > 0 : filteredSales.length > 0;

  const handleDownload = () => {
    // Last gate: a kind this role cannot generate is refused here too, so a
    // console call cannot produce a forbidden report.
    if (!kinds.includes(reportKind)) return;
    if (reportKind === 'inventory') return downloadInventoryCSV();
    if (reportKind === 'daily') return downloadDailyCSV();
    return downloadSalesCSV();
  };

  const handlePrint = () => {
    window.print();
  };

  const getStatusIcon = (status: string) => {
      switch(status) {
          case 'PAID': return <CheckCircle size={14} />;
          case 'FAILED': return <XCircle size={14} />;
          case 'PARTIAL': return <AlertCircle size={14} />;
          default: return <AlertCircle size={14} />;
      }
  };

  const rangeLabelPartial = start
    ? `${new Date(start).toLocaleDateString()} → ${new Date(end).toLocaleDateString()}`
    : reportLabel;

  /* ── Report body, shared by the on-page report and the preview modal ── */

  const summaryCards = reportKind === 'inventory' ? (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6">
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800 transition-colors">
        <p className="text-brand-muted text-sm font-medium">Total Items</p>
        <h3 className="text-2xl font-bold text-brand-text mt-1">{inventory.totalItems}</h3>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800 transition-colors">
        <p className="text-brand-muted text-sm font-medium">Total Stock Quantity</p>
        <h3 className="text-2xl font-bold text-brand-text mt-1">{inventory.totalQty}</h3>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800 transition-colors">
        <p className="text-brand-muted text-sm font-medium">Total Stock Value</p>
        <h3 className="text-2xl font-bold text-brand-text mt-1">{formatCurrency(inventory.totalValue)}</h3>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800 transition-colors">
        <p className="text-brand-muted text-sm font-medium">Low Stock Items</p>
        <h3 className="text-2xl font-bold text-amber-500 mt-1">{inventory.lowStock}</h3>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800 transition-colors">
        <p className="text-brand-muted text-sm font-medium">Out of Stock</p>
        <h3 className="text-2xl font-bold text-red-500 mt-1">{inventory.outOfStock}</h3>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800 transition-colors">
        <p className="text-brand-muted text-sm font-medium">Categories</p>
        <h3 className="text-2xl font-bold text-brand-text mt-1">{inventory.byCategory.length}</h3>
      </div>
    </div>
  ) : reportKind === 'daily' ? (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6">
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800">
        <p className="text-brand-muted text-sm font-medium">Sales Value</p>
        <h3 className="text-2xl font-bold text-brand-text mt-1">{formatCurrency(dailyRevenue)}</h3>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800">
        <p className="text-brand-muted text-sm font-medium">Cash Collected</p>
        <h3 className="text-2xl font-bold text-brand-text mt-1">{formatCurrency(dailyCollected)}</h3>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800">
        <p className="text-brand-muted text-sm font-medium">Transactions</p>
        <h3 className="text-2xl font-bold text-brand-text mt-1">{summaryDaySales.length}</h3>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800">
        <p className="text-brand-muted text-sm font-medium">Items Sold</p>
        <h3 className="text-2xl font-bold text-brand-text mt-1">{dailyItemsSold}</h3>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800">
        <p className="text-brand-muted text-sm font-medium">Average Order Value</p>
        <h3 className="text-2xl font-bold text-brand-text mt-1">{formatCurrency(dailyValid.length ? dailyRevenue / dailyValid.length : 0)}</h3>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800">
        <p className="text-brand-muted text-sm font-medium">Day</p>
        <h3 className="text-lg font-bold text-brand-text mt-1">{start ? new Date(start).toLocaleDateString() : '-'}</h3>
      </div>
    </div>
  ) : (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6">
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800 transition-colors">
        <div className="flex justify-between items-start">
          <div>
            <p className="text-brand-muted text-sm font-medium">Total Sales Value</p>
            <h3 className="text-2xl font-bold text-brand-text mt-1">{formatCurrency(totalRevenue)}</h3>
          </div>
          <div className="p-3 bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400 rounded-xl"><DollarSign size={24} /></div>
        </div>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800 transition-colors">
        <div className="flex justify-between items-start">
          <div>
            <p className="text-brand-muted text-sm font-medium">Total Transactions</p>
            <h3 className="text-2xl font-bold text-brand-text mt-1">{totalOrders}</h3>
          </div>
          <div className="p-3 bg-brand-gold/5 dark:bg-brand-gold-dark/20 text-brand-gold rounded-xl"><ShoppingBag size={24} /></div>
        </div>
      </div>
      <div className="bg-brand-surface p-5 rounded-2xl shadow-sm border border-gray-800 transition-colors">
        <div className="flex justify-between items-start">
          <div>
            <p className="text-brand-muted text-sm font-medium">Cash Collected</p>
            <h3 className="text-2xl font-bold text-brand-text mt-1">{formatCurrency(totalCollected)}</h3>
          </div>
          <div className="p-3 bg-brand-gold/5 dark:bg-white/5 text-brand-navy-light dark:text-brand-gold-dark rounded-xl"><TrendingUp size={24} /></div>
        </div>
      </div>
    </div>
  );

  const reportTable = reportKind === 'inventory' ? (
    <div className="bg-brand-surface rounded-2xl shadow-sm border border-gray-800 overflow-hidden transition-colors">
      <div className="px-6 py-4 border-b border-gray-800 bg-gray-50/50 dark:bg-gray-700/50 flex justify-between items-center">
        <h3 className="text-lg font-bold text-brand-text/90 dark:text-white">Stock Summary</h3>
        <span className="text-xs text-brand-muted bg-white dark:bg-gray-700 px-2 py-1 rounded border border-gray-700">
          {inventory.rows.length} Items
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm whitespace-nowrap">
          <thead className="bg-gray-50 dark:bg-gray-700/50 text-brand-muted">
            <tr>
              <th className="px-6 py-3 font-medium">Item</th>
              <th className="px-6 py-3 font-medium">Category</th>
              <th className="px-6 py-3 font-medium text-right">Stock</th>
              <th className="px-6 py-3 font-medium text-right">Unit Price</th>
              <th className="px-6 py-3 font-medium text-right">Value</th>
              <th className="px-6 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {inventory.rows.map(p => {
              const qty = p.stock || 0;
              const status = qty <= 0 ? 'OUT OF STOCK' : qty <= (p.lowStockThreshold ?? 10) ? 'LOW STOCK' : 'OK';
              return (
                <tr key={p.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                  <td className="px-6 py-3 font-medium text-brand-text">{p.name}</td>
                  <td className="px-6 py-3 text-brand-text/70">{p.category || '-'}</td>
                  <td className="px-6 py-3 text-right text-brand-text/70">{qty}</td>
                  <td className="px-6 py-3 text-right text-brand-text/70">{formatCurrency(p.price || 0)}</td>
                  <td className="px-6 py-3 text-right font-bold text-brand-text">{formatCurrency(qty * (p.price || 0))}</td>
                  <td className="px-6 py-3">
                    <span className={`inline-flex px-2.5 py-1 rounded-full text-xs font-bold border ${
                      status === 'OUT OF STOCK' ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-400 dark:border-red-900' :
                      status === 'LOW STOCK' ? 'bg-yellow-50 text-yellow-700 border-yellow-200 dark:bg-yellow-900/30 dark:text-yellow-400 dark:border-yellow-900' :
                      'bg-green-50 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-400 dark:border-green-900'
                    }`}>{status}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {inventory.byCategory.length > 0 && (
        <div className="px-6 py-4 border-t border-gray-800">
          <h4 className="text-sm font-bold text-brand-text/90 dark:text-white mb-3">By Category</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {inventory.byCategory.map(([name, agg]) => (
              <div key={name} className="flex justify-between items-center bg-white dark:bg-gray-700/50 border border-gray-700 rounded-xl px-4 py-3">
                <div>
                  <p className="font-medium text-brand-text">{name}</p>
                  <p className="text-xs text-brand-muted">{agg.count} items · {agg.qty} units</p>
                </div>
                <span className="font-bold text-brand-text text-sm">{formatCurrency(agg.value)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  ) : (
    <div className="bg-brand-surface rounded-2xl shadow-sm border border-gray-800 overflow-hidden print:shadow-none print:border-none transition-colors">
      <div className="px-6 py-4 border-b border-gray-800 bg-gray-50/50 dark:bg-gray-700/50 flex justify-between items-center">
        <h3 className="text-lg font-bold text-brand-text/90 dark:text-white">Transaction History</h3>
        <span className="text-xs text-brand-muted bg-white dark:bg-gray-700 px-2 py-1 rounded border border-gray-700">
           {filteredSales.length} Records
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm whitespace-nowrap">
          <thead className="bg-gray-50 dark:bg-gray-700/50 text-brand-muted">
            <tr>
              <th className="px-6 py-3 font-medium">Receipt ID</th>
              <th className="px-6 py-3 font-medium">Date & Time</th>
              <th className="px-6 py-3 font-medium">Customer</th>
              <th className="px-6 py-3 font-medium">Payment</th>
              <th className="px-6 py-3 font-medium">Status</th>
              <th className="px-6 py-3 font-medium text-right">Amount</th>
              <th className="px-6 py-3 font-medium text-center">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {filteredSales.map((sale) => (
              <tr key={sale.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                <td className="px-6 py-4 text-brand-text/70 font-mono text-xs">
                  #{sale.id}
                </td>
                <td className="px-6 py-4 text-brand-text/70">
                  <div className="font-medium text-brand-text">{new Date(sale.date).toLocaleDateString()}</div>
                  <div className="text-xs text-gray-400">{new Date(sale.date).toLocaleTimeString()}</div>
                </td>
                <td className="px-6 py-4">
                  <div className="font-medium text-brand-text">{sale.customerName || 'Walk-in'}</div>
                  <div className="text-xs text-gray-400">{sale.items.length} items</div>
                </td>
                <td className="px-6 py-4">
                  <div className="text-brand-text/70">{sale.paymentMethod || '—'}</div>
                  {sale.receivingBank && <div className="text-xs text-gray-400 whitespace-normal max-w-[220px]">{sale.receivingBank}</div>}
                </td>
                <td className="px-6 py-4">
                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${
                    sale.status === 'FAILED' ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-400 dark:border-red-900' :
                    sale.status === 'CREDIT' ? 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-900/30 dark:text-orange-400 dark:border-orange-900' :
                    sale.status === 'PARTIAL' ? 'bg-yellow-50 text-yellow-700 border-yellow-200 dark:bg-yellow-900/30 dark:text-yellow-400 dark:border-yellow-900' :
                    'bg-green-50 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-400 dark:border-green-900'
                  }`}>
                    {getStatusIcon(sale.status)}
                    {sale.status || 'PAID'}
                  </span>
                </td>
                <td className="px-6 py-4 text-right">
                  <div className="font-bold text-brand-text">{formatCurrency(sale.totalAmount)}</div>
                  {sale.status !== 'PAID' && <div className="text-xs text-gray-500">Paid: {formatCurrency(sale.amountPaid || 0)}</div>}
                </td>
                <td className="px-6 py-4 text-center">
                   <button 
                     onClick={() => setSelectedSale(sale)}
                     className="p-2 text-gray-500 hover:text-brand-gold hover:bg-brand-gold/5 dark:hover:bg-brand-gold-dark/20 rounded-lg transition-colors"
                     title="View Receipt"
                   >
                      <Eye size={18} />
                   </button>
                </td>
              </tr>
            ))}
            {filteredSales.length === 0 && (
              <tr>
                <td colSpan={7} className="px-6 py-12 text-center text-brand-muted">
                  No data for this range.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  const chartSection = (
    <div className="bg-brand-surface p-6 rounded-2xl shadow-sm border border-gray-800 print:break-inside-avoid transition-colors">
      <h3 className="text-lg font-bold text-brand-text/90 dark:text-white mb-6 capitalize">{rangeKey} Revenue Overview</h3>
      <div className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDarkMode ? '#374151' : '#f3f4f6'} />
            <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{fill: '#6b7280', fontSize: 11}} />
            <YAxis axisLine={false} tickLine={false} tick={{fill: '#6b7280', fontSize: 11}} tickFormatter={(val) => `₦${val/1000}k`} />
            <Tooltip 
              cursor={{fill: isDarkMode ? '#111754' : '#f9fafb'}}
              contentStyle={{ 
                borderRadius: '12px', 
                border: 'none', 
                boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)',
                backgroundColor: isDarkMode ? '#111754' : '#fff',
                color: isDarkMode ? '#fff' : '#000'
              }}
              formatter={(val: number) => [formatCurrency(val), 'Revenue']}
            />
            <Bar dataKey="revenue" fill="#2E3192" radius={[4, 4, 0, 0]} barSize={40} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );

  return (
    <div className="space-y-6 animate-fade-in pb-12">
      
      {/* Print Only Header */}
      <div className="hidden print:flex items-center justify-between mb-8 border-b pb-4">
        <div className="flex items-center gap-4">
           {settings?.logoUrl && (
             <img src={settings.logoUrl} alt="Company Logo" className="h-12 w-auto object-contain" />
           )}
           <div>
             <h1 className="text-xl font-bold text-gray-900">{settings?.companyName || 'ABR Technologies Limited'}</h1>
             <p className="text-sm text-gray-500">{settings?.address}</p>
           </div>
        </div>
        <div className="text-right">
          <h2 className="text-lg font-bold uppercase tracking-wider text-gray-700">
            {reportKind === 'inventory' ? 'Inventory Summary' : reportKind === 'daily' ? 'Daily Summary' : 'Sales Report'}
          </h2>
          <p className="text-xs text-gray-500">Period: {rangeLabelPartial}</p>
        </div>
      </div>

      {/* Header & Controls */}
      <div className="bg-brand-surface p-4 rounded-2xl shadow-sm border border-gray-800 no-print transition-colors space-y-4">
        <div className="flex flex-col md:flex-row justify-between items-stretch md:items-center gap-4">
          <div className="flex bg-gray-100 dark:bg-gray-700 p-1 rounded-xl overflow-x-auto no-scrollbar">
            {(['day', 'week', 'month', 'custom'] as RangeKey[]).map((range) => (
              <button
                key={range}
                onClick={() => setRangeKey(range)}
                className={`flex-1 min-w-[80px] px-6 py-2 rounded-lg text-sm font-medium transition-all capitalize whitespace-nowrap ${
                  rangeKey === range 
                  ? 'bg-white dark:bg-gray-600 text-brand-navy dark:text-brand-text shadow-sm' 
                  : 'text-brand-muted hover:text-gray-700 dark:hover:text-gray-200'
                }`}
              >
                {range}
              </button>
            ))}
          </div>
          <div className="flex gap-3">
            <button onClick={() => setIsPreviewOpen(true)} disabled={!!rangeError} className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-white dark:bg-gray-700 border border-gray-700 text-gray-700 dark:text-gray-200 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors font-medium text-sm disabled:opacity-50">
              <Download size={18} /> <span className="inline md:hidden lg:inline">Preview & Download</span>
            </button>
            <button onClick={handlePrint} className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-900 dark:bg-brand-gold text-white dark:text-brand-navy rounded-xl hover:bg-brand-gold-dark dark:hover:bg-brand-gold-dark transition-colors font-medium shadow-lg shadow-gray-900/20 shadow-brand-gold/15 text-sm">
              <Printer size={18} /> <span className="inline md:hidden lg:inline">Print</span>
            </button>
          </div>
        </div>

        {/* Custom range inputs */}
        {rangeKey === 'custom' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-brand-muted mb-1">From</label>
              <input type="date" value={customStart} onChange={e => setCustomStart(e.target.value)}
                className="w-full px-3 py-2 bg-white dark:bg-gray-700 border border-gray-700 rounded-xl text-brand-navy dark:text-brand-text text-sm outline-none focus:ring-2 focus:ring-brand-gold/20" />
            </div>
            <div>
              <label className="block text-xs font-medium text-brand-muted mb-1">To</label>
              <input type="date" value={customEnd} onChange={e => setCustomEnd(e.target.value)}
                className="w-full px-3 py-2 bg-white dark:bg-gray-700 border border-gray-700 rounded-xl text-brand-navy dark:text-brand-text text-sm outline-none focus:ring-2 focus:ring-brand-gold/20" />
            </div>
          </div>
        )}

        {rangeError && (
          <p className="text-sm text-red-500 font-medium flex items-center gap-2"><AlertCircle size={16} /> {rangeError}</p>
        )}

        {/* Report kind */}
        <div className="flex flex-wrap gap-2 border-t border-gray-800 pt-3">
          {([
            ['sales', 'Sales Report'],
            ['daily', 'Daily Summary'],
            ['inventory', 'Inventory Summary'],
          ] as [ReportKind, string][]).filter(([key]) => kinds.includes(key)).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setReportKind(key)}
              className={`px-4 py-2 rounded-lg text-sm font-medium border transition-colors ${
                reportKind === key
                  ? 'bg-brand-gold text-brand-navy border-brand-gold'
                  : 'bg-transparent text-brand-muted border-gray-700 hover:text-brand-text'
              }`}
            >
              {label}
            </button>
          ))}
          <span className="text-xs text-brand-muted self-center ml-auto">
            {reportKind === 'daily'
              ? `Daily summary · ${start ? new Date(start).toLocaleDateString() : '-'}${settings?.dailySummaryEnabled === false ? ' (auto-summary off)' : ''}`
              : reportKind === 'inventory'
                ? 'Current stock snapshot'
                : rangeLabelPartial}
          </span>
        </div>
      </div>

      {summaryCards}
      {reportKind !== 'inventory' && chartSection}
      {reportTable}
      
      {/* Print Footer */}
      <div className="hidden print:block text-center text-xs text-gray-400 mt-8">
        Generated by {settings?.companyName || 'ABR Technologies Limited'} on {new Date().toLocaleString()}
      </div>

      {/* Preview Modal */}
      {isPreviewOpen && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4">
          <div className="bg-brand-surface w-full sm:max-w-5xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="flex justify-between items-start gap-4 px-6 py-4 border-b border-gray-800 flex-none">
              <div>
                <h2 className="text-xl font-bold text-brand-text">
                  {reportKind === 'inventory' ? 'Inventory Summary' : reportKind === 'daily' ? 'Daily Summary' : 'Sales Report'}
                </h2>
                <p className="text-xs text-brand-muted mt-1">Period: {rangeLabelPartial}</p>
              </div>
              <button onClick={() => setIsPreviewOpen(false)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1"><X size={22} /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {!hasData && (
                <div className="flex items-center gap-2 text-amber-600 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 rounded-xl text-sm font-medium">
                  <AlertCircle size={16} /> No data for this range.
                </div>
              )}
              {hasData && summaryCards}
              {hasData && reportTable}
            </div>
            <div className="flex gap-3 px-6 py-4 border-t border-gray-800 flex-none">
              <button onClick={() => setIsPreviewOpen(false)} className="flex-1 py-3 text-brand-text/70 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-xl font-medium transition-colors">
                Close
              </button>
              <button onClick={handleDownload} disabled={!hasData} className="flex-1 flex items-center justify-center gap-2 py-3 bg-brand-gold hover:bg-brand-gold-dark text-brand-navy rounded-xl font-medium shadow-lg shadow-brand-gold/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                <Download size={18} /> Download
              </button>
            </div>
          </div>
        </div>
      )}

      {/* View Receipt Modal */}
      {selectedSale && (
          <ReceiptModal 
             sale={selectedSale}
             settings={settings || {} as AppSettings}
             onClose={() => setSelectedSale(null)}
             isOpen={!!selectedSale}
          />
      )}
    </div>
  );
};
