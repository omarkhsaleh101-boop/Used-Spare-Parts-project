// Auth + shared client core extracted from supabase-client.js (Phase 5A).
// Owns the single browser Supabase client import, auth/session state,
// shared cache, rate limiters and DB concurrency pool so every domain
// module shares one session/cache instance. supabase-client.js re-exports
// the public symbols; internal helpers exported here are for sibling
// domain modules only and are not part of the barrel surface.
import { apiUrl } from '../../shared/lib/api-client.js';
import { initCapacitorNative } from '../../shared/lib/capacitor-init.js';
import { createTimedCache } from '../../shared/lib/client-cache.js';
import { installClientErrorMonitoring } from '../../shared/lib/error-reporting-client.js';
import { DEFAULT_RATE_LIMITS, createClientRateLimiter } from '../../shared/lib/limits-and-guards.js';
import { DEFAULT_CONNECTION_LIMITS, DEFAULT_TIMEOUTS, createConcurrencyLimiter, withTimeout } from '../../shared/lib/network-guards.js';
import { normalizeAccountType } from '../seller/workshop-trade.js';
import { LISTING_PHOTOS_BUCKET, supabase, supabaseConfig } from '../../shared/lib/supabase.js';
import { isMissingWorkshopColumnError } from '../seller/seller-api.js';

export { supabase, supabaseConfig, LISTING_PHOTOS_BUCKET };

let filterPartsPromise = null;
export function loadFilterParts() {
  filterPartsPromise ??= import('../listings/parts-search.js').then(mod => mod.filterParts);
  return filterPartsPromise;
}

let dummyCatalogPromise = null;
export function loadDummyCatalog() {
  dummyCatalogPromise ??= import('../listings/dummy-catalog.js');
  return dummyCatalogPromise;
}

// Install non-blocking client error monitoring automatically on every page
installClientErrorMonitoring();

// Apply Capacitor native polish (status bar, safe-area class) when running
// inside the Android/iOS WebView; a safe no-op on the web and in Node tests.
void initCapacitorNative();

export const APPROVED_LISTINGS_TTL_MS = 30 * 1000;
export const VEHICLE_OPTIONS_TTL_MS = 5 * 60 * 1000;
export const APPROVED_LISTINGS_INVALIDATED_AT_KEY = 'souq_alasli_v2_approved_listings_invalidated_at';
export const clientCache = createTimedCache({
  prefix: 'souq_alasli_v2_',
  defaultTtlMs: APPROVED_LISTINGS_TTL_MS
});

function readApprovedListingsInvalidatedAt() {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const raw = localStorage.getItem(APPROVED_LISTINGS_INVALIDATED_AT_KEY);
    const ts = Number(raw);
    return Number.isFinite(ts) && ts > 0 ? ts : 0;
  } catch {
    return 0;
  }
}

export function writeApprovedListingsInvalidatedAt(ts = Date.now()) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(APPROVED_LISTINGS_INVALIDATED_AT_KEY, String(ts));
  } catch {
    // Ignore storage quota or private browsing restrictions
  }
}

export function isCacheEntryFresh(cachedAtKey) {
  const invalidatedAt = readApprovedListingsInvalidatedAt();
  if (!invalidatedAt) return true;
  const cachedAt = Number(clientCache.get(cachedAtKey) || 0);
  return cachedAt >= invalidatedAt;
}

const authActionLimiter = createClientRateLimiter({
  windowMs: DEFAULT_RATE_LIMITS.authWindowMs,
  maxAttempts: DEFAULT_RATE_LIMITS.authMax
});
export const listingWriteActionLimiter = createClientRateLimiter({
  windowMs: DEFAULT_RATE_LIMITS.listingWriteWindowMs,
  maxAttempts: DEFAULT_RATE_LIMITS.listingWriteMax
});

// Client-side connection / concurrency pool to avoid flooding PostgREST requests
const dbConcurrencyPool = createConcurrencyLimiter(DEFAULT_CONNECTION_LIMITS.maxConcurrentDbRequests);

export function runDbOperation(operation, { timeoutMs = DEFAULT_TIMEOUTS.dbReadMs, label = 'db' } = {}) {
  return dbConcurrencyPool.run(() => withTimeout(operation, timeoutMs, label));
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function isUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

const BUYER_LOGIN_DOMAIN = '@buyer-login.souqalasli.com';
const SELLER_LOGIN_DOMAIN = '@phone-login.souqalasli.com';

// ---------------------------------------------------------------------------
// Auth Compatibility Facade (backed directly by supabase.auth)
// ---------------------------------------------------------------------------

export function normalizeAuthUser(sbUser) {
  if (!sbUser) return null;
  const meta = sbUser.user_metadata || {};
  return {
    ...sbUser,
    uid: sbUser.id,
    id: sbUser.id,
    email: sbUser.email || null,
    displayName: meta.display_name || meta.full_name || meta.name || '',
    phoneNumber: meta.phone || sbUser.phone || '',
    accountType: meta.account_type || null,
    isAnonymous: Boolean(sbUser.is_anonymous),
    emailVerified: Boolean(sbUser.email_confirmed_at || sbUser.confirmed_at)
  };
}

let currentAuthUser = null;
let initialSessionResolved = false;
const authListeners = new Set();

export const auth = {
  get currentUser() {
    return currentAuthUser;
  },
  set currentUser(user) {
    currentAuthUser = user ? normalizeAuthUser(user) : null;
  }
};

function notifyAuthListeners(user) {
  currentAuthUser = user;
  for (const listener of [...authListeners]) {
    try {
      listener.onNext(user);
    } catch (err) {
      console.error('Auth listener failed:', err);
    }
  }
}

const initialSessionPromise = (async () => {
  try {
    // Bound the initial session read: a hung token refresh must not leave
    // auth-gated pages (seller account/dashboard) on the loading gate
    // forever. On timeout we resolve as signed-out and the guard redirects
    // to login, which is recoverable, instead of spinning indefinitely.
    const { data, error } = await Promise.race([
      supabase.auth.getSession(),
      new Promise((_, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Timed out reading initial Supabase session')),
          10000
        );
        timer?.unref?.();
      })
    ]);
    if (!error && data?.session?.user) {
      currentAuthUser = normalizeAuthUser(data.session.user);
    } else {
      currentAuthUser = null;
    }
  } catch (err) {
    console.warn('Could not read initial Supabase session:', err?.message || err);
    currentAuthUser = null;
  } finally {
    initialSessionResolved = true;
  }
  return currentAuthUser;
})();

export async function waitForInitialAuthSession() {
  return initialSessionPromise;
}

supabase.auth.onAuthStateChange((_event, session) => {
  initialSessionResolved = true;
  const normalized = session?.user ? normalizeAuthUser(session.user) : null;
  notifyAuthListeners(normalized);
});

export function onAuthStateChanged(_authObj, onNext, onError) {
  const entry = { onNext, onError };
  authListeners.add(entry);

  if (initialSessionResolved) {
    Promise.resolve().then(() => {
      if (authListeners.has(entry)) {
        try {
          onNext(currentAuthUser);
        } catch (err) {
          onError?.(err);
        }
      }
    });
  } else {
    initialSessionPromise
      .then((user) => {
        if (authListeners.has(entry)) {
          onNext(user);
        }
      })
      .catch((err) => {
        if (authListeners.has(entry)) {
          onError?.(err);
        }
      });
  }

  return () => {
    authListeners.delete(entry);
  };
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw mapSupabaseError(error, 'تعذر تسجيل الخروج.');
  }
  notifyAuthListeners(null);
}

export async function completeOAuthCallback({ hash = '', search = '' } = {}) {
  const hashParams = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  const searchParams = new URLSearchParams(String(search || '').replace(/^\?/, ''));

  const oauthError =
    searchParams.get('error_description') ||
    hashParams.get('error_description') ||
    searchParams.get('error') ||
    hashParams.get('error');
  if (oauthError) {
    throw new Error(oauthError);
  }

  const accessToken = hashParams.get('access_token');
  const refreshToken = hashParams.get('refresh_token');
  if (accessToken && refreshToken) {
    const { data, error } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken
    });
    if (error) {
      throw mapSupabaseError(error, 'تعذر إكمال جلسة تسجيل الدخول عبر Google.');
    }
    const normalized = data?.user ? normalizeAuthUser(data.user) : auth.currentUser;
    if (normalized) notifyAuthListeners(normalized);
    return normalized;
  }

  const authCode = searchParams.get('code');
  if (authCode) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(authCode);
    if (error) {
      throw mapSupabaseError(error, 'تعذر إكمال تسجيل الدخول عبر Google.');
    }
    const normalized = data?.user ? normalizeAuthUser(data.user) : auth.currentUser;
    if (normalized) notifyAuthListeners(normalized);
    return normalized;
  }

  const { data } = await supabase.auth.getSession();
  const normalized = data?.session?.user ? normalizeAuthUser(data.session.user) : null;
  if (normalized) notifyAuthListeners(normalized);
  return normalized;
}

export async function signInWithGoogle({ redirectTo, usePopup } = {}) {
  const hasWindow = typeof window !== 'undefined';
  const isEmbeddedIframe = hasWindow && (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();
  const shouldUsePopup = typeof usePopup === 'boolean' ? usePopup : isEmbeddedIframe;

  if (shouldUsePopup && hasWindow) {
    const popupTarget = `${window.location.origin}/auth/callback`;
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: popupTarget,
        skipBrowserRedirect: true
      }
    });
    if (error) {
      throw mapSupabaseError(error, 'تعذر تسجيل الدخول عبر Google.');
    }
    if (!data?.url) {
      throw new Error('تعذر إنشاء رابط تسجيل الدخول عبر Google.');
    }

    const popup = window.open(
      data.url,
      'souq_google_oauth',
      'width=520,height=680,resizable=yes,scrollbars=yes'
    );
    if (!popup) {
      const popupErr = new Error('قام المتصفح بحظر نافذة تسجيل الدخول عبر Google. يرجى السماح بالنوافذ المنبثقة ثم المحاولة مرة أخرى.');
      popupErr.code = 'auth/popup-blocked';
      throw popupErr;
    }

    return await new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        window.removeEventListener('message', onMessage);
        clearInterval(closedCheckTimer);
      };
      const finishResolve = (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };
      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const onMessage = async (event) => {
        if (event.origin !== window.location.origin) return;
        if (event.data?.type !== 'SUPABASE_OAUTH_CALLBACK') return;
        try {
          const user = await completeOAuthCallback({
            hash: event.data.hash || '',
            search: event.data.search || ''
          });
          finishResolve({ provider: 'google', user });
        } catch (cbErr) {
          finishReject(cbErr);
        }
      };

      window.addEventListener('message', onMessage);

      const closedCheckTimer = setInterval(async () => {
        if (!popup.closed) return;
        // Give postMessage a brief grace period before treating popup close as user cancellation
        setTimeout(async () => {
          if (settled) return;
          try {
            const { data: sessData } = await supabase.auth.getSession();
            if (sessData?.session?.user) {
              const normalized = normalizeAuthUser(sessData.session.user);
              notifyAuthListeners(normalized);
              finishResolve({ provider: 'google', user: normalized });
              return;
            }
          } catch {
            // ignore session probe error on cancellation
          }
          const cancelErr = new Error('تم إغلاق نافذة تسجيل الدخول عبر Google قبل إكمال العملية.');
          cancelErr.code = 'auth/popup-closed-by-user';
          finishReject(cancelErr);
        }, 400);
      }, 500);
    });
  }

  const target = redirectTo || (hasWindow ? `${window.location.origin}/login` : undefined);
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: target ? { redirectTo: target } : undefined
  });
  if (error) {
    throw mapSupabaseError(error, 'تعذر تسجيل الدخول عبر Google.');
  }
  return data;
}

export async function updateCurrentUserProfile({ displayName, phone } = {}) {
  const data = {};
  if (typeof displayName === 'string' && displayName.trim()) {
    data.display_name = displayName.trim();
    data.full_name = displayName.trim();
  }
  if (typeof phone === 'string' && phone.trim()) {
    data.phone = phone.trim();
  }
  if (!Object.keys(data).length) return auth.currentUser;
  const { data: updated, error } = await supabase.auth.updateUser({ data });
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحديث بيانات المستخدم.');
  }
  const normalized = normalizeAuthUser(updated?.user || auth.currentUser);
  notifyAuthListeners(normalized);
  return normalized;
}

export async function getAccessToken() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || null;
  } catch {
    return null;
  }
}

export async function getSessionAccessToken() {
  return getAccessToken();
}

export async function deleteCurrentAccount() {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    throw new Error('يرجى تسجيل الدخول أولاً لحذف الحساب.');
  }
  const response = await fetch(apiUrl('/api/account/delete'), {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify({ confirmation: 'DELETE' })
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const err = new Error(data?.error || 'تعذر حذف الحساب.');
    err.status = response.status;
    throw err;
  }
  notifyAuthListeners(null);
  return data;
}

export function mapSupabaseError(error, fallbackMessage = 'حدث خطأ أثناء الاتصال بقاعدة البيانات.') {
  if (!error) return new Error(fallbackMessage);
  const msg = String(error.message || '').trim();
  const lower = msg.toLowerCase();
  const code = String(error.code || error.status || '');

  // Preserve intentional Arabic domain errors raised by our PostgreSQL RPCs (P0001 / P0002)
  const isSafeDomainArabicError =
    (code === 'P0001' || code === 'P0002') &&
    /[\u0600-\u06FF]/.test(msg) &&
    !/\b(select|insert|update|delete|relation|policy|constraint|schema|table|column)\b/i.test(msg);

  let safeMessage = fallbackMessage;
  let normalizedCode = code;

  if (code === '42501' || lower.includes('row-level security') || lower.includes('permission denied')) {
    normalizedCode = 'permission-denied';
    safeMessage = 'ليس لديك صلاحية تنفيذ هذا الإجراء.';
  } else if (isSafeDomainArabicError) {
    safeMessage = msg;
  } else if (code === '23505') {
    safeMessage = 'هذه البيانات مسجلة بالفعل.';
  } else if (code === '23503') {
    safeMessage = 'لا يمكن تعديل أو حذف هذا العنصر لارتباطه بطلبات قائمة.';
  } else if (code === '22P02') {
    safeMessage = 'تنسيق البيانات المدخلة غير صالح.';
  } else if (msg) {
    console.warn('Supabase error sanitized for UI:', code || 'unknown', msg);
  }

  const out = new Error(safeMessage);
  out.code = normalizedCode;
  return out;
}

// ---------------------------------------------------------------------------
// Pure Relational Row Mappers (PostgreSQL snake_case <-> App camelCase)
// ---------------------------------------------------------------------------

export function mapBuyerProfileRowToClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    buyerName: row.buyer_name || '',
    phone: row.phone || '',
    accountType: normalizeAccountType(row.account_type),
    isSuspended: Boolean(row.is_suspended),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

// ---------------------------------------------------------------------------
// Auth Role & Account Helpers
// ---------------------------------------------------------------------------

export function isBuyerEmail(email) {
  return typeof email === 'string' && email.trim().toLowerCase().endsWith(BUYER_LOGIN_DOMAIN);
}

export function isAuthenticatedSellerUser(user) {
  return Boolean(user && !user.isAnonymous && !isBuyerEmail(user.email));
}

export function isAuthenticatedBuyerUser(user) {
  return Boolean(user && !user.isAnonymous && (isBuyerEmail(user.email) || user.accountType === 'buyer'));
}

export async function checkIsAdmin(user = auth.currentUser) {
  if (!user || user.isAnonymous) return false;
  try {
    const { data, error } = await runDbOperation(
      () => supabase.from('admins').select('user_id').eq('user_id', user.uid).maybeSingle(),
      { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:check-admin' }
    );
    return !error && Boolean(data?.user_id);
  } catch {
    return false;
  }
}

export function clearAuthLocalStorage() {
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('boop_merchant_') || key === 'souq_alasli_approved_listings_v2')) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors in private browsing contexts
  }
}

function createUserAuthError(message, code = 'auth/validation-error') {
  const err = new Error(message);
  err.code = code;
  err.isUserAuthError = true;
  return err;
}

export function normalizeEgyptianPhoneForLogin(phone) {
  const digits = String(phone || '')
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\D/g, '');
  const local = digits.startsWith('20') && digits.length === 12
    ? digits.slice(2)
    : digits.startsWith('0') && digits.length === 11
      ? digits.slice(1)
      : digits;
  if (!/^1[0125]\d{8}$/.test(local)) {
    throw createUserAuthError('أدخل رقم هاتف مصريًا صحيحًا مثل 01012345678.', 'auth/invalid-phone');
  }
  return local;
}

export function buyerAuthEmailFromPhone(phone) {
  return `${normalizeEgyptianPhoneForLogin(phone)}${BUYER_LOGIN_DOMAIN}`;
}

export function sellerAuthEmailFromPhone(phone) {
  return `${normalizeEgyptianPhoneForLogin(phone)}${SELLER_LOGIN_DOMAIN}`;
}

export function mapPhoneAuthError(error, role = 'seller') {
  const msg = String(error?.message || '').toLowerCase();
  const code = String(error?.code || '').toLowerCase();
  if (msg.includes('already registered') || msg.includes('already exists') || code === 'user_already_exists') {
    return createUserAuthError(
      role === 'buyer'
        ? 'هذا الرقم مسجل بالفعل. اختر «تسجيل الدخول».'
        : 'رقم الهاتف مسجل بالفعل كحساب تاجر. اختر «تسجيل الدخول».',
      'auth/phone-already-in-use'
    );
  }
  if (msg.includes('invalid login credentials') || code === 'invalid_credentials') {
    return createUserAuthError('رقم الهاتف أو كلمة المرور غير صحيحة.', 'auth/invalid-credentials');
  }
  if (msg.includes('email not confirmed') || code === 'email_not_confirmed') {
    return createUserAuthError('الحساب غير مفعّل حاليًا. يرجى المحاولة لاحقًا أو التواصل مع الدعم الفني.', 'auth/unconfirmed');
  }
  if (
    code === 'over_email_send_rate_limit' ||
    msg.includes('email rate limit') ||
    msg.includes('over_email_send_rate_limit')
  ) {
    return createUserAuthError('محاولات تسجيل كثيرة مؤقتًا. يرجى الانتظار قليلًا ثم المحاولة مرة أخرى.', 'auth/rate-limit');
  }
  if (code === 'email_address_invalid' || (msg.includes('email address') && msg.includes('invalid'))) {
    return createUserAuthError('تعذر التحقق من بيانات الحساب. حدّث الصفحة ثم أعد المحاولة.', 'auth/invalid-account');
  }
  if (msg.includes('rate limit') || code === 'over_request_rate_limit' || error?.status === 429) {
    return createUserAuthError('محاولات دخول كثيرة. انتظر قليلاً ثم حاول مرة أخرى.', 'auth/rate-limit');
  }
  if (msg.includes('password') && msg.includes('least')) {
    return createUserAuthError('كلمة المرور ضعيفة جدًا. استخدم 8 أحرف على الأقل.', 'auth/weak-password');
  }
  return mapSupabaseError(error, 'تعذر إتمام عملية تسجيل الدخول.');
}

export async function registerBuyerAccount({ phone, password, buyerName }) {
  const localPhone = normalizeEgyptianPhoneForLogin(phone);
  const name = String(buyerName || '').trim();
  if (name.length < 2 || name.length > 120) {
    throw createUserAuthError('أدخل اسمًا صحيحًا من حرفين إلى 120 حرفًا.', 'auth/invalid-name');
  }
  if (String(password || '').length < 8) {
    throw createUserAuthError('استخدم كلمة مرور لا تقل عن 8 أحرف.', 'auth/weak-password');
  }
  const authRate = authActionLimiter.check('buyer-register');
  if (!authRate.allowed) {
    throw createUserAuthError('محاولات تسجيل كثيرة. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.', 'auth/rate-limit');
  }

  const email = `${localPhone}${BUYER_LOGIN_DOMAIN}`;
  const formattedPhone = `0${localPhone}`;
  const { data, error } = await supabase.auth.signUp({
    email,
    password: String(password),
    options: {
      data: {
        display_name: name,
        full_name: name,
        phone: formattedPhone,
        account_type: 'buyer'
      }
    }
  });
  if (error) {
    throw mapPhoneAuthError(error, 'buyer');
  }
  if (!data?.user) {
    throw new Error('تعذر إنشاء حساب المشتري.');
  }
  if (!data?.session) {
    throw createUserAuthError('تم إنشاء الحساب ولكن يلزم تفعيله قبل تسجيل الدخول. يرجى المحاولة لاحقًا أو التواصل مع الدعم.', 'auth/session-pending');
  }

  const normalizedUser = normalizeAuthUser(data.user);
  await saveBuyerProfile({ buyerName: name, phone: formattedPhone }, normalizedUser);
  notifyAuthListeners(normalizedUser);
  return normalizedUser;
}

export async function signInBuyerAccount({ phone, password }) {
  const email = buyerAuthEmailFromPhone(phone);
  const authRate = authActionLimiter.check('buyer-signin');
  if (!authRate.allowed) {
    throw new Error('محاولات دخول كثيرة. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.');
  }
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password: String(password || '')
  });
  if (error) {
    throw mapPhoneAuthError(error, 'buyer');
  }
  const normalizedUser = normalizeAuthUser(data.user);
  notifyAuthListeners(normalizedUser);
  return normalizedUser;
}

export async function registerSellerAccount({ phone, password, sellerName }) {
  const localPhone = normalizeEgyptianPhoneForLogin(phone);
  const name = String(sellerName || '').trim();
  if (name.length < 2 || name.length > 120) {
    throw createUserAuthError('أدخل اسمًا صحيحًا للتاجر أو المتجر من حرفين إلى 120 حرفًا.', 'auth/invalid-name');
  }
  if (String(password || '').length < 8) {
    throw createUserAuthError('استخدم كلمة مرور لا تقل عن 8 أحرف.', 'auth/weak-password');
  }
  const authRate = authActionLimiter.check('seller-register');
  if (!authRate.allowed) {
    throw createUserAuthError('محاولات تسجيل كثيرة. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.', 'auth/rate-limit');
  }

  const email = `${localPhone}${SELLER_LOGIN_DOMAIN}`;
  const formattedPhone = `0${localPhone}`;
  const { data, error } = await supabase.auth.signUp({
    email,
    password: String(password),
    options: {
      data: {
        display_name: name,
        full_name: name,
        phone: formattedPhone,
        account_type: 'seller'
      }
    }
  });
  if (error) {
    throw mapPhoneAuthError(error, 'seller');
  }
  if (!data?.user) {
    throw new Error('تعذر إنشاء حساب التاجر.');
  }
  if (!data?.session) {
    throw createUserAuthError('تم إنشاء الحساب ولكن يلزم تفعيله قبل تسجيل الدخول. يرجى المحاولة لاحقًا أو التواصل مع الدعم.', 'auth/session-pending');
  }

  const normalizedUser = normalizeAuthUser(data.user);
  notifyAuthListeners(normalizedUser);
  return normalizedUser;
}

export async function signInSellerAccount({ phone, password }) {
  const email = sellerAuthEmailFromPhone(phone);
  const authRate = authActionLimiter.check('seller-signin');
  if (!authRate.allowed) {
    throw new Error('محاولات دخول كثيرة. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.');
  }
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password: String(password || '')
  });
  if (error) {
    throw mapPhoneAuthError(error, 'seller');
  }
  const normalizedUser = normalizeAuthUser(data.user);
  notifyAuthListeners(normalizedUser);
  return normalizedUser;
}

export async function ensureSellerAuth() {
  await initialSessionPromise;
  const current = auth.currentUser;
  if (current) {
    if (isBuyerEmail(current.email)) {
      const err = new Error('هذه الجلسة تخص حساب مشتري. يرجى تسجيل الدخول بحساب تاجر.');
      err.code = 'auth/buyer-not-allowed';
      err.reason = 'buyer-not-allowed';
      err.isBuyer = true;
      throw err;
    }
    if (!current.isAnonymous) {
      return current;
    }
  }
  const err = new Error('يرجى تسجيل الدخول إلى حساب التاجر للمتابعة.');
  err.code = 'auth/seller-required';
  throw err;
}

// ---------------------------------------------------------------------------
// Buyer & Seller Profiles
// ---------------------------------------------------------------------------

export async function getBuyerProfile(uid = auth.currentUser?.uid) {
  if (!uid) return null;
  const { data, error } = await runDbOperation(
    () => supabase.from('buyer_profiles').select('*').eq('id', uid).maybeSingle(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:get-buyer-profile' }
  );
  if (error) {
    throw mapSupabaseError(error, 'تعذر تحميل ملف المشتري.');
  }
  return mapBuyerProfileRowToClient(data);
}

export async function saveBuyerProfile({ buyerName, phone, accountType }, explicitUser = null) {
  const user = explicitUser || auth.currentUser;
  if (!user || user.isAnonymous) {
    throw new Error('سجّل الدخول إلى حساب المشتري لحفظ الملف الشخصي.');
  }
  const name = String(buyerName || '').trim();
  const normalizedPhone = String(phone || '').trim();
  if (name.length < 2 || name.length > 120) {
    throw new Error('أدخل اسمًا صحيحًا من حرفين إلى 120 حرفًا.');
  }
  if (normalizedPhone && !/^\+?[\d\s()-]{7,20}$/.test(normalizedPhone)) {
    throw new Error('أدخل رقم هاتف صحيحًا.');
  }

  let { data, error } = await runDbOperation(
    () => supabase
      .from('buyer_profiles')
      .upsert(
        {
          id: user.uid,
          buyer_name: name,
          phone: normalizedPhone,
          ...(accountType !== undefined ? { account_type: normalizeAccountType(accountType) } : {})
        },
        { onConflict: 'id' }
      )
      .select()
      .single(),
    { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:save-buyer-profile' }
  );
  if (error && accountType !== undefined && isMissingWorkshopColumnError(error)) {
    ({ data, error } = await runDbOperation(
      () => supabase
        .from('buyer_profiles')
        .upsert({ id: user.uid, buyer_name: name, phone: normalizedPhone }, { onConflict: 'id' })
        .select()
        .single(),
      { timeoutMs: DEFAULT_TIMEOUTS.dbWriteMs, label: 'supabase:save-buyer-profile-legacy' }
    ));
    if (!error && data) {
      const mapped = mapBuyerProfileRowToClient(data);
      mapped.accountType = normalizeAccountType(accountType);
      mapped.accountTypePendingMigration = true;
      return mapped;
    }
  }
  if (error) {
    throw mapSupabaseError(error, 'تعذر حفظ ملف المشتري.');
  }
  return mapBuyerProfileRowToClient(data);
}

export async function getCurrentSellerAccessToken() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || '';
  } catch {
    return '';
  }
}
