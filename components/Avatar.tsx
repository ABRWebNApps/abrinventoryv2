import React from 'react';
import { avatarOf } from '../services/avatars';

interface AvatarProps {
  user?: { id?: string; name?: string; avatarUrl?: string } | null;
  size?: number;
  className?: string;
  /** Optional ring colour class, e.g. 'ring-2 ring-brand-gold/40'. */
  ring?: string;
  title?: string;
}

// Deterministic tint per person, so an initial-only avatar is still
// distinguishable at a glance in a list of staff.
const TINTS = [
  'bg-indigo-600', 'bg-emerald-600', 'bg-amber-600',
  'bg-rose-600', 'bg-sky-600', 'bg-violet-600', 'bg-teal-600',
];

const tintFor = (seed: string): string => {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) % 997;
  return TINTS[h % TINTS.length];
};

const initialsOf = (name?: string): string => {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

/**
 * One avatar for the whole app: the uploaded picture when there is one,
 * otherwise initials on a stable colour. Reads the local avatar cache as a
 * fallback so a picture still shows before 0010 has been pasted.
 */
export const Avatar: React.FC<AvatarProps> = ({ user, size = 40, className = '', ring = '', title }) => {
  const src = avatarOf(user);
  const label = title || user?.name || '';
  const style: React.CSSProperties = { width: size, height: size, minWidth: size };

  if (src) {
    return (
      <img
        src={src}
        alt={label}
        title={label}
        style={style}
        className={`rounded-full object-cover bg-brand-navy ${ring} ${className}`}
      />
    );
  }

  return (
    <div
      title={label}
      style={{ ...style, fontSize: Math.max(10, Math.round(size * 0.36)) }}
      className={`rounded-full flex items-center justify-center font-bold text-white ${tintFor(user?.id || user?.name || '?')} ${ring} ${className}`}
    >
      {initialsOf(user?.name)}
    </div>
  );
};
