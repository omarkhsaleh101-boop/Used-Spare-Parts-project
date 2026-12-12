-- =============================================================================
-- 030_seller_cancel_visual_request.sql
-- Allows sellers to cancel a pending photo or reshoot request without
-- cancelling the underlying order (`visual_status = 'cancelled_by_seller'`).
-- =============================================================================

DO $$
DECLARE
  constraint_rec RECORD;
BEGIN
  FOR constraint_rec IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'orders'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%visual_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS %I', constraint_rec.conname);
  END LOOP;
END $$;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_visual_status_check
    CHECK (visual_status IN (
      'awaiting_capture',
      'pending_buyer_approval',
      'buyer_approved',
      'reshoot_requested',
      'cancelled_by_seller'
    ));
