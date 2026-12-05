-- =============================================================================
-- Migration 017: Homepage Trending Search Chips Visibility Toggle
-- =============================================================================
-- Adds an admin-controlled boolean flag `show_trending_chips` to
-- public.platform_settings (hidden by default: false) so admins can show or
-- hide the "الطلبات الأكثر نشاطاً اليوم" section on the homepage.
-- =============================================================================

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS show_trending_chips BOOLEAN NOT NULL DEFAULT false;

UPDATE public.platform_settings
SET show_trending_chips = false
WHERE id = 1 AND show_trending_chips IS NULL;
