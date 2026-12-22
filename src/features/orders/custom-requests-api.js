// Custom spare-part requests API extracted from supabase-client.js (Phase 5A).
// Public symbols are re-exported by the supabase-client.js barrel.
import { apiUrl } from '../../shared/lib/api-client.js';
import { DEFAULT_TIMEOUTS, fetchWithTimeout } from '../../shared/lib/network-guards.js';
import { buildCustomRequestPayload } from '../orders/custom-requests.js';
import { auth, getAccessToken, getCurrentSellerAccessToken, isAuthenticatedSellerUser, isUuid, listingWriteActionLimiter, mapSupabaseError, runDbOperation, supabase } from '../auth/auth-api.js';
import { generateProductUuid, isMissingVerifiedColumnError, isSchemaPendingError } from '../listings/listings-api.js';

export function mapCustomRequestToRow(payload = {}) {
  const row = {
    car_details: String(payload.carDetails || '').trim(),
    part_description: String(payload.partDescription || '').trim(),
    whatsapp_phone: String(payload.whatsappPhone || '').trim(),
    status: 'pending',
    source: String(payload.source || 'home_page').trim()
  };
  if (payload.vin) row.vin = String(payload.vin).trim();
  if (payload.requesterName) row.requester_name = String(payload.requesterName).trim();
  if (payload.userId && isUuid(payload.userId)) row.user_id = payload.userId;
  return row;
}

// ---------------------------------------------------------------------------
// Custom Spare-Part Requests
// ---------------------------------------------------------------------------

export async function submitCustomRequest(input) {
  const rate = listingWriteActionLimiter.check('custom-request');
  if (!rate.allowed) {
    throw new Error('تم إرسال طلبات كثيرة خلال وقت قصير. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.');
  }

  const payload = buildCustomRequestPayload(input, auth.currentUser);

  // Prefer the server-side rate-limited endpoint when running with Express backend
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
      const accessToken = await getAccessToken();
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
      const response = await fetch(apiUrl('/api/custom-requests'), {
        method: 'POST',
        headers,
        body: JSON.stringify(input || {})
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data?.id) {
        return {
          id: data.id,
          referenceCode: data.referenceCode || String(data.id).replace(/-/g, '').slice(0, 8).toUpperCase(),
          ...payload
        };
      }
      if (response.status === 429 || response.status === 400 || response.status === 403) {
        throw new Error(data?.error || 'تعذر حفظ طلبك حالياً. يرجى المحاولة مرة أخرى.');
      }
      if (response.status !== 503) {
        throw new Error(data?.error || 'تعذر حفظ طلبك حالياً. يرجى المحاولة مرة أخرى.');
      }
    } catch (apiErr) {
      // Only fall back to direct Supabase insert on static hosts or when server returns 503
      if (apiErr && apiErr.name !== 'TypeError') {
        throw apiErr;
      }
    }
  }

  const row = mapCustomRequestToRow(payload);
  // Generate UUID client-side so users who only have INSERT/RPC access don't need `.select()`.
  const requestId = generateProductUuid();
  row.id = requestId;

  const isSignedInUser = Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
  let savedId = requestId;

  if (isSignedInUser) {
    const { error } = await runDbOperation(
      () => supabase.from('custom_requests').insert(row),
      { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:create-custom-request' }
    );
    if (!error) {
      return {
        id: savedId,
        referenceCode: savedId.replace(/-/g, '').slice(0, 8).toUpperCase(),
        ...payload
      };
    }
    // If direct insert was rejected by RLS/permissions, try the rate-limited public RPC below
    if (String(error.code || '') !== '42501') {
      throw mapSupabaseError(error, 'تعذر حفظ طلبك حالياً. يرجى المحاولة مرة أخرى.');
    }
  }

  // Try the rate-limited SQL RPC (works for both guests and signed-in users when 008 is applied)
  const { data: rpcId, error: rpcError } = await runDbOperation(
    () => supabase.rpc('submit_public_custom_request', {
      p_car_details: payload.carDetails,
      p_part_description: payload.partDescription,
      p_whatsapp_phone: payload.whatsappPhone,
      p_vin: payload.vin || null,
      p_requester_name: payload.requesterName || null,
      p_source: payload.source || 'home_page'
    }),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:rpc-submit-custom-request' }
  );

  if (!rpcError && rpcId) {
    savedId = String(rpcId);
    return {
      id: savedId,
      referenceCode: savedId.replace(/-/g, '').slice(0, 8).toUpperCase(),
      ...payload
    };
  }

  // Legacy fallback for pre-006 databases where direct anon INSERT is still permitted
  const { error: directErr } = await runDbOperation(
    () => supabase.from('custom_requests').insert(row),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:create-custom-request-legacy' }
  );
  if (directErr) {
    if (String(rpcError?.code || '') === 'P0001') {
      throw new Error('تم إرسال طلبات كثيرة خلال وقت قصير. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.');
    }
    if (String(directErr.code || '') === '42501' && !isSignedInUser) {
      throw new Error('تعذر إرسال الطلب كزائر حالياً. يرجى تسجيل الدخول وإعادة المحاولة (أو تشغيل ملف الترحيل 008 في Supabase).');
    }
    throw mapSupabaseError(directErr, 'تعذر حفظ طلبك حالياً. يرجى المحاولة مرة أخرى.');
  }

  return {
    id: savedId,
    referenceCode: savedId.replace(/-/g, '').slice(0, 8).toUpperCase(),
    ...payload
  };
}

export function mapCustomRequestRowToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id || null,
    carDetails: row.car_details || '',
    vin: row.vin || '',
    partDescription: row.part_description || '',
    whatsappPhone: row.whatsapp_phone || '',
    requesterName: row.requester_name || '',
    status: row.status || 'pending',
    source: row.source || 'home_page',
    assignedSellerId: row.assigned_seller_id || null,
    assignedAt: row.assigned_at || null,
    assignedBy: row.assigned_by || null,
    sellerResponseStatus: row.seller_response_status || 'new',
    sellerResponseNote: row.seller_response_note || '',
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

let assignedRequestsSchemaSupported = null;

export async function fetchSellerAssignedCustomRequests(sellerId = auth.currentUser?.uid) {
  if (!sellerId || !isUuid(sellerId)) return [];
  if (assignedRequestsSchemaSupported === false) return [];

  // Prefer the authenticated server endpoint when querying the signed-in seller's own requests
  // so assigned requests load reliably even if client-side RLS policies or buyer/seller profile overlap interfere.
  if (typeof fetch === 'function' && auth.currentUser?.uid && sellerId === auth.currentUser.uid) {
    const accessToken = await getCurrentSellerAccessToken();
    if (accessToken) {
      try {
        const res = await fetchWithTimeout('/api/seller/custom-requests', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json'
          },
          timeoutMs: DEFAULT_TIMEOUTS.dbReadMs
        });
        if (res.ok) {
          const payload = await res.json().catch(() => ({}));
          if (payload?.schemaPending) {
            assignedRequestsSchemaSupported = false;
            return [];
          }
          assignedRequestsSchemaSupported = true;
          const rows = Array.isArray(payload?.requests) ? payload.requests : [];
          return rows.map(mapCustomRequestRowToClient);
        }
        // Only fall through to direct PostgREST when server admin client is unconfigured (503) or route absent (404)
        if (res.status !== 503 && res.status !== 404) {
          const errPayload = await res.json().catch(() => ({}));
          if (res.status === 401 || res.status === 403) {
            // Fall through once in case direct RLS allows it
          } else {
            throw new Error(errPayload?.error || 'تعذر تحميل الطلبات الخاصة المحولة لك.');
          }
        }
      } catch (apiErr) {
        if (apiErr?.code !== 'network/timeout') {
          // Fall through to direct PostgREST query
        }
      }
    }
  }

  const { data, error } = await runDbOperation(
    () => supabase
      .from('custom_requests')
      .select('id, user_id, car_details, vin, part_description, whatsapp_phone, requester_name, status, source, assigned_seller_id, assigned_at, seller_response_status, seller_response_note, created_at, updated_at')
      .eq('assigned_seller_id', sellerId)
      .order('assigned_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(200),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:fetch-seller-assigned-requests' }
  );

  if (error) {
    if (isMissingVerifiedColumnError(error) || isSchemaPendingError(error)) {
      assignedRequestsSchemaSupported = false;
      return [];
    }
    throw mapSupabaseError(error, 'تعذر تحميل الطلبات الخاصة المحولة لك.');
  }

  assignedRequestsSchemaSupported = true;
  return (Array.isArray(data) ? data : []).map(mapCustomRequestRowToClient);
}

export function subscribeSellerAssignedCustomRequests(sellerId, onUpdate, onError) {
  if (!sellerId || !isUuid(sellerId)) {
    onUpdate?.([]);
    return () => {};
  }

  let isActive = true;
  let channel = null;
  let pollTimer = null;

  const load = async () => {
    try {
      const items = await fetchSellerAssignedCustomRequests(sellerId);
      if (isActive) onUpdate?.(items);
      return assignedRequestsSchemaSupported === true;
    } catch (err) {
      if (isActive) onError?.(err);
      return false;
    }
  };

  load().then((supported) => {
    if (!isActive || !supported) return;
    try {
      channel = supabase
        .channel(`seller-custom-requests-${sellerId}-${Date.now()}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'custom_requests',
            filter: `assigned_seller_id=eq.${sellerId}`
          },
          () => {
            load();
          }
        )
        .subscribe();
    } catch (subErr) {
      console.warn('Realtime subscription for seller custom requests unavailable:', subErr?.message || subErr);
    }
    if (typeof setInterval === 'function') {
      pollTimer = setInterval(() => {
        if (isActive && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) {
          load();
        }
      }, 30000);
    }
  });

  return () => {
    isActive = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (channel) {
      supabase.removeChannel(channel);
      channel = null;
    }
  };
}

const VALID_SELLER_REQUEST_RESPONSE_STATUSES = new Set([
  'new',
  'reviewing',
  'available',
  'unavailable',
  'fulfilled'
]);

export async function updateSellerCustomRequestResponse(requestId, { responseStatus, responseNote } = {}) {
  const user = auth.currentUser;
  if (!isAuthenticatedSellerUser(user)) {
    throw new Error('سجّل الدخول إلى حساب التاجر للرد على الطلبات الخاصة.');
  }
  if (!requestId || !isUuid(requestId)) {
    throw new Error('معرّف الطلب الخاص غير صالح.');
  }
  const normalizedStatus = String(responseStatus || '').trim().toLowerCase();
  if (!VALID_SELLER_REQUEST_RESPONSE_STATUSES.has(normalizedStatus)) {
    throw new Error('حالة الرد غير صالحة.');
  }
  const normalizedNote = responseNote !== undefined
    ? String(responseNote || '').trim().slice(0, 500)
    : undefined;

  if (typeof fetch === 'function') {
    const accessToken = await getCurrentSellerAccessToken();
    if (accessToken) {
      try {
        const res = await fetchWithTimeout(`/api/seller/custom-requests/${encodeURIComponent(requestId)}/respond`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({
            responseStatus: normalizedStatus,
            ...(normalizedNote !== undefined ? { responseNote: normalizedNote } : {})
          }),
          timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs
        });
        if (res.ok) {
          const payload = await res.json().catch(() => ({}));
          if (payload?.request) return mapCustomRequestRowToClient(payload.request);
        } else if (res.status !== 503 && res.status !== 404) {
          const errPayload = await res.json().catch(() => ({}));
          throw new Error(errPayload?.error || 'تعذر تحديث ردك على الطلب الخاص.');
        }
      } catch (apiErr) {
        if (apiErr instanceof Error && apiErr.message && apiErr.message !== 'Failed to fetch') {
          throw apiErr;
        }
      }
    }
  }

  const patch = {
    seller_response_status: normalizedStatus
  };
  if (normalizedNote !== undefined) {
    patch.seller_response_note = normalizedNote || null;
  }
  if (normalizedStatus === 'available') {
    patch.status = 'contacted';
  } else if (normalizedStatus === 'fulfilled') {
    patch.status = 'fulfilled';
  }

  const { data, error } = await runDbOperation(
    () => supabase
      .from('custom_requests')
      .update(patch)
      .eq('id', requestId)
      .eq('assigned_seller_id', user.uid)
      .select('id, user_id, car_details, vin, part_description, whatsapp_phone, requester_name, status, source, assigned_seller_id, assigned_at, seller_response_status, seller_response_note, created_at, updated_at')
      .single(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:update-seller-assigned-request' }
  );

  if (error) {
    throw mapSupabaseError(error, 'تعذر تحديث ردك على الطلب الخاص.');
  }

  return mapCustomRequestRowToClient(data);
}
