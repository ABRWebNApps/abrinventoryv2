import React, { useRef, useState } from 'react';
import { Camera, Check, Loader2, Lock, Mail, Shield, Trash2, User as UserIcon, AlertCircle } from 'lucide-react';
import { User } from '../types';
import { Avatar } from './Avatar';
import { avatarOf, fileToAvatarDataUrl } from '../services/avatars';
import { roleLabel } from '../services/permissions';

interface ProfileProps {
  currentUser: User;
  /** Persists the picture. null removes it. Resolves true when the DB took it. */
  onSaveAvatar: (dataUrl: string | null) => Promise<boolean>;
}

/**
 * Everyone's own profile. Deliberately narrow: the ONLY editable thing is the
 * profile picture. Name, email, password and role are read-only here — the
 * Director owns those (Staff management), so a staff member cannot change the
 * address they sign in with or lock themselves out.
 */
export const Profile: React.FC<ProfileProps> = ({ currentUser, onSaveAvatar }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'error'; text: string } | null>(null);

  const pick = () => fileRef.current?.click();

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';                 // same file can be picked again
    if (!file) return;
    setNotice(null);
    try {
      setDraft(await fileToAvatarDataUrl(file));
    } catch (err: any) {
      setNotice({ kind: 'error', text: err?.message || 'Could not use that image.' });
    }
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setNotice(null);
    try {
      const persisted = await onSaveAvatar(draft);
      setDraft(null);
      setNotice(persisted
        ? { kind: 'ok', text: 'Profile picture updated.' }
        : { kind: 'warn', text: 'Saved on this device only — paste 0010_users_avatar.sql to store it for everyone.' });
    } catch (err: any) {
      setNotice({ kind: 'error', text: err?.message || 'Could not save the picture.' });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm('Remove your profile picture?')) return;
    setBusy(true);
    setNotice(null);
    try {
      const persisted = await onSaveAvatar(null);
      setDraft(null);
      setNotice(persisted
        ? { kind: 'ok', text: 'Profile picture removed.' }
        : { kind: 'warn', text: 'Removed on this device only — the stored copy needs 0010_users_avatar.sql.' });
    } finally {
      setBusy(false);
    }
  };

  const shown = draft || undefined;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-brand-text">My Profile</h1>
        <p className="text-sm text-brand-muted mt-1">Your picture shows up wherever your name does — dashboard, staff list, messages and records.</p>
      </div>

      {notice && (
        <div className={`flex items-start gap-2 text-sm rounded-xl px-4 py-3 border ${
          notice.kind === 'ok' ? 'bg-emerald-900/20 border-emerald-800 text-emerald-300'
            : notice.kind === 'warn' ? 'bg-amber-900/20 border-amber-800 text-amber-300'
            : 'bg-red-900/20 border-red-800 text-red-300'
        }`}>
          {notice.kind === 'ok' ? <Check size={16} className="mt-0.5 shrink-0" /> : <AlertCircle size={16} className="mt-0.5 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      <div className="bg-brand-surface border border-gray-800 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
          <div className="relative shrink-0">
            <Avatar
              user={{ ...currentUser, avatarUrl: shown ?? currentUser.avatarUrl }}
              size={104}
              ring="ring-4 ring-brand-gold/30"
            />
            <button
              type="button"
              onClick={pick}
              title="Change photo"
              className="absolute -bottom-1 -right-1 w-10 h-10 rounded-full bg-brand-gold text-brand-navy flex items-center justify-center shadow-lg hover:opacity-90 active:scale-95 transition"
            >
              <Camera size={18} />
            </button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
          </div>

          <div className="flex-1 w-full text-center sm:text-left">
            <p className="text-lg font-bold text-brand-text">{currentUser.name}</p>
            <p className="text-sm text-brand-muted">{roleLabel(currentUser.role)}</p>

            <div className="flex flex-wrap gap-2 justify-center sm:justify-start mt-4">
              <button
                type="button"
                onClick={pick}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-brand-gold text-brand-navy text-sm font-bold hover:opacity-90 transition"
              >
                <Camera size={16} /> {shown ? 'Choose another' : 'Upload photo'}
              </button>
              {draft && (
                <button
                  type="button"
                  onClick={save}
                  disabled={busy}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-500 transition disabled:opacity-50"
                >
                  {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Save photo
                </button>
              )}
              {!draft && avatarOf(currentUser) && (
                <button
                  type="button"
                  onClick={remove}
                  disabled={busy}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-700 text-sm font-medium text-brand-muted hover:text-red-400 hover:border-red-800 transition disabled:opacity-50"
                >
                  <Trash2 size={16} /> Remove
                </button>
              )}
            </div>
            {draft && <p className="text-xs text-brand-muted mt-2">Preview above — press “Save photo” to apply it.</p>}
          </div>
        </div>
      </div>

      <div className="bg-brand-surface border border-gray-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <h2 className="text-sm font-bold uppercase tracking-wider text-white">Account details</h2>

        <div>
          <label className="block text-xs font-semibold text-brand-muted mb-1 uppercase">Full name</label>
          <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-brand-bg/40 border border-gray-800">
            <UserIcon size={16} className="text-gray-400 shrink-0" />
            <span className="text-sm text-brand-text">{currentUser.name}</span>
            <Lock size={14} className="ml-auto text-gray-500 shrink-0" />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-brand-muted mb-1 uppercase">Login email</label>
          <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-brand-bg/40 border border-gray-800">
            <Mail size={16} className="text-gray-400 shrink-0" />
            <span className="text-sm text-brand-text truncate">{currentUser.email}</span>
            <Lock size={14} className="ml-auto text-gray-500 shrink-0" />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-brand-muted mb-1 uppercase">Password</label>
          <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-brand-bg/40 border border-gray-800">
            <Shield size={16} className="text-gray-400 shrink-0" />
            <span className="text-sm text-brand-muted">••••••••</span>
            <Lock size={14} className="ml-auto text-gray-500 shrink-0" />
          </div>
        </div>

        <p className="text-xs text-brand-muted">
          Email and password can only be changed by the Director in Staff management. Ask them if either needs to change.
        </p>
      </div>
    </div>
  );
};
