-- =============================================================================
-- Migration 015: Dynamic Seller Vehicles Synced from Verified & Active Listings
-- =============================================================================
-- Automatically derives each seller's car makes, models, and years from their
-- verified (status = 'approved') and active (is_available = TRUE) listings,
-- pushing the result onto public.seller_profiles so sellers never need to fill
-- cars & models manually one by one.
-- Strictly idempotent; safe to re-run.
-- =============================================================================

ALTER TABLE public.seller_profiles
  ADD COLUMN IF NOT EXISTS stocked_makes TEXT[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.seller_profiles
  ADD COLUMN IF NOT EXISTS stocked_models JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.seller_profiles
  ADD COLUMN IF NOT EXISTS stocked_vehicles JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'seller_profiles_stocked_vehicles_array'
      AND conrelid = 'public.seller_profiles'::regclass
  ) THEN
    ALTER TABLE public.seller_profiles
      ADD CONSTRAINT seller_profiles_stocked_vehicles_array
      CHECK (jsonb_typeof(stocked_vehicles) = 'array');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.sync_seller_profile_vehicles(p_seller_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_makes TEXT[] := '{}'::text[];
  v_models JSONB := '{}'::jsonb;
  v_vehicles JSONB := '[]'::jsonb;
BEGIN
  IF p_seller_id IS NULL THEN
    RETURN;
  END IF;

  WITH active_rows AS (
    SELECT
      lower(btrim(make)) AS make_key,
      NULLIF(btrim(model), '') AS model_key,
      NULLIF(btrim(year), '') AS year_raw
    FROM public.listings
    WHERE seller_id = p_seller_id
      AND status = 'approved'
      AND COALESCE(is_available, TRUE) = TRUE
      AND (
        COALESCE(track_inventory, FALSE) = FALSE
        OR (COALESCE(quantity, 0) - COALESCE(reserved_quantity, 0)) > 0
      )
      AND make IS NOT NULL
      AND btrim(make) <> ''
  ),
  extracted_years AS (
    SELECT
      make_key,
      model_key,
      (
        SELECT ARRAY(
          SELECT DISTINCT (m[1])::int
          FROM regexp_matches(COALESCE(year_raw, ''), '((?:19|20)[0-9]{2})', 'g') AS m
          ORDER BY 1
        )
      ) AS years_arr
    FROM active_rows
  ),
  model_agg AS (
    SELECT
      make_key,
      model_key,
      COUNT(*)::int AS parts_count,
      COALESCE(
        (
          SELECT jsonb_agg(DISTINCT y ORDER BY y)
          FROM unnest(
            ARRAY(
              SELECT unnest(years_arr)
              FROM extracted_years ey2
              WHERE ey2.make_key = extracted_years.make_key
                AND ey2.model_key = extracted_years.model_key
            )
          ) AS y
        ),
        '[]'::jsonb
      ) AS years_json
    FROM extracted_years
    WHERE model_key IS NOT NULL
    GROUP BY make_key, model_key
  ),
  make_agg AS (
    SELECT
      er.make_key,
      COUNT(*)::int AS parts_count,
      COALESCE(
        (
          SELECT jsonb_agg(DISTINCT y ORDER BY y)
          FROM unnest(
            ARRAY(
              SELECT unnest(years_arr)
              FROM extracted_years ey3
              WHERE ey3.make_key = er.make_key
            )
          ) AS y
        ),
        '[]'::jsonb
      ) AS years_json,
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'modelSlug', ma.model_key,
              'years', ma.years_json,
              'partsCount', ma.parts_count
            )
            ORDER BY ma.parts_count DESC, ma.model_key ASC
          )
          FROM model_agg ma
          WHERE ma.make_key = er.make_key
        ),
        '[]'::jsonb
      ) AS models_json,
      COALESCE(
        (
          SELECT jsonb_agg(ma.model_key ORDER BY ma.parts_count DESC, ma.model_key ASC)
          FROM model_agg ma
          WHERE ma.make_key = er.make_key
        ),
        '[]'::jsonb
      ) AS model_slugs_json
    FROM extracted_years er
    GROUP BY er.make_key
  )
  SELECT
    COALESCE(ARRAY(SELECT make_key FROM make_agg ORDER BY parts_count DESC, make_key ASC LIMIT 65), '{}'::text[]),
    COALESCE(
      (
        SELECT jsonb_object_agg(make_key, model_slugs_json)
        FROM make_agg
        WHERE jsonb_array_length(model_slugs_json) > 0
      ),
      '{}'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'makeSlug', make_key,
            'partsCount', parts_count,
            'years', years_json,
            'models', models_json
          )
          ORDER BY parts_count DESC, make_key ASC
        )
        FROM make_agg
      ),
      '[]'::jsonb
    )
  INTO v_makes, v_models, v_vehicles;

  UPDATE public.seller_profiles
  SET
    stocked_makes = v_makes,
    stocked_models = v_models,
    stocked_vehicles = v_vehicles,
    updated_at = NOW()
  WHERE id = p_seller_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_listings_sync_seller_vehicles_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.sync_seller_profile_vehicles(OLD.seller_id);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.seller_id IS DISTINCT FROM NEW.seller_id THEN
    PERFORM public.sync_seller_profile_vehicles(OLD.seller_id);
  END IF;

  PERFORM public.sync_seller_profile_vehicles(NEW.seller_id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_seller_profile_vehicles(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.trg_listings_sync_seller_vehicles_fn() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_listings_sync_seller_vehicles ON public.listings;
CREATE TRIGGER trg_listings_sync_seller_vehicles
  AFTER INSERT OR UPDATE OR DELETE ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_listings_sync_seller_vehicles_fn();

-- Backfill all existing sellers from their verified & active listings
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN SELECT id FROM public.seller_profiles LOOP
    PERFORM public.sync_seller_profile_vehicles(rec.id);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
