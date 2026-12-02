import { MessageAttachment } from '../types';
import { supabase, isSupabaseConfigured } from './supabase';

// One place to change what messaging accepts. The bucket in
// supabase/migrations/0007_messages.sql enforces the SAME size/mime limits
// server-side — keep the two in step when you edit this.
export const ATTACHMENT_BUCKET = 'message-attachments';
export const MAX_FILES_PER_MESSAGE = 5;
export const MAX_FILE_BYTES = 20 * 1024 * 1024; // 20 MB

export const ALLOWED_MIME_TYPES: string[] = [
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'application/pdf',
  'video/mp4', 'video/webm', 'video/quicktime',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv', 'text/plain', 'text/comma-separated-values',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip', 'application/x-zip-compressed',
];

// input[accept] — extension list, because a few of the above MIME strings are
// not honoured by every OS file picker.
export const ACCEPT_ATTR =
  '.jpg,.jpeg,.png,.gif,.webp,.pdf,.mp4,.webm,.mov,.xls,.xlsx,.csv,.doc,.docx,.txt,.zip,.ppt,.pptx';

const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  pdf: 'application/pdf',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv', txt: 'text/plain',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  zip: 'application/zip',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export const extOf = (name: string) =>
  (name.split('.').pop() || '').toLowerCase();

/** The MIME we will send to Storage. A few browsers report '' or a generic
 *  application/octet-stream for .docx/.xlsx, so fall back to the extension. */
export const mimeOf = (file: File | { name: string; type: string }) => {
  if (file.type && ALLOWED_MIME_TYPES.includes(file.type)) return file.type;
  return EXT_MIME[extOf(file.name)] || file.type || 'application/octet-stream';
};

export const humanSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/** Client-side gate. Storage re-checks both; this only exists to fail fast. */
export const validateFile = (file: File): string => {
  const mime = mimeOf(file);
  if (!ALLOWED_MIME_TYPES.includes(mime)) {
    return `${file.name}: that file type is not allowed.`;
  }
  if (file.size > MAX_FILE_BYTES) {
    return `${file.name}: ${humanSize(file.size)} is over the ${humanSize(MAX_FILE_BYTES)} limit.`;
  }
  if (file.size === 0) return `${file.name}: the file is empty.`;
  return '';
};

/** Strip anything that could escape the storage prefix or the URL. */
const safeName = (name: string) =>
  name.replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, '_').slice(-120);

export const publicUrl = (path: string): string => {
  if (!isSupabaseConfigured()) return '';
  const { data } = supabase.storage.from(ATTACHMENT_BUCKET).getPublicUrl(path);
  return data?.publicUrl || '';
};

export interface UploadResult { attachment: MessageAttachment | null; error: string }

/**
 * Upload one file and, when a message id is known, record its metadata row.
 * Path is `<messageId>/<uuid>-<safe name>` so a file can never overwrite another
 * and the original name survives only as the metadata label.
 */
export const uploadAttachment = async (
  file: File,
  messageId: string,
  uploadedBy: string,
  onProgress?: (pct: number) => void,
): Promise<UploadResult> => {
  const invalid = validateFile(file);
  if (invalid) return { attachment: null, error: invalid };
  if (!isSupabaseConfigured()) return { attachment: null, error: 'Supabase is not configured.' };

  const path = `${messageId}/${crypto.randomUUID()}-${safeName(file.name)}`;
  const mime = mimeOf(file);

  try {
    // supabase-js v2 has no upload progress callback without XHR; report
    // coarse states so the UI still shows movement.
    onProgress?.(15);
    const { error: upErr } = await supabase.storage
      .from(ATTACHMENT_BUCKET)
      .upload(path, file, { contentType: mime, upsert: false, cacheControl: '3600' });
    if (upErr) return { attachment: null, error: `${file.name}: ${upErr.message}` };
    onProgress?.(80);

    const row = {
      id: crypto.randomUUID(),
      message_id: messageId,
      file_name: file.name.slice(0, 200),
      storage_path: path,
      mime_type: mime,
      size_bytes: file.size,
      uploaded_by: uploadedBy,
    };
    const { data, error } = await supabase.from('message_attachments').insert(row).select().single();
    if (error) {
      // Don't leave an orphaned object behind if the metadata row is rejected.
      await supabase.storage.from(ATTACHMENT_BUCKET).remove([path]);
      return { attachment: null, error: `${file.name}: ${error.message}` };
    }
    onProgress?.(100);
    const attachment = data as MessageAttachment;
    attachment.url = publicUrl(path);
    return { attachment, error: '' };
  } catch (e: any) {
    return { attachment: null, error: `${file.name}: ${e?.message || 'upload failed'}` };
  }
};

/** Attachments for a set of messages, grouped by message_id. */
export const getAttachments = async (messageIds: string[]): Promise<Record<string, MessageAttachment[]>> => {
  const out: Record<string, MessageAttachment[]> = {};
  if (!isSupabaseConfigured() || messageIds.length === 0) return out;
  const { data, error } = await supabase
    .from('message_attachments')
    .select('*')
    .in('message_id', messageIds);
  if (error || !data) return out;
  for (const row of data as MessageAttachment[]) {
    row.url = publicUrl(row.storage_path);
    (out[row.message_id] ||= []).push(row);
  }
  return out;
};

export type FileKind = 'image' | 'video' | 'pdf' | 'sheet' | 'doc' | 'archive' | 'file';

export const kindOf = (mime: string, name = ''): FileKind => {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime === 'application/pdf') return 'pdf';
  if (/spreadsheet|csv|ms-excel/.test(mime)) return 'sheet';
  if (/word|document/.test(mime) && !/pdf/.test(mime)) return 'doc';
  if (/zip/.test(mime) || /\.zip$/i.test(name)) return 'archive';
  return 'file';
};
