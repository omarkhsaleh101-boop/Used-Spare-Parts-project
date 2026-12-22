// Orders domain API extracted from supabase-client.js (Phase 5A).
// Public symbols are re-exported by the supabase-client.js barrel.
import { apiUrl } from '../../shared/lib/api-client.js';
import { DEFAULT_CONNECTION_LIMITS, DEFAULT_TIMEOUTS, fetchWithTimeout } from '../../shared/lib/network-guards.js';
import { isConsumablePart } from '../../shared/lib/product-categories.js';
import { normalizeEngineCC } from '../../data/engineDisplacements.js';
import { getOrderNumber } from './order-number.js';
import { normalizeVisualStatus, sanitizeInspectionMediaUrl, sanitizeInspectionPhotoList } from './order-visual-proof.js';
import { auth, ensureSellerAuth, getAccessToken, getCurrentSellerAccessToken, isBuyerEmail, isUuid, mapSupabaseError, runDbOperation, supabase } from '../auth/auth-api.js';
import { invalidateApprovedListingsCache } from '../listings/listings-api.js';

export function mapOrderRowToClient(row) {
  if (!row) return null;
  const joinedListing = Array.isArray(row.listing) ? row.listing[0] : (row.listing || null);
  const normalizedStatus = String(row.status || 'pending').trim().toLowerCase();
  const isDelivered = normalizedStatus === 'delivered' || normalizedStatus === 'completed';
  return {
    id: row.id,
    orderNumber: row.order_number || '',
    listingId: row.listing_id || '',
    sellerId: row.seller_id || '',
    buyerId: row.buyer_id || '',
    partName: row.part_name || joinedListing?.part_name || '',
    partNumber: '',
    priceType: row.price_type === 'trade' ? 'trade' : 'retail',
    cartGroupId: row.cart_group_id || null,
    listingMake: row.listing_make || joinedListing?.make || '',
    listingModel: row.listing_model || joinedListing?.model || '',
    listingYear: row.listing_year || joinedListing?.year || '',
    listingEngineCC: normalizeEngineCC(row.listing_engine_cc ?? row.listingEngineCC ?? joinedListing?.engine_cc ?? '') || null,
    listingPosition: row.listing_position || row.listingPosition || joinedListing?.position || '',
    listingPrice: Number(row.listing_price ?? joinedListing?.price ?? 0),
    listingPartType: String(row.listingPartType || joinedListing?.part_type || '').trim(),
    listingCondition: String(row.listingCondition || joinedListing?.condition || '').trim(),
    listingCategory: String(row.listingCategory || joinedListing?.category || '').trim(),
    isConsumable: Boolean(row.isConsumable ?? isConsumablePart(row.part_name || joinedListing?.part_name || '', joinedListing?.category || '')),
    sellerName: row.seller_name || joinedListing?.seller_name || '',
    sellerContact: joinedListing?.seller_contact || '',
    sellerPhone: String(row.seller_phone || joinedListing?.seller_contact || '').trim(),
    quantity: Number(row.quantity ?? 1),
    buyerName: row.buyer_name || '',
    buyerContact: row.buyer_contact || '',
    governorate: row.governorate || '',
    addressNotes: row.address_notes || '',
    shippingStatus: row.shipping_status || (isDelivered ? 'delivered' : (normalizedStatus === 'cancelled' || normalizedStatus === 'declined' ? 'cancelled' : 'pending_confirmation')),
    trackingCode: row.tracking_code || '',
    monitoringNotes: row.monitoring_notes || '',
    visualStatus: normalizeVisualStatus(row.visual_status ?? row.visualStatus),
    inspectionPhotos: sanitizeInspectionPhotoList(row.inspection_photos ?? row.inspectionPhotos ?? []),
    inspectionVideoUrl: sanitizeInspectionMediaUrl(row.inspection_video_url ?? row.inspectionVideoUrl ?? '', { allowVideoDataUrl: true }),
    workerName: String(row.worker_name ?? row.workerName ?? '').trim(),
    visualUpdatedAt: row.visual_updated_at || row.visualUpdatedAt || null,
    buyerDecisionAt: row.buyer_decision_at || row.buyerDecisionAt || null,
    isGuestOrder: !row.buyer_id,
    status: row.status || 'pending',
    stockReserved: Boolean(row.stock_reserved),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    deliveredAt: row.delivered_at || (isDelivered ? (row.updated_at || null) : null)
  };
}

// ---------------------------------------------------------------------------
// Orders Queries, Realtime Subscriptions & Atomic Transitions
// ---------------------------------------------------------------------------

const ORDER_WITH_LISTING_SELECT = `
  *,
  listing:listings (
    part_name,
      part_type,
    condition,
    category,
    make,
    model,
    year,
    engine_cc,
    position,
    price,
    photo_urls,
    seller_name,
    seller_contact
  )
`;

export async function fetchSellerOrders(sellerId) {
  if (!sellerId) return [];
  const { data, error } = await runDbOperation(
    () => supabase
      .from('orders')
      .select(ORDER_WITH_LISTING_SELECT)
      .eq('seller_id', sellerId)
      .order('created_at', { ascending: false })
      .limit(DEFAULT_CONNECTION_LIMITS.maxOrdersQueryLimit),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-seller-orders' }
  );
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحميل طلبات الشراء.');
  }
  return (data || []).map(mapOrderRowToClient);
}

export async function claimGuestOrdersForBuyer() {
  try {
    const token = await getAccessToken();
    if (!token) return { claimedCount: 0 };
    const response = await fetch(apiUrl('/api/buyer/claim-guest-orders'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      }
    });
    if (!response.ok) return { claimedCount: 0 };
    return await response.json();
  } catch {
    return { claimedCount: 0 };
  }
}

async function fetchBuyerOrders(buyerId) {
  if (!buyerId) return [];
  // Prefer the authenticated server endpoint which automatically claims any
  // prior guest orders placed with the buyer's verified mobile number.
  try {
    const token = await getAccessToken();
    if (token) {
      const response = await fetch(apiUrl('/api/buyer/orders'), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`
        }
      });
      if (response.ok) {
        const payload = await response.json();
        if (Array.isArray(payload?.orders)) {
          return payload.orders;
        }
      }
    }
  } catch {
    // Fall back to direct Supabase query below
  }

  const { data, error } = await runDbOperation(
    () => supabase
      .from('orders')
      .select(ORDER_WITH_LISTING_SELECT)
      .eq('buyer_id', buyerId)
      .order('created_at', { ascending: false })
      .limit(DEFAULT_CONNECTION_LIMITS.maxOrdersQueryLimit),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-buyer-orders' }
  );
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحميل طلباتك.');
  }
  return (data || []).map(mapOrderRowToClient);
}

function subscribeOrdersChannel({ role, userId, fetcher, onUpdate, onError, debounceMs = 150 }) {
  let active = true;
  let requestSeq = 0;
  let debounceTimer = null;

  const refresh = async () => {
    const seq = ++requestSeq;
    try {
      const orders = await fetcher(userId);
      if (active && seq === requestSeq) onUpdate(orders);
    } catch (err) {
      if (active && seq === requestSeq) onError?.(err);
    }
  };

  const scheduleRefresh = () => {
    if (!active) return;
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (active) refresh();
    }, debounceMs);
  };

  refresh();

  const column = role === 'seller' ? 'seller_id' : 'buyer_id';
  const channelName = `orders_${role}_${userId}_${Math.random().toString(36).slice(2, 8)}`;
  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'orders',
        filter: `${column}=eq.${userId}`
      },
      scheduleRefresh
    )
    .subscribe();

  return () => {
    active = false;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    try {
      Promise.resolve(supabase.removeChannel(channel)).catch(() => {});
    } catch {
      // Ignore cleanup errors
    }
  };
}

export function subscribeBuyerOrders(buyerId, onUpdate, onError) {
  return subscribeOrdersChannel({
    role: 'buyer',
    userId: buyerId,
    fetcher: fetchBuyerOrders,
    onUpdate,
    onError
  });
}

export function subscribeSellerOrders(sellerId, onUpdate, onError) {
  return subscribeOrdersChannel({
    role: 'seller',
    userId: sellerId,
    fetcher: fetchSellerOrders,
    onUpdate,
    onError
  });
}

export async function createOrderRequest(listing, { buyerName, buyerContact, quantity, cartGroupId = null, governorate = '', addressNotes = '', engineCC = '' }) {
  const user = auth.currentUser;
  if (!user || user.isAnonymous || !isBuyerEmail(user.email)) {
    throw new Error('سجّل الدخول إلى حساب المشتري أولاً لإرسال طلب شراء.');
  }

  const normalizedName = String(buyerName || '').trim();
  const normalizedContact = String(buyerContact || '').trim();
  const qty = Number(quantity);

  if (!listing?.id || !isUuid(listing.id)) {
    throw new Error('لا يمكن إرسال طلب شراء لهذا الإعلان التجريبي.');
  }
  if (!listing?.sellerId || !isUuid(listing.sellerId)) {
    throw new Error('تعذر تحديد بيانات التاجر لهذا الإعلان.');
  }
  if (listing?.sellerIsVerified !== true) {
    throw new Error('لا يمكن إرسال طلب شراء لهذا التاجر قبل توثيق حسابه من الإدارة.');
  }
  if (!normalizedName || normalizedName.length > 120) {
    throw new Error('أدخل اسمًا صحيحًا.');
  }
  if (!/^\+?[\d\s()-]{7,20}$/.test(normalizedContact)) {
    throw new Error('أدخل رقم هاتف صحيحًا.');
  }
  if (!Number.isInteger(qty) || qty < 1 || qty > 10000) {
    throw new Error('أدخل كمية صحيحة أكبر من صفر.');
  }

  const idempotencyKey = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const token = await getAccessToken();

  const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey };
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(apiUrl('/api/orders/request'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      listingId: listing.id,
      buyerName: normalizedName,
      buyerPhone: normalizedContact,
      governorate: governorate || '',
      addressNotes: addressNotes || '',
      quantity: qty,
      ...(engineCC ? { engineCC } : {}),
      ...(cartGroupId && isUuid(cartGroupId) ? { cartGroupId } : {})
    })
  });

  const responseData = await response.json().catch(() => ({}));
  if (!response.ok || !responseData?.order) {
    throw new Error(responseData?.error || 'تعذر إرسال طلب الشراء.');
  }

  const createdOrder = responseData.order;
  createdOrder.orderNumber = getOrderNumber(createdOrder);
  return createdOrder;
}

export async function createSellerManualOrder(orderPayload = {}) {
  await ensureSellerAuth();
  const token = await getAccessToken();
  if (!token) throw new Error('سجّل الدخول بحساب التاجر أولاً لإضافة الطلب.');
  const res = await fetch(apiUrl('/api/seller/orders'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(orderPayload)
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر حفظ الطلب الجديد.');
  }
  const createdOrder = payload?.order || null;
  if (createdOrder) {
    createdOrder.orderNumber = getOrderNumber(createdOrder);
  }
  return {
    order: createdOrder,
    storedInOrdersTable: Boolean(payload?.storedInOrdersTable)
  };
}

export async function updateOrderStatus(orderId, status) {
  await ensureSellerAuth();
  const normalizedStatus = String(status || '').trim().toLowerCase();
  const { data, error } = await runDbOperation(
    () => supabase.rpc('transition_order_status', {
      p_order_id: orderId,
      p_new_status: normalizedStatus
    }),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:transition-order-status' }
  );

  if (error) {
    const msg = String(error.message || '').toLowerCase();
    const mayBeFallbackOrder =
      msg.includes('not found') ||
      msg.includes('غير موجود') ||
      msg.includes('no rows') ||
      error.code === 'PGRST116';
    if (mayBeFallbackOrder) {
      const token = await getAccessToken();
      if (token) {
        const res = await fetch(apiUrl(`/api/seller/orders/${encodeURIComponent(orderId)}/status`), {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ status: normalizedStatus })
        });
        const payload = await res.json().catch(() => ({}));
        if (res.ok && payload?.order) {
          invalidateApprovedListingsCache();
          return {
            order: payload.order,
            remainingQuantity: null,
            remainingReserved: null,
            remainingAvailable: null,
            stockTracked: Boolean(payload.stockTracked)
          };
        }
        if (payload?.error) {
          throw new Error(payload.error);
        }
      }
    }
    throw mapSupabaseError(error, 'تعذر تحديث حالة الطلب.');
  }

  invalidateApprovedListingsCache();
  return {
    order: data?.order ? mapOrderRowToClient(data.order) : null,
    remainingQuantity: data?.remainingQuantity ?? null,
    remainingReserved: data?.remainingReserved ?? null,
    remainingAvailable: data?.remainingAvailable ?? null,
    stockTracked: Boolean(data?.stockTracked)
  };
}

export async function updateOrderShippingStatus(orderId, shippingStatus) {
  await ensureSellerAuth();
  const token = await getAccessToken();
  if (!token) throw new Error('سجّل الدخول أولاً لتحديث حالة الشحن.');
  const res = await fetch(apiUrl(`/api/seller/orders/${encodeURIComponent(orderId)}/shipping`), {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ shippingStatus: String(shippingStatus || '').trim().toLowerCase() })
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر تحديث حالة الشحن.');
  }
  // Server returns the already-normalized (camelCase) order payload.
  return { order: payload?.order || null };
}

// ---------------------------------------------------------------------------
// Rating Score & Review Moderation Client API
// ---------------------------------------------------------------------------

export async function submitSellerRating({ orderId, rating, reviewText = '' } = {}) {
  const accessToken = await getCurrentSellerAccessToken();
  if (!accessToken) {
    throw new Error('يرجى تسجيل الدخول بحساب المشتري أولاً.');
  }
  const res = await fetchWithTimeout('/api/ratings/seller', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      orderId: String(orderId || '').trim(),
      rating: Number(rating),
      reviewText: String(reviewText ?? '').trim()
    }),
    timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر حفظ تقييم التاجر.');
  }
  return payload;
}

export async function submitBuyerRating({ orderId, rating } = {}) {
  const accessToken = await getCurrentSellerAccessToken();
  if (!accessToken) {
    throw new Error('يرجى تسجيل الدخول بحساب التاجر أولاً.');
  }
  const res = await fetchWithTimeout('/api/ratings/buyer', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      orderId: String(orderId || '').trim(),
      rating: Number(rating)
    }),
    timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر حفظ تقييم المشتري.');
  }
  return payload;
}

export async function fetchMyOrderRatings() {
  const accessToken = await getCurrentSellerAccessToken();
  if (!accessToken) {
    return {
      sellerRatingsByOrderId: {},
      buyerRatingsByOrderId: {},
      mySellerRatingSummary: { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
      myBuyerRatingSummary: { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
      buyerSummariesById: {}
    };
  }
  const res = await fetchWithTimeout('/api/ratings/my-orders', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json'
    },
    timeoutMs: DEFAULT_TIMEOUTS.dbReadMs
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || 'تعذر تحميل التقييمات.');
  }
  return {
    sellerRatingsByOrderId: payload?.sellerRatingsByOrderId || {},
    buyerRatingsByOrderId: payload?.buyerRatingsByOrderId || {},
    mySellerRatingSummary: payload?.mySellerRatingSummary || { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
    myBuyerRatingSummary: payload?.myBuyerRatingSummary || { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
    buyerSummariesById: payload?.buyerSummariesById || {}
  };
}

export async function fetchSellerPublicReviews(sellerId) {
  const empty = {
    sellerId: String(sellerId || ''),
    summary: { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
    reviews: [],
    photoResponseMinutes: null
  };
  if (!sellerId || !isUuid(sellerId)) return empty;
  try {
    const res = await fetchWithTimeout(`/api/sellers/${encodeURIComponent(sellerId)}/reviews`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: DEFAULT_TIMEOUTS.dbReadMs
    });
    if (!res.ok) return empty;
    const payload = await res.json().catch(() => null);
    if (!payload || typeof payload !== 'object') return empty;
    return {
      sellerId: String(payload.sellerId || sellerId),
      summary: payload.summary || empty.summary,
      reviews: Array.isArray(payload.reviews) ? payload.reviews : [],
      photoResponseMinutes: payload.photoResponseMinutes ?? null
    };
  } catch {
    return empty;
  }
}
