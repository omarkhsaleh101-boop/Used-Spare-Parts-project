-- =============================================================================
-- Migration 038: Seller ops + workshop/trader mode
-- =============================================================================
--   * Full listing edit: material edits to an approved listing re-enter
--     moderation (status -> pending); price/quantity-only edits stay live.
--     Rejected listings can be edited and resubmitted (rejected -> pending,
--     rejection_reason cleared) instead of being stuck forever.
--   * Listing views analytics (one row per viewer per listing per day).
--   * Low-stock threshold per seller profile.
--   * Workshop/trader accounts (buyer_profiles.account_type) with optional
--     per-listing trade prices in a SEPARATE table so retail/anon clients
--     can never read them through the public listings grant.
--   * Account-synced cart items and favourite sellers.
--   * Orders record price_type (retail/trade) and cart_group_id so a
--     multi-part basket checkout stays traceable per seller group.
-- Strictly idempotent; safe to re-run.
-- NOTE: apply BEFORE deploying the UI that uses these tables; the client
-- degrades gracefully (local cart/favourites, no views) until it exists.
-- =============================================================================

-- 1. Account type + low-stock threshold -------------------------------------
ALTER TABLE public.buyer_profiles
  ADD COLUMN IF NOT EXISTS account_type TEXT NOT NULL DEFAULT 'buyer';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.buyer_profiles'::regclass
      AND conname = 'buyer_profiles_account_type_check'
  ) THEN
    ALTER TABLE public.buyer_profiles
      ADD CONSTRAINT buyer_profiles_account_type_check
      CHECK (account_type IN ('buyer', 'workshop', 'trader'));
  END IF;
END $$;

ALTER TABLE public.seller_profiles
  ADD COLUMN IF NOT EXISTS low_stock_threshold INTEGER NOT NULL DEFAULT 2;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.seller_profiles'::regclass
      AND conname = 'seller_profiles_low_stock_threshold_check'
  ) THEN
    ALTER TABLE public.seller_profiles
      ADD CONSTRAINT seller_profiles_low_stock_threshold_check
      CHECK (low_stock_threshold >= 0 AND low_stock_threshold <= 100000);
  END IF;
END $$;

-- 2. Orders: price type + cart group -----------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS price_type TEXT NOT NULL DEFAULT 'retail',
  ADD COLUMN IF NOT EXISTS cart_group_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.orders'::regclass
      AND conname = 'orders_price_type_check'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_price_type_check
      CHECK (price_type IN ('retail', 'trade'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_orders_cart_group
  ON public.orders (cart_group_id) WHERE cart_group_id IS NOT NULL;

-- 3. Trade prices (private table; never on public listings) ------------------
CREATE TABLE IF NOT EXISTS public.listing_trade_prices (
  listing_id  UUID PRIMARY KEY REFERENCES public.listings(id) ON DELETE CASCADE,
  seller_id   UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  trade_price NUMERIC(12, 2) NOT NULL CHECK (trade_price > 0 AND trade_price <= 100000000),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_listing_trade_prices_seller
  ON public.listing_trade_prices (seller_id);

CREATE OR REPLACE FUNCTION public.is_trade_buyer()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.buyer_profiles bp
    WHERE bp.id = auth.uid()
      AND bp.account_type IN ('workshop', 'trader')
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_trade_buyer() TO authenticated, service_role;

ALTER TABLE public.listing_trade_prices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.listing_trade_prices FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.listing_trade_prices TO authenticated;

DROP POLICY IF EXISTS listing_trade_prices_select ON public.listing_trade_prices;
CREATE POLICY listing_trade_prices_select
  ON public.listing_trade_prices FOR SELECT TO authenticated
  USING (
    seller_id = (SELECT auth.uid())
    OR (public.is_trade_buyer() AND seller_id <> (SELECT auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS listing_trade_prices_write_own ON public.listing_trade_prices;
CREATE POLICY listing_trade_prices_write_own
  ON public.listing_trade_prices FOR ALL TO authenticated
  USING (seller_id = (SELECT auth.uid()) OR public.is_admin())
  WITH CHECK (
    (seller_id = (SELECT auth.uid()) AND public.is_seller_user()
      AND EXISTS (
        SELECT 1 FROM public.listings l
        WHERE l.id = listing_id AND l.seller_id = (SELECT auth.uid())
      ))
    OR public.is_admin()
  );

-- 4. Listing views (analytics) ------------------------------------------------
CREATE TABLE IF NOT EXISTS public.listing_views (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id  UUID NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  seller_id   UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  viewer_key  TEXT NOT NULL CHECK (char_length(viewer_key) BETWEEN 8 AND 128),
  view_date   DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (listing_id, viewer_key, view_date)
);

CREATE INDEX IF NOT EXISTS idx_listing_views_seller_date
  ON public.listing_views (seller_id, view_date DESC);
CREATE INDEX IF NOT EXISTS idx_listing_views_listing_date
  ON public.listing_views (listing_id, view_date DESC);

ALTER TABLE public.listing_views ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.listing_views FROM anon, authenticated;
GRANT INSERT ON TABLE public.listing_views TO anon, authenticated;
GRANT SELECT ON TABLE public.listing_views TO authenticated;

DROP POLICY IF EXISTS listing_views_insert_public ON public.listing_views;
CREATE POLICY listing_views_insert_public
  ON public.listing_views FOR INSERT TO anon, authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = listing_id
        AND l.seller_id = listing_views.seller_id
        AND l.status = 'approved'
    )
  );

DROP POLICY IF EXISTS listing_views_select_seller ON public.listing_views;
CREATE POLICY listing_views_select_seller
  ON public.listing_views FOR SELECT TO authenticated
  USING (seller_id = (SELECT auth.uid()) OR public.is_admin());

-- 5. Favourite sellers ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.favourite_sellers (
  buyer_id   UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  seller_id  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (buyer_id, seller_id),
  CHECK (buyer_id <> seller_id)
);

ALTER TABLE public.favourite_sellers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.favourite_sellers FROM anon;
GRANT SELECT, INSERT, DELETE ON TABLE public.favourite_sellers TO authenticated;

DROP POLICY IF EXISTS favourite_sellers_own ON public.favourite_sellers;
CREATE POLICY favourite_sellers_own
  ON public.favourite_sellers FOR ALL TO authenticated
  USING (buyer_id = (SELECT auth.uid()))
  WITH CHECK (buyer_id = (SELECT auth.uid()));

-- 6. Cart items ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cart_items (
  buyer_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  listing_id     UUID NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  quantity       INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0 AND quantity <= 10000),
  price_snapshot NUMERIC(12, 2) CHECK (price_snapshot IS NULL OR price_snapshot > 0),
  price_type     TEXT NOT NULL DEFAULT 'retail' CHECK (price_type IN ('retail', 'trade')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (buyer_id, listing_id)
);

ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cart_items FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cart_items TO authenticated;

DROP POLICY IF EXISTS cart_items_own ON public.cart_items;
CREATE POLICY cart_items_own
  ON public.cart_items FOR ALL TO authenticated
  USING (buyer_id = (SELECT auth.uid()))
  WITH CHECK (buyer_id = (SELECT auth.uid()));

-- 7. Moderation trigger: material edits + rejected resubmit ---------------------
-- Same as migration 036, plus on UPDATE by a non-admin seller:
--   * rejected -> pending is allowed (resubmit) and clears rejection_reason;
--     editing a rejected listing's material fields also resubmits it.
--   * approved + material-field change -> pending (re-moderation), even for
--     verified sellers. Price/quantity/availability-only edits stay live.
CREATE OR REPLACE FUNCTION public.enforce_listing_moderation_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seller_suspended BOOLEAN := false;
  v_seller_verified  BOOLEAN := false;
  v_allow_reserved   BOOLEAN := current_setting('souq.allow_reserved_qty_update', true) IN ('true', '1');
  v_material_change  BOOLEAN := false;
BEGIN
  IF NEW.seller_profile_id IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.seller_profiles sp WHERE sp.id = NEW.seller_id
    ) THEN
      NEW.seller_profile_id := NEW.seller_id;
    END IF;
  END IF;

  IF auth.role() = 'service_role' OR auth.uid() IS NULL THEN
    IF NEW.status = 'draft' THEN
      NEW.is_available := false;
    END IF;
    RETURN NEW;
  END IF;

  IF public.is_admin() THEN
    IF TG_OP = 'INSERT' THEN
      NEW.reserved_quantity := 0;
    END IF;
    IF NEW.status = 'draft' THEN
      NEW.is_available := false;
    END IF;
    RETURN NEW;
  END IF;

  SELECT
    coalesce(sp.is_suspended, false),
    coalesce(sp.is_verified, false)
  INTO
    v_seller_suspended,
    v_seller_verified
  FROM public.seller_profiles sp
  WHERE sp.id = NEW.seller_id;

  IF TG_OP = 'INSERT' THEN
    NEW.seller_id := auth.uid();

    IF coalesce(v_seller_suspended, false) = true THEN
      RAISE EXCEPTION 'Your seller account is currently suspended and cannot publish new listings.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'draft' THEN
      NEW.is_available := false;
    ELSIF coalesce(v_seller_verified, false) = true THEN
      NEW.status := 'approved';
    ELSE
      NEW.status := 'pending';
    END IF;

    NEW.rejection_reason := NULL;
    NEW.reserved_quantity := 0;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.seller_id IS DISTINCT FROM OLD.seller_id THEN
      RAISE EXCEPTION 'Cannot reassign listing ownership.' USING ERRCODE = '42501';
    END IF;

    IF NOT v_allow_reserved THEN
      IF NEW.reserved_quantity IS DISTINCT FROM OLD.reserved_quantity THEN
        RAISE EXCEPTION 'reserved_quantity is managed by order transitions only.' USING ERRCODE = '42501';
      END IF;

      v_material_change :=
           NEW.part_name IS DISTINCT FROM OLD.part_name
        OR NEW.make IS DISTINCT FROM OLD.make
        OR NEW.model IS DISTINCT FROM OLD.model
        OR NEW.year IS DISTINCT FROM OLD.year
        OR NEW.engine_cc IS DISTINCT FROM OLD.engine_cc
        OR NEW.category IS DISTINCT FROM OLD.category
        OR NEW.subcategory IS DISTINCT FROM OLD.subcategory
        OR NEW.position IS DISTINCT FROM OLD.position
        OR NEW.condition IS DISTINCT FROM OLD.condition
        OR NEW.part_type IS DISTINCT FROM OLD.part_type
        OR NEW.condition_grade IS DISTINCT FROM OLD.condition_grade
        OR NEW.manufacturer_country IS DISTINCT FROM OLD.manufacturer_country
        OR NEW.photo_urls IS DISTINCT FROM OLD.photo_urls
        OR NEW.warranty_days IS DISTINCT FROM OLD.warranty_days
        OR NEW.delivery_terms IS DISTINCT FROM OLD.delivery_terms
        OR NEW.return_terms IS DISTINCT FROM OLD.return_terms
        OR NEW.source IS DISTINCT FROM OLD.source
        OR NEW.fitment_evidence IS DISTINCT FROM OLD.fitment_evidence;

      IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NEW.status = 'rejected'
           OR NEW.status NOT IN ('draft', 'pending', 'approved') THEN
          RAISE EXCEPTION 'Only administrators can reject listings.' USING ERRCODE = '42501';
        END IF;
        IF OLD.status = 'draft' AND NEW.status IN ('pending', 'approved') THEN
          IF char_length(btrim(coalesce(NEW.part_name, ''))) = 0
             OR char_length(btrim(coalesce(NEW.category, ''))) = 0
             OR char_length(btrim(coalesce(NEW.subcategory, ''))) = 0
             OR char_length(btrim(coalesce(NEW.make, ''))) = 0
             OR char_length(btrim(coalesce(NEW.model, ''))) = 0 THEN
            RAISE EXCEPTION 'Draft is incomplete: title, category, part type, make and model are required before publishing.'
              USING ERRCODE = '23514';
          END IF;
        END IF;
        -- Resubmitting a rejected listing always goes through moderation.
        IF OLD.status = 'rejected' THEN
          NEW.status := 'pending';
        ELSIF NEW.status = 'approved' AND coalesce(v_seller_verified, false) = false THEN
          NEW.status := 'pending';
        END IF;
      END IF;

      -- Material edit of a live listing re-enters moderation.
      IF OLD.status = 'approved' AND v_material_change AND NEW.status = 'approved' THEN
        NEW.status := 'pending';
      END IF;

      -- Editing a rejected listing resubmits it even without a status change.
      IF OLD.status = 'rejected' AND v_material_change AND NEW.status = 'rejected' THEN
        NEW.status := 'pending';
      END IF;

      -- rejection_reason is admin-owned, except it clears on resubmit.
      IF NEW.status = 'pending' AND OLD.status = 'rejected' THEN
        NEW.rejection_reason := NULL;
      ELSIF NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
        NEW.rejection_reason := OLD.rejection_reason;
      END IF;
    END IF;

    IF NEW.status = 'draft' THEN
      NEW.is_available := false;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
