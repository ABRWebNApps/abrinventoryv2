-- 0015 — Website Admin data: site error messages and support tickets.
-- Additive and optional: the admin page degrades to empty lists if this has not
-- been pasted (the client tolerates a missing relation).

CREATE TABLE IF NOT EXISTS public.site_error_messages (
  id          TEXT PRIMARY KEY,
  code        TEXT NOT NULL,
  message     TEXT NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT,
  subject     TEXT NOT NULL,
  message     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open',      -- open | replied | closed
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.support_ticket_messages (
  id          TEXT PRIMARY KEY,
  ticket_id   TEXT NOT NULL,
  author      TEXT NOT NULL DEFAULT 'director',
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket ON public.support_ticket_messages(ticket_id);
