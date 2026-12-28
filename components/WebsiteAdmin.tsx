import React, { useEffect, useState } from 'react';
import { Globe, AlertTriangle, MessageSquare, Save, Trash2, Plus, RefreshCw, Send, X } from 'lucide-react';
import { websiteAdmin, SiteErrorMessage, SupportTicket, TicketReply, WebsiteOverview } from '../services/websiteAdmin';

// Director-only panel for the public store. It adds management on top of the
// existing inventory <-> website link; nothing about that link changes here.
export const WebsiteAdmin: React.FC = () => {
  const [tab, setTab] = useState<'overview' | 'errors' | 'tickets'>('overview');
  const [overview, setOverview] = useState<WebsiteOverview | null>(null);
  const [errors, setErrors] = useState<SiteErrorMessage[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [replies, setReplies] = useState<Record<string, TicketReply[]>>({});
  const [openTicket, setOpenTicket] = useState<SupportTicket | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [draft, setDraft] = useState({ code: '', message: '' });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBusy(true);
    try {
      setOverview(await websiteAdmin.getOverview());
      setErrors(await websiteAdmin.getErrorMessages());
      setTickets(await websiteAdmin.getTickets());
    } finally { setBusy(false); }
  };

  useEffect(() => { void load(); }, []);

  const saveError = async () => {
    if (!draft.code.trim() || !draft.message.trim()) { setNote('Code and message are both required.'); return; }
    try {
      const saved = await websiteAdmin.saveErrorMessage(draft);
      setErrors(prev => {
        const rest = prev.filter(e => e.id !== saved.id && e.code !== saved.code);
        return [...rest, saved].sort((a, b) => a.code.localeCompare(b.code));
      });
      setDraft({ code: '', message: '' });
      setNote('Message saved.');
    } catch (e: any) { setNote(e?.message || 'Could not save.'); }
  };

  const removeError = async (id: string) => {
    await websiteAdmin.deleteErrorMessage(id);
    setErrors(prev => prev.filter(e => e.id !== id));
  };

  const openTicketWithReplies = async (t: SupportTicket) => {
    setOpenTicket(t);
    setReplyBody('');
    const list = replies[t.id] || await websiteAdmin.getTicketReplies(t.id);
    setReplies(prev => ({ ...prev, [t.id]: list }));
  };

  const sendReply = async () => {
    if (!openTicket || !replyBody.trim()) return;
    try {
      const r = await websiteAdmin.replyToTicket(openTicket.id, replyBody);
      setReplies(prev => ({ ...prev, [openTicket.id]: [...(prev[openTicket.id] || []), r] }));
      setTickets(prev => prev.map(t => t.id === openTicket.id ? { ...t, status: 'replied' } : t));
      setOpenTicket({ ...openTicket, status: 'replied' });
      setReplyBody('');
    } catch (e: any) { setNote(e?.message || 'Could not send the reply.'); }
  };

  const closeTicket = async () => {
    if (!openTicket) return;
    await websiteAdmin.setTicketStatus(openTicket.id, 'closed');
    setTickets(prev => prev.map(t => t.id === openTicket.id ? { ...t, status: 'closed' } : t));
    setOpenTicket({ ...openTicket, status: 'closed' });
  };

  const card = (label: string, value: number | string, hint?: string) => (
    <div className="bg-brand-surface p-5 rounded-2xl border border-gray-800">
      <p className="text-xs text-brand-muted">{label}</p>
      <p className="text-2xl font-bold text-brand-text mt-1">{value}</p>
      {hint && <p className="text-[11px] text-brand-muted/70 mt-1">{hint}</p>}
    </div>
  );

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Globe size={22} className="text-brand-gold" />
          <h2 className="text-lg font-bold text-brand-text">Website Admin</h2>
        </div>
        <button onClick={() => void load()} className="flex items-center gap-2 px-4 py-2 bg-brand-surface border border-gray-700 text-brand-text rounded-xl text-sm hover:bg-white/5">
          <RefreshCw size={16} className={busy ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      <div className="flex gap-2 border-b border-gray-800 pb-2 overflow-x-auto no-scrollbar">
        {([
          ['overview', 'Overview'],
          ['errors', 'Error messages'],
          ['tickets', 'Support tickets'],
        ] as const).map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap ${tab === key ? 'bg-brand-gold text-brand-navy' : 'text-brand-muted hover:text-brand-text'}`}>
            {label}
          </button>
        ))}
      </div>

      {note && <p className="text-xs text-brand-gold">{note}</p>}

      {tab === 'overview' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
            {card('Products live on the site', overview?.publishedItems ?? '—', 'Published inventory rows')}
            {card('Out of stock online', overview?.outOfStock ?? '—', 'Hidden or flagged to buyers')}
            {card('Featured on homepage', overview?.featured ?? '—')}
            {card('Categories browsing', overview?.categories ?? '—')}
            {card('Open support tickets', overview?.openTickets ?? '—')}
            {card('Active error messages', overview?.activeErrors ?? '—')}
          </div>
          <p className="text-xs text-brand-muted">
            Stock, prices and publishing still flow from Inventory — this page only reports and manages the extras.
          </p>
        </>
      )}

      {tab === 'errors' && (
        <div className="space-y-4">
          <div className="bg-brand-surface p-5 rounded-2xl border border-gray-800 space-y-3">
            <p className="text-sm font-semibold text-brand-text flex items-center gap-2"><Plus size={16} /> Add or replace a message</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input type="text" placeholder="Code e.g. CHECKOUT_EMPTY" value={draft.code}
                onChange={e => setDraft({ ...draft, code: e.target.value })}
                className="px-3 py-2.5 bg-brand-surface border border-gray-700 text-brand-text rounded-xl outline-none" />
              <input type="text" placeholder="Message shown to the buyer" value={draft.message}
                onChange={e => setDraft({ ...draft, message: e.target.value })}
                className="sm:col-span-2 px-3 py-2.5 bg-brand-surface border border-gray-700 text-brand-text rounded-xl outline-none" />
            </div>
            <button onClick={() => void saveError()} className="flex items-center gap-2 px-4 py-2.5 bg-brand-gold text-brand-navy rounded-xl text-sm font-bold">
              <Save size={16} /> Save message
            </button>
          </div>

          <div className="space-y-2">
            {errors.length === 0 && <p className="text-sm text-brand-muted">No custom messages yet.</p>}
            {errors.map(e => (
              <div key={e.id} className="bg-brand-surface p-4 rounded-xl border border-gray-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-mono text-brand-gold">{e.code}</p>
                  <p className="text-sm text-brand-text truncate">{e.message}</p>
                </div>
                <button onClick={() => void removeError(e.id)} title="Delete" className="p-2 text-gray-400 hover:text-red-400 shrink-0"><Trash2 size={16} /></button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'tickets' && (
        <div className="space-y-2">
          {tickets.length === 0 && (
            <p className="text-sm text-brand-muted">No support tickets yet. Run 0015_website_admin.sql if the store is already collecting them.</p>
          )}
          {tickets.map(t => (
            <button key={t.id} onClick={() => void openTicketWithReplies(t)}
              className="w-full text-left bg-brand-surface p-4 rounded-xl border border-gray-800 hover:border-brand-gold/30 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-brand-text truncate">{t.subject}</p>
                <p className="text-xs text-brand-muted truncate">{t.name} · {t.email || 'no email'}</p>
              </div>
              <span className={`text-[11px] px-2 py-1 rounded-lg font-bold shrink-0 ${
                t.status === 'open' ? 'bg-amber-500/15 text-amber-400'
                : t.status === 'replied' ? 'bg-emerald-500/15 text-emerald-400'
                : 'bg-gray-600/20 text-gray-400'}`}>{t.status}</span>
            </button>
          ))}
        </div>
      )}

      {openTicket && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4">
          <div className="bg-brand-surface w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl p-6 max-h-[90dvh] overflow-y-auto">
            <div className="flex justify-between items-start mb-4">
              <div>
                <h3 className="font-bold text-brand-text">{openTicket.subject}</h3>
                <p className="text-xs text-brand-muted">{openTicket.name} · {openTicket.email || 'no email'}</p>
              </div>
              <button onClick={() => setOpenTicket(null)} className="text-gray-400 hover:text-brand-text"><X size={20} /></button>
            </div>
            <div className="space-y-3 mb-4">
              <p className="text-sm text-brand-text/80 bg-brand-navy/40 border border-gray-700 rounded-xl p-3">{openTicket.message}</p>
              {(replies[openTicket.id] || []).map(r => (
                <p key={r.id} className="text-sm text-brand-text/80 bg-brand-gold/5 border border-brand-gold/20 rounded-xl p-3">
                  <span className="block text-[11px] font-bold text-brand-gold mb-1">{r.author}</span>{r.body}
                </p>
              ))}
            </div>
            <textarea rows={3} value={replyBody} onChange={e => setReplyBody(e.target.value)}
              placeholder="Write a reply to the buyer..."
              className="w-full px-3 py-2.5 bg-brand-surface border border-gray-700 text-brand-text rounded-xl outline-none resize-none" />
            <div className="flex flex-wrap gap-2 mt-3">
              <button onClick={() => void sendReply()} className="flex items-center gap-2 px-4 py-2.5 bg-brand-gold text-brand-navy rounded-xl text-sm font-bold">
                <Send size={16} /> Send reply
              </button>
              <button onClick={() => void closeTicket()} className="px-4 py-2.5 bg-gray-700 text-brand-text rounded-xl text-sm">Mark closed</button>
              <button onClick={() => setOpenTicket(null)} className="px-4 py-2.5 text-brand-text/70 rounded-xl text-sm">Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
