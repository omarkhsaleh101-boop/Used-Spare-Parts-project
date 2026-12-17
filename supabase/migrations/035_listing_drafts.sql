-- =============================================================================
-- Migration 035: Listing drafts (bulk photo listing)
-- =============================================================================
-- Adds status = 'draft' for seller bulk-photo drafts:
--   * Drafts are NEVER public: public/anon RLS already requires
--     status = 'approved' AND is_available = true, and the moderation
--     trigger forces is_available = false while a listing is a draft.
--   * A draft insert stays a draft even for verified sellers (who would
--     otherwise auto-approve on insert) — bulk creation never publishes.
--   * Drafts may have empty part_name/make/model (AI could not identify
--     them); publishing a draft (draft -> pending/approved) is rejected
--     server-side until title, price > 0, category, subcategory, make
--     and model are all filled in.
--   * Ownership is unchanged: insert/update/delete RLS already require
--     seller_id = auth.uid() (or admin); the insert policy additionally
--     allows status = 'draft' for the owning active seller.
-- Strictly idempotent; safe to re-run.
-- NOTE: apply this migration BEFORE deploying the bulk-photo UI, otherwise
-- draft inserts fail on the old status CHECK constraint.
-- =============================================================================

-- 1. Allow status = 'draft' (replace whichever CHECK guards status today)
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.listings'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
      AND pg_get_constraintdef(oid) ILIKE '%pending%'
  LOOP
    EXECUTE format('ALTER TABLE public.listings DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.listings
  ADD CONSTRAINT listings_status_check
  CHECK (status IN ('draft', 'pending', 'approved', 'rejected'));

-- 2. Drafts may leave part_name/make/model empty until review
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.listings'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ILIKE '%btrim(part_name)%'
        OR pg_get_constraintdef(oid) ILIKE '%btrim(make)%'
        OR pg_get_constraintdef(oid) ILIKE '%btrim(model)%'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.listings DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.listings
  ADD CONSTRAINT listings_part_name_check
  CHECK (char_length(part_name) <= 200 AND (status = 'draft' OR char_length(btrim(part_name)) >= 1)),
  ADD CONSTRAINT listings_make_check
  CHECK (char_length(make) <= 100 AND (status = 'draft' OR char_length(btrim(make)) >= 1)),
  ADD CONSTRAINT listings_model_check
  CHECK (char_length(model) <= 100 AND (status = 'draft' OR char_length(btrim(model)) >= 1));

-- 3. INSERT policy: owning active seller may insert a draft
DROP POLICY IF EXISTS "listings_seller_insert" ON public.listings;
CREATE POLICY "listings_seller_insert"
  ON public.listings FOR INSERT TO authenticated
  WITH CHECK (
    (
      seller_id = (SELECT auth.uid())
      AND public.is_seller_user()
      AND NOT public.is_seller_suspended((SELECT auth.uid()))
      AND (
        status IN ('draft', 'pending')
        OR (
          status = 'approved'
          AND public.is_seller_verified((SELECT auth.uid()))
        )
      )
    )
    OR (SELECT public.is_admin())
  );

-- 4. Moderation trigger: drafts stay drafts; publish is validated
CREATE OR REPLACE FUNCTION public.enforce_listing_moderation_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seller_suspended BOOLEAN := false;
  v_seller_verified  BOOLEAN := false;
  v_allow_reserved   BOOLEAN := current_setting('souq.allow_reserved_qty_update', true) IN ('true', '1');
BEGIN
  IF NEW.seller_profile_id IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.seller_profiles sp WHERE sp.id = NEW.seller_id
    ) THEN
      NEW.seller_profile_id := NEW.seller_id;
    END IF;
  END IF;

  IF auth.role() = 'service_role' OR auth.uid() IS NULL THEN
    IF NEW.status = 'draft' THEN
      NEW.is_available := false;
    END IF;
    RETURN NEW;
  END IF;

  IF public.is_admin() THEN
    IF TG_OP = 'INSERT' THEN
      NEW.reserved_quantity := 0;
    END IF;
    IF NEW.status = 'draft' THEN
      NEW.is_available := false;
    END IF;
    RETURN NEW;
  END IF;

  SELECT
    coalesce(sp.is_suspended, false),
    coalesce(sp.is_verified, false)
  INTO
    v_seller_suspended,
    v_seller_verified
  FROM public.seller_profiles sp
  WHERE sp.id = NEW.seller_id;

  IF TG_OP = 'INSERT' THEN
    NEW.seller_id := auth.uid();

    IF coalesce(v_seller_suspended, false) = true THEN
      RAISE EXCEPTION 'Your seller account is currently suspended and cannot publish new listings.'
        USING ERRCODE = '42501';
    END IF;

    -- Drafts never auto-publish, even for verified sellers.
    IF NEW.status = 'draft' THEN
      NEW.is_available := false;
    ELSIF coalesce(v_seller_verified, false) = true THEN
      NEW.status := 'approved';
    ELSE
      NEW.status := 'pending';
    END IF;

    NEW.rejection_reason := NULL;
    NEW.reserved_quantity := 0;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.seller_id IS DISTINCT FROM OLD.seller_id THEN
      RAISE EXCEPTION 'Cannot reassign listing ownership.' USING ERRCODE = '42501';
    END IF;

    IF NOT v_allow_reserved THEN
      IF NEW.reserved_quantity IS DISTINCT FROM OLD.reserved_quantity THEN
        RAISE EXCEPTION 'reserved_quantity is managed by order transitions only.' USING ERRCODE = '42501';
      END IF;

      IF NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
        NEW.rejection_reason := OLD.rejection_reason;
      END IF;

      IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF OLD.status = 'rejected'
           OR NEW.status = 'rejected'
           OR NEW.status NOT IN ('draft', 'pending', 'approved') THEN
          RAISE EXCEPTION 'Only administrators can reject listings or override rejected status.' USING ERRCODE = '42501';
        END IF;
        -- Publishing a draft requires a complete listing.
        IF OLD.status = 'draft' AND NEW.status IN ('pending', 'approved') THEN
          IF coalesce(NEW.price, 0) <= 0
             OR char_length(btrim(coalesce(NEW.part_name, ''))) = 0
             OR char_length(btrim(coalesce(NEW.category, ''))) = 0
             OR char_length(btrim(coalesce(NEW.subcategory, ''))) = 0
             OR char_length(btrim(coalesce(NEW.make, ''))) = 0
             OR char_length(btrim(coalesce(NEW.model, ''))) = 0 THEN
            RAISE EXCEPTION 'Draft is incomplete: title, price, category, part type, make and model are required before publishing.'
              USING ERRCODE = '23514';
          END IF;
        END IF;
        IF NEW.status = 'approved' AND coalesce(v_seller_verified, false) = false THEN
          NEW.status := 'pending';
        END IF;
      END IF;
    END IF;

    IF NEW.status = 'draft' THEN
      NEW.is_available := false;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

-- Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
