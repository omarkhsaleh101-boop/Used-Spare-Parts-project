-- =============================================================================
-- Migration: Add Engine Displacement (engine_cc) for the Egyptian Market
-- Non-breaking: nullable TEXT column; NULL / empty / 'all' remain 100% compatible
-- with all existing listings and orders.
-- =============================================================================

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS engine_cc TEXT;

CREATE INDEX IF NOT EXISTS idx_listings_make_model_engine_cc
  ON public.listings (make, model, engine_cc)
  WHERE status = 'approved' AND is_available = true;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS listing_engine_cc TEXT;
