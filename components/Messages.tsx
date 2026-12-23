import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Message, User, UserRole } from '../types';
import { api } from '../services/storage';
import { uploadAttachment, getAttachments } from '../services/attachments';
import { templateFor, reportSummary, ReportTemplate } from '../services/reportTemplates';
import { Avatar } from './Avatar';
import { RichEditor, RichEditorHandle, RichBody } from './RichEditor';
import { AttachmentChips, AttachButton, AttachmentList, useAttachmentQueue } from './Attachments';
import { ReportTemplateModal } from './ReportTemplateModal';
import {
  Send, Plus, X, Megaphone, MessageSquare, CheckCheck, Loader2,
  AlertCircle, ArrowLeft, Inbox as InboxIcon, ClipboardList, FileSpreadsheet,
} from 'lucide-react';

// Admin -> user messaging. See supabase/migrations/0007_messages.sql.
//
// Admin can open a direct conversation with one user, or broadcast an
// announcement to everyone / to a set of roles. Every other role can only read
// what they received and reply inside it. A reply to a broadcast is addressed to
// the admin alone, so other recipients never see it.
//
// Rich text: composed in RichEditor (contentEditable), stored as `body` (plain,
// for previews) + `body_html` (whitelist-sanitized) + `font_style`. Attachments
// go to the `message-attachments` bucket and their metadata to
// `message_attachments`. Report templates come from services/reportTemplates.ts
// and are data-driven — admin never sees or fills one.

const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Director',
  SALES_MANAGER: 'Sales Manager',
  SALES_REP: 'Sales Rep',
  INVENTORY_REP: 'Inventory Staff',
  SALES_SUPERVISOR: 'Sales Supervisor',
  STOCK_MANAGER: 'Inventory Manager',
};

const roleLabel = (role?: string) => ROLE_LABELS[role || ''] || (role || '').replace(/_/g, ' ');

const timeAgo = (iso: string) => {
  const then = new Date(iso).getTime();
  if (!then) return '';
  const mins = Math.floor((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
};

interface Thread {
  root: Message;
  replies: Message[];
  newest: string;
  unread: number;
}

interface Props {
  currentUser: User;
  users: User[];
  onUnreadChange: (count: number) => void;
}

interface ReportOpenState {
  requestId: string | null;
  requestTitle: string | null;
  template: ReportTemplate;
}

export const Messages: React.FC<Props> = ({ currentUser, users, onUnreadChange }) => {
  const isAdmin = currentUser.role === 'ADMIN';
  const myTemplate = templateFor(currentUser.role);

  const [messages, setMessages] = useState<Message[]>([]);
  const [readIds, setReadIds] = useState<string[]>([]);
  const [receipts, setReceipts] = useState<{ message_id: string; user_id: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeRootId, setActiveRootId] = useState<string | null>(null);

  // Compose: every role may start a direct conversation. Broadcast stays with
  // the Director (enforced again in api.sendMessage and in the SQL RPC).
  const [isComposing, setIsComposing] = useState(false);
  const [mode, setMode] = useState<'direct' | 'broadcast'>('direct');
  const [recipientId, setRecipientId] = useState('');
  const [audience, setAudience] = useState('ALL');
  const [title, setTitle] = useState('');
  const [requestReport, setRequestReport] = useState(false);
  const [composeFont, setComposeFont] = useState('default');
  const [replyFont, setReplyFont] = useState('default');
  const [sending, setSending] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);

  const [replySending, setReplySending] = useState(false);
  const [reportOpen, setReportOpen] = useState<ReportOpenState | null>(null);
  const [reportSending, setReportSending] = useState(false);

  const composeRef = useRef<RichEditorHandle>(null);
  const replyRef = useRef<RichEditorHandle>(null);
  const composeFiles = useAttachmentQueue();
  const replyFiles = useAttachmentQueue();
  const threadEndRef = useRef<HTMLDivElement>(null);

  const load = async () => {
    try {
      const [msgs, reads] = await Promise.all([
        api.getInbox(currentUser.id, currentUser.role),
        api.getMessageReadIds(currentUser.id),
      ]);
      const attachments = await getAttachments(msgs.map(m => m.id));
      const withFiles = (msgs as Message[]).map(m => ({ ...m, attachments: attachments[m.id] || [] }));
      setMessages(withFiles);
      setReadIds(reads);
      setError('');
      if (isAdmin) {
        const roots = withFiles.filter(m => !m.parent_id).map(m => m.id);
        setReceipts(await api.getReadReceipts(roots));
      }
    } catch (e: any) {
      setError(e?.message || 'Could not load messages. Has 0007_messages.sql been run?');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [currentUser.id]);

  // Simple polling so the badge and inbox stay fresh without realtime infra.
  useEffect(() => {
    const t = setInterval(() => { load(); }, 20000);
    return () => clearInterval(t);
  }, [currentUser.id, currentUser.role]);

  const threads: Thread[] = useMemo(() => {
    const roots = messages.filter(m => !m.parent_id);
    return roots
      .map(root => {
        const replies = messages
          .filter(m => m.parent_id === root.id)
          .sort((a, b) => a.created_at.localeCompare(b.created_at));
        const unread = messages.filter(
          m => (m.id === root.id || m.parent_id === root.id) &&
               m.sender_id !== currentUser.id && !readIds.includes(m.id),
        ).length;
        const newest = replies.length ? replies[replies.length - 1].created_at : root.created_at;
        return { root, replies, newest, unread };
      })
      .sort((a, b) => b.newest.localeCompare(a.newest));
  }, [messages, readIds, currentUser.id]);

  const totalUnread = threads.reduce((n, t) => n + t.unread, 0);
  useEffect(() => { onUnreadChange(totalUnread); }, [totalUnread]);

  // A thread is named after the OTHER party. In my own sent thread the root's
  // sender is ME, so showing root.sender_name labels the chat with my own name.
  const counterpart = (root: Message) => {
    if (root.type === 'broadcast') {
      return { id: root.sender_id, name: root.sender_name, role: root.sender_role };
    }
    const isMine = root.sender_id === currentUser.id;
    const otherId = isMine ? root.recipient_id : root.sender_id;
    const known = users.find(u => u.id === otherId);
    return {
      id: otherId || root.sender_id,
      name: known?.name || (isMine ? 'Recipient' : root.sender_name) || 'Direct message',
      role: known?.role || (isMine ? undefined : root.sender_role),
    };
  };

  const active = threads.find(t => t.root.id === activeRootId) || null;

  // Admin id for a standalone (not-requested) report — the DB re-checks that
  // the recipient really is an ADMIN, so this is only a convenience lookup.
  const adminUser = users.find(u => u.role === 'ADMIN');

  const openThread = async (thread: Thread) => {
    setActiveRootId(thread.root.id);
    replyRef.current?.clear();
    replyFiles.clear();
    const ids = [thread.root.id, ...thread.replies.map(r => r.id)];
    const fresh = ids.filter(id => !readIds.includes(id));
    if (fresh.length) {
      setReadIds(prev => [...prev, ...fresh]);
      await api.markMessagesRead(currentUser.id, fresh);
      if (isAdmin) setReceipts(await api.getReadReceipts(threads.map(t => t.root.id)));
    }
    setTimeout(() => threadEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
  };

  /** Upload every queued file against an already-sent message. */
  const uploadFiles = async (files: File[], messageId: string): Promise<string[]> => {
    const problems: string[] = [];
    for (const f of files) {
      const res = await uploadAttachment(f, messageId, currentUser.id, pct => setUploadPct(pct));
      if (res.error) problems.push(res.error);
    }
    setUploadPct(0);
    return problems;
  };

  const handleSend = async () => {
    const text = composeRef.current?.getText() || '';
    if (!text) { setError('Write a message first.'); return; }
    if (mode === 'direct' && !recipientId) { setError('Pick a recipient.'); return; }
    if (mode === 'broadcast' && !title.trim()) { setError('A broadcast needs a title.'); return; }
    setSending(true);
    setError('');
    try {
      const sent = await api.sendMessage({
        type: mode === 'direct' ? 'direct' : 'broadcast',
        sender: currentUser,
        recipientId: mode === 'direct' ? recipientId : null,
        title: mode === 'broadcast' ? title : null,
        body: text,
        bodyHtml: composeRef.current?.getHtml() || null,
        fontStyle: composeFont,
        reportRequested: requestReport,
        targetRoles: mode === 'broadcast' ? (audience === 'ALL' ? ['ALL'] : [audience]) : null,
      });
      const problems = await uploadFiles(composeFiles.files, sent.id);
      if (problems.length) setError(problems.join(' '));
      setTitle(''); setRecipientId(''); setAudience('ALL'); setRequestReport(false);
      composeRef.current?.clear();
      composeFiles.clear();
      setIsComposing(false);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Failed to send.');
    } finally {
      setSending(false);
    }
  };

  const handleReply = async () => {
    if (!active) return;
    const text = replyRef.current?.getText() || '';
    if (!text) return;
    const root = active.root;
    // A reply always goes back to the other side of the conversation: the admin
    // for a broadcast / a user's thread, or the user when the admin replies.
    const recipient = root.sender_id === currentUser.id ? root.recipient_id : root.sender_id;
    setReplySending(true);
    setError('');
    try {
      const sent = await api.sendMessage({
        type: 'reply',
        sender: currentUser,
        recipientId: recipient || null,
        parentId: root.id,
        body: text,
        bodyHtml: replyRef.current?.getHtml() || null,
        fontStyle: replyFont,
      });
      const problems = await uploadFiles(replyFiles.files, sent.id);
      if (problems.length) setError(problems.join(' '));
      replyRef.current?.clear();
      replyFiles.clear();
      await load();
      setTimeout(() => threadEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
    } catch (e: any) {
      setError(e?.message || 'Failed to send reply.');
    } finally {
      setReplySending(false);
    }
  };

  const openReport = (requestId: string | null, requestTitle: string | null) => {
    if (isAdmin) return;
    if (!myTemplate) { setError('No report template is defined for your role.'); return; }
    setReportOpen({ requestId, requestTitle, template: myTemplate });
  };

  const submitReport = async (data: Record<string, any>, files: File[]) => {
    if (!reportOpen) return;
    const { requestId, template } = reportOpen;
    // Answer the request it came from, else the open thread, else start a
    // standalone report thread addressed to the admin (validated in SQL).
    const parentId = requestId || activeRootId || null;
    if (!parentId && !adminUser) {
      setError('No administrator account found to send the report to.');
      return;
    }
    setReportSending(true);
    setError('');
    try {
      const sent = await api.sendMessage({
        type: 'reply',
        sender: currentUser,
        recipientId: parentId ? null : adminUser!.id,
        parentId,
        body: reportSummary(template, data),
        fontStyle: 'default',
        reportType: currentUser.role,
        reportData: { ...data, submitted_by: currentUser.name, submitted_role: currentUser.role },
        reportRequestId: requestId,
      });
      const problems = await uploadFiles(files, sent.id);
      if (problems.length) setError(problems.join(' '));
      setReportOpen(null);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Failed to submit the report.');
    } finally {
      setReportSending(false);
    }
  };

  const recipients = users.filter(u => u.id !== currentUser.id);
  const rolesPresent = Array.from(new Set(users.map(u => u.role))).filter(r => r !== 'ADMIN') as UserRole[];

  const audienceLabel = (m: Message) => {
    const t = m.target_roles || [];
    if (t.length === 0 || t.includes('ALL')) return 'All users';
    return t.map(roleLabel).join(', ');
  };

  const readCountFor = (id: string) => new Set(receipts.filter(r => r.message_id === id).map(r => r.user_id)).size;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-brand-muted">
        <Loader2 className="w-6 h-6 animate-spin mr-3" /> Loading messages…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-start gap-2 bg-red-900/20 border border-red-800 text-red-300 text-sm rounded-xl px-4 py-3">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="text-red-300/70 hover:text-red-200"><X size={16} /></button>
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-4 h-[calc(100dvh-10.5rem)] lg:h-[calc(100dvh-11rem)] min-h-[420px]">
        {/* ── Inbox list ─────────────────────────────────────────── */}
        <div className={`${active ? 'hidden lg:flex' : 'flex'} flex-col bg-brand-surface border border-gray-700 rounded-2xl overflow-hidden lg:w-96 shrink-0`}>
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-700">
            <div>
              <h2 className="font-bold text-brand-text">Messages</h2>
              <p className="text-xs text-brand-muted">
                {totalUnread > 0 ? `${totalUnread} unread` : 'All caught up'}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {!isAdmin && myTemplate && (
                <button
                  onClick={() => openReport(null, null)}
                  title={`Open the ${myTemplate.title}`}
                  className="flex items-center gap-1.5 px-2.5 py-2 border border-gray-700 text-brand-muted text-xs font-semibold rounded-lg hover:text-brand-text hover:bg-white/5 transition-colors"
                >
                  <ClipboardList size={15} /> Report
                </button>
              )}
              {(
                <button
                  onClick={() => { setIsComposing(true); setMode('direct'); setError(''); }}
                  className="flex items-center gap-1.5 px-3 py-2 bg-brand-gold text-brand-navy text-sm font-bold rounded-lg hover:bg-brand-gold-light transition-colors"
                >
                  <Plus size={16} /> New
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto custom-scrollbar">
            {threads.length === 0 && (
              <div className="px-6 py-16 text-center text-brand-muted">
                <InboxIcon size={36} className="mx-auto mb-3 opacity-50" />
                <p className="text-sm font-medium text-brand-text/80">Nothing here yet</p>
                <p className="text-xs mt-1">
                  {isAdmin ? 'Send a message or broadcast to get started.' : 'Messages from the admin will appear here.'}
                </p>
              </div>
            )}
            {threads.map(t => (
              <button
                key={t.root.id}
                onClick={() => openThread(t)}
                className={`w-full text-left px-4 py-3 border-b border-gray-700 hover:bg-white/5 transition-colors ${
                  activeRootId === t.root.id ? 'bg-white/5' : t.unread ? 'bg-brand-gold/5' : ''
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="relative shrink-0">
                    <Avatar user={{ id: counterpart(t.root).id, name: counterpart(t.root).name }} size={34} />
                    <span className={`absolute -bottom-1 -right-1 w-4 h-4 rounded-full flex items-center justify-center bg-brand-surface ${t.root.type === 'broadcast' ? 'text-brand-gold' : 'text-brand-muted'}`}>
                      {t.root.type === 'broadcast' ? <Megaphone size={11} />
                        : t.root.report_type ? <FileSpreadsheet size={11} />
                        : <MessageSquare size={11} />}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className={`text-sm truncate ${t.unread ? 'font-bold text-brand-text' : 'font-medium text-brand-text/90'}`}>
                        {t.root.title || (t.root.type === 'broadcast' ? 'Announcement' : counterpart(t.root).name || 'Direct message')}
                      </p>
                      <span className="text-[10px] text-brand-muted shrink-0">{timeAgo(t.newest)}</span>
                    </div>
                    <p className="text-xs text-brand-muted truncate mt-0.5">{t.root.body}</p>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-[10px] uppercase tracking-wide text-brand-muted/80">
                        {t.root.type === 'broadcast' ? audienceLabel(t.root) : roleLabel(counterpart(t.root).role || t.root.sender_role)}
                      </span>
                      {t.root.report_requested && (
                        <span className="text-[10px] text-brand-gold/90 flex items-center gap-0.5">
                          <ClipboardList size={10} /> report asked
                        </span>
                      )}
                      {t.replies.length > 0 && (
                        <span className="text-[10px] text-brand-muted">· {t.replies.length} repl{t.replies.length === 1 ? 'y' : 'ies'}</span>
                      )}
                      {t.unread > 0 && <span className="w-2 h-2 rounded-full bg-brand-gold" />}
                    </div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* ── Thread ─────────────────────────────────────────────── */}
        <div className={`${active ? 'flex' : 'hidden lg:flex'} flex-col flex-1 bg-brand-surface border border-gray-700 rounded-2xl overflow-hidden min-w-0`}>
          {!active && (
            <div className="flex-1 flex flex-col items-center justify-center text-brand-muted px-6 text-center">
              <MessageSquare size={40} className="mb-3 opacity-40" />
              <p className="text-sm">Select a conversation to read it.</p>
            </div>
          )}

          {active && (
            <>
              <div className="flex items-start gap-3 px-4 py-3 border-b border-gray-700">
                <button onClick={() => setActiveRootId(null)} className="lg:hidden p-1 -ml-1 text-brand-muted hover:text-brand-text">
                  <ArrowLeft size={18} />
                </button>
                <Avatar user={{ id: counterpart(active.root).id, name: counterpart(active.root).name }} size={34} />
                <div className="min-w-0 flex-1">
                  <h3 className="font-bold text-brand-text truncate">
                    {active.root.title || (active.root.type === 'broadcast' ? 'Announcement' : counterpart(active.root).name)}
                  </h3>
                  <p className="text-xs text-brand-muted">
                    {active.root.type === 'broadcast' ? `Broadcast · ${audienceLabel(active.root)}` : 'Direct message'}
                    {' · '}{timeAgo(active.root.created_at)}
                    {active.root.type === 'broadcast' && (
                      <> · {readCountFor(active.root.id)} read</>
                    )}
                  </p>
                </div>
                {!isAdmin && myTemplate && (
                  <button
                    onClick={() => openReport(null, null)}
                    className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 border border-gray-700 rounded-lg text-[11px] text-brand-muted hover:text-brand-text hover:bg-white/5 shrink-0"
                  >
                    <ClipboardList size={13} /> Report
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto custom-scrollbar px-4 py-4 space-y-3">
                {[active.root, ...active.replies].map(m => {
                  const mine = m.sender_id === currentUser.id;
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 ${
                        mine ? 'bg-brand-gold/15 border border-brand-gold/30' : 'bg-black/20 border border-gray-700'
                      }`}>
                        <p className="text-[11px] font-semibold text-brand-muted mb-1">
                          {mine ? 'You' : m.sender_name || roleLabel(m.sender_role)}
                          {!mine && m.sender_role && <span className="font-normal"> · {roleLabel(m.sender_role)}</span>}
                        </p>
                        {m.title && m.type !== 'reply' && (
                          <p className="text-sm font-bold text-brand-text mb-1">{m.title}</p>
                        )}
                        {m.report_type ? (
                          <ReportCard message={m} />
                        ) : (
                          <RichBody html={m.body_html} text={m.body} fontStyle={m.font_style} />
                        )}

                        {m.report_requested && !isAdmin && !m.report_type && (
                          <button
                            onClick={() => openReport(m.parent_id ? m.parent_id : m.id, m.title || m.body.slice(0, 60))}
                            className="mt-2 flex items-center gap-1.5 px-2.5 py-1.5 bg-brand-gold text-brand-navy text-[11px] font-bold rounded-lg hover:bg-brand-gold-light"
                          >
                            <ClipboardList size={13} /> Fill report
                          </button>
                        )}

                        <AttachmentList items={m.attachments} />

                        <p className="text-[10px] text-brand-muted mt-1">
                          {new Date(m.created_at).toLocaleString()}
                        </p>
                      </div>
                    </div>
                  );
                })}
                <div ref={threadEndRef} />
              </div>

              <div className="border-t border-gray-700 p-3 pb-safe lg:pb-3">
                {isAdmin && active.root.type === 'broadcast' ? (
                  <p className="text-[11px] text-brand-muted">
                    You sent this announcement. Replies below are private — each one is visible only to you and the rep who sent it.
                  </p>
                ) : (
                  <>
                    <RichEditor
                      ref={replyRef}
                      placeholder={active.root.type === 'broadcast' ? 'Reply to the admin (only they see it)…' : 'Write a reply…'}
                      minHeight={56}
                      fontStyle={replyFont}
                      onFontStyleChange={setReplyFont}
                      onEnter={handleReply}
                      onFiles={replyFiles.add}
                    />
                    <div className="flex items-center justify-between mt-1.5">
                      <div className="flex items-center gap-1 min-w-0">
                        <AttachButton onPick={replyFiles.add} disabled={replySending || sending} />
                        {!isAdmin && myTemplate && (
                          <button
                            onClick={() => openReport(active.root.id, active.root.title || null)}
                            title="Attach a report to this thread"
                            className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] text-brand-muted hover:text-brand-text hover:bg-white/10"
                          >
                            <ClipboardList size={14} /> Report
                          </button>
                        )}
                        <span className="text-[10px] text-brand-muted truncate">
                          {sending || replySending ? `Uploading ${uploadPct}%…` : 'Enter to send · Shift+Enter for a new line'}
                        </span>
                      </div>
                      <button
                        onClick={handleReply}
                        disabled={replySending || sending}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-brand-gold text-brand-navy text-sm font-bold hover:bg-brand-gold-light transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                      >
                        {replySending || sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                        Send
                      </button>
                    </div>
                    <div className="mt-1.5">
                      <AttachmentChips files={replyFiles.files} onRemove={replyFiles.removeAt} errors={replyFiles.errors} uploading={replySending || sending} />
                    </div>
                    {!isAdmin && active.root.type === 'broadcast' && (
                      <p className="text-[10px] text-brand-muted mt-1.5 flex items-center gap-1">
                        <CheckCheck size={12} /> Replies to an announcement are private to you and the admin.
                      </p>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── Compose modal (admin) ────────────────────────────────── */}
      {isComposing && (
        <div
          className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-stretch sm:items-center justify-center p-0 sm:p-4"
          onClick={e => { if (e.target === e.currentTarget) setIsComposing(false); }}
        >
          <div className="w-full max-w-lg h-full sm:h-auto bg-brand-surface border-0 sm:border border-gray-700 rounded-none sm:rounded-2xl shadow-2xl flex flex-col max-h-none sm:max-h-[90vh]">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-700">
              <h3 className="font-bold text-brand-text">New message</h3>
              <button onClick={() => setIsComposing(false)} className="text-brand-muted hover:text-brand-text"><X size={20} /></button>
            </div>

            <div className="px-5 py-4 space-y-4 overflow-y-auto custom-scrollbar">
              <div className={`grid ${isAdmin ? 'grid-cols-2' : 'grid-cols-1'} gap-2 bg-black/20 p-1 rounded-xl`}>
                {(['direct', 'broadcast'] as const).filter(m => isAdmin || m === 'direct').map(m => (
                  <button
                    key={m}
                    onClick={() => setMode(m)}
                    className={`py-2 rounded-lg text-sm font-semibold transition-colors ${
                      mode === m ? 'bg-brand-gold text-brand-navy' : 'text-brand-muted hover:text-brand-text'
                    }`}
                  >
                    {m === 'direct' ? 'Direct message' : 'Broadcast'}
                  </button>
                ))}
              </div>

              {mode === 'direct' ? (
                <label className="block">
                  <span className="text-xs font-semibold text-brand-muted uppercase tracking-wide">Recipient</span>
                  <select
                    value={recipientId}
                    onChange={e => setRecipientId(e.target.value)}
                    className="mt-1 w-full bg-black/20 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-brand-text focus:outline-none focus:border-brand-gold"
                  >
                    <option value="">Select a user…</option>
                    {recipients.map(u => (
                      <option key={u.id} value={u.id}>{u.name} — {roleLabel(u.role)}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <label className="block">
                    <span className="text-xs font-semibold text-brand-muted uppercase tracking-wide">Audience</span>
                    <select
                      value={audience}
                      onChange={e => setAudience(e.target.value)}
                      className="mt-1 w-full bg-black/20 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-brand-text focus:outline-none focus:border-brand-gold"
                    >
                      <option value="ALL">All users</option>
                      {rolesPresent.map(r => (
                        <option key={r} value={r}>{roleLabel(r)} only</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-xs font-semibold text-brand-muted uppercase tracking-wide">Title</span>
                    <input
                      value={title}
                      onChange={e => setTitle(e.target.value)}
                      maxLength={120}
                      placeholder="e.g. New stock arrived"
                      className="mt-1 w-full bg-black/20 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-brand-text placeholder:text-brand-muted focus:outline-none focus:border-brand-gold"
                    />
                  </label>
                </>
              )}

              <div>
                <span className="text-xs font-semibold text-brand-muted uppercase tracking-wide">Message</span>
                <div className="mt-1">
                  <RichEditor
                    ref={composeRef}
                    placeholder="Write your message…"
                    minHeight={110}
                    fontStyle={composeFont}
                    onFontStyleChange={setComposeFont}
                    onFiles={composeFiles.add}
                  />
                </div>
              </div>

              <div className="flex items-start gap-2">
                <AttachButton onPick={composeFiles.add} disabled={sending} />
                <div className="flex-1 min-w-0 pt-1">
                  <AttachmentChips files={composeFiles.files} onRemove={composeFiles.removeAt} errors={composeFiles.errors} uploading={sending} />
                  {composeFiles.files.length === 0 && (
                    <p className="text-[11px] text-brand-muted">Attach images, PDFs, video, spreadsheets or documents.</p>
                  )}
                </div>
              </div>

              <label className="flex items-start gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={requestReport}
                  onChange={e => setRequestReport(e.target.checked)}
                  className="mt-0.5 accent-current"
                />
                <span className="text-xs text-brand-text">
                  Request report
                  <span className="block text-[11px] text-brand-muted">
                    Recipients get a “Fill report” button that opens their own role’s template.
                  </span>
                </span>
              </label>
            </div>

            <div className="px-5 py-4 border-t border-gray-700 flex items-center justify-between gap-2">
              <span className="text-[11px] text-brand-muted">
                {sending ? (uploadPct ? `Uploading ${uploadPct}%…` : 'Sending…') : 'Ctrl+B / I / U for bold, italic, underline'}
              </span>
              <div className="flex items-center gap-2">
                <button onClick={() => setIsComposing(false)} className="px-4 py-2.5 text-sm font-semibold text-brand-muted hover:text-brand-text">
                  Cancel
                </button>
                <button
                  onClick={handleSend}
                  disabled={sending}
                  className="flex items-center gap-2 px-4 py-2.5 bg-brand-gold text-brand-navy text-sm font-bold rounded-xl hover:bg-brand-gold-light transition-colors disabled:opacity-50"
                >
                  {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                  Send
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Report template (every non-admin role) ───────────────── */}
      {reportOpen && (
        <ReportTemplateModal
          template={reportOpen.template}
          user={currentUser}
          requestTitle={reportOpen.requestTitle}
          sending={reportSending || sending}
          onClose={() => setReportOpen(null)}
          onSubmit={submitReport}
        />
      )}
    </div>
  );
};

/** A submitted report rendered as a structured card. Text comes from React
 *  interpolation (never innerHTML), so field values cannot inject markup. */
const ReportCard: React.FC<{ message: Message }> = ({ message }) => {
  const template = message.report_type ? templateFor(message.report_type) : null;
  const data: Record<string, any> = message.report_data || {};
  if (!template) return <RichBody html={message.body_html} text={message.body} fontStyle={message.font_style} />;

  return (
    <div className="rounded-xl border border-brand-gold/40 bg-brand-navy/40 overflow-hidden min-w-0 max-w-full sm:min-w-[240px]">
      <div className="flex items-center gap-2 px-3 py-2 bg-brand-gold/15 border-b border-brand-gold/30">
        <ClipboardList size={14} className="text-brand-gold shrink-0" />
        <p className="text-[12px] font-bold text-brand-text">{template.title}</p>
      </div>
      <div className="px-3 py-2 space-y-1.5">
        {template.fields.map(f => {
          const v = data[f.key];
          if (f.type === 'rows') {
            const rows = (Array.isArray(v) ? v : []).filter((r: any) =>
              Object.values(r || {}).some(x => String(x ?? '').trim() !== ''));
            if (!rows.length) return null;
            return (
              <div key={f.key}>
                <p className="text-[10px] uppercase tracking-wide text-brand-muted">{f.label}</p>
                <div className="overflow-x-auto mt-0.5">
                  <table className="w-full text-[11px]">
                    <thead className="text-brand-muted">
                      <tr>{(f.columns || []).map(c => <th key={c.key} className="text-left font-semibold pr-2 py-0.5 whitespace-nowrap">{c.label}</th>)}</tr>
                    </thead>
                    <tbody>
                      {rows.map((r: any, i: number) => (
                        <tr key={i} className="border-t border-white/10">
                          {(f.columns || []).map(c => <td key={c.key} className="pr-2 py-0.5 text-brand-text/90">{String(r[c.key] ?? '')}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          }
          if (String(v ?? '').trim() === '') return null;
          return (
            <div key={f.key} className="flex gap-2 text-[11px]">
              <span className="text-brand-muted shrink-0">{f.label}:</span>
              <span className="text-brand-text/90 break-words">{String(v)}</span>
            </div>
          );
        })}
        <p className="text-[10px] text-brand-muted pt-1 border-t border-white/10">
          {message.sender_name} · {roleLabel(message.sender_role)} · {new Date(message.created_at).toLocaleString()}
        </p>
      </div>
    </div>
  );
};

export default Messages;
