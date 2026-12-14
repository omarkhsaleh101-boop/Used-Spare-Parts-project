-- Add optional package_size column to public.orders so 1-tap seller quote links
-- persist shipping package size even when prototype checkout is disabled.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS package_size TEXT
    CHECK (package_size IS NULL OR package_size IN ('small', 'medium', 'large'));
