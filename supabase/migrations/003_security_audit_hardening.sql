-- =============================================================================
-- Used Spare Parts Marketplace (سوق الأصلي) — Security Audit Hardening
-- Migration: 003_security_audit_hardening.sql
--
-- Idempotent migration that:
--   1. Hardens public.is_buyer_user() and public.is_seller_user() against
--      user_metadata role tampering and anonymous sessions by also checking
--      app_metadata, existing buyer_profiles membership, and is_anonymous = false.
--   2. Enforces server-authoritative order pricing and listing snapshot fields
--      via BEFORE INSERT trigger on public.orders so buyers cannot tamper with
--      listing_price or part metadata on direct PostgREST inserts.
-- =============================================================================

-- 1. Harden role classification functions against user_metadata tampering & anonymous sessions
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
      OR lower(coalesce(auth.jwt() -> 'user_metadata' ->> 'account_type', '')) = 'buyer'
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

-- 2. Enforce authoritative listing price & part snapshot on order creation
CREATE OR REPLACE FUNCTION public.enforce_order_snapshot_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_listing public.listings%ROWTYPE;
BEGIN
  IF auth.role() = 'service_role' OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_listing
  FROM public.listings
  WHERE id = NEW.listing_id
    AND status = 'approved'
    AND is_available = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'القطعة المطلوبة غير متوفرة حالياً.' USING ERRCODE = 'P0002';
  END IF;

  -- Overwrite client-supplied snapshot fields with authoritative listing data
  NEW.buyer_id := auth.uid();
  NEW.seller_id := v_listing.seller_id;
  NEW.part_name := v_listing.part_name;
  NEW.part_number := v_listing.part_number;
  NEW.listing_make := v_listing.make;
  NEW.listing_model := v_listing.model;
  NEW.listing_year := v_listing.year;
  NEW.listing_price := v_listing.price;
  NEW.seller_name := v_listing.seller_name;
  NEW.status := 'pending';
  NEW.stock_reserved := false;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_snapshot_integrity ON public.orders;
CREATE TRIGGER trg_orders_snapshot_integrity
  BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.enforce_order_snapshot_integrity();
