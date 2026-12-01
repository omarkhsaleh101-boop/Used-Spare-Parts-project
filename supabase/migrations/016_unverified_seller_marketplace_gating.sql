-- =============================================================================
-- Migration 016: Unverified Seller Marketplace Gating & Public Grant Hardening
-- =============================================================================
-- Enforces end-to-end marketplace rules for seller verification:
--   1. New seller accounts default to is_verified = false; only admins can
--      verify/unverify them.
--   2. Unverified sellers can create, upload, import, edit, and manage their
--      own listings (always stored as status = 'pending'), but NONE of their
--      products are displayed on the public marketplace (even if previously
--      approved before being unverified).
--   3. Unverified seller profiles are NOT visible on the public marketplace
--      directory or profile pages (while the seller and admins retain full
--      access to their own profile).
--   4. Grants column-level SELECT on stocked_makes, stocked_models, and
--      stocked_vehicles to anon on seller_profiles so public joins on verified
--      sellers never hit 42501 permission denied.
-- Strictly idempotent; safe to re-run.
-- =============================================================================

-- 1. Guarantee new sellers always default to unverified
ALTER TABLE public.seller_profiles
  ALTER COLUMN is_verified SET DEFAULT false;

-- 2. Re-assert column-level public SELECT grants for anon on seller_profiles
--    (prevents 42501 when joining seller_profiles from public marketplace queries)
GRANT SELECT (id, store_name, phone, governorate, area, address, track_inventory, is_verified)
  ON TABLE public.seller_profiles TO anon;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'seller_profiles' AND column_name = 'stocked_makes'
  ) THEN
    EXECUTE 'GRANT SELECT (stocked_makes) ON TABLE public.seller_profiles TO anon';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'seller_profiles' AND column_name = 'stocked_models'
  ) THEN
    EXECUTE 'GRANT SELECT (stocked_models) ON TABLE public.seller_profiles TO anon';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'seller_profiles' AND column_name = 'stocked_vehicles'
  ) THEN
    EXECUTE 'GRANT SELECT (stocked_vehicles) ON TABLE public.seller_profiles TO anon';
  END IF;
END $$;

-- 3. Non-recursive SECURITY DEFINER helpers for verification gating
CREATE OR REPLACE FUNCTION public.is_seller_verified(p_seller_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.seller_profiles sp
    WHERE sp.id = p_seller_id
      AND sp.is_verified = true
      AND coalesce(sp.is_suspended, false) = false
  );
$$;

CREATE OR REPLACE FUNCTION public.seller_has_active_listings(p_seller_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_seller_verified(p_seller_id)
    AND EXISTS (
      SELECT 1
      FROM public.listings l
      WHERE l.seller_id = p_seller_id
        AND l.status = 'approved'
        AND l.is_available = true
    );
$$;

GRANT EXECUTE ON FUNCTION public.is_seller_verified(UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.seller_has_active_listings(UUID) TO anon, authenticated, service_role;

-- 4. Public seller_profiles RLS: ONLY verified, non-suspended seller profiles
--    are visible on the marketplace (owner & admin keep full access via
--    seller_profiles_owner_or_admin_select).
DROP POLICY IF EXISTS "seller_profiles_public_active_sellers_read" ON public.seller_profiles;
CREATE POLICY "seller_profiles_public_active_sellers_read"
  ON public.seller_profiles FOR SELECT TO anon, authenticated
  USING (
    is_verified = true
    AND coalesce(is_suspended, false) = false
  );

-- 5. Public & authenticated listings RLS: hide ALL listings of unverified sellers
--    from the marketplace while allowing unverified sellers to manage their own
--    products and admins to review everything.
DROP POLICY IF EXISTS "listings_public_approved_read" ON public.listings;
CREATE POLICY "listings_public_approved_read"
  ON public.listings FOR SELECT TO anon
  USING (
    status = 'approved'
    AND is_available = true
    AND public.is_seller_verified(seller_id)
  );

DROP POLICY IF EXISTS "listings_authenticated_read" ON public.listings;
CREATE POLICY "listings_authenticated_read"
  ON public.listings FOR SELECT TO authenticated
  USING (
    (
      status = 'approved'
      AND is_available = true
      AND public.is_seller_verified(seller_id)
    )
    OR seller_id = (SELECT auth.uid())
    OR (SELECT public.is_admin())
  );

-- 6. Listings INSERT policy & moderation trigger:
--    Unverified sellers CAN upload and create listings, ALWAYS starting as
--    status = 'pending' (never auto-approved even if global auto-approve is on).
--    Only verified sellers auto-approve on insert.
DROP POLICY IF EXISTS "listings_seller_insert" ON public.listings;
CREATE POLICY "listings_seller_insert"
  ON public.listings FOR INSERT TO authenticated
  WITH CHECK (
    (
      seller_id = (SELECT auth.uid())
      AND public.is_seller_user()
      AND NOT public.is_seller_suspended((SELECT auth.uid()))
      AND (
        status = 'pending'
        OR (
          status = 'approved'
          AND public.is_seller_verified((SELECT auth.uid()))
        )
      )
    )
    OR (SELECT public.is_admin())
  );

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
BEGIN
  -- Always preserve seller ownership link when seller_profile_id is omitted
  IF NEW.seller_profile_id IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.seller_profiles sp WHERE sp.id = NEW.seller_id
    ) THEN
      NEW.seller_profile_id := NEW.seller_id;
    END IF;
  END IF;

  -- Skip interactive user checks when executed via service_role / SQL editor
  IF auth.role() = 'service_role' OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- Admins have full moderation control
  IF public.is_admin() THEN
    IF TG_OP = 'INSERT' THEN
      NEW.reserved_quantity := 0;
    END IF;
    RETURN NEW;
  END IF;

  -- Check seller suspension & verification flags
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

    -- Verified sellers auto-approve; unverified sellers can upload/create freely
    -- but their listings stay pending and never display on the marketplace.
    IF coalesce(v_seller_verified, false) = true THEN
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

      -- Sellers cannot tamper with admin rejection_reason
      IF NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
        NEW.rejection_reason := OLD.rejection_reason;
      END IF;

      IF NEW.status IS DISTINCT FROM OLD.status THEN
        -- Once rejected by an admin, non-admins cannot move status back to pending or approved
        IF OLD.status = 'rejected'
           OR NEW.status = 'rejected'
           OR NEW.status NOT IN ('pending', 'approved') THEN
          RAISE EXCEPTION 'Only administrators can reject listings or override rejected status.' USING ERRCODE = '42501';
        END IF;
        -- Unverified sellers cannot self-approve their own listings
        IF NEW.status = 'approved' AND coalesce(v_seller_verified, false) = false THEN
          NEW.status := 'pending';
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

-- 7. Vehicle options RPC: only include verified sellers' approved & active listings
CREATE OR REPLACE FUNCTION public.get_available_vehicle_options()
RETURNS TABLE (
  make TEXT,
  model TEXT,
  year TEXT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT DISTINCT
    btrim(l.make) AS make,
    btrim(l.model) AS model,
    btrim(l.year) AS year
  FROM public.listings l
  WHERE l.status = 'approved'
    AND l.is_available = true
    AND public.is_seller_verified(l.seller_id)
    AND (btrim(l.make) <> '' OR btrim(l.model) <> '' OR btrim(l.year) <> '')
  ORDER BY make, model, year;
$$;

GRANT EXECUTE ON FUNCTION public.get_available_vehicle_options() TO anon, authenticated;

-- 8. Orders insert policy: buyers can only place orders for verified sellers' listings
DROP POLICY IF EXISTS "orders_buyer_insert" ON public.orders;
CREATE POLICY "orders_buyer_insert"
  ON public.orders FOR INSERT TO authenticated
  WITH CHECK (
    buyer_id = (SELECT auth.uid())
    AND public.is_buyer_user()
    AND status = 'pending'
    AND stock_reserved = false
    AND public.is_seller_verified(seller_id)
    AND EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = orders.listing_id
        AND l.seller_id = orders.seller_id
        AND l.status = 'approved'
        AND l.is_available = true
    )
  );

NOTIFY pgrst, 'reload schema';
