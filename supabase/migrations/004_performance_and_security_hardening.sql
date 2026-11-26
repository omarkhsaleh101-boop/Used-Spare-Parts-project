-- =============================================================================
-- Used Spare Parts Marketplace (سوق الأصلي) — Performance & Security Hardening
-- Migration: 004_performance_and_security_hardening.sql
--
-- Idempotent migration that:
--   1. Revokes direct authenticated UPDATE on public.orders so all order state
--      transitions must execute through atomic SECURITY DEFINER RPC
--      public.transition_order_status(UUID, TEXT).
--   2. Wraps auth.uid() and public.is_admin() calls in (SELECT ...) InitPlans
--      across RLS policies so PostgreSQL evaluates them once per query instead
--      of once per scanned row.
--   3. Adds a partial index matching public storefront browse queries.
--   4. Adds a lightweight get_available_vehicle_options() RPC for home/search
--      vehicle dropdowns without transferring full listing rows.
-- =============================================================================

-- 1. Enforce atomic order status transitions exclusively via RPC
REVOKE UPDATE ON TABLE public.orders FROM authenticated;
DROP POLICY IF EXISTS "orders_seller_or_admin_update" ON public.orders;

-- 2. Partial index for public storefront browse (approved + available)
CREATE INDEX IF NOT EXISTS idx_listings_public_approved_created
  ON public.listings (created_at DESC)
  WHERE status = 'approved' AND is_available = true;

-- 3. Lightweight distinct vehicle dropdown RPC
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
    AND (btrim(l.make) <> '' OR btrim(l.model) <> '' OR btrim(l.year) <> '')
  ORDER BY make, model, year;
$$;

GRANT EXECUTE ON FUNCTION public.get_available_vehicle_options() TO anon, authenticated;

-- 4. InitPlan-optimized RLS policies ((SELECT auth.uid()) / (SELECT public.is_admin()))

DROP POLICY IF EXISTS "admins_select_self_or_admin" ON public.admins;
CREATE POLICY "admins_select_self_or_admin"
  ON public.admins FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "buyer_profiles_select_own_or_admin" ON public.buyer_profiles;
CREATE POLICY "buyer_profiles_select_own_or_admin"
  ON public.buyer_profiles FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "buyer_profiles_insert_own" ON public.buyer_profiles;
CREATE POLICY "buyer_profiles_insert_own"
  ON public.buyer_profiles FOR INSERT TO authenticated
  WITH CHECK ((id = (SELECT auth.uid()) AND (SELECT public.is_buyer_user())) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "buyer_profiles_update_own" ON public.buyer_profiles;
CREATE POLICY "buyer_profiles_update_own"
  ON public.buyer_profiles FOR UPDATE TO authenticated
  USING ((id = (SELECT auth.uid()) AND (SELECT public.is_buyer_user())) OR (SELECT public.is_admin()))
  WITH CHECK ((id = (SELECT auth.uid()) AND (SELECT public.is_buyer_user())) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "buyer_profiles_delete_own_or_admin" ON public.buyer_profiles;
CREATE POLICY "buyer_profiles_delete_own_or_admin"
  ON public.buyer_profiles FOR DELETE TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "seller_profiles_insert_own" ON public.seller_profiles;
CREATE POLICY "seller_profiles_insert_own"
  ON public.seller_profiles FOR INSERT TO authenticated
  WITH CHECK ((id = (SELECT auth.uid()) AND (SELECT public.is_seller_user())) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "seller_profiles_update_own" ON public.seller_profiles;
CREATE POLICY "seller_profiles_update_own"
  ON public.seller_profiles FOR UPDATE TO authenticated
  USING ((id = (SELECT auth.uid()) AND (SELECT public.is_seller_user())) OR (SELECT public.is_admin()))
  WITH CHECK ((id = (SELECT auth.uid()) AND (SELECT public.is_seller_user())) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "seller_profiles_delete_own_or_admin" ON public.seller_profiles;
CREATE POLICY "seller_profiles_delete_own_or_admin"
  ON public.seller_profiles FOR DELETE TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "listings_authenticated_read" ON public.listings;
CREATE POLICY "listings_authenticated_read"
  ON public.listings FOR SELECT TO authenticated
  USING (
    (status = 'approved' AND is_available = true)
    OR seller_id = (SELECT auth.uid())
    OR (SELECT public.is_admin())
  );

DROP POLICY IF EXISTS "listings_seller_insert" ON public.listings;
CREATE POLICY "listings_seller_insert"
  ON public.listings FOR INSERT TO authenticated
  WITH CHECK (
    ((SELECT public.is_seller_user()) AND seller_id = (SELECT auth.uid()) AND status = 'pending')
    OR (SELECT public.is_admin())
  );

DROP POLICY IF EXISTS "listings_seller_or_admin_update" ON public.listings;
CREATE POLICY "listings_seller_or_admin_update"
  ON public.listings FOR UPDATE TO authenticated
  USING (
    ((SELECT public.is_seller_user()) AND seller_id = (SELECT auth.uid()))
    OR (SELECT public.is_admin())
  )
  WITH CHECK (
    ((SELECT public.is_seller_user()) AND seller_id = (SELECT auth.uid()))
    OR (SELECT public.is_admin())
  );

DROP POLICY IF EXISTS "listings_seller_or_admin_delete" ON public.listings;
CREATE POLICY "listings_seller_or_admin_delete"
  ON public.listings FOR DELETE TO authenticated
  USING (
    ((SELECT public.is_seller_user()) AND seller_id = (SELECT auth.uid()))
    OR (SELECT public.is_admin())
  );

DROP POLICY IF EXISTS "orders_participant_or_admin_select" ON public.orders;
CREATE POLICY "orders_participant_or_admin_select"
  ON public.orders FOR SELECT TO authenticated
  USING (
    buyer_id = (SELECT auth.uid())
    OR seller_id = (SELECT auth.uid())
    OR (SELECT public.is_admin())
  );

DROP POLICY IF EXISTS "orders_buyer_insert" ON public.orders;
CREATE POLICY "orders_buyer_insert"
  ON public.orders FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.is_buyer_user())
    AND buyer_id = (SELECT auth.uid())
    AND status = 'pending'
    AND stock_reserved = false
    AND EXISTS (
      SELECT 1
      FROM public.listings l
      WHERE l.id = orders.listing_id
        AND l.seller_id = orders.seller_id
        AND l.status = 'approved'
        AND l.is_available = true
    )
  );

DROP POLICY IF EXISTS "custom_requests_public_insert" ON public.custom_requests;
CREATE POLICY "custom_requests_public_insert"
  ON public.custom_requests FOR INSERT TO anon, authenticated
  WITH CHECK (
    status = 'pending'
    AND (user_id IS NULL OR user_id = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "custom_requests_owner_or_admin_select" ON public.custom_requests;
CREATE POLICY "custom_requests_owner_or_admin_select"
  ON public.custom_requests FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "custom_requests_admin_update" ON public.custom_requests;
CREATE POLICY "custom_requests_admin_update"
  ON public.custom_requests FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "custom_requests_admin_delete" ON public.custom_requests;
CREATE POLICY "custom_requests_admin_delete"
  ON public.custom_requests FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));
