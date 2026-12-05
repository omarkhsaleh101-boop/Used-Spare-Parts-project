-- =============================================================================
-- 020_guest_orders_leads_shipping.sql
-- 1. Allows zero-login guest order requests (nullable buyer_id) with Egyptian
--    governorate, address notes, normalized phone for automatic order claiming
--    when a guest registers later with the same mobile number, and nationwide
--    shipping monitoring fields.
-- 2. Adds public.seller_leads for silent WhatsApp & Direct Call ROI tracking.
-- 3. Adds claim_guest_orders_for_current_buyer() RPC deriving the verified
--    phone strictly server-side from the authenticated buyer JWT / profile.
-- =============================================================================

-- 1. Extend public.orders for guest orders & nationwide shipping monitoring
ALTER TABLE public.orders
  ALTER COLUMN buyer_id DROP NOT NULL;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS governorate TEXT NOT NULL DEFAULT '' CHECK (char_length(governorate) <= 80),
  ADD COLUMN IF NOT EXISTS address_notes TEXT NOT NULL DEFAULT '' CHECK (char_length(address_notes) <= 500),
  ADD COLUMN IF NOT EXISTS buyer_phone_normalized TEXT NOT NULL DEFAULT '' CHECK (char_length(buyer_phone_normalized) <= 30),
  ADD COLUMN IF NOT EXISTS shipping_status TEXT NOT NULL DEFAULT 'pending_confirmation'
    CHECK (shipping_status IN ('pending_confirmation', 'ready_for_pickup', 'in_transit', 'delivered', 'cancelled')),
  ADD COLUMN IF NOT EXISTS tracking_code TEXT NOT NULL DEFAULT '' CHECK (char_length(tracking_code) <= 100),
  ADD COLUMN IF NOT EXISTS monitoring_notes TEXT NOT NULL DEFAULT '' CHECK (char_length(monitoring_notes) <= 1000);

-- Backfill normalized phone and shipping_status for existing rows
UPDATE public.orders
SET buyer_phone_normalized = regexp_replace(buyer_contact, '[^0-9]', '', 'g')
WHERE buyer_phone_normalized = '' AND buyer_contact <> '';

UPDATE public.orders
SET shipping_status = CASE
  WHEN status = 'delivered' THEN 'delivered'
  WHEN status IN ('cancelled', 'declined') THEN 'cancelled'
  ELSE 'pending_confirmation'
END
WHERE shipping_status = 'pending_confirmation'
  AND status IN ('delivered', 'cancelled', 'declined');

CREATE INDEX IF NOT EXISTS idx_orders_buyer_phone_norm
  ON public.orders (buyer_phone_normalized)
  WHERE buyer_id IS NULL AND buyer_phone_normalized <> '';

CREATE INDEX IF NOT EXISTS idx_orders_shipping_status
  ON public.orders (shipping_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_governorate
  ON public.orders (governorate)
  WHERE governorate <> '';

-- 2. Create public.seller_leads table for silent WhatsApp / Call ROI tracking
CREATE TABLE IF NOT EXISTS public.seller_leads (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.listings(id) ON DELETE SET NULL,
  part_name  TEXT NOT NULL DEFAULT '' CHECK (char_length(part_name) <= 200),
  lead_type  TEXT NOT NULL CHECK (lead_type IN ('whatsapp', 'phone_call')),
  buyer_id   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seller_leads_seller_month
  ON public.seller_leads (seller_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_seller_leads_type
  ON public.seller_leads (lead_type, created_at DESC);

ALTER TABLE public.seller_leads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "seller_leads_seller_or_admin_select" ON public.seller_leads;
CREATE POLICY "seller_leads_seller_or_admin_select"
  ON public.seller_leads
  FOR SELECT
  USING (
    seller_id = auth.uid()
    OR public.is_admin()
  );

-- Inserts happen via server-side service role (/api/leads) or authenticated/anon verified API
DROP POLICY IF EXISTS "seller_leads_admin_all" ON public.seller_leads;
CREATE POLICY "seller_leads_admin_all"
  ON public.seller_leads
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 3. Secure RPC for authenticated buyers to claim prior guest orders matching their verified mobile number
CREATE OR REPLACE FUNCTION public.claim_guest_orders_for_current_buyer()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_email TEXT := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_profile_phone TEXT := '';
  v_norm_phone TEXT := '';
  v_digits TEXT := '';
  v_claimed INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 0;
  END IF;

  IF v_email ~ '^[0-9]{10,11}@(buyer-login\.souqalasli\.com|buyers\.souqalasli\.local)$' THEN
    v_digits := split_part(v_email, '@', 1);
  ELSE
    SELECT coalesce(phone, '') INTO v_profile_phone
    FROM public.buyer_profiles
    WHERE id = v_uid;
    v_digits := regexp_replace(v_profile_phone, '[^0-9]', '', 'g');
  END IF;

  IF v_digits LIKE '0020%' THEN
    v_digits := substr(v_digits, 5);
  ELSIF v_digits ~ '^201[0125][0-9]{8}$' THEN
    v_digits := '0' || substr(v_digits, 3);
  ELSIF v_digits ~ '^2001[0125][0-9]{8}$' THEN
    v_digits := substr(v_digits, 3);
  END IF;

  IF v_digits ~ '^1[0125][0-9]{8}$' THEN
    v_norm_phone := '0' || v_digits;
  ELSE
    v_norm_phone := v_digits;
  END IF;

  IF char_length(v_norm_phone) < 7 THEN
    RETURN 0;
  END IF;

  UPDATE public.orders
  SET buyer_id = v_uid,
      updated_at = now()
  WHERE buyer_id IS NULL
    AND (
      buyer_phone_normalized = v_norm_phone
      OR regexp_replace(buyer_contact, '[^0-9]', '', 'g') = v_norm_phone
    );

  GET DIAGNOSTICS v_claimed = ROW_COUNT;
  RETURN v_claimed;
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_guest_orders_for_current_buyer() TO authenticated;
