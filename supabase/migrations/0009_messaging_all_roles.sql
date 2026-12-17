-- 0009 — messaging: every role may send (direct), broadcast stays with Director
--
-- 0007 shipped with `send_message` refusing a non-admin ANY non-reply message
-- (`type IN ('direct','broadcast') AND role <> 'ADMIN'`), so a Sales Rep could
-- only ever answer a thread it already had. Requirement: all six roles send
-- direct messages and replies; only the Director broadcasts.
--
-- This re-creates the SAME function with that single guard narrowed to
-- 'broadcast'. Everything else — the report rules, the derived reply
-- recipient, the thread-visibility check, the length caps — is byte-identical
-- to 0007, so re-pasting this file is safe and idempotent.
--
-- Roles are labelled, not renamed: 'ADMIN' is the Director account (see
-- services/permissions.ts). Run this AFTER 0007.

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

  -- Every role may open a DIRECT conversation (0009). A broadcast is still the
  -- Director's alone.
  IF p_type = 'broadcast' AND upper(coalesce(p_sender_role, '')) <> 'ADMIN' THEN
    RAISE EXCEPTION 'only the Director can send a broadcast';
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

GRANT EXECUTE ON FUNCTION public.send_message(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT[], TEXT, TEXT, BOOLEAN, TEXT, JSONB, TEXT) TO anon, authenticated;
