-- 0008_daily_summary.sql — Settings > Daily Summary flag.
-- Strictly additive and nullable: an existing settings row keeps working with the
-- column absent (the app treats NULL/undefined as "on" and never writes the column
-- on a DB where this migration has not been run).
--
-- Paste this into the Supabase SQL editor BEFORE toggling Daily Summary off; until
-- then the flag still saves because saveSettings() retries without the column.

ALTER TABLE public.settings
  ADD COLUMN IF NOT EXISTS "dailySummaryEnabled" BOOLEAN DEFAULT TRUE;
