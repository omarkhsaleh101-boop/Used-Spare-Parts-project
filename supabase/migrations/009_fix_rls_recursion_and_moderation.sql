-- =============================================================================
-- Souq Al-Asli — Migration 009: Fix RLS Recursion (42P17) & Reconcile Moderation
-- =============================================================================
-- Safe, idempotent migration (follows 008_verified_seller_auto_approve.sql):
--   1. Breaks the mutual RLS policy recursion (SQLSTATE 42P17) between
--      public.listings (listings_seller_insert reading seller_profiles) and
--      public.seller_profiles (seller_profiles_public_active_sellers_read
--      reading listings) by encapsulating cross-table checks inside STABLE
--      SECURITY DEFINER helper functions.
--   2. Reconciles public.enforce_listing_moderation_rules() so:
--        - service_role / SQL editor calls bypass interactive user checks cleanly
--        - seller_id ownership cannot be reassigned by non-admins on UPDATE
--        - souq.allow_reserved_qty_update accepts both 'true' (006) and '1' (008)
--        - verified sellers and global auto_approve_listings still auto-approve
--        - suspended sellers remain blocked and rejected status remains locked
--   3. Grants explicit EXECUTE permissions and reloads the PostgREST schema cache.
-- =============================================================================

-- 1. SECURITY DEFINER Cross-Table RLS Helpers (Break listings <-> seller_profiles cycle)

CREATE OR REPLACE FUNCTION public.is_seller_suspended(p_seller_id UUID)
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
      AND sp.is_suspended = true
  );
$$;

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
      AND sp.is_suspended = false
  );
$$;

CREATE OR REPLACE FUNCTION public.seller_has_active_listings(p_seller_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.listings l
    WHERE l.seller_id = p_seller_id
      AND l.status = 'approved'
      AND l.is_available = true
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_seller_suspended(UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_seller_verified(UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.seller_has_active_listings(UUID) TO anon, authenticated, service_role;

-- 2. Rewrite cross-referencing RLS policies to use non-recursive helpers

DROP POLICY IF EXISTS "seller_profiles_public_active_sellers_read" ON public.seller_profiles;
CREATE POLICY "seller_profiles_public_active_sellers_read"
  ON public.seller_profiles FOR SELECT TO anon, authenticated
  USING (public.seller_has_active_listings(seller_profiles.id));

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
          AND (
            public.is_seller_verified((SELECT auth.uid()))
            OR EXISTS (
              SELECT 1 FROM public.platform_settings ps
              WHERE ps.id = 1 AND ps.auto_approve_listings = true
            )
          )
        )
      )
    )
    OR (SELECT public.is_admin())
  );

-- 3. Reconcile enforce_listing_moderation_rules() trigger

CREATE OR REPLACE FUNCTION public.enforce_listing_moderation_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seller_suspended BOOLEAN := false;
  v_seller_verified  BOOLEAN := false;
  v_auto_approve     BOOLEAN := false;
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

    SELECT coalesce(ps.auto_approve_listings, false)
    INTO v_auto_approve
    FROM public.platform_settings ps
    WHERE ps.id = 1;

    -- Auto-approve if this seller is verified OR global auto-approve is enabled
    IF coalesce(v_seller_verified, false) = true OR coalesce(v_auto_approve, false) = true THEN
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
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
