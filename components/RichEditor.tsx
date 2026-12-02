import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import {
  Bold, Italic, Underline, List, ListOrdered, Smile, Type, X,
} from 'lucide-react';

// Lightweight rich text for messaging: no editor dependency, no HTML is ever
// trusted. Compose uses contentEditable + execCommand; everything rendered back
// goes through sanitizeRich(), which rebuilds the tree from a whitelist and
// drops every attribute and every other tag.

export const FONT_STYLES: { key: string; label: string; css: string }[] = [
  { key: 'default', label: 'Default', css: '' },
  { key: 'serif', label: 'Serif', css: 'Georgia, "Times New Roman", serif' },
  { key: 'mono', label: 'Monospace', css: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
  { key: 'round', label: 'Rounded', css: '"Trebuchet MS", "Segoe UI", sans-serif' },
  { key: 'hand', label: 'Handwriting', css: '"Segoe Script", "Comic Sans MS", cursive' },
];

export const fontCss = (style?: string | null) =>
  FONT_STYLES.find(f => f.key === style)?.css || '';

const ALLOWED_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'BR', 'P', 'DIV']);
const RENAME: Record<string, string> = { STRONG: 'B', EM: 'I' };
const SELF_CLOSING = new Set(['BR']);
const BLOCK = new Set(['P', 'DIV', 'UL', 'OL', 'LI']);

/** Whitelist rebuild. No attribute survives, so nothing can execute or load. */
export const sanitizeRich = (html?: string | null): string => {
  if (!html) return '';
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  } catch {
    return '';
  }
  const root = doc.body.firstChild as HTMLElement | null;
  if (!root) return '';

  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.nodeValue || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    const name = el.tagName.toUpperCase();
    const inner = Array.from(el.childNodes).map(walk).join('');
    if (!ALLOWED_TAGS.has(name)) return inner;
    const tag = RENAME[name] || name;
    if (SELF_CLOSING.has(tag)) return `<${tag}>`;
    return `<${tag}>${inner}</${tag}>`;
  };

  return Array.from(root.childNodes).map(walk).join('').trim();
};

export const htmlToText = (html: string): string => {
  if (!html) return '';
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
    doc.querySelectorAll('li').forEach(li => li.append('\n'));
    return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  } catch {
    return html.replace(/<[^>]*>/g, '').trim();
  }
};

const EMOJI: { group: string; items: string[] }[] = [
  { group: 'Common', items: ['😀', '😂', '😊', '😍', '😎', '🤔', '😅', '🙏', '👍', '👎', '👏', '🙌', '💪', '🔥', '✅', '❌', '⚠️', '❗', '❓', '💡'] },
  { group: 'Work', items: ['📦', '🛒', '💰', '💵', '🧾', '📊', '📈', '📉', '📝', '📌', '📎', '🗂️', '📅', '⏰', '🚚', '🏪', '🔧', '🔍', '📱', '💻'] },
  { group: 'Faces', items: ['😐', '🙂', '😉', '😢', '😭', '😡', '🤯', '🥳', '😴', '🤝', '👋', '🙇', '🫡', '😬', '🤞', '✌️'] },
];

export interface RichEditorHandle {
  getHtml: () => string;
  getText: () => string;
  clear: () => void;
  focus: () => void;
  isEmpty: () => boolean;
}

interface Props {
  placeholder?: string;
  minHeight?: number;
  disabled?: boolean;
  fontStyle: string;
  onFontStyleChange: (key: string) => void;
  onEnter?: () => void;
  /** Files dropped or pasted onto the editor. */
  onFiles?: (files: File[]) => void;
}

export const RichEditor = forwardRef<RichEditorHandle, Props>((props, ref) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [empty, setEmpty] = useState(true);

  const exec = (cmd: string, value?: string) => {
    editorRef.current?.focus();
    try { document.execCommand(cmd, false, value); } catch { /* older browser */ }
    syncEmpty();
  };

  const syncEmpty = () => {
    const el = editorRef.current;
    setEmpty(!el || (el.textContent || '').trim() === '' && !el.querySelector('li'));
  };

  const insertText = (text: string) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (sel && sel.rangeCount && el.contains(sel.anchorNode)) {
      document.execCommand('insertText', false, text);
    } else {
      el.appendChild(document.createTextNode(text));
    }
    syncEmpty();
  };

  useImperativeHandle(ref, () => ({
    getHtml: () => sanitizeRich(editorRef.current?.innerHTML || ''),
    getText: () => (editorRef.current?.innerText || '').replace(/\u00a0/g, ' ').trim(),
    clear: () => { if (editorRef.current) editorRef.current.innerHTML = ''; setEmpty(true); },
    focus: () => editorRef.current?.focus(),
    isEmpty: () => !editorRef.current || ((editorRef.current.innerText || '').trim() === ''),
  }));

  const takeFiles = (list: FileList | null | undefined) => {
    if (!list || !list.length || !props.onFiles) return false;
    props.onFiles(Array.from(list));
    return true;
  };

  return (
    <div className="rounded-xl border border-gray-700 bg-black/20 focus-within:border-brand-gold transition-colors">
      {/* Toolbar — horizontally scrollable so it never breaks a phone layout */}
      <div className="flex items-center gap-0.5 px-1.5 py-1 border-b border-gray-700 overflow-x-auto no-scrollbar">
        <TBtn label="Bold (Ctrl+B)" onMouseDown={() => exec('bold')}><Bold size={15} /></TBtn>
        <TBtn label="Italic (Ctrl+I)" onMouseDown={() => exec('italic')}><Italic size={15} /></TBtn>
        <TBtn label="Underline (Ctrl+U)" onMouseDown={() => exec('underline')}><Underline size={15} /></TBtn>
        <span className="w-px h-5 bg-gray-700 mx-1 shrink-0" />
        <TBtn label="Bulleted list" onMouseDown={() => exec('insertUnorderedList')}><List size={15} /></TBtn>
        <TBtn label="Numbered list" onMouseDown={() => exec('insertOrderedList')}><ListOrdered size={15} /></TBtn>
        <span className="w-px h-5 bg-gray-700 mx-1 shrink-0" />
        <div className="flex items-center gap-1 shrink-0">
          <Type size={14} className="text-brand-muted" />
          <select
            value={props.fontStyle}
            onChange={e => props.onFontStyleChange(e.target.value)}
            className="bg-transparent text-[11px] text-brand-text border border-gray-700 rounded-md px-1 py-0.5 focus:outline-none focus:border-brand-gold"
            title="Font style"
          >
            {FONT_STYLES.map(f => <option key={f.key} value={f.key} className="text-black">{f.label}</option>)}
          </select>
        </div>
        <div className="relative shrink-0 ml-auto">
          <TBtn label="Emoji" onMouseDown={() => setEmojiOpen(o => !o)}><Smile size={15} /></TBtn>
          {emojiOpen && (
            <>
              {/* bottom sheet on phones, small popover on desktop */}
              <div className="sm:hidden fixed inset-0 z-40 bg-black/50" onClick={() => setEmojiOpen(false)} />
              <div className="fixed inset-x-0 bottom-0 z-50 w-full max-h-[60vh] overflow-y-auto bg-brand-surface border-t border-gray-700 rounded-t-2xl shadow-2xl p-3 pb-safe sm:absolute sm:inset-x-auto sm:right-0 sm:bottom-9 sm:w-64 sm:max-h-64 sm:rounded-xl sm:border sm:pb-2">
                <div className="flex items-center justify-between px-1 pb-1">
                  <span className="text-[11px] font-semibold text-brand-muted uppercase tracking-wide">Emoji</span>
                  <button onClick={() => setEmojiOpen(false)} className="text-brand-muted hover:text-brand-text p-1"><X size={16} /></button>
                </div>
                {EMOJI.map(g => (
                  <div key={g.group} className="mb-2">
                    <p className="text-[10px] uppercase tracking-wide text-brand-muted px-1 mb-1">{g.group}</p>
                    <div className="grid grid-cols-8 sm:grid-cols-8 gap-0.5">
                      {g.items.map(e => (
                        <button
                          key={e}
                          type="button"
                          onClick={() => { insertText(e); setEmojiOpen(false); }}
                          className="text-xl sm:text-lg leading-none p-1.5 rounded hover:bg-white/10 active:bg-white/20"
                        >
                          {e}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div
        ref={editorRef}
        contentEditable={!props.disabled}
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        data-placeholder={props.placeholder || 'Write a message…'}
        onInput={syncEmpty}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); props.onEnter?.(); }
          const mod = e.ctrlKey || e.metaKey;
          if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); exec('bold'); }
          if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); exec('italic'); }
          if (mod && e.key.toLowerCase() === 'u') { e.preventDefault(); exec('underline'); }
        }}
        onPaste={e => {
          if (takeFiles(e.clipboardData?.files)) { e.preventDefault(); return; }
          // Paste as plain text so foreign styling never lands in the message.
          const text = e.clipboardData?.getData('text/plain');
          if (text) { e.preventDefault(); document.execCommand('insertText', false, text); }
        }}
        onDrop={e => {
          if (takeFiles(e.dataTransfer?.files)) e.preventDefault();
        }}
        className={`msg-rich px-3 py-2 text-sm text-brand-text outline-none overflow-y-auto ${
          empty ? 'is-empty' : ''
        }`}
        style={{ minHeight: props.minHeight || 64, maxHeight: 220, fontFamily: fontCss(props.fontStyle) || undefined }}
      />
    </div>
  );
});

RichEditor.displayName = 'RichEditor';

const TBtn: React.FC<{ label: string; onMouseDown: () => void; children: React.ReactNode }> = ({ label, onMouseDown, children }) => (
  <button
    type="button"
    title={label}
    aria-label={label}
    onMouseDown={e => { e.preventDefault(); onMouseDown(); }}
    className="p-1.5 rounded-md text-brand-muted hover:text-brand-text hover:bg-white/10 transition-colors"
  >
    {children}
  </button>
);

/** Renders stored rich text. Sanitizes on every render — the DB value is never trusted. */
export const RichBody: React.FC<{ html?: string | null; text: string; fontStyle?: string | null }> = ({ html, text, fontStyle }) => {
  const safe = sanitizeRich(html);
  const hasMarkup = !!safe && /<(b|i|u|ul|ol|li|p|div|br)/i.test(safe);
  return (
    <div
      className="text-sm text-brand-text/90 break-words msg-rich"
      style={{ fontFamily: fontCss(fontStyle) || undefined }}
    >
      {hasMarkup
        ? <div dangerouslySetInnerHTML={{ __html: safe }} />
        : <p className="whitespace-pre-wrap">{text}</p>}
    </div>
  );
};
