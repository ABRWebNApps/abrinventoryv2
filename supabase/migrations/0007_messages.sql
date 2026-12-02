-- 0007_messages.sql
-- Admin <-> user messaging: direct messages and broadcast announcements.
--
-- Paste into the Supabase SQL editor. Idempotent.
--
-- Shape
--   messages.type   'direct'    admin -> one user
--                   'broadcast' admin -> all / a set of roles
--                   'reply'     any participant -> the thread's other side
--   messages.parent_id links a reply to the root message it answers.
--   For a broadcast reply the recipient is ALWAYS the admin who sent the
--   broadcast, so other recipients can never see it.
--   message_reads is one row per (message, user) that has opened it.
--
-- NOTE ON ENFORCEMENT: this app signs in against public.users with a
-- localStorage session and never opens a Supabase auth session, so
-- auth.uid() is always NULL here (see 0000 header). A policy cannot identify
-- the caller, therefore policies stay permissive like the rest of the schema and
-- the read path is funnelled through get_inbox(), which filters in SQL.
-- Anyone holding the publishable key can still read the table directly.

CREATE TABLE IF NOT EXISTS public.messages (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL CHECK (type IN ('direct', 'broadcast', 'reply')),
  sender_id    TEXT NOT NULL,
  sender_name  TEXT NOT NULL DEFAULT '',
  sender_role  TEXT NOT NULL DEFAULT '',
  recipient_id TEXT,              -- NULL for broadcast
  parent_id    TEXT,              -- NULL for a root message / announcement
  title        TEXT,
  body         TEXT NOT NULL,
  target_roles TEXT[],            -- broadcast audience: {'ALL'} or role names
  body_html    TEXT,              -- sanitized rich-text version of body (see RichEditor)
  font_style   TEXT,              -- 'default' | 'serif' | 'mono' | 'hand' | 'round'
  report_requested BOOLEAN NOT NULL DEFAULT false,
  report_type  TEXT,              -- which role template produced this reply
  report_data  JSONB,             -- the filled-in fields
  report_request_id TEXT,         -- the "Request report" message this answers
  created_at   TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Existing installs: the table may predate these columns.
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS body_html          TEXT;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS font_style         TEXT;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS report_requested   BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS report_type        TEXT;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS report_data        JSONB;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS report_request_id  TEXT;

CREATE INDEX IF NOT EXISTS idx_messages_recipient ON public.messages(recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_parent    ON public.messages(parent_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_sender    ON public.messages(sender_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_created   ON public.messages(created_at DESC);

CREATE TABLE IF NOT EXISTS public.message_reads (
  message_id TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  read_at    TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_message_reads_user ON public.message_reads(user_id);

-- Attachments: one row per uploaded file, linked to the message it belongs to.
-- The bytes live in the `message-attachments` Storage bucket; this table is the
-- metadata plus the only thing the app reads. See services/attachments.ts.
CREATE TABLE IF NOT EXISTS public.message_attachments (
  id           TEXT PRIMARY KEY,
  message_id   TEXT NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  file_name    TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  mime_type    TEXT NOT NULL DEFAULT '',
  size_bytes   BIGINT NOT NULL DEFAULT 0,
  uploaded_by  TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
CREATE INDEX IF NOT EXISTS idx_message_attachments_message ON public.message_attachments(message_id);
CREATE INDEX IF NOT EXISTS idx_messages_report_request    ON public.messages(report_request_id);

ALTER TABLE public.message_attachments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS message_attachments_app_all ON public.message_attachments;
CREATE POLICY message_attachments_app_all ON public.message_attachments FOR ALL USING (true) WITH CHECK (true);

-- ─────────────────────────────────────────────────────────────────────
-- Storage bucket + server-side file limits.
-- The anon key can create the bucket/policies, but NOT set the size/mime caps
-- through the API — they are set here so Storage itself rejects a wrong type or
-- an oversized file, not just the browser.
-- Wrapped in existence checks so this file still runs on a bare Postgres.
-- ─────────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN
    RAISE NOTICE 'storage schema not present — skipping bucket setup';
    RETURN;
  END IF;

  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES (
    'message-attachments', 'message-attachments', true, 20971520,
    ARRAY[
      'image/jpeg','image/png','image/gif','image/webp',
      'application/pdf',
      'video/mp4','video/webm','video/quicktime',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/csv','text/plain','text/comma-separated-values',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/zip','application/x-zip-compressed'
    ]
  )
  ON CONFLICT (id) DO UPDATE
    SET public = true,
        file_size_limit = EXCLUDED.file_size_limit,
        allowed_mime_types = EXCLUDED.allowed_mime_types;

  EXECUTE $p$
    DROP POLICY IF EXISTS message_attachments_storage_all ON storage.objects;
    CREATE POLICY message_attachments_storage_all ON storage.objects
      FOR ALL USING (bucket_id = 'message-attachments')
              WITH CHECK (bucket_id = 'message-attachments');
  $p$;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'storage setup skipped: %', SQLERRM;
END $$;

ALTER TABLE public.messages      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS messages_app_all ON public.messages;
CREATE POLICY messages_app_all ON public.messages FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS message_reads_app_all ON public.message_reads;
CREATE POLICY message_reads_app_all ON public.message_reads FOR ALL USING (true) WITH CHECK (true);

-- ─────────────────────────────────────────────────────────────────────
-- get_inbox(p_user_id, p_role) — everything a user is allowed to see:
--   * messages addressed to them (direct messages, replies to their replies)
--   * messages they sent (their own replies, admin's own broadcasts/directs)
--   * broadcasts whose audience is {'ALL'} or contains their role
-- The filter lives in SQL so the app's read path can never widen it.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_inbox(p_user_id TEXT, p_role TEXT)
RETURNS SETOF public.messages
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.*
  FROM public.messages m
  WHERE m.recipient_id = p_user_id
     OR m.sender_id    = p_user_id
     OR (m.type = 'broadcast'
         AND (m.target_roles IS NULL OR m.target_roles && ARRAY['ALL', p_role]))
  ORDER BY m.created_at DESC;
$$;

-- send_message — the only write path. Refuses a NON-admin creating a new
-- direct message or broadcast; replies are open to any participant.
CREATE OR REPLACE FUNCTION public.send_message(
  p_id           TEXT,
  p_type         TEXT,
  p_sender_id    TEXT,
  p_sender_name  TEXT,
  p_sender_role  TEXT,
  p_recipient_id TEXT,
  p_parent_id    TEXT,
  p_title        TEXT,
  p_body         TEXT,
  p_target_roles TEXT[],
  p_body_html    TEXT    DEFAULT NULL,
  p_font_style   TEXT    DEFAULT NULL,
  p_report_requested BOOLEAN DEFAULT false,
  p_report_type  TEXT    DEFAULT NULL,
  p_report_data  JSONB   DEFAULT NULL,
  p_report_request_id TEXT DEFAULT NULL
) RETURNS public.messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  inserted           public.messages;
  v_parent_sender    TEXT;
  v_parent_recipient TEXT;
BEGIN
  IF p_body IS NULL OR btrim(p_body) = '' THEN
    RAISE EXCEPTION 'message body is required';
  END IF;

  IF length(p_body) > 2000 THEN
    RAISE EXCEPTION 'message is too long (2000 characters max)';
  END IF;

  IF p_body_html IS NOT NULL AND length(p_body_html) > 20000 THEN
    RAISE EXCEPTION 'formatted message is too long';
  END IF;

  -- A submitted report is a reply produced by the sender's OWN role template.
  -- Admin cannot file one (there is no admin template), and a user cannot file
  -- another role's report even by editing the request.
  IF p_report_type IS NOT NULL AND btrim(p_report_type) <> '' THEN
    IF upper(coalesce(p_sender_role, '')) = 'ADMIN' THEN
      RAISE EXCEPTION 'an administrator does not submit reports';
    END IF;
    IF upper(p_report_type) <> upper(coalesce(p_sender_role, '')) THEN
      RAISE EXCEPTION 'you can only submit the report template for your own role';
    END IF;
    IF p_type <> 'reply' THEN
      RAISE EXCEPTION 'a report is always a reply';
    END IF;
  END IF;

  IF p_type IN ('direct', 'broadcast') AND upper(coalesce(p_sender_role, '')) <> 'ADMIN' THEN
    RAISE EXCEPTION 'only an administrator can start a conversation';
  END IF;

  IF p_type = 'direct' AND (p_recipient_id IS NULL OR p_recipient_id = '') THEN
    RAISE EXCEPTION 'a direct message needs a recipient';
  END IF;

  -- A reply is only legal inside a thread the sender can actually see, and its
  -- recipient is DERIVED from that thread — never taken from the request. Without
  -- this a non-admin could pass type='reply' with an arbitrary recipient_id and
  -- DM anyone, bypassing the admin-only rule above.
  IF p_type = 'reply' THEN
    IF p_parent_id IS NULL OR p_parent_id = '' THEN
      -- A standalone report is the one allowed parentless reply: a role files
      -- their own template, addressed to an administrator. Anything else still
      -- needs a thread, so this cannot be used to open a conversation.
      IF p_report_type IS NULL OR btrim(p_report_type) = '' THEN
        RAISE EXCEPTION 'a reply needs a parent message';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id = p_recipient_id AND upper(u.role) = 'ADMIN'
      ) THEN
        RAISE EXCEPTION 'a report must be sent to an administrator';
      END IF;
      v_parent_sender := p_recipient_id;  -- keep the insert path uniform
    ELSE
      SELECT m.sender_id, m.recipient_id
        INTO v_parent_sender, v_parent_recipient
      FROM public.messages m
      WHERE m.id = p_parent_id
        AND (
          m.recipient_id = p_sender_id
          OR m.sender_id = p_sender_id
          OR (m.type = 'broadcast'
              AND (m.target_roles IS NULL
                   OR m.target_roles && ARRAY['ALL', upper(coalesce(p_sender_role, ''))]))
        );

      IF v_parent_sender IS NULL THEN
        RAISE EXCEPTION 'you cannot reply to a message you cannot see';
      END IF;

      IF v_parent_sender = p_sender_id THEN
        p_recipient_id := v_parent_recipient;   -- sender's own thread: answer the other side
      ELSE
        p_recipient_id := v_parent_sender;      -- answer whoever wrote the root
      END IF;

      IF p_recipient_id IS NULL OR p_recipient_id = '' THEN
        RAISE EXCEPTION 'a reply needs a recipient';
      END IF;
    END IF;
  END IF;

  INSERT INTO public.messages
    (id, type, sender_id, sender_name, sender_role, recipient_id, parent_id, title, body, target_roles,
     body_html, font_style, report_requested, report_type, report_data, report_request_id)
  VALUES
    (p_id, p_type, p_sender_id, coalesce(p_sender_name, ''), coalesce(p_sender_role, ''),
     p_recipient_id, p_parent_id, p_title, btrim(p_body), p_target_roles,
     NULLIF(p_body_html, ''), NULLIF(p_font_style, ''), coalesce(p_report_requested, false),
     NULLIF(p_report_type, ''), p_report_data, NULLIF(p_report_request_id, ''))
  RETURNING * INTO inserted;

  RETURN inserted;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_inbox(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_message(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT[], TEXT, TEXT, BOOLEAN, TEXT, JSONB, TEXT) TO anon, authenticated;
