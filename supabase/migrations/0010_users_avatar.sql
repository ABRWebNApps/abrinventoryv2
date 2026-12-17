-- 0010 — profile pictures on public.users
--
-- Everyone gets their own picture; ONLY the picture is self-service (My Profile
-- page). Name, email, password and role stay with the Director (Staff screen).
--
-- Stored as a small square data URL (~256px JPEG, tens of KB) rather than a
-- Storage object: this stack has no auth session, so a public bucket could not
-- be protected per user anyway, and a data URL needs no bucket, no CORS, and no
-- separate fetch to render an avatar in a list.
--
-- The app tolerates this column being absent: services/storage.ts strips
-- avatarUrl out of the users upsert and services/avatars.ts writes it
-- separately, so staff saving keeps working before this is pasted. Until it IS
-- pasted, pictures live in that browser's localStorage only.

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS "avatarUrl" TEXT;

COMMENT ON COLUMN public.users."avatarUrl" IS
  'Square 256px JPEG data URL used as the profile picture across the app.';
