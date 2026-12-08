-- Record each new request and reshoot separately; do not infer historical timings.
CREATE TABLE IF NOT EXISTS public.photo_request_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  responded_at TIMESTAMPTZ,
  CHECK (responded_at IS NULL OR responded_at >= requested_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS photo_request_one_open_per_order
  ON public.photo_request_events (order_id) WHERE responded_at IS NULL;
CREATE INDEX IF NOT EXISTS photo_request_seller_responses
  ON public.photo_request_events (seller_id, responded_at DESC) WHERE responded_at IS NOT NULL;

ALTER TABLE public.photo_request_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.photo_request_events FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.track_photo_request_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.visual_status = 'awaiting_capture' THEN
      INSERT INTO public.photo_request_events (order_id, seller_id)
      VALUES (NEW.id, NEW.seller_id);
    END IF;
    RETURN NEW;
  END IF;

  -- Only the trusted proof endpoints use the service role. A seller's direct
  -- order update must not manufacture a response or a buyer reshoot.
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.visual_status = 'reshoot_requested'
     AND OLD.visual_status IS DISTINCT FROM 'reshoot_requested' THEN
    INSERT INTO public.photo_request_events (order_id, seller_id)
    VALUES (NEW.id, NEW.seller_id)
    ON CONFLICT (order_id) WHERE responded_at IS NULL DO NOTHING;
  ELSIF NEW.visual_status = 'pending_buyer_approval'
     AND OLD.visual_status IN ('awaiting_capture', 'reshoot_requested')
     AND (jsonb_array_length(NEW.inspection_photos) >= 2 OR NEW.inspection_video_url <> '') THEN
    UPDATE public.photo_request_events
    SET responded_at = clock_timestamp()
    WHERE order_id = NEW.id AND seller_id = NEW.seller_id AND responded_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.track_photo_request_event() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_track_photo_request_event ON public.orders;
CREATE TRIGGER trg_track_photo_request_event
  AFTER INSERT OR UPDATE OF visual_status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.track_photo_request_event();

CREATE OR REPLACE FUNCTION public.seller_photo_response_minutes(p_seller_id UUID)
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN count(*) >= 5
      AND percentile_cont(0.5) WITHIN GROUP (
        ORDER BY extract(epoch FROM responded_at - requested_at)
      ) <= 3600
    THEN greatest(1, ceil(
      percentile_cont(0.5) WITHIN GROUP (
        ORDER BY extract(epoch FROM responded_at - requested_at)
      ) / 60.0
    )::integer)
    ELSE NULL
  END
  FROM public.photo_request_events
  WHERE seller_id = p_seller_id
    AND responded_at >= now() - interval '90 days'
    AND responded_at <= now();
$$;

REVOKE ALL ON FUNCTION public.seller_photo_response_minutes(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_photo_response_minutes(UUID) TO service_role;
