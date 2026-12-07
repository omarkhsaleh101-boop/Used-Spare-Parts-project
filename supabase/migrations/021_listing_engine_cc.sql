-- =============================================================================
-- 021_listing_engine_cc.sql
-- Adds nullable Engine Displacement (engine_cc) column to public.listings
-- and listing_engine_cc snapshot column to public.orders.
-- 100% backward-compatible: existing rows remain NULL and match all CC filters.
-- =============================================================================

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS engine_cc TEXT;

CREATE INDEX IF NOT EXISTS idx_listings_make_model_engine_cc
  ON public.listings (make, model, engine_cc)
  WHERE status = 'approved' AND is_available = true;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS listing_engine_cc TEXT;
