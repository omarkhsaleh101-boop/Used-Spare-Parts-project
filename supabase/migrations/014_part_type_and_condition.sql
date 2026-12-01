-- Migration 014: Product Part Type (Used Imported vs New), 3-Level Condition Grade, and Manufacturer Country
-- Default remains 'used' (imported used spare part from car's origin country).
-- When part_type = 'new', manufacturer_country stores the country of manufacture.
-- When part_type = 'used', condition_grade stores one of: 'perfect', 'good', 'fair'.

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS part_type TEXT NOT NULL DEFAULT 'used'
    CHECK (part_type IN ('used', 'new'));

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS condition_grade TEXT
    CHECK (condition_grade IS NULL OR condition_grade IN ('perfect', 'good', 'fair'));

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS manufacturer_country TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_listings_part_type
  ON public.listings (part_type)
  WHERE status = 'approved' AND is_available = TRUE;

COMMENT ON COLUMN public.listings.part_type IS
  'Whether the spare part is an imported used original part (used) or a brand-new aftermarket/OEM part (new).';

COMMENT ON COLUMN public.listings.condition_grade IS
  'Three-level condition grade for imported used parts: perfect, good, or fair. NULL for new parts.';

COMMENT ON COLUMN public.listings.manufacturer_country IS
  'Country of manufacture, required when part_type is new.';

-- Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
