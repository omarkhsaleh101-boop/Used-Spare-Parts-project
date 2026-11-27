-- =============================================================================
-- Souq Al-Asli — Migration 008: Verified Seller Auto-Approve & Storefront Badge
-- =============================================================================
-- Safe, idempotent migration (follows 007_admin_control_center.sql) that:
--   1. Updates public.enforce_listing_moderation_rules() so listings inserted by
--      a verified seller (seller_profiles.is_verified = true) are automatically
--      published with status = 'approved' (just like global auto_approve_listings),
--      while still blocking suspended sellers and protecting rejected listings.
--   2. Updates listings_seller_insert RLS WITH CHECK to permit status = 'approved'
--      when the authenticated seller is verified and not suspended.
--   3. Re-asserts column-level GRANT SELECT (is_verified) on public.seller_profiles
--      for anon so public storefront cards and product pages display the real
--      Verified Seller badge without exposing private columns.
-- =============================================================================

-- 1. Trigger: Auto-approve new listings for Verified Sellers (and global auto-approve)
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
BEGIN
  -- Always preserve seller ownership link when seller_profile_id is omitted
  IF NEW.seller_profile_id IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.seller_profiles sp WHERE sp.id = NEW.seller_id
    ) THEN
      NEW.seller_profile_id := NEW.seller_id;
    END IF;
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
    IF current_setting('souq.allow_reserved_qty_update', true) IS DISTINCT FROM '1' THEN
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

-- 2. Align listings_seller_insert RLS WITH CHECK so verified sellers' auto-approved
--    inserts pass Row Level Security cleanly
DROP POLICY IF EXISTS "listings_seller_insert" ON public.listings;
CREATE POLICY "listings_seller_insert"
  ON public.listings FOR INSERT TO authenticated
  WITH CHECK (
    (
      seller_id = (SELECT auth.uid())
      AND public.is_seller_user()
      AND NOT EXISTS (
        SELECT 1 FROM public.seller_profiles sp
        WHERE sp.id = (SELECT auth.uid()) AND sp.is_suspended = true
      )
      AND (
        status = 'pending'
        OR (
          status = 'approved'
          AND (
            EXISTS (
              SELECT 1 FROM public.seller_profiles sp
              WHERE sp.id = (SELECT auth.uid())
                AND sp.is_verified = true
                AND sp.is_suspended = false
            )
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

-- 3. Ensure anonymous storefront visitors can read is_verified on active seller_profiles
GRANT SELECT (is_verified) ON TABLE public.seller_profiles TO anon;

-- 4. Rate-limited public RPC for Special Part Requests (linked to /admin Custom Requests)
--    Allows guest storefront visitors to submit special requests safely even when
--    SUPABASE_SECRET_KEY is not configured on the web server, while keeping direct
--    anon table INSERT revoked and enforcing per-phone spam rate limiting in SQL.
CREATE OR REPLACE FUNCTION public.submit_public_custom_request(
  p_car_details TEXT,
  p_part_description TEXT,
  p_whatsapp_phone TEXT,
  p_vin TEXT DEFAULT NULL,
  p_requester_name TEXT DEFAULT NULL,
  p_source TEXT DEFAULT 'home_page'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_car_details      TEXT := left(btrim(coalesce(p_car_details, '')), 200);
  v_part_description TEXT := left(btrim(coalesce(p_part_description, '')), 2000);
  v_whatsapp_phone   TEXT := left(btrim(coalesce(p_whatsapp_phone, '')), 25);
  v_vin              TEXT := nullif(left(btrim(coalesce(p_vin, '')), 30), '');
  v_requester_name   TEXT := nullif(left(btrim(coalesce(p_requester_name, '')), 120), '');
  v_source           TEXT := coalesce(nullif(left(btrim(coalesce(p_source, '')), 60), ''), 'home_page');
  v_recent_count     INTEGER := 0;
  v_user_id          UUID := NULL;
  v_new_id           UUID := gen_random_uuid();
BEGIN
  IF char_length(v_car_details) < 2 THEN
    RAISE EXCEPTION 'Car details are required.' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_part_description) < 3 THEN
    RAISE EXCEPTION 'Part description is required.' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_whatsapp_phone) < 7 THEN
    RAISE EXCEPTION 'A valid WhatsApp phone number is required.' USING ERRCODE = '22023';
  END IF;

  -- DB-side spam rate limit: max 5 requests per WhatsApp number per 15 minutes
  SELECT count(*)
  INTO v_recent_count
  FROM public.custom_requests cr
  WHERE cr.whatsapp_phone = v_whatsapp_phone
    AND cr.created_at >= now() - interval '15 minutes';

  IF v_recent_count >= 5 THEN
    RAISE EXCEPTION 'Too many custom requests submitted recently. Please wait a few minutes.'
      USING ERRCODE = 'P0001';
  END IF;

  IF auth.uid() IS NOT NULL AND coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false THEN
    v_user_id := auth.uid();
  END IF;

  INSERT INTO public.custom_requests (
    id,
    car_details,
    part_description,
    whatsapp_phone,
    vin,
    requester_name,
    source,
    status,
    user_id
  ) VALUES (
    v_new_id,
    v_car_details,
    v_part_description,
    v_whatsapp_phone,
    v_vin,
    v_requester_name,
    v_source,
    'pending',
    v_user_id
  );

  RETURN v_new_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_public_custom_request(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT)
  TO anon, authenticated;

-- 5. Ensure server-side service_role (SUPABASE_SECRET_KEY) has explicit privileges
--    on all public tables, sequences, and functions when "Automatically expose new tables" is OFF.
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;


