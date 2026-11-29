-- =============================================================================
-- Used Spare Parts Marketplace (سوق الأصلي) — Pre-Launch Security Hardening
-- Migration: 006_prelaunch_security_hardening.sql
--
-- Idempotent migration that closes pre-launch security audit findings:
--   1. [H1] Blocks the two-step rejected -> pending -> approved moderation
--      bypass: once an administrator sets status = 'rejected', non-admins
--      cannot change status away from 'rejected'.
--   2. [M2] Locks listings.reserved_quantity against direct seller edits;
--      only administrators or public.transition_order_status() (via
--      transaction-local GUC souq.allow_reserved_qty_update) may modify it.
--   3. [H2] Removes client-editable user_metadata.account_type trust from
--      public.is_buyer_user() and restricts buyer_profiles DELETE to admins so
--      buyers cannot self-delete their profile to flip into seller privileges.
--   4. [H3] Replaces USING (true) public dump policy on public.seller_profiles
--      with scoped policies (owner/admin OR sellers with active approved
--      listings) and narrows anon column SELECT grants to public storefront
--      columns only (excluding personal seller_name & address_details).
--   5. [H5] Revokes unauthenticated anon direct INSERT on public.custom_requests
--      so public submissions go through the rate-limited Express endpoint
--      POST /api/custom-requests (backed by service-role insert).
--
-- Rollback reference (if ever needed):
--   Re-run 005_security_audit_hardening.sql, 004_performance_and_security_hardening.sql,
--   and 002_seller_self_confirm.sql, then restore GRANT INSERT ON public.custom_requests
--   TO anon and GRANT SELECT ON public.seller_profiles TO anon.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Authoritative Role Helpers (No Client-Editable user_metadata Trust)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_buyer_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    AND (
      lower(coalesce(auth.jwt() ->> 'email', '')) LIKE '%@buyer-login.souqalasli.com'
      OR lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'account_type', '')) = 'buyer'
      OR EXISTS (
        SELECT 1
        FROM public.buyer_profiles bp
        WHERE bp.id = auth.uid()
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_seller_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    AND NOT public.is_buyer_user();
$$;

-- Prevent buyers from deleting their own buyer_profiles row to flip into seller role
DROP POLICY IF EXISTS "buyer_profiles_delete_own_or_admin" ON public.buyer_profiles;
DROP POLICY IF EXISTS "buyer_profiles_delete_admin_only" ON public.buyer_profiles;
CREATE POLICY "buyer_profiles_delete_admin_only"
  ON public.buyer_profiles FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));

-- -----------------------------------------------------------------------------
-- 2. Listing Moderation Guard (Block Rejected Bypass & Reserved Stock Tampering)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_listing_moderation_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_admin BOOLEAN := public.is_admin();
  v_has_profile BOOLEAN := false;
  v_allow_reserved_update BOOLEAN := current_setting('souq.allow_reserved_qty_update', true) = 'true';
BEGIN
  -- Auto-link seller_profile_id if the seller has created a store profile
  IF NEW.seller_profile_id IS NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.seller_profiles sp WHERE sp.id = NEW.seller_id
    ) INTO v_has_profile;
    IF v_has_profile THEN
      NEW.seller_profile_id := NEW.seller_id;
    END IF;
  END IF;

  -- Skip interactive user checks when executed via service_role / SQL editor
  IF auth.role() = 'service_role' OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_admin THEN
      NEW.seller_id := auth.uid();
      NEW.status := 'pending';
      NEW.reserved_quantity := 0;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NOT v_is_admin THEN
      IF NEW.seller_id IS DISTINCT FROM OLD.seller_id THEN
        RAISE EXCEPTION 'Cannot reassign listing ownership.' USING ERRCODE = '42501';
      END IF;

      -- Only transition_order_status() RPC or admins may mutate reserved_quantity
      IF NOT v_allow_reserved_update
         AND NEW.reserved_quantity IS DISTINCT FROM OLD.reserved_quantity THEN
        RAISE EXCEPTION 'Reserved inventory can only be updated by order status transitions.' USING ERRCODE = '42501';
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

-- -----------------------------------------------------------------------------
-- 3. Update transition_order_status() to Authorize reserved_quantity Mutations
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.transition_order_status(
  p_order_id UUID,
  p_new_status TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_listing public.listings%ROWTYPE;
  v_remaining_qty INTEGER;
  v_remaining_reserved INTEGER;
  v_remaining_available INTEGER;
  v_was_reserved BOOLEAN;
  v_is_tracked BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'يرجى تسجيل الدخول إلى حساب التاجر للمتابعة.' USING ERRCODE = '42501';
  END IF;

  IF p_new_status NOT IN ('accepted', 'declined', 'cancelled', 'delivered') THEN
    RAISE EXCEPTION 'حالة الطلب غير صالحة.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الطلب غير موجود.' USING ERRCODE = 'P0002';
  END IF;

  IF v_order.seller_id <> auth.uid() AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'غير مسموح بتعديل هذا الطلب.' USING ERRCODE = '42501';
  END IF;

  -- Pending -> Cancelled or Declined (no stock impact)
  IF v_order.status = 'pending' AND p_new_status IN ('cancelled', 'declined') THEN
    UPDATE public.orders
    SET status = p_new_status, updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_order;

    RETURN jsonb_build_object(
      'order', to_jsonb(v_order),
      'remainingQuantity', NULL,
      'remainingReserved', NULL,
      'remainingAvailable', NULL,
      'stockTracked', false
    );
  END IF;

  -- Lock the associated listing for inventory transitions
  SELECT * INTO v_listing
  FROM public.listings
  WHERE id = v_order.listing_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'القطعة المرتبطة بالطلب لم تعد موجودة.' USING ERRCODE = 'P0002';
  END IF;

  v_was_reserved := coalesce(v_order.stock_reserved, false);
  v_is_tracked := coalesce(v_listing.track_inventory, false);

  -- Authorize reserved_quantity mutations strictly for this transaction
  PERFORM set_config('souq.allow_reserved_qty_update', 'true', true);

  -- Accepted -> Cancelled
  IF v_order.status = 'accepted' AND p_new_status = 'cancelled' THEN
    IF NOT v_was_reserved AND NOT v_is_tracked THEN
      UPDATE public.orders
      SET status = 'cancelled', stock_reserved = false, updated_at = now()
      WHERE id = p_order_id
      RETURNING * INTO v_order;

      RETURN jsonb_build_object(
        'order', to_jsonb(v_order),
        'remainingQuantity', NULL,
        'remainingReserved', NULL,
        'remainingAvailable', NULL,
        'stockTracked', false
      );
    END IF;

    v_remaining_qty := CASE WHEN v_was_reserved THEN v_listing.quantity ELSE v_listing.quantity + v_order.quantity END;
    v_remaining_reserved := CASE WHEN v_was_reserved THEN v_listing.reserved_quantity - v_order.quantity ELSE v_listing.reserved_quantity END;

    IF v_was_reserved AND (v_remaining_reserved < 0 OR v_listing.quantity < v_order.quantity) THEN
      RAISE EXCEPTION 'تعذر إلغاء الطلب بسبب عدم تطابق الكمية المحجوزة مع المخزون. راجع المخزون قبل المتابعة.' USING ERRCODE = 'P0001';
    END IF;

    v_remaining_available := GREATEST(0, v_remaining_qty - v_remaining_reserved);

    UPDATE public.listings
    SET quantity = v_remaining_qty,
        reserved_quantity = v_remaining_reserved,
        is_available = (v_listing.status = 'approved' AND v_remaining_available > 0),
        updated_at = now()
    WHERE id = v_listing.id;

    UPDATE public.orders
    SET status = 'cancelled', stock_reserved = false, updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_order;

    RETURN jsonb_build_object(
      'order', to_jsonb(v_order),
      'remainingQuantity', v_remaining_qty,
      'remainingReserved', v_remaining_reserved,
      'remainingAvailable', v_remaining_available,
      'stockTracked', true
    );
  END IF;

  -- Accepted -> Delivered
  IF v_order.status = 'accepted' AND p_new_status = 'delivered' THEN
    IF NOT v_was_reserved AND NOT v_is_tracked THEN
      UPDATE public.orders
      SET status = 'delivered', stock_reserved = false, updated_at = now()
      WHERE id = p_order_id
      RETURNING * INTO v_order;

      RETURN jsonb_build_object(
        'order', to_jsonb(v_order),
        'remainingQuantity', NULL,
        'remainingReserved', NULL,
        'remainingAvailable', NULL,
        'stockTracked', false
      );
    END IF;

    v_remaining_qty := CASE WHEN v_was_reserved THEN v_listing.quantity - v_order.quantity ELSE v_listing.quantity END;
    v_remaining_reserved := CASE WHEN v_was_reserved THEN v_listing.reserved_quantity - v_order.quantity ELSE v_listing.reserved_quantity END;

    IF v_was_reserved AND (v_remaining_qty < 0 OR v_remaining_reserved < 0) THEN
      RAISE EXCEPTION 'تعذر تأكيد التسليم بسبب عدم تطابق الكمية المحجوزة مع المخزون. راجع المخزون قبل المتابعة.' USING ERRCODE = 'P0001';
    END IF;

    v_remaining_available := GREATEST(0, v_remaining_qty - v_remaining_reserved);

    UPDATE public.listings
    SET quantity = v_remaining_qty,
        reserved_quantity = v_remaining_reserved,
        is_available = (v_listing.status = 'approved' AND v_remaining_available > 0),
        updated_at = now()
    WHERE id = v_listing.id;

    UPDATE public.orders
    SET status = 'delivered', stock_reserved = false, updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_order;

    RETURN jsonb_build_object(
      'order', to_jsonb(v_order),
      'remainingQuantity', v_remaining_qty,
      'remainingReserved', v_remaining_reserved,
      'remainingAvailable', v_remaining_available,
      'stockTracked', true
    );
  END IF;

  -- Pending -> Accepted
  IF v_order.status = 'pending' AND p_new_status = 'accepted' THEN
    IF NOT v_is_tracked THEN
      IF v_listing.is_available = false THEN
        RAISE EXCEPTION 'هذه القطعة غير متوفرة حاليًا لقبول الطلب.' USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.orders
      SET status = 'accepted', stock_reserved = false, updated_at = now()
      WHERE id = p_order_id
      RETURNING * INTO v_order;

      RETURN jsonb_build_object(
        'order', to_jsonb(v_order),
        'remainingQuantity', NULL,
        'remainingReserved', NULL,
        'remainingAvailable', NULL,
        'stockTracked', false
      );
    END IF;

    v_remaining_available := GREATEST(0, v_listing.quantity - v_listing.reserved_quantity);
    IF NOT v_listing.is_available OR v_remaining_available < v_order.quantity THEN
      RAISE EXCEPTION 'الكمية المتاحة حاليًا لا تكفي لقبول هذا الطلب.' USING ERRCODE = 'P0001';
    END IF;

    v_remaining_reserved := v_listing.reserved_quantity + v_order.quantity;
    v_remaining_available := v_listing.quantity - v_remaining_reserved;

    UPDATE public.listings
    SET reserved_quantity = v_remaining_reserved,
        is_available = (v_remaining_available > 0),
        updated_at = now()
    WHERE id = v_listing.id;

    UPDATE public.orders
    SET status = 'accepted', stock_reserved = true, updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_order;

    RETURN jsonb_build_object(
      'order', to_jsonb(v_order),
      'remainingQuantity', v_listing.quantity,
      'remainingReserved', v_remaining_reserved,
      'remainingAvailable', v_remaining_available,
      'stockTracked', true
    );
  END IF;

  RAISE EXCEPTION 'لا يمكن تغيير حالة الطلب من حالته الحالية.' USING ERRCODE = 'P0001';
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Restrict seller_profiles Public Read (Remove USING (true) Dump Policy)
-- -----------------------------------------------------------------------------

REVOKE SELECT ON TABLE public.seller_profiles FROM anon;
GRANT SELECT (id, store_name, phone, governorate, area, address, track_inventory)
  ON TABLE public.seller_profiles TO anon;

DROP POLICY IF EXISTS "seller_profiles_public_read" ON public.seller_profiles;

DROP POLICY IF EXISTS "seller_profiles_owner_or_admin_select" ON public.seller_profiles;
CREATE POLICY "seller_profiles_owner_or_admin_select"
  ON public.seller_profiles FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "seller_profiles_public_active_sellers_read" ON public.seller_profiles;
CREATE POLICY "seller_profiles_public_active_sellers_read"
  ON public.seller_profiles FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.listings l
      WHERE l.seller_id = seller_profiles.id
        AND l.status = 'approved'
        AND l.is_available = true
    )
  );

-- -----------------------------------------------------------------------------
-- 5. Close Unauthenticated Direct PostgREST Spam Vector on custom_requests
-- -----------------------------------------------------------------------------

REVOKE INSERT ON TABLE public.custom_requests FROM anon;

DROP POLICY IF EXISTS "custom_requests_public_insert" ON public.custom_requests;
DROP POLICY IF EXISTS "custom_requests_authenticated_insert" ON public.custom_requests;
CREATE POLICY "custom_requests_authenticated_insert"
  ON public.custom_requests FOR INSERT TO authenticated
  WITH CHECK (
    status = 'pending'
    AND coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    AND (user_id IS NULL OR user_id = (SELECT auth.uid()))
  );
