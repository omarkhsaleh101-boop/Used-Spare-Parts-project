-- =============================================================================
-- Migration 036: Optional listing price (NULL = «السعر عند التواصل»)
-- =============================================================================
-- Omar's rule, standardized across every creation type: a seller may
-- publish with NO price. The UI reminds him which product(s) have no
-- price before publishing; buyers see «السعر عند التواصل».
--   * listings.price becomes nullable; NULL means "price on contact".
--   * A stored price must still be > 0 (explicit 0/negative rejected).
--   * Legacy price = 0 rows (the old "no price" sentinel) become NULL.
--   * The draft publish guard (migration 035) no longer requires price;
--     title/category/subcategory/make/model are still required.
-- Strictly idempotent; safe to re-run.
-- NOTE: apply this migration BEFORE deploying the optional-price UI,
-- otherwise publishing without a price fails on NOT NULL / the old guard.
-- =============================================================================

-- 1. Allow NULL price; any stored price must be > 0
ALTER TABLE public.listings ALTER COLUMN price DROP NOT NULL;
ALTER TABLE public.listings ALTER COLUMN price DROP DEFAULT;

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.listings'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%price%'
      AND pg_get_constraintdef(oid) NOT ILIKE '%listing_price%'
  LOOP
    EXECUTE format('ALTER TABLE public.listings DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

-- 2. Legacy sentinel: price = 0 meant "no price" (before the new CHECK)
UPDATE public.listings SET price = NULL WHERE price = 0;

ALTER TABLE public.listings
  ADD CONSTRAINT listings_price_check
  CHECK (price IS NULL OR (price > 0 AND price <= 100000000));

-- 3. Moderation trigger: same as migration 035, publish guard without price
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
          IF char_length(btrim(coalesce(NEW.part_name, ''))) = 0
             OR char_length(btrim(coalesce(NEW.category, ''))) = 0
             OR char_length(btrim(coalesce(NEW.subcategory, ''))) = 0
             OR char_length(btrim(coalesce(NEW.make, ''))) = 0
             OR char_length(btrim(coalesce(NEW.model, ''))) = 0 THEN
            RAISE EXCEPTION 'Draft is incomplete: title, category, part type, make and model are required before publishing.'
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
