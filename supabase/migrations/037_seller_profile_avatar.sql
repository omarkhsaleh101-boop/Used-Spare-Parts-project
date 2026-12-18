-- =============================================================================
-- Migration 037: Seller account / store profile avatar photo (avatar_url)
-- =============================================================================
-- Allows sellers to upload and manage a profile/store image displayed in their
-- account settings, public storefront, sellers directory, and landing page.
-- Strictly idempotent; safe to re-run.
-- =============================================================================

ALTER TABLE public.seller_profiles
  ADD COLUMN IF NOT EXISTS avatar_url TEXT;

GRANT SELECT (avatar_url) ON TABLE public.seller_profiles TO anon;

NOTIFY pgrst, 'reload schema';
