-- Add dynamic position / side attribute to spare parts listings
-- Null when the sub-part has position_type = 'none'.
-- Valid preset IDs:
--   4_corners:  front_right, front_left, rear_right, rear_left, front_set, rear_set, full_set
--   front_rear: front, rear, full_set
--   left_right: right, left, pair

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS position text;

CREATE INDEX IF NOT EXISTS idx_listings_category_sub_position
  ON public.listings (category, subcategory, position)
  WHERE status = 'approved' AND is_available = true;
