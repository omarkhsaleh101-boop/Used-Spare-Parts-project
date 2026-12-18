-- =============================================================================
-- Migration 039: Cart item engine CC (buyer's car displacement choice)
-- =============================================================================
-- CC-sensitive parts (gearbox, engine, ...) need the buyer's engine CC
-- before an order can be placed. The cart now asks for it inline per
-- item; this column persists that choice with the account-synced cart.
-- Strictly idempotent; safe to re-run. The client degrades gracefully
-- (choice kept in localStorage only) until this is applied.
-- =============================================================================

ALTER TABLE public.cart_items
  ADD COLUMN IF NOT EXISTS engine_cc TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.cart_items'::regclass
      AND conname = 'cart_items_engine_cc_check'
  ) THEN
    ALTER TABLE public.cart_items
      ADD CONSTRAINT cart_items_engine_cc_check
      CHECK (engine_cc IS NULL OR engine_cc ~ '^(800|1000T?|1200T?|1300T?|1400T?|1500T?|1600T?|1800T?|2000T?|2200|2400|2500|2700|2800|3000\+|hybrid|ev)$');
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
