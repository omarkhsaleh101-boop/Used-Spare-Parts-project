-- =============================================================================
-- Souq Al-Asli — Migration 003: Update Synthetic Phone/Buyer Login Email Domains
-- =============================================================================
-- Run this script in Supabase Dashboard -> SQL Editor if you already executed
-- 001_initial_schema.sql before switching .invalid domains to .com.
--
-- Keep Email Confirmation disabled in Supabase Dashboard -> Authentication ->
-- Providers -> Email so no verification emails are sent to synthetic addresses.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.is_buyer_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    lower(coalesce(auth.jwt() ->> 'email', '')) LIKE '%@buyer-login.souqalasli.com'
    OR lower(coalesce(auth.jwt() -> 'user_metadata' ->> 'account_type', '')) = 'buyer'
  );
$$;

CREATE OR REPLACE FUNCTION public.handle_auth_user_created()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT;
  v_phone TEXT;
BEGIN
  IF lower(coalesce(NEW.email, '')) = 'o.saleh.se@gmail.com' THEN
    INSERT INTO public.admins (user_id, email, role)
    VALUES (NEW.id, lower(NEW.email), 'super_admin')
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  IF lower(coalesce(NEW.email, '')) LIKE '%@buyer-login.souqalasli.com'
     OR lower(coalesce(NEW.raw_user_meta_data ->> 'account_type', '')) = 'buyer' THEN
    v_name := btrim(coalesce(NEW.raw_user_meta_data ->> 'display_name', NEW.raw_user_meta_data ->> 'full_name', ''));
    v_phone := btrim(coalesce(NEW.raw_user_meta_data ->> 'phone', ''));
    IF char_length(v_name) BETWEEN 2 AND 120 AND char_length(v_phone) BETWEEN 7 AND 30 THEN
      INSERT INTO public.buyer_profiles (id, buyer_name, phone)
      VALUES (NEW.id, v_name, v_phone)
      ON CONFLICT (id) DO NOTHING;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
