import React, { useMemo, useState } from 'react';
import { X, Send, Plus, Trash2, Loader2, ClipboardList } from 'lucide-react';
import { User } from '../types';
import { ReportTemplate, initialValues, validateReport } from '../services/reportTemplates';
import { AttachmentChips, AttachButton, useAttachmentQueue } from './Attachments';

interface Props {
  template: ReportTemplate;
  user: User;
  requestTitle?: string | null;
  sending?: boolean;
  onClose: () => void;
  onSubmit: (data: Record<string, any>, files: File[]) => Promise<void>;
}

// Renders any template from services/reportTemplates.ts. Adding a field or a
// whole new template needs no change here.
export const ReportTemplateModal: React.FC<Props> = ({ template, user, requestTitle, sending, onClose, onSubmit }) => {
  const [values, setValues] = useState<Record<string, any>>(() => initialValues(template, user));
  const [errors, setErrors] = useState<string[]>([]);
  const queue = useAttachmentQueue();

  const set = (key: string, v: any) => setValues(prev => ({ ...prev, [key]: v }));

  const setRow = (fieldKey: string, index: number, colKey: string, v: string) => {
    setValues(prev => {
      const rows = Array.isArray(prev[fieldKey]) ? [...prev[fieldKey]] : [];
      rows[index] = { ...(rows[index] || {}), [colKey]: v };
      return { ...prev, [fieldKey]: rows };
    });
  };

  const inputCls =
    'w-full bg-black/20 border border-gray-700 rounded-lg px-2.5 py-2 text-sm text-brand-text placeholder:text-brand-muted focus:outline-none focus:border-brand-gold';

  const numeric = useMemo(() => (values.total_sales === '' ? '' : values.total_sales), [values.total_sales]);

  const submit = async () => {
    const problems = validateReport(template, { ...values, total_sales: numeric });
    if (problems.length) { setErrors(problems); return; }
    setErrors([]);
    await onSubmit(values, queue.files);
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-stretch sm:items-center justify-center p-0 sm:p-4"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-2xl h-full sm:h-auto bg-brand-surface border-0 sm:border border-gray-700 rounded-none sm:rounded-2xl shadow-2xl flex flex-col max-h-none sm:max-h-[92vh]">
        <div className="flex items-start justify-between px-4 sm:px-5 py-3 sm:py-4 pt-safe border-b border-gray-700 flex-none">
          <div className="min-w-0">
            <h3 className="font-bold text-brand-text flex items-center gap-2">
              <ClipboardList size={17} className="text-brand-gold" /> {template.title}
            </h3>
            <p className="text-xs text-brand-muted mt-0.5">
              {template.intro}
              {requestTitle ? ` · requested: ${requestTitle}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="text-brand-muted hover:text-brand-text shrink-0"><X size={20} /></button>
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar px-5 py-4 space-y-4">
          {template.fields.map(f => {
            if (f.type === 'rows') {
              const rows: Record<string, string>[] = Array.isArray(values[f.key]) && values[f.key].length ? values[f.key] : [{}];
              return (
                <div key={f.key}>
                  <p className="text-xs font-semibold text-brand-muted uppercase tracking-wide mb-1">
                    {f.label}{f.required && <span className="text-brand-gold"> *</span>}
                  </p>
                  <div className="border border-gray-700 rounded-lg overflow-hidden">
                    {/* phones: one stacked card per row */}
                    <div className="sm:hidden divide-y divide-gray-700">
                      {rows.map((row, i) => (
                        <div key={i} className="p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] uppercase tracking-wide text-brand-muted">Row {i + 1}</span>
                            <button
                              type="button"
                              onClick={() => set(f.key, rows.filter((_, idx) => idx !== i))}
                              className="flex items-center gap-1 text-[11px] text-brand-muted hover:text-red-300 px-1 py-0.5"
                              disabled={rows.length === 1}
                            >
                              <Trash2 size={12} /> Remove
                            </button>
                          </div>
                          {(f.columns || []).map(c => (
                            <label key={c.key} className="block">
                              <span className="text-[10px] text-brand-muted">{c.label}</span>
                              <input
                                type={c.type === 'number' ? 'number' : 'text'}
                                inputMode={c.type === 'number' ? 'decimal' : undefined}
                                value={row[c.key] ?? ''}
                                onChange={e => setRow(f.key, i, c.key, e.target.value)}
                                className="mt-0.5 w-full bg-black/30 border border-gray-700 rounded-lg px-2.5 py-2 text-brand-text focus:outline-none focus:border-brand-gold"
                              />
                            </label>
                          ))}
                        </div>
                      ))}
                    </div>
                    <div className="hidden sm:block overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-black/30 text-brand-muted">
                          <tr>
                            {(f.columns || []).map(c => (
                              <th key={c.key} className="text-left font-semibold px-2 py-1.5 whitespace-nowrap">{c.label}</th>
                            ))}
                            <th className="w-8" />
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row, i) => (
                            <tr key={i} className="border-t border-gray-700">
                              {(f.columns || []).map(c => (
                                <td key={c.key} className="px-1.5 py-1">
                                  <input
                                    type={c.type === 'number' ? 'number' : 'text'}
                                    value={row[c.key] ?? ''}
                                    onChange={e => setRow(f.key, i, c.key, e.target.value)}
                                    className="w-full min-w-[70px] bg-transparent text-brand-text text-xs px-1.5 py-1 rounded focus:outline-none focus:ring-1 focus:ring-brand-gold"
                                  />
                                </td>
                              ))}
                              <td className="px-1">
                                <button
                                  type="button"
                                  onClick={() => set(f.key, rows.filter((_, idx) => idx !== i))}
                                  className="text-brand-muted hover:text-red-300 p-1"
                                  title="Remove row"
                                  disabled={rows.length === 1}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <button
                      type="button"
                      onClick={() => set(f.key, [...rows, {}])}
                      className="w-full flex items-center justify-center gap-1 text-[11px] text-brand-muted hover:text-brand-text py-1.5 border-t border-gray-700 hover:bg-white/5"
                    >
                      <Plus size={12} /> Add row
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <label key={f.key} className="block">
                <span className="text-xs font-semibold text-brand-muted uppercase tracking-wide">
                  {f.label}{f.required && <span className="text-brand-gold"> *</span>}
                </span>
                {f.type === 'textarea' ? (
                  <textarea
                    value={values[f.key] ?? ''}
                    onChange={e => set(f.key, e.target.value)}
                    rows={2}
                    placeholder={f.placeholder}
                    className={`mt-1 resize-y ${inputCls}`}
                  />
                ) : (
                  <input
                    type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                    value={values[f.key] ?? ''}
                    onChange={e => set(f.key, e.target.value)}
                    readOnly={f.readOnly}
                    placeholder={f.placeholder}
                    className={`mt-1 ${inputCls} ${f.readOnly ? 'opacity-70' : ''}`}
                  />
                )}
              </label>
            );
          })}

          {errors.length > 0 && (
            <div className="bg-red-900/20 border border-red-800 rounded-lg px-3 py-2 space-y-1">
              {errors.map((e, i) => <p key={i} className="text-[11px] text-red-300">{e}</p>)}
            </div>
          )}

          <div>
            <p className="text-xs font-semibold text-brand-muted uppercase tracking-wide mb-1">Attachments</p>
            <div className="flex items-start gap-2">
              <AttachButton onPick={queue.add} disabled={sending} />
              <div className="flex-1 space-y-1.5 min-w-0">
                <AttachmentChips files={queue.files} onRemove={queue.removeAt} errors={queue.errors} uploading={sending} />
                {queue.files.length === 0 && (
                  <p className="text-[11px] text-brand-muted py-1.5">Attach photos, spreadsheets or documents (optional).</p>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="px-4 sm:px-5 py-3 sm:py-4 pb-safe border-t border-gray-700 flex items-center justify-end gap-2 flex-none bg-brand-surface">
          <button onClick={onClose} className="px-4 py-2.5 text-sm font-semibold text-brand-muted hover:text-brand-text">Cancel</button>
          <button
            onClick={submit}
            disabled={sending}
            className="flex items-center gap-2 px-4 py-2.5 bg-brand-gold text-brand-navy text-sm font-bold rounded-xl hover:bg-brand-gold-light transition-colors disabled:opacity-50"
          >
            {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            Submit report
          </button>
        </div>
      </div>
    </div>
  );
};

export default ReportTemplateModal;
