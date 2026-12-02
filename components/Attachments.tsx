import React, { useRef, useState } from 'react';
import { Paperclip, X, Download, FileText, FileSpreadsheet, FileArchive, Film, Image as ImageIcon, AlertCircle } from 'lucide-react';
import { MessageAttachment } from '../types';
import {
  ACCEPT_ATTR, MAX_FILES_PER_MESSAGE, humanSize, kindOf, validateFile,
} from '../services/attachments';

// Pending files for the composer / reply box / report form, with the same
// validation Storage enforces server-side.
export const useAttachmentQueue = () => {
  const [files, setFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<string[]>([]);

  const add = (list: FileList | File[] | null | undefined) => {
    if (!list) return;
    const incoming = Array.from(list as File[]);
    const problems: string[] = [];
    setFiles(prev => {
      const next = [...prev];
      for (const f of incoming) {
        if (next.length >= MAX_FILES_PER_MESSAGE) {
          problems.push(`Up to ${MAX_FILES_PER_MESSAGE} files per message.`);
          break;
        }
        if (next.some(n => n.name === f.name && n.size === f.size)) continue;
        const bad = validateFile(f);
        if (bad) { problems.push(bad); continue; }
        next.push(f);
      }
      return next;
    });
    setErrors(problems);
  };

  const removeAt = (i: number) => setFiles(prev => prev.filter((_, idx) => idx !== i));
  const clear = () => { setFiles([]); setErrors([]); };
  return { files, errors, add, removeAt, clear, setErrors };
};

export const AttachmentChips: React.FC<{
  files: File[];
  onRemove: (index: number) => void;
  errors?: string[];
  uploading?: boolean;
}> = ({ files, onRemove, errors, uploading }) => (
  <>
    {errors && errors.length > 0 && (
      <div className="space-y-1">
        {errors.map((e, i) => (
          <p key={i} className="text-[11px] text-red-300 flex items-start gap-1">
            <AlertCircle size={11} className="mt-0.5 shrink-0" /> {e}
          </p>
        ))}
      </div>
    )}
    {files.length > 0 && (
      <div className="flex flex-wrap gap-1.5">
        {files.map((f, i) => (
          <span key={`${f.name}-${i}`} className="flex items-center gap-1.5 max-w-full bg-black/30 border border-gray-700 rounded-lg pl-2 pr-1 py-1">
            <FileGlyph mime={f.type} name={f.name} />
            <span className="text-[11px] text-brand-text truncate max-w-[160px]">{f.name}</span>
            <span className="text-[10px] text-brand-muted">{humanSize(f.size)}</span>
            <button
              type="button"
              onClick={() => onRemove(i)}
              disabled={uploading}
              className="text-brand-muted hover:text-red-300 p-0.5 disabled:opacity-40"
              title="Remove"
            >
              <X size={12} />
            </button>
          </span>
        ))}
      </div>
    )}
  </>
);

export const AttachButton: React.FC<{ onPick: (files: FileList | null) => void; disabled?: boolean }> = ({ onPick, disabled }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT_ATTR}
        className="hidden"
        onChange={e => { onPick(e.target.files); e.target.value = ''; }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        title="Attach files"
        className="p-2 rounded-lg text-brand-muted hover:text-brand-text hover:bg-white/10 transition-colors disabled:opacity-40"
      >
        <Paperclip size={17} />
      </button>
    </>
  );
};

const FileGlyph: React.FC<{ mime: string; name?: string }> = ({ mime, name }) => {
  switch (kindOf(mime, name)) {
    case 'image': return <ImageIcon size={13} className="text-brand-gold shrink-0" />;
    case 'video': return <Film size={13} className="text-brand-gold shrink-0" />;
    case 'sheet': return <FileSpreadsheet size={13} className="text-emerald-300 shrink-0" />;
    case 'archive': return <FileArchive size={13} className="text-amber-300 shrink-0" />;
    default: return <FileText size={13} className="text-sky-300 shrink-0" />;
  }
};

/** Attachments rendered inside a thread message. */
export const AttachmentList: React.FC<{ items?: MessageAttachment[] }> = ({ items }) => {
  const [lightbox, setLightbox] = useState<string | null>(null);
  if (!items || items.length === 0) return null;

  return (
    <div className="mt-2 space-y-2">
      {items.map(a => {
        const kind = kindOf(a.mime_type, a.file_name);
        const url = a.url || '';
        if (kind === 'image') {
          return (
            <button key={a.id} type="button" onClick={() => setLightbox(url)} className="block">
              <img
                src={url}
                alt={a.file_name}
                className="max-h-56 max-w-full rounded-lg border border-gray-700 object-cover"
                loading="lazy"
              />
              <span className="block text-[10px] text-brand-muted mt-0.5 truncate max-w-[220px]">{a.file_name}</span>
            </button>
          );
        }
        if (kind === 'video') {
          return (
            <div key={a.id} className="max-w-full">
              <video src={url} controls preload="metadata" className="max-h-64 max-w-full rounded-lg border border-gray-700" />
              <span className="block text-[10px] text-brand-muted mt-0.5 truncate max-w-[220px]">{a.file_name}</span>
            </div>
          );
        }
        return (
          <div key={a.id} className="flex items-center gap-2 bg-black/25 border border-gray-700 rounded-lg px-2.5 py-2 max-w-full">
            <FileGlyph mime={a.mime_type} name={a.file_name} />
            <div className="min-w-0 flex-1">
              <p className="text-[12px] text-brand-text truncate">{a.file_name}</p>
              <p className="text-[10px] text-brand-muted">{humanSize(a.size_bytes)}</p>
            </div>
            <a
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              download={a.file_name}
              className="flex items-center gap-1 px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-[11px] text-brand-text"
            >
              <Download size={12} /> {kind === 'pdf' ? 'Open' : 'Save'}
            </a>
          </div>
        );
      })}

      {lightbox && (
        <div
          className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setLightbox(null)}
        >
          <img src={lightbox} alt="" className="max-h-full max-w-full rounded-lg" onClick={e => e.stopPropagation()} />
          <button className="absolute top-4 right-4 text-white/80 hover:text-white p-2" onClick={() => setLightbox(null)}>
            <X size={22} />
          </button>
        </div>
      )}
    </div>
  );
};
