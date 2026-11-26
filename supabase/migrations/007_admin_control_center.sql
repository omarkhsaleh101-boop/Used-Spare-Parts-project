-- =============================================================================
-- Souq Al-Asli (سوق الأصلي) — Admin Control Center Migration
-- Migration: 007_admin_control_center.sql
--
-- Idempotent migration that provisions the full-control Admin System:
--   1. Adds moderation, verification, suspension, and admin notes columns to
--      listings, seller_profiles, buyer_profiles, and custom_requests.
--   2. Creates singleton public.platform_settings table with default row id = 1.
--   3. Creates public.admin_audit_logs table with indexes for audit history.
--   4. Hardens seller_profiles & buyer_profiles so non-admins cannot self-edit
--      is_verified or is_suspended flags.
--   5. Updates public.enforce_listing_moderation_rules() to:
--        - Preserve all security guards from 006_prelaunch_security_hardening.sql
--        - Block suspended sellers from inserting new listings
--        - Auto-approve new listings when platform_settings.auto_approve_listings = true
--        - Block non-admins from mutating rejection_reason
--   6. Grants explicit Data API permissions & enables strict RLS on all new tables.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Columns on Existing Tables (Idempotent)
-- -----------------------------------------------------------------------------

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

ALTER TABLE public.seller_profiles
  ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.seller_profiles
  ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.buyer_profiles
  ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.custom_requests
  ADD COLUMN IF NOT EXISTS admin_notes TEXT;

-- -----------------------------------------------------------------------------
-- 2. Singleton Platform Settings Table (id = 1)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.platform_settings (
  id                    INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  banner_enabled        BOOLEAN NOT NULL DEFAULT false,
  banner_text_ar        TEXT NOT NULL DEFAULT '',
  banner_text_en        TEXT NOT NULL DEFAULT '',
  auto_approve_listings BOOLEAN NOT NULL DEFAULT false,
  maintenance_mode      BOOLEAN NOT NULL DEFAULT false,
  trending_chips        JSONB NOT NULL DEFAULT '["اسكترا كورولا 2015", "كباس تكييف كيا سيراتو", "فتيس نيسان صني سوبر صالون", "مساعدين هيونداي MD"]'::jsonb
                          CHECK (jsonb_typeof(trending_chips) = 'array' AND jsonb_array_length(trending_chips) <= 12),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by            UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

INSERT INTO public.platform_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. Admin Audit Logs Table
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  admin_email TEXT NOT NULL DEFAULT '',
  action      TEXT NOT NULL CHECK (char_length(btrim(action)) BETWEEN 1 AND 100),
  target_type TEXT NOT NULL CHECK (char_length(btrim(target_type)) BETWEEN 1 AND 60),
  target_id   TEXT NOT NULL CHECK (char_length(btrim(target_id)) BETWEEN 1 AND 120),
  details     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at
  ON public.admin_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_action
  ON public.admin_audit_logs (action);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_target_type
  ON public.admin_audit_logs (target_type);

-- -----------------------------------------------------------------------------
-- 4. Authoritative Admin Check (Super Admin Email + public.admins Membership)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    AND (
      lower(coalesce(auth.jwt() ->> 'email', '')) = 'o.saleh.se@gmail.com'
      OR EXISTS (
        SELECT 1
        FROM public.admins a
        WHERE a.user_id = auth.uid()
      )
    );
$$;

-- -----------------------------------------------------------------------------
-- 5. Protect Admin-Only Profile Flags (is_verified, is_suspended)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_seller_profile_admin_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.role() = 'service_role' OR auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.is_verified := false;
    NEW.is_suspended := false;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.is_verified := OLD.is_verified;
    NEW.is_suspended := OLD.is_suspended;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seller_profiles_admin_fields ON public.seller_profiles;
CREATE TRIGGER trg_seller_profiles_admin_fields
  BEFORE INSERT OR UPDATE ON public.seller_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_seller_profile_admin_fields();

CREATE OR REPLACE FUNCTION public.enforce_buyer_profile_admin_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.role() = 'service_role' OR auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.is_suspended := false;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.is_suspended := OLD.is_suspended;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_buyer_profiles_admin_fields ON public.buyer_profiles;
CREATE TRIGGER trg_buyer_profiles_admin_fields
  BEFORE INSERT OR UPDATE ON public.buyer_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_buyer_profile_admin_fields();

-- -----------------------------------------------------------------------------
-- 6. Updated Listing Moderation Trigger (Auto-Approve + Suspended Seller Block)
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
  v_is_suspended BOOLEAN := false;
  v_auto_approve BOOLEAN := false;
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

      -- Block suspended sellers from publishing new listings
      SELECT coalesce(sp.is_suspended, false)
      INTO v_is_suspended
      FROM public.seller_profiles sp
      WHERE sp.id = auth.uid();

      IF coalesce(v_is_suspended, false) THEN
        RAISE EXCEPTION 'Your seller account is suspended and cannot publish new listings.' USING ERRCODE = '42501';
      END IF;

      -- Respect singleton platform_settings.auto_approve_listings toggle
      SELECT coalesce(ps.auto_approve_listings, false)
      INTO v_auto_approve
      FROM public.platform_settings ps
      WHERE ps.id = 1;

      NEW.status := CASE WHEN coalesce(v_auto_approve, false) THEN 'approved' ELSE 'pending' END;
      NEW.reserved_quantity := 0;
      NEW.rejection_reason := NULL;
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

      -- Only admins may set or clear rejection_reason
      IF NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
        RAISE EXCEPTION 'Only administrators can modify listing rejection reasons.' USING ERRCODE = '42501';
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

-- Align listings_seller_insert RLS policy so BEFORE INSERT trigger auto-approval passes WITH CHECK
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
          AND EXISTS (
            SELECT 1 FROM public.platform_settings ps
            WHERE ps.id = 1 AND ps.auto_approve_listings = true
          )
        )
      )
    )
    OR (SELECT public.is_admin())
  );

-- -----------------------------------------------------------------------------
-- 7. Explicit Data API Grants & Row Level Security
-- -----------------------------------------------------------------------------

GRANT SELECT ON TABLE public.platform_settings TO anon, authenticated;
GRANT UPDATE, INSERT ON TABLE public.platform_settings TO authenticated;

GRANT SELECT, INSERT ON TABLE public.admin_audit_logs TO authenticated;

-- Allow storefront anonymous reads to display seller verified badge without re-exposing private columns
GRANT SELECT (is_verified) ON TABLE public.seller_profiles TO anon;

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "platform_settings_public_select" ON public.platform_settings;
CREATE POLICY "platform_settings_public_select"
  ON public.platform_settings FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "platform_settings_admin_insert" ON public.platform_settings;
CREATE POLICY "platform_settings_admin_insert"
  ON public.platform_settings FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "platform_settings_admin_update" ON public.platform_settings;
CREATE POLICY "platform_settings_admin_update"
  ON public.platform_settings FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "admin_audit_logs_admin_select" ON public.admin_audit_logs;
CREATE POLICY "admin_audit_logs_admin_select"
  ON public.admin_audit_logs FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "admin_audit_logs_admin_insert" ON public.admin_audit_logs;
CREATE POLICY "admin_audit_logs_admin_insert"
  ON public.admin_audit_logs FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()));
