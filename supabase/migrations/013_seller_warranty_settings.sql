-- Migration 013: Seller Warranty / Part Insurance Settings
-- Stores each seller's default warranty period across all products and optional
-- per-category warranty day overrides (1..365 days).

ALTER TABLE public.seller_profiles
  ADD COLUMN IF NOT EXISTS default_warranty_days INTEGER NOT NULL DEFAULT 14
    CHECK (default_warranty_days BETWEEN 1 AND 365);

ALTER TABLE public.seller_profiles
  ADD COLUMN IF NOT EXISTS category_warranty_days JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.seller_profiles.default_warranty_days IS
  'Seller default trial warranty period in days (1-365) applied to newly created parts unless overridden.';

COMMENT ON COLUMN public.seller_profiles.category_warranty_days IS
  'JSON object mapping canonical Arabic product categories to custom warranty periods in days (1-365).';

-- Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
