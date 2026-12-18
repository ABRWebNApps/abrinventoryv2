// ── Session security helpers ─────────────────────────────────────────
// Auth storage is session-scoped (sessionStorage, NOT localStorage): closing
// the browser or shutting down the PC drops the session, and reopening lands
// on the login page. The idle timeout is one constant so it is easy to change;
// the database enforces the same 10-minute expiry via app_sessions (0011).

export const IDLE_TIMEOUT_MS = 10 * 60 * 1000;

const USER_KEY = 'currentUser';
const SESSION_ID_KEY = 'abr_session_id';
const AUTH_EVENT_KEY = 'abr_auth_event';

// Unique per tab so a tab never reacts to its own logout broadcast.
export const TAB_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const readSessionUser = <T = any>(): T | null => {
  try {
    const raw = sessionStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

export const writeSessionUser = (user: unknown): void => {
  try { sessionStorage.setItem(USER_KEY, JSON.stringify(user)); } catch {}
};

export const clearSessionUser = (): void => {
  try { sessionStorage.removeItem(USER_KEY); } catch {}
  try { sessionStorage.removeItem(SESSION_ID_KEY); } catch {}
};

const legacy = (): Storage | null => {
  try { return localStorage; } catch { return null; }
};

// Old builds persisted the signed-in user in localStorage. Drop it on boot so
// a pre-existing persistent session cannot survive a browser restart.
export const purgeLegacyAuth = (): void => {
  const ls = legacy();
  if (!ls) return;
  try { ls.removeItem(USER_KEY); } catch {}
};

export const getStoredSessionId = (): string => {
  try { return sessionStorage.getItem(SESSION_ID_KEY) || ''; } catch { return ''; }
};

export const setStoredSessionId = (id: string): void => {
  try {
    if (id) sessionStorage.setItem(SESSION_ID_KEY, id);
    else sessionStorage.removeItem(SESSION_ID_KEY);
  } catch {}
};

// Cross-tab logout: localStorage is shared by every tab, so writing an event
// key fires `storage` in all of them (sessionStorage is per-tab and would not).
export const emitAuthEvent = (type: 'logout', reason: 'manual' | 'idle'): void => {
  const ls = legacy();
  if (!ls) return;
  try {
    ls.setItem(AUTH_EVENT_KEY, JSON.stringify({ type, reason, tabId: TAB_ID, at: Date.now() }));
  } catch {}
};

export const subscribeAuthEvents = (handler: (reason: 'manual' | 'idle') => void): (() => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== AUTH_EVENT_KEY || !event.newValue) return;
    try {
      const data = JSON.parse(event.newValue);
      if (data && data.type === 'logout' && data.tabId !== TAB_ID) {
        handler(data.reason === 'idle' ? 'idle' : 'manual');
      }
    } catch {}
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
};
