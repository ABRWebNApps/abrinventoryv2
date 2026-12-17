import { supabase, isSupabaseConfigured } from './supabase';

// ── Avatars ───────────────────────────────────────────────────────────
// The picture is stored as a small data URL (~256px JPEG, tens of KB) on
// public.users."avatarUrl" (migration 0010). If that migration has not been
// pasted yet, the same value is cached in localStorage under `abr_avatars` so
// the picture still renders on this machine instead of silently vanishing —
// nothing here may break staff saving the way an unknown column would.

const KEY = 'abr_avatars';

const readAll = (): Record<string, string> => {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

/** Every cached avatar, keyed by user id. */
export const localAvatars = readAll;

/** The best picture available for a user: DB value, else the local cache. */
export const avatarOf = (u?: { id?: string; avatarUrl?: string } | null): string | undefined => {
  if (!u) return undefined;
  if (u.avatarUrl && u.avatarUrl.trim()) return u.avatarUrl;
  return u.id ? readAll()[u.id] : undefined;
};

export const rememberAvatar = (userId: string, dataUrl?: string | null): void => {
  try {
    const all = readAll();
    if (dataUrl && dataUrl.trim()) all[userId] = dataUrl.trim();
    else delete all[userId];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* storage full / disabled — the DB copy is still attempted */ }
};

/**
 * Shrink a picked file to a square 256px JPEG data URL. A phone photo is
 * several MB; storing that in a TEXT column (and shipping it in every user
 * list) is not acceptable.
 */
export const fileToAvatarDataUrl = (file: File, max = 256): Promise<string> =>
  new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Pick an image file (JPG, PNG or WebP).'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('That image could not be decoded.'));
      img.onload = () => {
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        const canvas = document.createElement('canvas');
        canvas.width = max;
        canvas.height = max;
        const ctx = canvas.getContext('2d');
        if (!ctx) { reject(new Error('Canvas is unavailable in this browser.')); return; }
        ctx.fillStyle = '#111754';
        ctx.fillRect(0, 0, max, max);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, max, max);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });

/**
 * Persist an avatar. Writes the local cache first (always works), then the DB
 * row. Returns false when the DB write failed so the UI can say the picture is
 * only on this device.
 */
export const saveAvatar = async (userId: string, dataUrl: string | null): Promise<boolean> => {
  rememberAvatar(userId, dataUrl);
  if (!isSupabaseConfigured()) return true;
  try {
    const { error } = await supabase.from('users').update({ avatarUrl: dataUrl }).eq('id', userId);
    if (error) {
      console.warn('avatar kept locally only — run 0010_users_avatar.sql:', error.message);
      return false;
    }
    return true;
  } catch (e) {
    console.warn('avatar kept locally only', e);
    return false;
  }
};
