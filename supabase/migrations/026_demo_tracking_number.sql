-- Test tracking numbers are isolated from real orders and courier tracking.
ALTER TABLE public.demo_checkout_orders
  ADD COLUMN tracking_number TEXT
  CHECK (tracking_number IS NULL OR tracking_number ~ '^DEMO-[A-Z0-9-]{1,60}$');

CREATE OR REPLACE FUNCTION public.demo_link_shipment(
  p_order_id UUID, p_seller_id UUID, p_tracking_number TEXT
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o public.orders%ROWTYPE; d public.demo_checkout_orders%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  SELECT * INTO d FROM public.demo_checkout_orders WHERE order_id = p_order_id FOR UPDATE;
  IF o.id IS NULL OR p_seller_id IS NULL OR o.seller_id IS DISTINCT FROM p_seller_id
     OR o.status IN ('cancelled', 'declined', 'delivered', 'completed')
     OR o.visual_status IS DISTINCT FROM 'buyer_approved' OR d.paid_at IS NULL
     OR p_tracking_number IS NULL OR p_tracking_number !~ '^DEMO-[A-Z0-9-]{1,60}$' THEN
    RAISE EXCEPTION 'لا يمكن ربط رقم التتبع التجريبي.';
  END IF;
  IF d.shipment_started_at IS NOT NULL THEN
    IF d.tracking_number IS NOT DISTINCT FROM p_tracking_number THEN RETURN; END IF;
    RAISE EXCEPTION 'تم تسجيل شحنة تجريبية لهذا الطلب بالفعل.';
  END IF;
  UPDATE public.demo_checkout_orders
    SET tracking_number = p_tracking_number, shipment_started_at = now()
    WHERE order_id = p_order_id;
END $$;

REVOKE ALL ON FUNCTION public.demo_link_shipment(UUID,UUID,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_link_shipment(UUID,UUID,TEXT) TO service_role;
