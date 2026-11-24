-- =============================================================================
-- Souq Al-Asli — Migration 002: Allow Sellers to Confirm & Unconfirm Own Listings
-- =============================================================================
-- Run this script in Supabase Dashboard -> SQL Editor if you already executed
-- 001_initial_schema.sql before this update.
--
-- Security preserved:
--   * RLS still restricts sellers to updating ONLY their own rows (seller_id = auth.uid()).
--   * Sellers still CANNOT reassign seller_id.
--   * Sellers still CANNOT set status = 'rejected' or self-approve an admin-rejected listing.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.enforce_listing_moderation_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_admin BOOLEAN := public.is_admin();
  v_has_profile BOOLEAN := false;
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
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NOT v_is_admin THEN
      IF NEW.seller_id IS DISTINCT FROM OLD.seller_id THEN
        RAISE EXCEPTION 'Cannot reassign listing ownership.' USING ERRCODE = '42501';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        -- Sellers may confirm (pending -> approved), unconfirm (approved -> pending),
        -- or resubmit a rejected listing for review (rejected -> pending).
        -- Only administrators may set status = 'rejected' or directly approve a rejected listing.
        IF NEW.status = 'rejected'
           OR (OLD.status = 'rejected' AND NEW.status = 'approved')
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
