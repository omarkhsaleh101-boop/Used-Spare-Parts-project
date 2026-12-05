-- =============================================================================
-- 018_order_delivered_timestamp.sql
-- Records an authoritative server-side `delivered_at` timestamp whenever an
-- order transitions to 'delivered' so buyers, sellers, and admins all see the
-- exact delivery timestamp in order listings and order info.
-- =============================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_orders_delivered_at
  ON public.orders (delivered_at DESC)
  WHERE delivered_at IS NOT NULL;

-- Backfill existing delivered orders with their last update / creation timestamp
UPDATE public.orders
SET delivered_at = COALESCE(updated_at, created_at)
WHERE status = 'delivered'
  AND delivered_at IS NULL;

-- Defense-in-depth trigger: ensure any transition into 'delivered' stamps delivered_at server-side
CREATE OR REPLACE FUNCTION public.set_order_delivered_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'delivered' AND NEW.delivered_at IS NULL THEN
    NEW.delivered_at := COALESCE(NEW.updated_at, now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_set_delivered_at ON public.orders;
CREATE TRIGGER trg_orders_set_delivered_at
  BEFORE INSERT OR UPDATE OF status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.set_order_delivered_at();

-- Update atomic status transition RPC to explicitly record delivered_at = now()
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

  -- Authorize reserved_quantity mutations strictly for this transaction
  PERFORM set_config('souq.allow_reserved_qty_update', 'true', true);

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
      SET status = 'delivered',
          stock_reserved = false,
          delivered_at = COALESCE(delivered_at, now()),
          updated_at = now()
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
    SET status = 'delivered',
        stock_reserved = false,
        delivered_at = COALESCE(delivered_at, now()),
        updated_at = now()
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
