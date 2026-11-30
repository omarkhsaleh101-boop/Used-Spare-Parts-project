-- =============================================================================
-- Migration 011: Seller Stocked Makes/Models & Custom Request Seller Assignment
-- =============================================================================
-- 1. Adds stocked_makes (TEXT[]) and stocked_models (JSONB) to public.seller_profiles
--    so sellers can declare which car makes (and optional specific models) they stock.
-- 2. Adds assigned_seller_id, assigned_at, assigned_by, seller_response_status,
--    and seller_response_note to public.custom_requests so admins can route special
--    part requests directly to a specific seller's dashboard.
-- 3. Adds RLS policies & an update-enforcement trigger so assigned sellers can view
--    and respond to their assigned requests without modifying buyer or admin fields.
-- 4. Strictly idempotent; safe to re-run.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Seller Stocked Vehicles (Makes & Optional Models)
-- -----------------------------------------------------------------------------
ALTER TABLE public.seller_profiles
  ADD COLUMN IF NOT EXISTS stocked_makes TEXT[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.seller_profiles
  ADD COLUMN IF NOT EXISTS stocked_models JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'seller_profiles_stocked_makes_limit'
      AND conrelid = 'public.seller_profiles'::regclass
  ) THEN
    ALTER TABLE public.seller_profiles
      ADD CONSTRAINT seller_profiles_stocked_makes_limit
      CHECK (cardinality(stocked_makes) <= 65);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'seller_profiles_stocked_models_object'
      AND conrelid = 'public.seller_profiles'::regclass
  ) THEN
    ALTER TABLE public.seller_profiles
      ADD CONSTRAINT seller_profiles_stocked_models_object
      CHECK (jsonb_typeof(stocked_models) = 'object');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_seller_profiles_stocked_makes
  ON public.seller_profiles USING GIN (stocked_makes);

-- -----------------------------------------------------------------------------
-- 2. Custom Requests -> Specific Seller Assignment
-- -----------------------------------------------------------------------------
ALTER TABLE public.custom_requests
  ADD COLUMN IF NOT EXISTS assigned_seller_id UUID REFERENCES public.seller_profiles(id) ON DELETE SET NULL;

ALTER TABLE public.custom_requests
  ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ;

ALTER TABLE public.custom_requests
  ADD COLUMN IF NOT EXISTS assigned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.custom_requests
  ADD COLUMN IF NOT EXISTS seller_response_status TEXT NOT NULL DEFAULT 'new';

ALTER TABLE public.custom_requests
  ADD COLUMN IF NOT EXISTS seller_response_note TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'custom_requests_seller_response_status_check'
      AND conrelid = 'public.custom_requests'::regclass
  ) THEN
    ALTER TABLE public.custom_requests
      ADD CONSTRAINT custom_requests_seller_response_status_check
      CHECK (seller_response_status IN ('new', 'reviewing', 'available', 'unavailable', 'fulfilled'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'custom_requests_seller_response_note_len'
      AND conrelid = 'public.custom_requests'::regclass
  ) THEN
    ALTER TABLE public.custom_requests
      ADD CONSTRAINT custom_requests_seller_response_note_len
      CHECK (seller_response_note IS NULL OR char_length(seller_response_note) <= 500);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_custom_requests_assigned_seller
  ON public.custom_requests (assigned_seller_id, assigned_at DESC, created_at DESC)
  WHERE assigned_seller_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 3. Security Trigger: Assigned Sellers Can Only Update Their Response Fields
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_custom_request_update_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Service-role / SQL migrations (auth.uid() IS NULL) and admins have full update rights
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  -- Must be the assigned seller
  IF OLD.assigned_seller_id IS NULL OR OLD.assigned_seller_id <> auth.uid() OR NOT public.is_seller_user() THEN
    RAISE EXCEPTION 'Only administrators or the assigned seller may update this custom request.'
      USING ERRCODE = '42501';
  END IF;

  -- Block tampering with buyer, assignment, or admin-only columns
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.car_details IS DISTINCT FROM OLD.car_details
     OR NEW.vin IS DISTINCT FROM OLD.vin
     OR NEW.part_description IS DISTINCT FROM OLD.part_description
     OR NEW.whatsapp_phone IS DISTINCT FROM OLD.whatsapp_phone
     OR NEW.requester_name IS DISTINCT FROM OLD.requester_name
     OR NEW.source IS DISTINCT FROM OLD.source
     OR NEW.admin_notes IS DISTINCT FROM OLD.admin_notes
     OR NEW.assigned_seller_id IS DISTINCT FROM OLD.assigned_seller_id
     OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at
     OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'Sellers may only update seller response status, response note, or mark contacted/fulfilled.'
      USING ERRCODE = '42501';
  END IF;

  -- Non-admin sellers may only advance overall status to contacted or fulfilled (or leave unchanged)
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('contacted', 'fulfilled') THEN
    RAISE EXCEPTION 'Sellers may only set request status to contacted or fulfilled.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_custom_requests_enforce_update_rules ON public.custom_requests;
CREATE TRIGGER trg_custom_requests_enforce_update_rules
  BEFORE UPDATE ON public.custom_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_custom_request_update_rules();

-- -----------------------------------------------------------------------------
-- 4. RLS Policies & Grants for Assigned Sellers
-- -----------------------------------------------------------------------------
GRANT SELECT, UPDATE ON TABLE public.custom_requests TO authenticated;

DROP POLICY IF EXISTS "custom_requests_assigned_seller_read" ON public.custom_requests;
CREATE POLICY "custom_requests_assigned_seller_read"
  ON public.custom_requests
  FOR SELECT
  TO authenticated
  USING (
    assigned_seller_id = (SELECT auth.uid())
    AND public.is_seller_user()
  );

DROP POLICY IF EXISTS "custom_requests_assigned_seller_update" ON public.custom_requests;
CREATE POLICY "custom_requests_assigned_seller_update"
  ON public.custom_requests
  FOR UPDATE
  TO authenticated
  USING (
    assigned_seller_id = (SELECT auth.uid())
    AND public.is_seller_user()
  )
  WITH CHECK (
    assigned_seller_id = (SELECT auth.uid())
    AND public.is_seller_user()
  );

-- Enable Realtime notifications on custom_requests so assigned sellers receive new requests live
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.custom_requests;
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
