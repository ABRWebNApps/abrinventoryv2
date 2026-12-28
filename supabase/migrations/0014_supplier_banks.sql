-- 0014 — a supplier can hold several bank accounts.
-- Additive: the client retries without `banks` if this has not been pasted yet,
-- so supplier saving keeps working either way.

ALTER TABLE public.suppliers
  ADD COLUMN IF NOT EXISTS banks JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Shape of each entry: {"bankName": "...", "accountNumber": "...", "accountName": "..."}
