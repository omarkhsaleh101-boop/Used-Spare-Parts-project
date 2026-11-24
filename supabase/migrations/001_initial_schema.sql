-- =============================================================================
-- Souq Al-Asli (سوق الأصلي) — Initial PostgreSQL Schema for Supabase
-- Project: Souq (bnmkyitgqwlmndhjxncp)
-- =============================================================================
-- Run this complete migration in the Supabase SQL Editor (Dashboard -> SQL Editor).
-- Designed for projects where "Automatically expose new tables" is DISABLED:
-- includes explicit schema & table GRANTs, strict Row Level Security (RLS),
-- B-tree indexes, atomic order/inventory RPCs, and Storage bucket policies.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Core Relational Tables
-- -----------------------------------------------------------------------------

-- 1a. Admin accounts (supplements primary admin email o.saleh.se@gmail.com)
CREATE TABLE IF NOT EXISTS public.admins (
  user_id    UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email      TEXT UNIQUE,
  role       TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'super_admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 1b. Buyer profiles (private per-user contact details for orders)
CREATE TABLE IF NOT EXISTS public.buyer_profiles (
  id         UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  buyer_name TEXT NOT NULL CHECK (char_length(btrim(buyer_name)) BETWEEN 2 AND 120),
  phone      TEXT NOT NULL CHECK (char_length(btrim(phone)) BETWEEN 7 AND 30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 1c. Seller store profiles (public store metadata + inventory tracking toggle)
CREATE TABLE IF NOT EXISTS public.seller_profiles (
  id              UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  seller_name     TEXT NOT NULL CHECK (char_length(btrim(seller_name)) BETWEEN 2 AND 120),
  store_name      TEXT NOT NULL CHECK (char_length(btrim(store_name)) BETWEEN 2 AND 120),
  phone           TEXT NOT NULL CHECK (char_length(btrim(phone)) BETWEEN 7 AND 30),
  governorate     TEXT CHECK (governorate IS NULL OR governorate IN ('القاهرة', 'الجيزة')),
  area            TEXT CHECK (area IS NULL OR char_length(btrim(area)) BETWEEN 2 AND 60),
  address_details TEXT CHECK (address_details IS NULL OR char_length(address_details) <= 200),
  address         TEXT NOT NULL DEFAULT '' CHECK (char_length(address) <= 300),
  track_inventory BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 1d. Spare-part marketplace listings
CREATE TABLE IF NOT EXISTS public.listings (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id          UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  seller_profile_id  UUID REFERENCES public.seller_profiles(id) ON DELETE SET NULL,
  external_key       TEXT CHECK (external_key IS NULL OR char_length(btrim(external_key)) BETWEEN 1 AND 128),
  part_name          TEXT NOT NULL CHECK (char_length(btrim(part_name)) BETWEEN 1 AND 200),
  part_number        TEXT NOT NULL DEFAULT '' CHECK (char_length(part_number) <= 100),
  make               TEXT NOT NULL CHECK (char_length(btrim(make)) BETWEEN 1 AND 100),
  model              TEXT NOT NULL CHECK (char_length(btrim(model)) BETWEEN 1 AND 100),
  year               TEXT NOT NULL DEFAULT '' CHECK (char_length(year) <= 40),
  category           TEXT NOT NULL DEFAULT '' CHECK (char_length(category) <= 100),
  subcategory        TEXT NOT NULL DEFAULT '' CHECK (char_length(subcategory) <= 100),
  source             TEXT NOT NULL DEFAULT '' CHECK (char_length(source) <= 150),
  fitment_evidence   TEXT NOT NULL DEFAULT '' CHECK (char_length(fitment_evidence) <= 500),
  condition          TEXT NOT NULL DEFAULT '' CHECK (char_length(condition) <= 150),
  price              NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (price >= 0 AND price <= 100000000),
  quantity           INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 0 AND quantity <= 100000),
  reserved_quantity  INTEGER NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0 AND reserved_quantity <= quantity),
  track_inventory    BOOLEAN NOT NULL DEFAULT false,
  warranty_days      INTEGER NOT NULL DEFAULT 14 CHECK (warranty_days >= 0 AND warranty_days <= 999),
  photo_urls         JSONB NOT NULL DEFAULT '[]'::jsonb
                       CHECK (jsonb_typeof(photo_urls) = 'array' AND jsonb_array_length(photo_urls) <= 5),
  delivery_terms     TEXT NOT NULL DEFAULT '' CHECK (char_length(delivery_terms) <= 300),
  return_terms       TEXT NOT NULL DEFAULT '' CHECK (char_length(return_terms) <= 300),
  seller_name        TEXT NOT NULL DEFAULT '' CHECK (char_length(seller_name) <= 200),
  seller_contact     TEXT NOT NULL DEFAULT '' CHECK (char_length(seller_contact) <= 60),
  seller_location    TEXT NOT NULL DEFAULT '' CHECK (char_length(seller_location) <= 200),
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  is_available       BOOLEAN NOT NULL DEFAULT true,
  last_verified_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 1e. Buyer purchase-request orders
CREATE TABLE IF NOT EXISTS public.orders (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number   TEXT UNIQUE NOT NULL CHECK (char_length(btrim(order_number)) BETWEEN 1 AND 64),
  listing_id     UUID NOT NULL REFERENCES public.listings(id) ON DELETE RESTRICT,
  seller_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  buyer_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  part_name      TEXT NOT NULL CHECK (char_length(btrim(part_name)) BETWEEN 1 AND 200),
  part_number    TEXT NOT NULL DEFAULT '' CHECK (char_length(part_number) <= 100),
  listing_make   TEXT NOT NULL DEFAULT '' CHECK (char_length(listing_make) <= 100),
  listing_model  TEXT NOT NULL DEFAULT '' CHECK (char_length(listing_model) <= 100),
  listing_year   TEXT NOT NULL DEFAULT '' CHECK (char_length(listing_year) <= 40),
  listing_price  NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (listing_price >= 0 AND listing_price <= 100000000),
  seller_name    TEXT NOT NULL DEFAULT '' CHECK (char_length(seller_name) <= 200),
  quantity       INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 10000),
  buyer_name     TEXT NOT NULL CHECK (char_length(btrim(buyer_name)) BETWEEN 1 AND 120),
  buyer_contact  TEXT NOT NULL CHECK (char_length(btrim(buyer_contact)) BETWEEN 7 AND 30),
  status         TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled', 'delivered')),
  stock_reserved BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 1f. Custom spare-part sourcing requests (public intake + admin review)
CREATE TABLE IF NOT EXISTS public.custom_requests (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  car_details      TEXT NOT NULL CHECK (char_length(btrim(car_details)) BETWEEN 3 AND 160),
  vin              TEXT CHECK (vin IS NULL OR char_length(vin) <= 40),
  part_description TEXT NOT NULL CHECK (char_length(btrim(part_description)) BETWEEN 5 AND 1000),
  whatsapp_phone   TEXT NOT NULL CHECK (whatsapp_phone ~ '^\+?[0-9]{7,20}$'),
  requester_name   TEXT CHECK (requester_name IS NULL OR char_length(requester_name) <= 120),
  status           TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'contacted', 'fulfilled', 'closed')),
  source           TEXT NOT NULL DEFAULT 'home_page'
                     CHECK (char_length(btrim(source)) BETWEEN 1 AND 40),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 2. Single-Column & Composite B-Tree Indexes
-- -----------------------------------------------------------------------------

-- Marketplace browsing, filtering, sorting, and foreign keys on listings
CREATE INDEX IF NOT EXISTS idx_listings_public_browse
  ON public.listings (status, is_available, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listings_seller_status_created
  ON public.listings (seller_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listings_seller_profile_id
  ON public.listings (seller_profile_id);

CREATE INDEX IF NOT EXISTS idx_listings_make_model_year
  ON public.listings (make, model, year);

CREATE INDEX IF NOT EXISTS idx_listings_category_subcategory
  ON public.listings (category, subcategory);

CREATE INDEX IF NOT EXISTS idx_listings_price
  ON public.listings (price);

CREATE INDEX IF NOT EXISTS idx_listings_part_number
  ON public.listings (part_number);

CREATE INDEX IF NOT EXISTS idx_listings_created_at
  ON public.listings (created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_listings_seller_external_key
  ON public.listings (seller_id, external_key)
  WHERE external_key IS NOT NULL;

-- Seller & buyer order timelines and foreign keys
CREATE INDEX IF NOT EXISTS idx_orders_seller_created
  ON public.orders (seller_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_buyer_created
  ON public.orders (buyer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_listing_id
  ON public.orders (listing_id);

CREATE INDEX IF NOT EXISTS idx_orders_status
  ON public.orders (status);

-- Seller location lookup & custom requests queue
CREATE INDEX IF NOT EXISTS idx_seller_profiles_gov_area
  ON public.seller_profiles (governorate, area);

CREATE INDEX IF NOT EXISTS idx_custom_requests_status_created
  ON public.custom_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_custom_requests_user_id
  ON public.custom_requests (user_id);

-- -----------------------------------------------------------------------------
-- 3. Auth Helper Functions & Triggers
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'o.saleh.se@gmail.com'
    OR EXISTS (
      SELECT 1
      FROM public.admins a
      WHERE a.user_id = auth.uid()
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_buyer_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    lower(coalesce(auth.jwt() ->> 'email', '')) LIKE '%@buyer-login.souqalasli.invalid'
    OR lower(coalesce(auth.jwt() -> 'user_metadata' ->> 'account_type', '')) = 'buyer'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_seller_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND NOT public.is_buyer_user();
$$;

-- Automatic updated_at maintenance
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_buyer_profiles_updated_at ON public.buyer_profiles;
CREATE TRIGGER trg_buyer_profiles_updated_at
  BEFORE UPDATE ON public.buyer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_seller_profiles_updated_at ON public.seller_profiles;
CREATE TRIGGER trg_seller_profiles_updated_at
  BEFORE UPDATE ON public.seller_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_listings_updated_at ON public.listings;
CREATE TRIGGER trg_listings_updated_at
  BEFORE UPDATE ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_orders_updated_at ON public.orders;
CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_custom_requests_updated_at ON public.custom_requests;
CREATE TRIGGER trg_custom_requests_updated_at
  BEFORE UPDATE ON public.custom_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Prevent sellers from self-approving listings or reassigning ownership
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

DROP TRIGGER IF EXISTS trg_listings_moderation_guard ON public.listings;
CREATE TRIGGER trg_listings_moderation_guard
  BEFORE INSERT OR UPDATE ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_listing_moderation_rules();

-- Backfill seller_profile_id on existing seller listings when a seller creates a profile
CREATE OR REPLACE FUNCTION public.link_seller_profile_to_listings()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.listings
  SET seller_profile_id = NEW.id
  WHERE seller_id = NEW.id
    AND seller_profile_id IS NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seller_profile_link_listings ON public.seller_profiles;
CREATE TRIGGER trg_seller_profile_link_listings
  AFTER INSERT ON public.seller_profiles
  FOR EACH ROW EXECUTE FUNCTION public.link_seller_profile_to_listings();

-- Auto-sync primary admin membership & buyer profile metadata on auth.users signup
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

  IF lower(coalesce(NEW.email, '')) LIKE '%@buyer-login.souqalasli.invalid'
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

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_auth_user_created();

-- -----------------------------------------------------------------------------
-- 4. Atomic Transactional RPCs (Order Transitions & Inventory Sync)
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

-- Single set-based SQL update to toggle inventory tracking across a seller's profile + listings
CREATE OR REPLACE FUNCTION public.sync_seller_track_inventory(
  p_track_inventory BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_seller_user() THEN
    RAISE EXCEPTION 'سجّل الدخول إلى حساب التاجر لتعديل إعدادات المخزون.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.seller_profiles
  SET track_inventory = p_track_inventory,
      updated_at = now()
  WHERE id = auth.uid();

  UPDATE public.listings
  SET track_inventory = p_track_inventory,
      quantity = CASE
        WHEN p_track_inventory AND is_available AND quantity <= 0 THEN 1
        ELSE quantity
      END,
      updated_at = now()
  WHERE seller_id = auth.uid();

  RETURN p_track_inventory;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. CRITICAL: Explicit Data API Grants ("Automatically expose new tables" OFF)
-- -----------------------------------------------------------------------------

GRANT USAGE ON SCHEMA public TO anon, authenticated;

GRANT SELECT ON TABLE public.admins TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.buyer_profiles TO authenticated;

GRANT SELECT ON TABLE public.seller_profiles TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.seller_profiles TO authenticated;

GRANT SELECT ON TABLE public.listings TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.listings TO authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE public.orders TO authenticated;

GRANT INSERT ON TABLE public.custom_requests TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.custom_requests TO authenticated;

GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_buyer_user() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_seller_user() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_order_status(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_seller_track_inventory(BOOLEAN) TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. Row Level Security (RLS) Enablement & Policies
-- -----------------------------------------------------------------------------

ALTER TABLE public.admins          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_profiles  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seller_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listings        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.custom_requests ENABLE ROW LEVEL SECURITY;

-- admins policies
DROP POLICY IF EXISTS "admins_select_self_or_admin" ON public.admins;
CREATE POLICY "admins_select_self_or_admin"
  ON public.admins FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

-- buyer_profiles policies
DROP POLICY IF EXISTS "buyer_profiles_select_own_or_admin" ON public.buyer_profiles;
CREATE POLICY "buyer_profiles_select_own_or_admin"
  ON public.buyer_profiles FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "buyer_profiles_insert_own" ON public.buyer_profiles;
CREATE POLICY "buyer_profiles_insert_own"
  ON public.buyer_profiles FOR INSERT TO authenticated
  WITH CHECK ((id = auth.uid() AND public.is_buyer_user()) OR public.is_admin());

DROP POLICY IF EXISTS "buyer_profiles_update_own" ON public.buyer_profiles;
CREATE POLICY "buyer_profiles_update_own"
  ON public.buyer_profiles FOR UPDATE TO authenticated
  USING ((id = auth.uid() AND public.is_buyer_user()) OR public.is_admin())
  WITH CHECK ((id = auth.uid() AND public.is_buyer_user()) OR public.is_admin());

DROP POLICY IF EXISTS "buyer_profiles_delete_own_or_admin" ON public.buyer_profiles;
CREATE POLICY "buyer_profiles_delete_own_or_admin"
  ON public.buyer_profiles FOR DELETE TO authenticated
  USING (id = auth.uid() OR public.is_admin());

-- seller_profiles policies
DROP POLICY IF EXISTS "seller_profiles_public_read" ON public.seller_profiles;
CREATE POLICY "seller_profiles_public_read"
  ON public.seller_profiles FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "seller_profiles_insert_own" ON public.seller_profiles;
CREATE POLICY "seller_profiles_insert_own"
  ON public.seller_profiles FOR INSERT TO authenticated
  WITH CHECK ((id = auth.uid() AND public.is_seller_user()) OR public.is_admin());

DROP POLICY IF EXISTS "seller_profiles_update_own" ON public.seller_profiles;
CREATE POLICY "seller_profiles_update_own"
  ON public.seller_profiles FOR UPDATE TO authenticated
  USING ((id = auth.uid() AND public.is_seller_user()) OR public.is_admin())
  WITH CHECK ((id = auth.uid() AND public.is_seller_user()) OR public.is_admin());

DROP POLICY IF EXISTS "seller_profiles_delete_own_or_admin" ON public.seller_profiles;
CREATE POLICY "seller_profiles_delete_own_or_admin"
  ON public.seller_profiles FOR DELETE TO authenticated
  USING (id = auth.uid() OR public.is_admin());

-- listings policies
DROP POLICY IF EXISTS "listings_public_approved_read" ON public.listings;
CREATE POLICY "listings_public_approved_read"
  ON public.listings FOR SELECT TO anon
  USING (status = 'approved' AND is_available = true);

DROP POLICY IF EXISTS "listings_authenticated_read" ON public.listings;
CREATE POLICY "listings_authenticated_read"
  ON public.listings FOR SELECT TO authenticated
  USING (
    (status = 'approved' AND is_available = true)
    OR seller_id = auth.uid()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "listings_seller_insert" ON public.listings;
CREATE POLICY "listings_seller_insert"
  ON public.listings FOR INSERT TO authenticated
  WITH CHECK (
    (public.is_seller_user() AND seller_id = auth.uid() AND status = 'pending')
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "listings_seller_or_admin_update" ON public.listings;
CREATE POLICY "listings_seller_or_admin_update"
  ON public.listings FOR UPDATE TO authenticated
  USING (
    (public.is_seller_user() AND seller_id = auth.uid())
    OR public.is_admin()
  )
  WITH CHECK (
    (public.is_seller_user() AND seller_id = auth.uid())
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "listings_seller_or_admin_delete" ON public.listings;
CREATE POLICY "listings_seller_or_admin_delete"
  ON public.listings FOR DELETE TO authenticated
  USING (
    (public.is_seller_user() AND seller_id = auth.uid())
    OR public.is_admin()
  );

-- orders policies
DROP POLICY IF EXISTS "orders_participant_or_admin_select" ON public.orders;
CREATE POLICY "orders_participant_or_admin_select"
  ON public.orders FOR SELECT TO authenticated
  USING (
    buyer_id = auth.uid()
    OR seller_id = auth.uid()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "orders_buyer_insert" ON public.orders;
CREATE POLICY "orders_buyer_insert"
  ON public.orders FOR INSERT TO authenticated
  WITH CHECK (
    public.is_buyer_user()
    AND buyer_id = auth.uid()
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

DROP POLICY IF EXISTS "orders_seller_or_admin_update" ON public.orders;
CREATE POLICY "orders_seller_or_admin_update"
  ON public.orders FOR UPDATE TO authenticated
  USING (seller_id = auth.uid() OR public.is_admin())
  WITH CHECK (seller_id = auth.uid() OR public.is_admin());

-- custom_requests policies
DROP POLICY IF EXISTS "custom_requests_public_insert" ON public.custom_requests;
CREATE POLICY "custom_requests_public_insert"
  ON public.custom_requests FOR INSERT TO anon, authenticated
  WITH CHECK (
    status = 'pending'
    AND (user_id IS NULL OR user_id = auth.uid())
  );

DROP POLICY IF EXISTS "custom_requests_owner_or_admin_select" ON public.custom_requests;
CREATE POLICY "custom_requests_owner_or_admin_select"
  ON public.custom_requests FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "custom_requests_admin_update" ON public.custom_requests;
CREATE POLICY "custom_requests_admin_update"
  ON public.custom_requests FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "custom_requests_admin_delete" ON public.custom_requests;
CREATE POLICY "custom_requests_admin_delete"
  ON public.custom_requests FOR DELETE TO authenticated
  USING (public.is_admin());

-- -----------------------------------------------------------------------------
-- 7. Supabase Storage Bucket & RLS Policies (listing-photos)
-- -----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'listing-photos',
  'listing-photos',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "listing_photos_public_read" ON storage.objects;
CREATE POLICY "listing_photos_public_read"
  ON storage.objects FOR SELECT TO anon, authenticated
  USING (bucket_id = 'listing-photos');

DROP POLICY IF EXISTS "listing_photos_seller_insert" ON storage.objects;
CREATE POLICY "listing_photos_seller_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'listing-photos'
    AND public.is_seller_user()
    AND (storage.foldername(name))[1] = 'listings'
    AND (storage.foldername(name))[2] = auth.uid()::text
  );

DROP POLICY IF EXISTS "listing_photos_seller_update" ON storage.objects;
CREATE POLICY "listing_photos_seller_update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'listing-photos'
    AND (
      (public.is_seller_user() AND (storage.foldername(name))[2] = auth.uid()::text)
      OR public.is_admin()
    )
  )
  WITH CHECK (
    bucket_id = 'listing-photos'
    AND (
      (public.is_seller_user() AND (storage.foldername(name))[2] = auth.uid()::text)
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS "listing_photos_seller_delete" ON storage.objects;
CREATE POLICY "listing_photos_seller_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'listing-photos'
    AND (
      (public.is_seller_user() AND (storage.foldername(name))[2] = auth.uid()::text)
      OR public.is_admin()
    )
  );

-- -----------------------------------------------------------------------------
-- 8. Realtime Publication Setup (Live Buyer & Seller Order Streams)
-- -----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'orders'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
  END IF;
END
$$;
