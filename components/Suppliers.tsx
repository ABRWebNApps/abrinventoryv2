import React, { useState } from 'react';
import { Plus, Pencil, X, Building2, Phone, Mail, MapPin, Landmark, Trash2, Search } from 'lucide-react';
import { Supplier } from '../types';

interface SuppliersProps {
  suppliers: Supplier[];
  onAddSupplier: (payload: any) => Promise<Supplier>;
  onUpdateSupplier: (id: string, payload: any) => Promise<void>;
  canManage: boolean;
}

interface BankDraft { bankName: string; accountNumber: string; accountName: string; }

const emptyBank = (): BankDraft => ({ bankName: '', accountNumber: '', accountName: '' });

const emptyForm = () => ({
  name: '', contactName: '', phone: '', phone2: '', email: '', taxId: '', address: '', state: '',
  banks: [emptyBank()] as BankDraft[],
});

// Dedicated Suppliers page — the counterpart of the Customers page.
// Director + Inventory Manager only (gated in App.tsx and by suppliers.create).
export const Suppliers: React.FC<SuppliersProps> = ({ suppliers, onAddSupplier, onUpdateSupplier, canManage }) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState(emptyForm());

  const filtered = suppliers.filter(s =>
    `${s.name} ${s.contactName || ''} ${s.phone || ''}`.toLowerCase().includes(searchTerm.toLowerCase()));

  const openAdd = () => { setEditingId(null); setForm(emptyForm()); setError(''); setIsModalOpen(true); };

  const openEdit = (s: Supplier) => {
    setEditingId(s.id);
    setForm({
      name: s.name || '', contactName: s.contactName || '', phone: s.phone || '', phone2: s.phone2 || '',
      email: s.email || '', taxId: s.taxId || '', address: s.address || '', state: s.state || '',
      banks: (s.banks && s.banks.length ? s.banks.map(b => ({ ...b })) : [emptyBank()]),
    });
    setError('');
    setIsModalOpen(true);
  };

  const closeModal = () => { setIsModalOpen(false); setEditingId(null); setForm(emptyForm()); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!form.name.trim()) { setError('Supplier name is required.'); return; }
    if (!form.phone.trim()) { setError('Phone 1 is required.'); return; }
    if (!form.address.trim()) { setError('Address is required.'); return; }
    setSaving(true);
    try {
      if (editingId) await onUpdateSupplier(editingId, form);
      else await onAddSupplier(form);
      closeModal();
    } catch (err: any) {
      setError(err?.message || 'Failed to save supplier.');
    } finally {
      setSaving(false);
    }
  };

  const set = (k: string, v: any) => setForm(prev => ({ ...prev, [k]: v }));
  const setBank = (i: number, k: keyof BankDraft, v: string) =>
    setForm(prev => ({ ...prev, banks: prev.banks.map((b, j) => j === i ? { ...b, [k]: v } : b) }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-4">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
          <input type="text" placeholder="Search suppliers..."
            className="w-full pl-10 pr-4 py-3 bg-brand-surface border border-gray-700 text-brand-text rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-gold/20"
            value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
        </div>
        {canManage && (
          <button onClick={openAdd} className="w-full sm:w-auto flex items-center justify-center gap-2 bg-brand-gold text-brand-navy px-5 py-3 rounded-xl font-bold hover:bg-brand-gold-dark transition-colors">
            <Plus size={18} /> <span>Add Supplier</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-6">
        {filtered.map(s => (
          <div key={s.id} className="bg-brand-surface p-5 rounded-2xl border border-gray-800 hover:border-brand-gold/30 transition-all flex flex-col">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 bg-brand-gold/10 rounded-full flex items-center justify-center text-brand-gold shrink-0">
                  <Building2 size={20} />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-brand-text truncate">{s.name}</h3>
                  <p className="text-xs text-brand-muted truncate">{s.contactName || 'No contact person'}</p>
                </div>
              </div>
              {canManage && (
                <button onClick={() => openEdit(s)} title="Edit supplier" className="p-2 rounded-lg bg-gray-50 dark:bg-gray-700 text-gray-400 hover:text-brand-gold shrink-0">
                  <Pencil size={16} />
                </button>
              )}
            </div>

            <div className="space-y-2 text-sm text-brand-text/70 flex-1">
              <p className="flex items-center gap-2"><Phone size={14} className="text-gray-400 shrink-0" /> {[s.phone, s.phone2].filter(Boolean).join(' · ')}</p>
              {s.email && <p className="flex items-center gap-2 truncate"><Mail size={14} className="text-gray-400 shrink-0" /> <span className="truncate">{s.email}</span></p>}
              <p className="flex items-start gap-2"><MapPin size={14} className="text-gray-400 shrink-0 mt-0.5" /> <span>{[s.address, s.state].filter(Boolean).join(', ')}</span></p>
              {s.taxId && <p className="text-xs text-brand-muted">Tax ID: {s.taxId}</p>}
            </div>

            <div className="mt-4 pt-3 border-t border-gray-800">
              <p className="text-xs font-semibold text-brand-muted mb-2 flex items-center gap-1"><Landmark size={13} /> Bank accounts</p>
              {(s.banks || []).length === 0
                ? <p className="text-xs text-brand-muted/70">None saved</p>
                : (s.banks || []).map((b, i) => (
                    <p key={i} className="text-xs text-brand-text/80 leading-5">
                      {b.bankName} · {b.accountNumber} · {b.accountName}
                    </p>
                  ))}
            </div>
          </div>
        ))}
        {filtered.length === 0 && <p className="text-center text-gray-500 py-10 col-span-full">No suppliers found.</p>}
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4">
          <div className="bg-brand-surface w-full sm:max-w-2xl rounded-t-3xl sm:rounded-2xl p-6 shadow-2xl max-h-[92dvh] overflow-y-auto">
            <div className="flex justify-between items-center mb-5">
              <h2 className="text-xl font-bold text-brand-text">{editingId ? 'Edit Supplier' : 'Add Supplier'}</h2>
              <button onClick={closeModal} className="text-gray-400 hover:text-brand-text"><X size={22} /></button>
            </div>
            <form onSubmit={submit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-brand-text/80 mb-1">Name <span className="text-red-400">*</span></label>
                  <input type="text" required className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={form.name} onChange={e => set('name', e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-brand-text/80 mb-1">Contact person</label>
                  <input type="text" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={form.contactName} onChange={e => set('contactName', e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-brand-text/80 mb-1">Phone 1 <span className="text-red-400">*</span></label>
                  <input type="tel" required className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={form.phone} onChange={e => set('phone', e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-brand-text/80 mb-1">Phone 2</label>
                  <input type="tel" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={form.phone2} onChange={e => set('phone2', e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-brand-text/80 mb-1">Email</label>
                  <input type="email" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={form.email} onChange={e => set('email', e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-brand-text/80 mb-1">Tax ID</label>
                  <input type="text" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={form.taxId} onChange={e => set('taxId', e.target.value)} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-brand-text/80 mb-1">Address <span className="text-red-400">*</span></label>
                <input type="text" required className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={form.address} onChange={e => set('address', e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-medium text-brand-text/80 mb-1">State</label>
                <input type="text" className="w-full px-3 py-2.5 border border-gray-700 bg-brand-surface text-brand-text rounded-xl outline-none" value={form.state} onChange={e => set('state', e.target.value)} />
              </div>

              <div className="space-y-2 border-t border-gray-700 pt-4">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold text-brand-text">Bank accounts</p>
                  <button type="button" onClick={() => setForm(prev => ({ ...prev, banks: [...prev.banks, emptyBank()] }))}
                    className="text-xs font-bold text-brand-gold hover:text-brand-gold-dark">+ Add bank</button>
                </div>
                {form.banks.map((b, i) => (
                  <div key={i} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end bg-brand-navy/40 border border-gray-700 rounded-xl p-2">
                    <div>
                      <label className="block text-[11px] font-medium text-brand-text/70 mb-1">Bank name</label>
                      <input type="text" className="w-full px-3 py-2 border border-gray-700 bg-brand-surface text-brand-text rounded-lg outline-none" value={b.bankName} onChange={e => setBank(i, 'bankName', e.target.value)} />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-brand-text/70 mb-1">Account number</label>
                      <input type="text" inputMode="numeric" className="w-full px-3 py-2 border border-gray-700 bg-brand-surface text-brand-text rounded-lg outline-none" value={b.accountNumber} onChange={e => setBank(i, 'accountNumber', e.target.value)} />
                    </div>
                    <div className="flex gap-2">
                      <div className="flex-1">
                        <label className="block text-[11px] font-medium text-brand-text/70 mb-1">Account name</label>
                        <input type="text" className="w-full px-3 py-2 border border-gray-700 bg-brand-surface text-brand-text rounded-lg outline-none" value={b.accountName} onChange={e => setBank(i, 'accountName', e.target.value)} />
                      </div>
                      {form.banks.length > 1 && (
                        <button type="button" title="Remove bank" onClick={() => setForm(prev => ({ ...prev, banks: prev.banks.filter((_, j) => j !== i) }))}
                          className="p-2 text-gray-400 hover:text-red-400"><Trash2 size={16} /></button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {error && <p className="text-xs text-red-500">{error}</p>}
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={closeModal} className="flex-1 py-3 text-brand-text/70 bg-gray-100 dark:bg-gray-700 rounded-xl font-medium">Cancel</button>
                <button type="submit" disabled={saving} className="flex-1 py-3 text-brand-navy bg-brand-gold rounded-xl font-bold disabled:opacity-60">
                  {saving ? 'Saving…' : 'Save supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
