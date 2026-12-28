import { supabase, isSupabaseConfigured } from './supabase';

// Website Admin data layer. Every read degrades to an empty list when 0015 has
// not been pasted yet, so the page always renders instead of throwing.

export interface SiteErrorMessage {
  id: string;
  code: string;
  message: string;
  isActive: boolean;
  updatedAt?: string;
}

export interface SupportTicket {
  id: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  status: 'open' | 'replied' | 'closed';
  createdAt?: string;
}

export interface TicketReply {
  id: string;
  ticketId: string;
  author: string;
  body: string;
  createdAt?: string;
}

export interface WebsiteOverview {
  publishedItems: number;
  outOfStock: number;
  featured: number;
  categories: number;
  openTickets: number;
  activeErrors: number;
}

const uid = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

export const websiteAdmin = {
  async getOverview(): Promise<WebsiteOverview> {
    const overview: WebsiteOverview = {
      publishedItems: 0, outOfStock: 0, featured: 0, categories: 0, openTickets: 0, activeErrors: 0,
    };
    if (!isSupabaseConfigured()) return overview;
    try {
      const { data } = await supabase.from('published_items').select('id, available, is_featured, category');
      (data as any[] | null || []).forEach(row => {
        overview.publishedItems += 1;
        if (Number(row.available) <= 0) overview.outOfStock += 1;
        if (row.is_featured) overview.featured += 1;
      });
      overview.categories = new Set((data as any[] | null || []).map(r => r.category).filter(Boolean)).size;
    } catch { /* 0003 not pasted */ }
    try {
      const { data } = await supabase.from('support_tickets').select('status');
      overview.openTickets = (data as any[] | null || []).filter(t => t.status === 'open').length;
    } catch { /* 0015 not pasted */ }
    try {
      const { data } = await supabase.from('site_error_messages').select('is_active');
      overview.activeErrors = (data as any[] | null || []).filter(e => e.is_active !== false).length;
    } catch { /* 0015 not pasted */ }
    return overview;
  },

  // ── Error messages ────────────────────────────────────────────────
  async getErrorMessages(): Promise<SiteErrorMessage[]> {
    if (!isSupabaseConfigured()) return [];
    try {
      const { data } = await supabase.from('site_error_messages').select('*').order('code');
      return (data as any[] | null || []).map(r => ({
        id: r.id, code: r.code, message: r.message, isActive: r.is_active !== false, updatedAt: r.updated_at,
      }));
    } catch { return []; }
  },

  async saveErrorMessage(entry: { id?: string; code: string; message: string; isActive?: boolean }): Promise<SiteErrorMessage> {
    const saved: SiteErrorMessage = {
      id: entry.id || uid('err'),
      code: (entry.code || '').trim().toUpperCase(),
      message: (entry.message || '').trim(),
      isActive: entry.isActive !== false,
    };
    if (!isSupabaseConfigured()) return saved;
    const { error } = await supabase.from('site_error_messages').upsert({
      id: saved.id, code: saved.code, message: saved.message, is_active: saved.isActive, updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(error.message || 'Failed to save the message. Run 0015_website_admin.sql if this persists.');
    return saved;
  },

  async deleteErrorMessage(id: string): Promise<void> {
    if (!isSupabaseConfigured()) return;
    try { await supabase.from('site_error_messages').delete().eq('id', id); } catch { /* ignore */ }
  },

  // ── Support tickets ───────────────────────────────────────────────
  async getTickets(): Promise<SupportTicket[]> {
    if (!isSupabaseConfigured()) return [];
    try {
      const { data } = await supabase.from('support_tickets').select('*').order('created_at', { ascending: false });
      return (data as any[] | null || []).map(r => ({
        id: r.id, name: r.name, email: r.email || '', subject: r.subject, message: r.message,
        status: (r.status || 'open') as SupportTicket['status'], createdAt: r.created_at,
      }));
    } catch { return []; }
  },

  async getTicketReplies(ticketId: string): Promise<TicketReply[]> {
    if (!isSupabaseConfigured()) return [];
    try {
      const { data } = await supabase.from('support_ticket_messages').select('*').eq('ticket_id', ticketId).order('created_at');
      return (data as any[] | null || []).map(r => ({ id: r.id, ticketId: r.ticket_id, author: r.author, body: r.body, createdAt: r.created_at }));
    } catch { return []; }
  },

  async replyToTicket(ticketId: string, body: string): Promise<TicketReply> {
    const reply: TicketReply = { id: uid('rep'), ticketId, author: 'director', body: (body || '').trim() };
    if (!reply.body) throw new Error('Write a reply first.');
    if (!isSupabaseConfigured()) return reply;
    const { error } = await supabase.from('support_ticket_messages').insert({
      id: reply.id, ticket_id: ticketId, author: reply.author, body: reply.body,
    });
    if (error) throw new Error(error.message || 'Failed to send the reply.');
    await supabase.from('support_tickets').update({ status: 'replied' }).eq('id', ticketId);
    return reply;
  },

  async setTicketStatus(ticketId: string, status: SupportTicket['status']): Promise<void> {
    if (!isSupabaseConfigured()) return;
    try { await supabase.from('support_tickets').update({ status }).eq('id', ticketId); } catch { /* ignore */ }
  },
};
