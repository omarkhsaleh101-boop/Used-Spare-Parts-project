-- =============================================================================
-- Migration 012: Post-Sale Rating Scores & Super-Admin Moderated Reviews
-- =============================================================================
-- Rules enforced at schema & RLS level:
--   1. public.seller_ratings:
--        - One rating per completed order (`order_id UNIQUE`).
--        - Buyer submits 1..5 star `rating` (automatic: counted immediately in
--          seller's public aggregate score).
--        - Optional `review_text` starts with `review_status = 'pending'` and
--          MUST be approved by a `super_admin` before becoming visible publicly.
--        - Ratings without review text store `review_status = 'none'`.
--   2. public.buyer_ratings:
--        - One rating per completed order (`order_id UNIQUE`).
--        - Seller submits 1..5 star `rating` ONLY — intentionally NO review_text
--          column because sellers cannot leave written reviews on customers.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.seller_ratings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        UUID NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  seller_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  buyer_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_number    TEXT NOT NULL DEFAULT '' CHECK (char_length(order_number) <= 64),
  buyer_name      TEXT NOT NULL DEFAULT '' CHECK (char_length(buyer_name) <= 120),
  seller_name     TEXT NOT NULL DEFAULT '' CHECK (char_length(seller_name) <= 200),
  part_name       TEXT NOT NULL DEFAULT '' CHECK (char_length(part_name) <= 200),
  rating          SMALLINT NOT NULL CHECK (rating >= 1 AND rating <= 5),
  review_text     TEXT NOT NULL DEFAULT '' CHECK (char_length(review_text) <= 1000),
  review_status   TEXT NOT NULL DEFAULT 'none'
                    CHECK (review_status IN ('none', 'pending', 'approved', 'rejected')),
  moderated_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  moderated_at    TIMESTAMPTZ,
  moderation_note TEXT CHECK (moderation_note IS NULL OR char_length(moderation_note) <= 400),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seller_ratings_seller_created
  ON public.seller_ratings (seller_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_seller_ratings_buyer
  ON public.seller_ratings (buyer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_seller_ratings_review_status
  ON public.seller_ratings (review_status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.buyer_ratings (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     UUID NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  buyer_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  seller_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_number TEXT NOT NULL DEFAULT '' CHECK (char_length(order_number) <= 64),
  rating       SMALLINT NOT NULL CHECK (rating >= 1 AND rating <= 5),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_buyer_ratings_buyer_created
  ON public.buyer_ratings (buyer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_buyer_ratings_seller
  ON public.buyer_ratings (seller_id, created_at DESC);

-- Enable Row Level Security
ALTER TABLE public.seller_ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_ratings ENABLE ROW LEVEL SECURITY;

-- Restrict direct client writes; all submissions & moderation go through
-- authenticated backend routes verifying completed orders and Super Admin role.
REVOKE ALL ON TABLE public.seller_ratings FROM anon, authenticated;
REVOKE ALL ON TABLE public.buyer_ratings FROM anon, authenticated;

GRANT SELECT ON TABLE public.seller_ratings TO authenticated;
GRANT SELECT ON TABLE public.buyer_ratings TO authenticated;

-- Buyer can read their own submitted ratings; seller can read ratings on their store
-- (server API strips unapproved review_text for public/seller reads); super_admin reads all.
DROP POLICY IF EXISTS seller_ratings_select_own ON public.seller_ratings;
CREATE POLICY seller_ratings_select_own
  ON public.seller_ratings
  FOR SELECT
  TO authenticated
  USING (
    buyer_id = auth.uid()
    OR (seller_id = auth.uid() AND review_status IN ('none', 'approved'))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS buyer_ratings_select_own ON public.buyer_ratings;
CREATE POLICY buyer_ratings_select_own
  ON public.buyer_ratings
  FOR SELECT
  TO authenticated
  USING (
    buyer_id = auth.uid()
    OR seller_id = auth.uid()
    OR public.is_admin()
  );
