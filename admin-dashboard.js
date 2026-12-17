import { apiUrl } from '/api-client.js';
import {
  auth,
  clearAuthLocalStorage,
  completeOAuthCallback,
  getSessionAccessToken,
  invalidateApprovedListingsCache,
  onAuthStateChanged,
  signInWithGoogle,
  signOut,
  supabase,
  syncSellerProfileVehiclesFromListings,
  uploadListingPhoto
} from '/supabase-client.js';
import { escapeHtml, sanitizeImageUrl } from '/html-utils.js';
import { DEFAULT_RATE_LIMITS, createClientRateLimiter } from '/limits-and-guards.js';
import { getAllMakes, getModelsForMake } from '/src/lib/vehicle-catalog.js';
import {
  buildSellerSpecialtiesSearchText,
  deriveSellerVehiclesFromListings,
  doesSellerMatchCarDetails,
  formatSellerSpecialtiesSummary,
  getSellerSpecialtyEntries
} from '/src/lib/seller-specialties.js';
import { getPartPlaceholderUrl, resolveProductThumbnail } from '/src/lib/part-placeholders.js';
import {
  ADMIN_CATEGORY_OPTIONS,
  ADMIN_MAX_LISTING_PHOTOS,
  DEFAULT_TRENDING_CHIPS,
  buildAdminBulkTemplateCsv,
  buildAdminWhatsAppLink,
  buildOrdersCsv,
  buildPageWindow,
  computeAdminOverviewKpis,
  formatAdminAuthError,
  formatAdminTimestamp,
  formatEgpAmount,
  isEmbeddedPreviewHost,
  paginateItems,
  parseAdminBulkCsv,
  sanitizeListingPhotoUrls,
  sanitizeTrendingChips,
  validateAdminListingDraft,
  validateAdminLoginInput,
  validateAdminOtpRequest,
  validateAdminOtpVerify
} from '/admin-helpers.js';
import {
  CATALOG_CATEGORIES,
  POSITION_TYPES,
  formatPartWithPosition,
  getCategoryParts,
  getPartPositionType,
  getPositionOptions
} from '/product-categories.js';
import {
  buildMarketplaceSupplyIndex,
  buildSupplyModerationCsv,
  filterAndSortSupplyRows
} from '/src/lib/supply-moderation.js';
import {
  CHECKLIST_THEMES,
  buildPrintableChecklistDocument,
  getDefaultChecklistConfig
} from '/src/lib/seller-onboarding-checklist.js';
import {
  ENGINE_CC_OPTIONS,
  ENGINE_CC_SHOW_ALL_SENTINEL,
  formatEngineCCLabel,
  normalizeEngineCC,
  populateEngineCCSelect
} from '/src/data/engineDisplacements.js';
import {
  EGYPT_GOVERNORATES,
  SHIPPING_STATUSES,
  SHIPPING_STATUS_META,
  normalizeShippingStatus
} from '/src/lib/order-leads-shipping.js';

const adminLoginLimiter = createClientRateLimiter({
  windowMs: DEFAULT_RATE_LIMITS.authWindowMs,
  maxAttempts: DEFAULT_RATE_LIMITS.authMax
});

const TAB_META = Object.freeze({
  overview: {
    title: 'Overview',
    subtitle: 'Live marketplace operations, moderation queues, and audit activity'
  },
  moderation: {
    title: 'Moderation Queue',
    subtitle: 'Pending sellers and listings with duplicate/suspicious hints — hints only, you decide'
  },
  listings: {
    title: 'Listings Moderation',
    subtitle: 'Review, paginate, approve, reject, edit, delete, or upload listings on behalf of sellers'
  },
  supply: {
    title: 'Supply Moderation',
    subtitle: 'Monitor car model & year supply depth, active sellers, and zero-seller gaps for sales outreach'
  },
  reviews: {
    title: 'Reviews Moderation',
    subtitle: 'Super Admin approval queue for written customer reviews before publishing on seller profiles'
  },
  requests: {
    title: 'Custom Requests',
    subtitle: 'Track buyer sourcing requests, follow up via WhatsApp, and record internal notes'
  },
  orders: {
    title: 'All Orders',
    subtitle: 'Monitor marketplace orders, force-cancel active orders safely, and export CSV reports'
  },
  'shipping-monitor': {
    title: 'Orders & Shipping Monitor',
    subtitle: 'Coordinate nationwide order confirmation, pickup, transit tracking codes, and delivery across all 27 Egyptian governorates'
  },
  sellers: {
    title: 'Sellers',
    subtitle: 'Verify merchant storefronts, inspect catalogs, upload inventory for sellers, and manage status'
  },
  buyers: {
    title: 'Buyers',
    subtitle: 'Browse registered buyer accounts, review order activity, and manage suspensions'
  },
  'onboarding-checklist': {
    title: 'Onboarding Sheet (PDF)',
    subtitle: 'Configure and print A4 Arabic spare parts inventory checklists for rapid seller onboarding'
  },
  settings: {
    title: 'Site Settings',
    subtitle: 'Control storefront announcements, auto-approval rules, trending chips, and admin team access'
  }
});

const state = {
  user: null,
  adminRole: null,
  adminEmail: '',
  activeTab: 'overview',
  listings: [],
  listingFilter: 'all',
  listingSellerFilter: 'all',
  listingSearch: '',
  listingsPage: 1,
  listingsPageSize: 20,
  selectedListingIds: new Set(),
  supplyIndex: null,
  supplyFilter: 'all',
  supplyScope: 'all',
  supplyMakeFilter: 'all',
  supplyMissingYear: 'all',
  supplySearch: '',
  supplySort: 'gaps_first',
  supplyPage: 1,
  supplyPageSize: 25,
  activeSupplyDetailKey: '',
  customRequests: [],
  requestFilter: 'all',
  requestSearch: '',
  orders: [],
  orderFilter: 'all',
  orderSearch: '',
  shippingOrders: [],
  shippingStatusFilter: 'all',
  shippingGovernorateFilter: 'all',
  shippingSearch: '',
  shippingSummary: {
    total: 0,
    pending_confirmation: 0,
    ready_for_pickup: 0,
    in_transit: 0,
    delivered: 0,
    cancelled: 0
  },
  sellers: [],
  sellerFilter: 'all',
  sellerSearch: '',
  sellersPage: 1,
  sellersPageSize: 15,
  buyers: [],
  buyerFilter: 'all',
  buyerSearch: '',
  buyersPage: 1,
  buyersPageSize: 15,
  admins: [],
  reviews: [],
  reviewFilter: 'pending',
  reviewSearch: '',
  reviewCounts: { all: 0, pending: 0, approved: 0, rejected: 0 },
  auditLogs: [],
  auditFilter: 'all',
  settings: {
    bannerEnabled: false,
    bannerTextEn: '',
    bannerTextAr: '',
    autoApproveListings: false,
    maintenanceMode: false,
    showTrendingChips: false,
    trendingChips: [...DEFAULT_TRENDING_CHIPS],
    updatedAt: null
  },
  moderationQueue: { pendingSellers: [], pendingListings: [], recentListings: [], counts: {} },
  modSelectedSellerIds: new Set(),
  modSelectedListingIds: new Set(),
  pendingModerationReject: null,
  pendingRejectIds: [],
  pendingConfirmCallback: null,
  usersApiAvailable: true,
  uploadMode: 'single',
  uploadPhotoUrls: [],
  bulkParsed: { validItems: [], errors: [], totalRows: 0 },
  checklistConfig: getDefaultChecklistConfig()
};

// ---------------------------------------------------------------------------
// Toast & System Notices
// ---------------------------------------------------------------------------

function showToast(message, type = 'info') {
  const container = document.getElementById('admin-toast-container');
  if (!container) return;
  const tone = type === 'error'
    ? 'bg-red-950 text-white border-red-800'
    : type === 'success'
      ? 'bg-emerald-950 text-white border-emerald-800'
      : 'bg-neutral-900 text-white border-neutral-800';
  const toast = document.createElement('div');
  toast.className = `pointer-events-auto rounded-lg border px-4 py-3 text-xs font-medium shadow-lg transition-opacity duration-200 ${tone}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('opacity-0');
    setTimeout(() => toast.remove(), 220);
  }, 3600);
}

function showSystemNotice(htmlMessage) {
  const box = document.getElementById('admin-system-notice');
  const textEl = document.getElementById('admin-system-notice-text');
  if (!box || !textEl) return;
  if (!htmlMessage) {
    box.classList.add('hidden');
    textEl.textContent = '';
    return;
  }
  textEl.textContent = htmlMessage;
  box.classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// Authenticated Server API Helper
// ---------------------------------------------------------------------------

async function adminApiFetch(path, { method = 'GET', body = undefined, accessToken = '' } = {}) {
  const token = accessToken || (await getSessionAccessToken());
  if (!token) {
    throw new Error('Authentication token is missing. Please sign in again.');
  }
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json'
  };
  const init = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(path, init);
  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json');
  const data = isJson ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  if (!isJson && res.status !== 204) {
    const err = new Error('Unexpected non-JSON response from admin API.');
    err.status = 502;
    throw err;
  }
  return data;
}

async function logAuditAction(action, targetType, targetId, details = {}) {
  try {
    const { error } = await supabase.from('admin_audit_logs').insert({
      admin_id: state.user?.uid || null,
      admin_email: state.adminEmail || state.user?.email || '',
      action,
      target_type: targetType,
      target_id: String(targetId),
      details
    });
    if (!error) {
      await loadAuditLogs();
      renderAuditLogTable();
    }
  } catch {
    // Non-fatal if audit_logs migration hasn't been executed yet
  }
}

// ---------------------------------------------------------------------------
// Independent Admin Sign-In & Access Guard State Machine
// ---------------------------------------------------------------------------

const IS_EMBEDDED_PREVIEW = isEmbeddedPreviewHost(
  window.location.hostname,
  (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })()
);

let adminAuthMode = 'password';
let adminOtpCodeSent = false;

function setAdminLoginBusy(busy) {
  const submitBtn = document.getElementById('admin-login-submit-btn');
  const submitLabel = document.getElementById('admin-login-submit-label');
  const otpSubmitBtn = document.getElementById('admin-otp-submit-btn');
  const otpSubmitLabel = document.getElementById('admin-otp-submit-label');
  const otpResendBtn = document.getElementById('admin-otp-resend-btn');
  const googleBtn = document.getElementById('admin-google-signin-btn');
  const googleLabel = document.getElementById('admin-google-signin-label');
  if (submitBtn) submitBtn.disabled = busy;
  if (otpSubmitBtn) otpSubmitBtn.disabled = busy;
  if (otpResendBtn) otpResendBtn.disabled = busy;
  if (googleBtn) googleBtn.disabled = busy || IS_EMBEDDED_PREVIEW;
  if (googleLabel) {
    googleLabel.textContent = IS_EMBEDDED_PREVIEW
      ? 'Continue with Google (Unavailable in Preview)'
      : 'Continue with Google';
  }
  if (submitLabel) submitLabel.textContent = busy ? 'Signing in...' : 'Sign In to Console';
  if (otpSubmitLabel) {
    if (busy) {
      otpSubmitLabel.textContent = adminOtpCodeSent ? 'Verifying code...' : 'Sending code...';
    } else {
      otpSubmitLabel.textContent = adminOtpCodeSent ? 'Verify & Sign In' : 'Send 6-Digit Code';
    }
  }
}

function setAdminLoginError(message = '') {
  const box = document.getElementById('admin-login-error');
  const textEl = document.getElementById('admin-login-error-text');
  if (!box || !textEl) return;
  if (!message) {
    box.classList.add('hidden');
    textEl.textContent = '';
    return;
  }
  setAdminLoginSuccess('');
  textEl.textContent = message;
  box.classList.remove('hidden');
}

function setAdminLoginSuccess(message = '') {
  const box = document.getElementById('admin-login-success');
  const textEl = document.getElementById('admin-login-success-text');
  if (!box || !textEl) return;
  if (!message) {
    box.classList.add('hidden');
    textEl.textContent = '';
    return;
  }
  textEl.textContent = message;
  box.classList.remove('hidden');
}

function setAdminAuthMode(mode = 'password', { focusEmail = false } = {}) {
  const nextMode = mode === 'otp' ? 'otp' : 'password';
  const prevEmailInput = document.getElementById(adminAuthMode === 'otp' ? 'admin-otp-email' : 'admin-login-email');
  const nextEmailInput = document.getElementById(nextMode === 'otp' ? 'admin-otp-email' : 'admin-login-email');
  if (prevEmailInput?.value && nextEmailInput && !nextEmailInput.value) {
    nextEmailInput.value = prevEmailInput.value;
  }

  adminAuthMode = nextMode;
  setAdminLoginError('');
  if (nextMode === 'password') {
    setAdminLoginSuccess('');
  }

  const passwordTab = document.getElementById('admin-auth-mode-password');
  const otpTab = document.getElementById('admin-auth-mode-otp');
  const passwordForm = document.getElementById('admin-login-form');
  const otpForm = document.getElementById('admin-otp-form');

  const isOtp = nextMode === 'otp';
  passwordForm?.classList.toggle('hidden', isOtp);
  otpForm?.classList.toggle('hidden', !isOtp);

  if (passwordTab) {
    passwordTab.setAttribute('aria-selected', String(!isOtp));
    passwordTab.classList.toggle('bg-neutral-800', !isOtp);
    passwordTab.classList.toggle('text-white', !isOtp);
    passwordTab.classList.toggle('font-semibold', !isOtp);
    passwordTab.classList.toggle('text-neutral-400', isOtp);
    passwordTab.classList.toggle('font-medium', isOtp);
  }
  if (otpTab) {
    otpTab.setAttribute('aria-selected', String(isOtp));
    otpTab.classList.toggle('bg-neutral-800', isOtp);
    otpTab.classList.toggle('text-white', isOtp);
    otpTab.classList.toggle('font-semibold', isOtp);
    otpTab.classList.toggle('text-neutral-400', !isOtp);
    otpTab.classList.toggle('font-medium', !isOtp);
  }

  if (focusEmail && nextEmailInput) {
    nextEmailInput.focus();
  }
}

function resetAdminOtpStep() {
  adminOtpCodeSent = false;
  const codeGroup = document.getElementById('admin-otp-code-group');
  const codeInput = document.getElementById('admin-otp-code');
  const otpSubmitLabel = document.getElementById('admin-otp-submit-label');
  if (codeInput) codeInput.value = '';
  codeGroup?.classList.add('hidden');
  if (otpSubmitLabel) otpSubmitLabel.textContent = 'Send 6-Digit Code';
}

function hideWorkspaceShell() {
  const shell = document.getElementById('admin-workspace-shell');
  if (shell) {
    shell.classList.add('hidden');
    shell.classList.remove('flex');
  }
}

function showAuthLoading(message = 'Verifying administrator session...') {
  const gate = document.getElementById('admin-auth-gate');
  const loadingPanel = document.getElementById('admin-auth-loading-panel');
  const loginScreen = document.getElementById('admin-login-screen');
  const gateMsg = document.getElementById('admin-auth-gate-message');
  if (gateMsg) gateMsg.textContent = message;
  if (gate) {
    gate.classList.remove('hidden');
    gate.setAttribute('aria-busy', 'true');
  }
  loadingPanel?.classList.remove('hidden');
  loginScreen?.classList.add('hidden');
  hideWorkspaceShell();
}

function showAdminLoginScreen(errorMessage = '') {
  const gate = document.getElementById('admin-auth-gate');
  const loadingPanel = document.getElementById('admin-auth-loading-panel');
  const loginScreen = document.getElementById('admin-login-screen');
  const formPanel = document.getElementById('admin-login-form-panel');
  const deniedPanel = document.getElementById('admin-access-denied-panel');
  const previewNotice = document.getElementById('admin-preview-google-notice');
  const passwordInput = document.getElementById('admin-login-password');
  if (passwordInput) passwordInput.value = '';
  resetAdminOtpStep();
  setAdminLoginBusy(false);
  setAdminLoginSuccess('');
  setAdminLoginError(errorMessage);
  previewNotice?.classList.toggle('hidden', !IS_EMBEDDED_PREVIEW);
  if (gate) {
    gate.classList.remove('hidden');
    gate.setAttribute('aria-busy', 'false');
  }
  loadingPanel?.classList.add('hidden');
  loginScreen?.classList.remove('hidden');
  formPanel?.classList.remove('hidden');
  deniedPanel?.classList.add('hidden');
  hideWorkspaceShell();
}

function showAccessDeniedScreen(email = '') {
  const gate = document.getElementById('admin-auth-gate');
  const loadingPanel = document.getElementById('admin-auth-loading-panel');
  const loginScreen = document.getElementById('admin-login-screen');
  const formPanel = document.getElementById('admin-login-form-panel');
  const deniedPanel = document.getElementById('admin-access-denied-panel');
  const deniedEmailEl = document.getElementById('admin-denied-email');
  if (deniedEmailEl) deniedEmailEl.textContent = email || 'this account';
  setAdminLoginBusy(false);
  setAdminLoginSuccess('');
  setAdminLoginError('');
  if (gate) {
    gate.classList.remove('hidden');
    gate.setAttribute('aria-busy', 'false');
  }
  loadingPanel?.classList.add('hidden');
  loginScreen?.classList.remove('hidden');
  formPanel?.classList.add('hidden');
  deniedPanel?.classList.remove('hidden');
  hideWorkspaceShell();
}

function revealAdminWorkspace() {
  const gate = document.getElementById('admin-auth-gate');
  const shell = document.getElementById('admin-workspace-shell');
  if (gate) {
    gate.setAttribute('aria-busy', 'false');
    gate.classList.add('hidden');
  }
  if (shell) {
    shell.classList.remove('hidden');
    shell.classList.add('flex');
  }
}

function resetAdminMemoryState() {
  state.user = null;
  state.adminRole = null;
  state.adminEmail = '';
  state.listings = [];
  state.listingSellerFilter = 'all';
  state.listingsPage = 1;
  state.selectedListingIds.clear();
  state.moderationQueue = { pendingSellers: [], pendingListings: [], recentListings: [], counts: {} };
  state.modSelectedSellerIds.clear();
  state.modSelectedListingIds.clear();
  state.supplyIndex = null;
  state.supplyPage = 1;
  state.activeSupplyDetailKey = '';
  state.customRequests = [];
  state.orders = [];
  state.sellers = [];
  state.sellersPage = 1;
  state.buyers = [];
  state.buyersPage = 1;
  state.admins = [];
  state.auditLogs = [];
  state.uploadPhotoUrls = [];
  state.bulkParsed = { validItems: [], errors: [], totalRows: 0 };
  showSystemNotice('');
}

let isVerifyingAdmin = false;
let isManualSignInActive = false;

async function verifyAdminAccessAndBoot(user, explicitAccessToken = '') {
  if (!user || user.isAnonymous) {
    resetAdminMemoryState();
    showAdminLoginScreen();
    return false;
  }

  if (isVerifyingAdmin) {
    return false;
  }

  isVerifyingAdmin = true;
  try {
    showAuthLoading('Checking administrator permissions...');
    const me = await adminApiFetch('/api/admin/me', { accessToken: explicitAccessToken });
    if (!me?.isAdmin) {
      resetAdminMemoryState();
      showAccessDeniedScreen(user.email || '');
      return false;
    }

    state.user = user;
    state.adminRole = me.role || 'admin';
    state.adminEmail = me.email || user.email || '';

    const isSuperAdmin = state.adminRole === 'super_admin';
    const emailEl = document.getElementById('admin-identity-email');
    const roleEl = document.getElementById('admin-identity-role');
    if (emailEl) emailEl.textContent = state.adminEmail || 'Administrator';
    if (roleEl) roleEl.textContent = isSuperAdmin ? 'Super Admin' : 'Admin';

    const headerEmailEl = document.getElementById('admin-account-full-email');
    const headerRoleEl = document.getElementById('admin-account-role-badge');
    const headerLabelEl = document.getElementById('admin-account-trigger-label');
    const headerInitialEl = document.getElementById('admin-account-avatar-initial');
    const adminHandle = (state.adminEmail || '').split('@')[0] || 'Admin';
    if (headerEmailEl) headerEmailEl.textContent = state.adminEmail || 'Administrator';
    if (headerRoleEl) headerRoleEl.textContent = isSuperAdmin ? 'Super Admin' : 'Platform Admin';
    if (headerLabelEl) headerLabelEl.textContent = adminHandle;
    if (headerInitialEl) headerInitialEl.textContent = (adminHandle.charAt(0) || 'A').toUpperCase();

    const teamCard = document.getElementById('admin-team-card');
    if (teamCard) {
      teamCard.classList.toggle('hidden', !isSuperAdmin);
    }

    for (const uploadBtnId of ['open-admin-upload-btn', 'sellers-open-upload-btn']) {
      const btn = document.getElementById(uploadBtnId);
      if (btn) {
        btn.classList.toggle('hidden', !isSuperAdmin);
        btn.classList.toggle('inline-flex', isSuperAdmin);
      }
    }

    const navReviewsBtn = document.getElementById('nav-tab-reviews');
    if (navReviewsBtn) {
      navReviewsBtn.classList.toggle('hidden', !isSuperAdmin);
      navReviewsBtn.classList.toggle('flex', isSuperAdmin);
    }
    const mobileReviewsBtn = document.getElementById('mobile-tab-reviews');
    if (mobileReviewsBtn) {
      mobileReviewsBtn.classList.toggle('hidden', !isSuperAdmin);
    }

    revealAdminWorkspace();
    const initialHashTab = (window.location.hash || '').replace(/^#/, '').trim();
    if (initialHashTab && document.querySelector(`[data-admin-panel="${initialHashTab}"]`)) {
      setActiveTab(initialHashTab);
    }
    await loadAllAdminData();
    return true;
  } catch (err) {
    resetAdminMemoryState();
    if (err?.status === 401) {
      showAdminLoginScreen('Your administrator session expired. Please sign in again.');
      return false;
    }
    if (err?.status === 403) {
      showAccessDeniedScreen(user.email || '');
      return false;
    }
    showAdminLoginScreen('Could not verify administrator access right now. Please try again.');
    return false;
  } finally {
    isVerifyingAdmin = false;
  }
}

// ---------------------------------------------------------------------------
// Data Loaders
// ---------------------------------------------------------------------------

async function loadListings() {
  const PAGE_SIZE = 1000;
  const MAX_ROWS = 5000;
  const rows = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('listings')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error('Could not load listings.');
    const batch = Array.isArray(data) ? data : [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  state.listings = rows;
}

async function loadCustomRequests() {
  try {
    const apiData = await adminApiFetch('/api/admin/custom-requests');
    if (Array.isArray(apiData?.requests)) {
      state.customRequests = apiData.requests;
      return;
    }
  } catch (err) {
    // Fall back to direct PostgREST query only when server admin client isn't configured
    if (err?.status && err.status !== 503 && err.status !== 404 && err.status !== 502) {
      throw err;
    }
  }

  const { data, error } = await supabase
    .from('custom_requests')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw new Error('Could not load custom requests.');
  state.customRequests = Array.isArray(data) ? data : [];
}

async function loadOrders() {
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw new Error('Could not load orders.');
  state.orders = Array.isArray(data) ? data : [];
}

async function loadUsersDirectory() {
  try {
    const data = await adminApiFetch('/api/admin/users');
    state.sellers = Array.isArray(data.sellers) ? data.sellers : [];
    state.buyers = Array.isArray(data.buyers) ? data.buyers : [];
    state.admins = Array.isArray(data.admins) ? data.admins : [];
    state.usersApiAvailable = true;
    showSystemNotice('');
  } catch (err) {
    state.usersApiAvailable = false;
    // Fallback read of seller_profiles & buyer_profiles via admin RLS when SUPABASE_SECRET_KEY isn't configured yet
    const [sellersRes, buyersRes, adminsRes] = await Promise.all([
      supabase.from('seller_profiles').select('*').order('created_at', { ascending: false }).limit(500),
      supabase.from('buyer_profiles').select('*').order('created_at', { ascending: false }).limit(500),
      supabase.from('admins').select('user_id, email, role, created_at').order('created_at', { ascending: true })
    ]);

    const pickLatestIso = (...candidates) => {
      let bestMs = -1;
      let bestIso = null;
      for (const value of candidates) {
        if (!value) continue;
        const ms = new Date(value).getTime();
        if (Number.isFinite(ms) && ms > bestMs) {
          bestMs = ms;
          bestIso = value;
        }
      }
      return bestIso;
    };

    const listingStatsBySeller = new Map();
    for (const l of state.listings) {
      const stats = listingStatsBySeller.get(l.seller_id) || {
        total: 0,
        active: 0,
        approved: 0,
        pending: 0,
        rejected: 0,
        lastActivityAt: null
      };
      stats.total += 1;
      const st = String(l.status || 'pending').toLowerCase();
      if (st === 'approved') {
        stats.approved += 1;
        if (l.is_available !== false) {
          stats.active += 1;
          if (!Array.isArray(stats.activeRows)) stats.activeRows = [];
          stats.activeRows.push(l);
        }
      } else if (st === 'rejected') {
        stats.rejected += 1;
      } else if (st === 'pending') {
        stats.pending += 1;
      } // drafts are seller-private work in progress, not moderation queue
      stats.lastActivityAt = pickLatestIso(stats.lastActivityAt, l.updated_at, l.created_at);
      listingStatsBySeller.set(l.seller_id, stats);
    }

    const orderCountByBuyer = new Map();
    const lastOrderActivityBySeller = new Map();
    for (const o of state.orders) {
      orderCountByBuyer.set(o.buyer_id, (orderCountByBuyer.get(o.buyer_id) || 0) + 1);
      if (o.seller_id) {
        const latest = pickLatestIso(lastOrderActivityBySeller.get(o.seller_id), o.updated_at, o.created_at);
        if (latest) lastOrderActivityBySeller.set(o.seller_id, latest);
      }
    }

    state.sellers = (sellersRes.data || []).map(row => {
      const stats = listingStatsBySeller.get(row.id) || {
        total: 0,
        active: 0,
        approved: 0,
        pending: 0,
        rejected: 0,
        activeRows: [],
        lastActivityAt: null
      };
      const dynamicVehicles = deriveSellerVehiclesFromListings(stats.activeRows || []);
      return {
        id: row.id,
        sellerName: row.seller_name || '',
        storeName: row.store_name || '',
        phone: row.phone || '',
        governorate: row.governorate || '',
        area: row.area || '',
        address: row.address || '',
        isVerified: Boolean(row.is_verified),
        isSuspended: Boolean(row.is_suspended),
        stockedMakes: dynamicVehicles.stockedMakes,
        stockedModels: dynamicVehicles.stockedModels,
        stockedVehicles: dynamicVehicles.stockedVehicles,
        listingCount: stats.total,
        activeListings: stats.active,
        approvedListings: stats.approved,
        pendingListings: stats.pending,
        rejectedListings: stats.rejected,
        lastActivityAt: pickLatestIso(
          stats.lastActivityAt,
          lastOrderActivityBySeller.get(row.id),
          row.updated_at,
          row.created_at
        ),
        createdAt: row.created_at || null
      };
    });
    state.buyers = (buyersRes.data || []).map(row => ({
      id: row.id,
      buyerName: row.buyer_name || '',
      phone: row.phone || '',
      isSuspended: Boolean(row.is_suspended),
      orderCount: orderCountByBuyer.get(row.id) || 0,
      createdAt: row.created_at || null
    }));
    state.admins = (adminsRes.data || []).map(row => ({
      userId: row.user_id,
      email: row.email || '',
      role: row.role || 'admin',
      createdAt: row.created_at || null
    }));

    if (err?.status === 503) {
      showSystemNotice(
        'Server-side user suspension, team management, and storage photo cleanup require SUPABASE_SECRET_KEY in environment variables.'
      );
    }
  }
}

const INTERNAL_STORAGE_AUDIT_ACTIONS = new Set([
  'rating.seller_create',
  'rating.seller_moderate',
  'rating.buyer_create'
]);

async function loadAuditLogs() {
  try {
    const { data, error } = await supabase
      .from('admin_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(150);
    if (!error && Array.isArray(data)) {
      state.auditLogs = data
        .filter(row => !INTERNAL_STORAGE_AUDIT_ACTIONS.has(String(row?.action || '')))
        .slice(0, 100);
    } else {
      state.auditLogs = [];
    }
  } catch {
    state.auditLogs = [];
  }
}

async function loadAdminReviews() {
  if (state.adminRole !== 'super_admin') {
    state.reviews = [];
    state.reviewCounts = { all: 0, pending: 0, approved: 0, rejected: 0 };
    return;
  }
  try {
    const data = await adminApiFetch('/api/admin/reviews');
    state.reviews = Array.isArray(data?.reviews) ? data.reviews : [];
    state.reviewCounts = data?.counts || {
      all: state.reviews.length,
      pending: state.reviews.filter(r => r.reviewStatus === 'pending').length,
      approved: state.reviews.filter(r => r.reviewStatus === 'approved').length,
      rejected: state.reviews.filter(r => r.reviewStatus === 'rejected').length
    };
  } catch (err) {
    console.warn('Could not load reviews moderation queue:', err?.message || err);
    state.reviews = [];
    state.reviewCounts = { all: 0, pending: 0, approved: 0, rejected: 0 };
  }
}

async function loadPlatformSettings() {
  try {
    const res = await fetch(apiUrl('/api/platform-settings'), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    if (res.ok) {
      const payload = await res.json();
      const s = payload?.settings;
      if (s && typeof s === 'object') {
        state.settings = {
          bannerEnabled: Boolean(s.bannerEnabled),
          bannerTextEn: String(s.bannerTextEn || ''),
          bannerTextAr: String(s.bannerTextAr || ''),
          autoApproveListings: Boolean(s.autoApproveListings),
          maintenanceMode: Boolean(s.maintenanceMode),
          showTrendingChips: Boolean(s.showTrendingChips),
          trendingChips: sanitizeTrendingChips(s.trendingChips),
          updatedAt: s.updatedAt || null
        };
        return;
      }
    }
  } catch {
    // Fall back to direct Supabase read below
  }

  try {
    const { data, error } = await supabase
      .from('platform_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (!error && data) {
      state.settings = {
        bannerEnabled: Boolean(data.banner_enabled),
        bannerTextEn: String(data.banner_text_en || ''),
        bannerTextAr: String(data.banner_text_ar || ''),
        autoApproveListings: Boolean(data.auto_approve_listings),
        maintenanceMode: Boolean(data.maintenance_mode),
        showTrendingChips: Boolean(data.show_trending_chips),
        trendingChips: sanitizeTrendingChips(data.trending_chips),
        updatedAt: data.updated_at || null
      };
    }
  } catch {
    // Keep defaults if migration 007 hasn't been applied yet
  }
}

let demoShipRatesCache = new Map();

async function loadDemoShippingRates() {
  const configRes = await fetch(apiUrl('/api/demo-checkout/config'));
  if (!configRes.ok) throw new Error('Unable to load prototype configuration.');
  const config = await configRes.json();
  const panel = document.getElementById('demo-shipping-rates');
  if (!panel) return;
  panel.classList.toggle('hidden', !config.enabled);
  if (!config.enabled) return;
  const { rates } = await adminApiFetch('/api/admin/demo-shipping-rates');
  demoShipRatesCache = new Map(rates.map(rate => [`${rate.governorate}:${rate.package_size}`, rate.amount_piasters]));
  const tbody = document.getElementById('demo-rates-tbody');
  if (!tbody) return;
  const cellInput = (gov, size) => {
    const piasters = demoShipRatesCache.get(`${gov.id}:${size}`);
    const value = Number.isInteger(piasters) ? (piasters / 100).toFixed(2) : '';
    return `<td class="px-2 py-1.5">
      <input type="number" min="0" step="0.01" inputmode="decimal"
        data-rate-gov="${escapeHtml(gov.id)}" data-rate-size="${size}" value="${value}"
        placeholder="—" aria-label="${escapeHtml(gov.en)} ${size} shipping price EGP"
        class="w-28 rounded-lg border border-neutral-300 px-2.5 py-1.5 text-sm tabular-nums focus:border-sky-600 focus:ring-1 focus:ring-sky-600"/>
    </td>`;
  };
  tbody.innerHTML = EGYPT_GOVERNORATES.map(gov => `
    <tr class="hover:bg-neutral-50">
      <td class="px-3 py-1.5 whitespace-nowrap">
        <span class="block text-xs font-bold text-neutral-900">${escapeHtml(gov.ar)}</span>
        <span class="block text-[10px] text-neutral-500">${escapeHtml(gov.en)}</span>
      </td>
      ${cellInput(gov, 'small')}
      ${cellInput(gov, 'medium')}
      ${cellInput(gov, 'large')}
    </tr>`).join('');
  const status = document.getElementById('demo-rates-status');
  if (status) {
    const total = EGYPT_GOVERNORATES.length * 3;
    status.textContent = rates.length
      ? `${rates.length} of ${total} rates configured. Configured rows are pre-filled above; press “Save all rates” after editing.`
      : `No shipping rates configured yet. Fill in the price for each destination and package size, then press “Save all rates”.`;
  }
}

async function loadShippingMonitorOrders() {
  try {
    const data = await adminApiFetch('/api/admin/shipping-orders');
    state.shippingOrders = Array.isArray(data?.orders) ? data.orders : [];
    state.shippingSummary = data?.summary || {
      total: state.shippingOrders.length,
      pending_confirmation: 0,
      ready_for_pickup: 0,
      in_transit: 0,
      delivered: 0,
      cancelled: 0
    };
  } catch (err) {
    console.warn('Could not load shipping monitor orders:', err?.message || err);
    state.shippingOrders = [];
  }
}

async function loadAllAdminData() {
  const refreshBtn = document.getElementById('admin-refresh-btn');
  if (refreshBtn) refreshBtn.disabled = true;

  try {
    await Promise.all([
      loadListings(),
      loadCustomRequests(),
      loadOrders(),
      loadShippingMonitorOrders(),
      loadAuditLogs(),
      loadPlatformSettings(),
      loadDemoShippingRates(),
      loadAdminReviews(),
      loadModerationQueue()
    ]);
    await loadUsersDirectory();
    renderAll();
  } catch (err) {
    showToast(err?.message || 'Failed to load marketplace data.', 'error');
  } finally {
    if (refreshBtn) refreshBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------

function renderOverview() {
  const kpis = computeAdminOverviewKpis({
    listings: state.listings,
    customRequests: state.customRequests,
    orders: state.orders,
    sellers: state.sellers,
    buyers: state.buyers
  });

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
  };

  setText('kpi-pending-listings', kpis.pendingListings.toLocaleString('en-US'));
  setText('kpi-active-listings', kpis.activeListings.toLocaleString('en-US'));
  setText('kpi-pending-requests', kpis.pendingRequests.toLocaleString('en-US'));
  setText('kpi-total-orders', kpis.totalOrders.toLocaleString('en-US'));
  setText('kpi-delivered-gmv', formatEgpAmount(kpis.deliveredGmv));
  setText('kpi-total-sellers', kpis.totalSellers.toLocaleString('en-US'));
  setText('kpi-total-buyers', kpis.totalBuyers.toLocaleString('en-US'));

  setText('nav-badge-pending-listings', kpis.pendingListings);
  setText('nav-badge-pending-requests', kpis.pendingRequests);
  setText('nav-badge-total-orders', kpis.totalOrders);
  setText('nav-badge-total-sellers', kpis.totalSellers);
  setText('nav-badge-total-buyers', kpis.totalBuyers);
}

function renderAuditLogTable() {
  const tbody = document.getElementById('audit-log-tbody');
  if (!tbody) return;

  const filtered = state.auditLogs.filter(entry => {
    if (state.auditFilter === 'all') return true;
    return String(entry.action || '').startsWith(`${state.auditFilter}.`);
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="px-5 py-8 text-center text-xs text-neutral-500">
          No audit log entries recorded yet. Administrative actions will appear here automatically.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.slice(0, 50).map(entry => {
    const detailsText = entry.details && typeof entry.details === 'object' && Object.keys(entry.details).length > 0
      ? Object.entries(entry.details)
          .filter(([, v]) => v !== null && v !== undefined && v !== '')
          .slice(0, 3)
          .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
          .join(' · ')
      : '—';

    return `
      <tr class="hover:bg-neutral-50">
        <td class="px-5 py-3 text-xs font-mono text-neutral-500 whitespace-nowrap tabular-nums">${escapeHtml(formatAdminTimestamp(entry.created_at))}</td>
        <td class="px-5 py-3 text-xs font-medium text-neutral-900 whitespace-nowrap">${escapeHtml(entry.admin_email || 'System')}</td>
        <td class="px-5 py-3 text-xs font-mono font-semibold text-neutral-800 whitespace-nowrap">${escapeHtml(entry.action || '')}</td>
        <td class="px-5 py-3 text-xs text-neutral-600 whitespace-nowrap">
          <span class="uppercase text-[10px] font-semibold tracking-wider text-neutral-500">${escapeHtml(entry.target_type || '')}</span>
          <span class="font-mono text-neutral-700 ml-1">${escapeHtml(String(entry.target_id || '').slice(0, 12))}</span>
        </td>
        <td class="px-5 py-3 text-xs text-neutral-600 max-w-xs truncate" title="${escapeHtml(detailsText)}">${escapeHtml(detailsText)}</td>
      </tr>
    `;
  }).join('');
}

function renderPaginationBar(containerId, pagination, { target, itemLabel = 'items', pageSizeOptions = [10, 20, 50, 100] } = {}) {
  const container = document.getElementById(containerId);
  if (!container) return;

  const { totalItems, totalPages, currentPage, pageSize, startItem, endItem, hasPrev, hasNext } = pagination;
  const pageWindow = buildPageWindow(currentPage, totalPages, 5);
  const summaryText = totalItems === 0
    ? `Showing 0 ${itemLabel}`
    : `Showing ${startItem.toLocaleString('en-US')}–${endItem.toLocaleString('en-US')} of ${totalItems.toLocaleString('en-US')} ${itemLabel}`;

  const pageSizeSelectHtml = `
    <label class="inline-flex items-center gap-1.5 text-xs text-neutral-600 whitespace-nowrap">
      <span>Per page</span>
      <select data-page-size-target="${escapeHtml(target)}" aria-label="${escapeHtml(itemLabel)} per page" class="min-h-[34px] px-2 py-1 text-xs font-semibold rounded-md border border-neutral-200 bg-white text-neutral-900 tabular-nums focus:border-neutral-900 focus:ring-0 cursor-pointer">
        ${pageSizeOptions.map(opt => `<option value="${opt}" ${opt === pageSize ? 'selected' : ''}>${opt}</option>`).join('')}
      </select>
    </label>
  `;

  const buttonsHtml = pageWindow.map(entry => {
    if (entry === 'ellipsis') {
      return '<span class="px-1.5 text-xs text-neutral-400 select-none" aria-hidden="true">&hellip;</span>';
    }
    const isCurrent = entry === currentPage;
    return `
      <button type="button" data-page-target="${escapeHtml(target)}" data-page-number="${entry}" ${isCurrent ? 'aria-current="page"' : ''} class="min-h-[34px] min-w-[34px] px-2.5 py-1 rounded-md text-xs tabular-nums transition-colors cursor-pointer ${isCurrent ? 'bg-neutral-900 text-white font-semibold' : 'border border-neutral-200 bg-white text-neutral-700 font-medium hover:bg-neutral-100'}">
        ${entry}
      </button>
    `;
  }).join('');

  container.innerHTML = `
    <div class="flex flex-wrap items-center gap-3">
      <p class="text-xs font-medium text-neutral-600 tabular-nums">${escapeHtml(summaryText)}</p>
      ${pageSizeSelectHtml}
    </div>
    <div class="flex items-center gap-1.5" role="navigation" aria-label="${escapeHtml(itemLabel)} pagination">
      <button type="button" data-page-target="${escapeHtml(target)}" data-page-number="${Math.max(1, currentPage - 1)}" ${hasPrev ? '' : 'disabled'} class="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-md border border-neutral-200 bg-white text-xs font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap">
        <span class="material-symbols-outlined text-[15px]" aria-hidden="true">chevron_left</span>
        <span>Prev</span>
      </button>
      <div class="flex items-center gap-1">${buttonsHtml}</div>
      <button type="button" data-page-target="${escapeHtml(target)}" data-page-number="${Math.min(totalPages, currentPage + 1)}" ${hasNext ? '' : 'disabled'} class="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-md border border-neutral-200 bg-white text-xs font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap">
        <span>Next</span>
        <span class="material-symbols-outlined text-[15px]" aria-hidden="true">chevron_right</span>
      </button>
    </div>
  `;
}

function getFilteredListings() {
  const q = state.listingSearch.trim().toLowerCase();
  return state.listings.filter(item => {
    const status = String(item.status || 'pending').toLowerCase();
    if (state.listingFilter !== 'all' && status !== state.listingFilter) return false;
    if (state.listingSellerFilter !== 'all' && item.seller_id !== state.listingSellerFilter) return false;
    if (!q) return true;
    const haystack = [
      item.part_name,
      item.part_number,
      item.make,
      item.model,
      item.year,
      item.seller_name,
      item.seller_contact
    ].join(' ').toLowerCase();
    return haystack.includes(q);
  });
}

function getCurrentListingsPage() {
  const filtered = getFilteredListings();
  const pageData = paginateItems(filtered, state.listingsPage, state.listingsPageSize);
  state.listingsPage = pageData.currentPage;
  return pageData;
}

function syncListingBulkControls(visiblePageItems) {
  const validIds = new Set(state.listings.map(l => l.id));
  for (const id of [...state.selectedListingIds]) {
    if (!validIds.has(id)) state.selectedListingIds.delete(id);
  }
  const count = state.selectedListingIds.size;
  const countEl = document.getElementById('selected-listings-count');
  const approveBtn = document.getElementById('bulk-approve-listings-btn');
  const rejectBtn = document.getElementById('bulk-reject-listings-btn');
  if (countEl) countEl.textContent = String(count);
  if (approveBtn) approveBtn.disabled = count === 0;
  if (rejectBtn) rejectBtn.disabled = count === 0;

  const selectAll = document.getElementById('select-all-admin-listings');
  if (selectAll) {
    const visibleSelected = visiblePageItems.filter(i => state.selectedListingIds.has(i.id)).length;
    selectAll.checked = visiblePageItems.length > 0 && visibleSelected === visiblePageItems.length;
    selectAll.indeterminate = visibleSelected > 0 && visibleSelected < visiblePageItems.length;
  }
}

function renderStatusDot(status) {
  const normalized = String(status || 'pending').toLowerCase();
  if (normalized === 'approved' || normalized === 'delivered' || normalized === 'fulfilled') {
    return `<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800"><span class="h-2 w-2 rounded-full bg-emerald-600" aria-hidden="true"></span>${escapeHtml(normalized.charAt(0).toUpperCase() + normalized.slice(1))}</span>`;
  }
  if (normalized === 'rejected' || normalized === 'cancelled' || normalized === 'declined') {
    return `<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-red-800"><span class="h-2 w-2 rounded-full bg-red-600" aria-hidden="true"></span>${escapeHtml(normalized.charAt(0).toUpperCase() + normalized.slice(1))}</span>`;
  }
  if (normalized === 'accepted' || normalized === 'contacted') {
    return `<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-800"><span class="h-2 w-2 rounded-full bg-blue-600" aria-hidden="true"></span>${escapeHtml(normalized.charAt(0).toUpperCase() + normalized.slice(1))}</span>`;
  }
  if (normalized === 'draft') {
    return `<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-600"><span class="h-2 w-2 rounded-full bg-neutral-400" aria-hidden="true"></span>Draft (seller only)</span>`;
  }
  if (normalized === 'closed') {
    return `<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-600"><span class="h-2 w-2 rounded-full bg-neutral-400" aria-hidden="true"></span>Closed</span>`;
  }
  return `<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800"><span class="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true"></span>Pending</span>`;
}

function renderListingsTable() {
  const sellerScoped = state.listingSellerFilter === 'all'
    ? state.listings
    : state.listings.filter(item => item.seller_id === state.listingSellerFilter);

  const counts = { all: sellerScoped.length, pending: 0, approved: 0, rejected: 0 };
  for (const item of sellerScoped) {
    const st = String(item.status || 'pending').toLowerCase();
    if (st === 'approved') counts.approved += 1;
    else if (st === 'rejected') counts.rejected += 1;
    else if (st === 'pending') counts.pending += 1;
  }
  for (const key of Object.keys(counts)) {
    const el = document.querySelector(`[data-count-listings="${key}"]`);
    if (el) el.textContent = String(counts[key]);
  }

  const clearSellerBtn = document.getElementById('clear-listings-seller-filter-btn');
  if (clearSellerBtn) {
    clearSellerBtn.classList.toggle('hidden', state.listingSellerFilter === 'all');
  }
  const sellerFilterSelect = document.getElementById('listings-seller-filter');
  if (sellerFilterSelect && sellerFilterSelect.value !== state.listingSellerFilter) {
    sellerFilterSelect.value = state.listingSellerFilter;
  }

  const tbody = document.getElementById('admin-listings-tbody');
  if (!tbody) return;
  const pageData = getCurrentListingsPage();
  const visible = pageData.items;
  syncListingBulkControls(visible);
  renderPaginationBar('admin-listings-pagination', pageData, {
    target: 'listings',
    itemLabel: 'listings',
    pageSizeOptions: [10, 20, 50, 100]
  });

  if (visible.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="px-5 py-10 text-center text-xs text-neutral-500">
          No listings match the current filter or search query.
        </td>
      </tr>
    `;
    return;
  }

  const sellerById = new Map(state.sellers.map(s => [s.id, s]));

  tbody.innerHTML = visible.map(item => {
    const status = String(item.status || 'pending').toLowerCase();
    const checked = state.selectedListingIds.has(item.id);
    const photoUrl = resolveProductThumbnail(item);
    const fallbackImg = getPartPlaceholderUrl(item);
    const vehicle = [item.make, item.model, item.year].filter(Boolean).join(' · ') || 'Unspecified vehicle';
    const sellerRecord = sellerById.get(item.seller_id || item.seller_profile_id) || null;
    let hiddenReason = '';
    if (status === 'approved') {
      if (sellerRecord && sellerRecord.isSuspended) {
        hiddenReason = 'Hidden on marketplace · Seller suspended';
      } else if (sellerRecord && !sellerRecord.isVerified) {
        hiddenReason = 'Hidden on marketplace · Verify seller';
      } else if (item.is_available === false) {
        hiddenReason = 'Hidden on marketplace · Marked unavailable';
      }
    }

    return `
      <tr class="hover:bg-neutral-50 ${checked ? 'bg-neutral-100/70' : ''}" data-listing-row="${escapeHtml(item.id)}">
        <td class="px-4 py-3 text-center align-top">
          <input type="checkbox" class="admin-listing-checkbox mt-1 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900 cursor-pointer" data-id="${escapeHtml(item.id)}" ${checked ? 'checked' : ''} aria-label="Select ${escapeHtml(item.part_name || 'listing')}">
        </td>
        <td class="px-4 py-3 align-top">
          <div class="flex items-start gap-3">
            <img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(item.part_name || 'Part photo')}" onerror="this.onerror=null;this.src='${escapeHtml(fallbackImg)}';" class="w-12 h-12 rounded-lg object-cover border border-neutral-200 bg-neutral-100 shrink-0" loading="lazy">
            <div class="min-w-0">
              <p class="font-semibold text-neutral-900 text-sm leading-snug break-words">${escapeHtml(item.part_name || 'Untitled part')}</p>
              <p class="text-xs text-neutral-500 mt-0.5">${escapeHtml(vehicle)}</p>
              ${item.part_number ? `<p class="text-[11px] font-mono text-neutral-600 mt-0.5">OEM: ${escapeHtml(item.part_number)}</p>` : ''}
            </div>
          </div>
        </td>
        <td class="px-4 py-3 align-top">
          <p class="text-xs font-semibold text-neutral-900">${escapeHtml(item.seller_name || 'Unknown seller')}</p>
          <p class="text-xs font-mono text-neutral-500 mt-0.5">${escapeHtml(item.seller_contact || '—')}</p>
          <p class="text-[11px] text-neutral-400 mt-0.5">${escapeHtml(formatAdminTimestamp(item.created_at))}</p>
        </td>
        <td class="px-4 py-3 align-top whitespace-nowrap">
          <p class="text-sm font-bold text-neutral-900 tabular-nums">${escapeHtml(formatEgpAmount(item.price))}</p>
          <p class="text-xs text-neutral-500 tabular-nums">Qty: ${escapeHtml(String(item.quantity ?? 1))} · ${item.is_available === false ? 'Unavailable' : 'Available'}</p>
        </td>
        <td class="px-4 py-3 align-top">
          ${renderStatusDot(status)}
          ${hiddenReason ? `
            <p class="text-[11px] font-medium text-amber-700 mt-1 max-w-[200px] leading-snug" data-listing-hidden-reason>${escapeHtml(hiddenReason)}</p>
          ` : ''}
          ${status === 'rejected' && item.rejection_reason ? `
            <p class="text-[11px] text-red-700 mt-1 max-w-[200px] leading-snug">${escapeHtml(item.rejection_reason)}</p>
          ` : ''}
        </td>
        <td class="px-4 py-3 align-top text-right whitespace-nowrap">
          <div class="inline-flex items-center justify-end gap-1.5">
            ${status !== 'approved' ? `
              <button type="button" data-listing-action="approve" data-id="${escapeHtml(item.id)}" class="min-h-[34px] px-2.5 py-1 rounded-md bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 cursor-pointer">Approve</button>
            ` : ''}
            ${status !== 'rejected' ? `
              <button type="button" data-listing-action="reject" data-id="${escapeHtml(item.id)}" class="min-h-[34px] px-2.5 py-1 rounded-md border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 cursor-pointer">Reject</button>
            ` : ''}
            <button type="button" data-listing-action="edit" data-id="${escapeHtml(item.id)}" class="min-h-[34px] px-2.5 py-1 rounded-md border border-neutral-200 bg-white text-neutral-700 text-xs font-semibold hover:bg-neutral-100 cursor-pointer">Edit</button>
            <button type="button" data-listing-action="delete" data-id="${escapeHtml(item.id)}" aria-label="Delete listing ${escapeHtml(item.part_name || '')}" class="min-h-[34px] px-2 py-1 rounded-md border border-neutral-200 bg-white text-red-700 hover:bg-red-50 cursor-pointer" title="Delete listing &amp; photos">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">delete</span>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function getSellerResponseBadgeMeta(status) {
  const normalized = String(status || 'new').toLowerCase();
  const map = {
    new: { label: 'New for seller', classes: 'bg-blue-50 text-blue-800 border-blue-200' },
    reviewing: { label: 'Seller reviewing', classes: 'bg-amber-50 text-amber-800 border-amber-200' },
    available: { label: 'Part available', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
    unavailable: { label: 'Not available', classes: 'bg-red-50 text-red-700 border-red-200' },
    fulfilled: { label: 'Fulfilled by seller', classes: 'bg-emerald-100 text-emerald-900 border-emerald-300' }
  };
  return map[normalized] || map.new;
}

function renderCustomRequestsTable() {
  const counts = { all: state.customRequests.length, pending: 0, contacted: 0, fulfilled: 0, closed: 0 };
  for (const r of state.customRequests) {
    const st = String(r.status || 'pending').toLowerCase();
    if (counts[st] !== undefined) counts[st] += 1;
  }
  for (const key of Object.keys(counts)) {
    const el = document.querySelector(`[data-count-requests="${key}"]`);
    if (el) el.textContent = String(counts[key]);
  }

  const tbody = document.getElementById('admin-requests-tbody');
  if (!tbody) return;
  const sellerById = new Map(state.sellers.map(s => [s.id, s]));
  const q = state.requestSearch.trim().toLowerCase();
  const visible = state.customRequests.filter(req => {
    const st = String(req.status || 'pending').toLowerCase();
    if (state.requestFilter !== 'all' && st !== state.requestFilter) return false;
    if (!q) return true;
    const assignedSeller = req.assigned_seller_id ? sellerById.get(req.assigned_seller_id) : null;
    return [
      req.car_details,
      req.vin,
      req.part_description,
      req.requester_name,
      req.whatsapp_phone,
      req.admin_notes,
      assignedSeller?.storeName,
      assignedSeller?.sellerName
    ]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  if (visible.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="px-5 py-10 text-center text-xs text-neutral-500">
          No custom part requests match the current filter.
        </td>
      </tr>
    `;
    return;
  }

  const activeSellers = state.sellers.filter(s => !s.isSuspended);

  tbody.innerHTML = visible.map(req => {
    const status = String(req.status || 'pending').toLowerCase();
    const waHref = buildAdminWhatsAppLink(req);
    const assignedSellerId = req.assigned_seller_id || '';
    const assignedSeller = assignedSellerId ? sellerById.get(assignedSellerId) : null;
    const responseMeta = assignedSellerId ? getSellerResponseBadgeMeta(req.seller_response_status) : null;

    // Sort matching specialist sellers first in the dropdown for quick routing
    const sellerChoices = [...activeSellers];
    if (assignedSeller && assignedSeller.isSuspended) {
      sellerChoices.unshift(assignedSeller);
    }
    const sortedChoices = sellerChoices
      .map(s => ({
        seller: s,
        matchesCar: doesSellerMatchCarDetails(s, req.car_details),
        summary: formatSellerSpecialtiesSummary(s, { lang: 'en', maxMakes: 2, maxModelsPerMake: 1 })
      }))
      .sort((a, b) => {
        if (a.matchesCar !== b.matchesCar) return a.matchesCar ? -1 : 1;
        return String(a.seller.storeName || a.seller.sellerName || '').localeCompare(
          String(b.seller.storeName || b.seller.sellerName || '')
        );
      });

    const sellerOptionsHtml = sortedChoices.map(({ seller, matchesCar, summary }) => {
      const baseLabel = seller.storeName || seller.sellerName || seller.phone || seller.id;
      const matchPrefix = matchesCar ? '★ ' : '';
      const specSuffix = summary ? ` (${summary})` : '';
      const suspSuffix = seller.isSuspended ? ' [Suspended]' : '';
      return `<option value="${escapeHtml(seller.id)}" ${assignedSellerId === seller.id ? 'selected' : ''}>${escapeHtml(`${matchPrefix}${baseLabel}${specSuffix}${suspSuffix}`)}</option>`;
    }).join('');

    return `
      <tr class="hover:bg-neutral-50" data-request-row="${escapeHtml(req.id)}">
        <td class="px-4 py-3.5 align-top">
          <p class="font-semibold text-neutral-900 text-sm">${escapeHtml(req.car_details || '—')}</p>
          <p class="text-xs font-mono text-neutral-500 mt-0.5">VIN: ${escapeHtml(req.vin || 'Not provided')}</p>
          <p class="text-[11px] text-neutral-400 mt-0.5">${escapeHtml(formatAdminTimestamp(req.created_at))}</p>
        </td>
        <td class="px-4 py-3.5 align-top max-w-xs">
          <p class="text-xs text-neutral-800 leading-relaxed whitespace-pre-wrap break-words">${escapeHtml(req.part_description || '—')}</p>
        </td>
        <td class="px-4 py-3.5 align-top whitespace-nowrap">
          <p class="text-xs font-semibold text-neutral-900">${escapeHtml(req.requester_name || 'Guest Visitor')}</p>
          <p class="text-xs font-mono text-neutral-600 mt-0.5">${escapeHtml(req.whatsapp_phone || '—')}</p>
          ${waHref ? `
            <a href="${escapeHtml(waHref)}" target="_blank" rel="noopener noreferrer" class="mt-2 inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-md bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 transition-colors">
              <span class="material-symbols-outlined text-[15px]" aria-hidden="true">chat</span>
              <span>WhatsApp</span>
            </a>
          ` : ''}
        </td>
        <td class="px-4 py-3.5 align-top min-w-[230px]">
          <select data-assign-request-seller="${escapeHtml(req.id)}" aria-label="Assign seller for ${escapeHtml(req.car_details || req.id)}" class="w-full min-h-[36px] text-xs font-medium rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-neutral-800 focus:border-neutral-900 focus:ring-0 cursor-pointer">
            <option value="">Unassigned</option>
            ${sellerOptionsHtml}
          </select>
          ${assignedSellerId && responseMeta ? `
            <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span class="inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${responseMeta.classes}">${escapeHtml(responseMeta.label)}</span>
              ${req.assigned_at ? `<span class="text-[10px] text-neutral-400 font-mono">${escapeHtml(formatAdminTimestamp(req.assigned_at))}</span>` : ''}
            </div>
            ${req._sellerWhatsAppUrl ? `
              <a href="${escapeHtml(req._sellerWhatsAppUrl)}" target="_blank" rel="noopener noreferrer" class="mt-1.5 inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-md bg-emerald-700 text-white text-[11px] font-semibold hover:bg-emerald-800 transition-colors">
                <span class="material-symbols-outlined text-[14px]" aria-hidden="true">chat</span>
                <span>Notify Seller (WhatsApp)</span>
              </a>
            ` : ''}
            ${req.seller_response_note ? `<p class="mt-1 text-[11px] text-neutral-600 break-words">Seller note: ${escapeHtml(req.seller_response_note)}</p>` : ''}
          ` : ''}
        </td>
        <td class="px-4 py-3.5 align-top">
          <select data-request-status="${escapeHtml(req.id)}" aria-label="Status for request ${escapeHtml(req.car_details || req.id)}" class="min-h-[36px] text-xs font-semibold rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-neutral-800 focus:border-neutral-900 focus:ring-0 cursor-pointer">
            <option value="pending" ${status === 'pending' ? 'selected' : ''}>Pending</option>
            <option value="contacted" ${status === 'contacted' ? 'selected' : ''}>Contacted</option>
            <option value="fulfilled" ${status === 'fulfilled' ? 'selected' : ''}>Fulfilled</option>
            <option value="closed" ${status === 'closed' ? 'selected' : ''}>Closed</option>
          </select>
        </td>
        <td class="px-4 py-3.5 align-top min-w-[240px]">
          <div class="flex items-center gap-1.5">
            <input type="text" data-request-notes="${escapeHtml(req.id)}" value="${escapeHtml(req.admin_notes || '')}" maxlength="500" placeholder="Add internal sourcing note..." aria-label="Admin notes for ${escapeHtml(req.car_details || req.id)}" class="flex-1 min-h-[36px] px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 bg-neutral-50 text-neutral-900 focus:bg-white focus:border-neutral-900 focus:ring-0">
            <button type="button" data-save-request="${escapeHtml(req.id)}" class="min-h-[36px] px-3 py-1.5 rounded-lg bg-neutral-900 text-white text-xs font-semibold hover:bg-neutral-800 cursor-pointer shrink-0">Save</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function getFilteredOrders() {
  const q = state.orderSearch.trim().toLowerCase();
  return state.orders.filter(o => {
    const st = String(o.status || 'pending').toLowerCase();
    if (state.orderFilter !== 'all' && st !== state.orderFilter) return false;
    if (!q) return true;
    return [o.order_number, o.part_name, o.part_number, o.buyer_name, o.buyer_contact, o.seller_name]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
}

function renderOrdersTable() {
  const counts = { all: state.orders.length, pending: 0, accepted: 0, delivered: 0, cancelled: 0, declined: 0 };
  for (const o of state.orders) {
    const st = String(o.status || 'pending').toLowerCase();
    if (counts[st] !== undefined) counts[st] += 1;
  }
  for (const key of Object.keys(counts)) {
    const el = document.querySelector(`[data-count-orders="${key}"]`);
    if (el) el.textContent = String(counts[key]);
  }

  const tbody = document.getElementById('admin-orders-tbody');
  if (!tbody) return;
  const visible = getFilteredOrders();

  if (visible.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="px-5 py-10 text-center text-xs text-neutral-500">
          No marketplace orders match the current filter.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = visible.map(o => {
    const status = String(o.status || 'pending').toLowerCase();
    const canForceCancel = status === 'pending' || status === 'accepted';
    const qty = Math.max(1, Number(o.quantity || 1));
    const total = qty * Number(o.listing_price || 0);
    const isDelivered = status === 'delivered' || status === 'completed';
    const deliveredAt = o.delivered_at || o.deliveredAt || (isDelivered ? (o.updated_at || o.updatedAt || null) : null);
    return `
      <tr class="hover:bg-neutral-50">
        <td class="px-4 py-3.5 align-top whitespace-nowrap">
          <p class="font-mono text-xs font-semibold text-neutral-900">${escapeHtml(o.order_number || o.id)}</p>
          <p class="text-[11px] text-neutral-500 mt-0.5 tabular-nums">${escapeHtml(formatAdminTimestamp(o.created_at))}</p>
        </td>
        <td class="px-4 py-3.5 align-top">
          <p class="text-xs font-semibold text-neutral-900">${escapeHtml(o.part_name || '—')}</p>
          <p class="text-[11px] text-neutral-500 mt-0.5">Qty: ${escapeHtml(String(qty))}${o.part_number ? ` · OEM ${escapeHtml(o.part_number)}` : ''}</p>
        </td>
        <td class="px-4 py-3.5 align-top whitespace-nowrap">
          <p class="text-xs font-semibold text-neutral-900">${escapeHtml(o.buyer_name || '—')}</p>
          <p class="text-xs font-mono text-neutral-500">${escapeHtml(o.buyer_contact || '—')}</p>
        </td>
        <td class="px-4 py-3.5 align-top">
          <p class="text-xs font-medium text-neutral-800">${escapeHtml(o.seller_name || '—')}</p>
        </td>
        <td class="px-4 py-3.5 align-top whitespace-nowrap">
          <p class="text-xs font-bold text-neutral-900 tabular-nums">${escapeHtml(formatEgpAmount(total))}</p>
        </td>
        <td class="px-4 py-3.5 align-top whitespace-nowrap">
          ${renderStatusDot(status)}
          ${deliveredAt ? `<p class="text-[11px] text-emerald-700 font-medium mt-1 tabular-nums" data-order-delivered-at title="Delivered timestamp">Delivered ${escapeHtml(formatAdminTimestamp(deliveredAt))}</p>` : ''}
        </td>
        <td class="px-4 py-3.5 align-top text-right whitespace-nowrap">
          ${canForceCancel ? `
            <button type="button" data-force-cancel-order="${escapeHtml(o.id)}" data-order-number="${escapeHtml(o.order_number || o.id)}" class="min-h-[34px] px-2.5 py-1 rounded-md border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 cursor-pointer">
              Force Cancel
            </button>
          ` : '<span class="text-xs text-neutral-400">—</span>'}
        </td>
      </tr>
    `;
  }).join('');
}

function populateSellerSelectors() {
  const sortedSellers = [...state.sellers].sort((a, b) =>
    String(a.storeName || a.sellerName || '').localeCompare(String(b.storeName || b.sellerName || ''))
  );

  const filterSelect = document.getElementById('listings-seller-filter');
  if (filterSelect) {
    const prevValue = state.listingSellerFilter;
    filterSelect.innerHTML = [
      '<option value="all">All Sellers</option>',
      ...sortedSellers.map(s => {
        const label = s.storeName
          ? `${s.storeName}${s.sellerName ? ` (${s.sellerName})` : ''}`
          : (s.sellerName || s.phone || s.id.slice(0, 8));
        return `<option value="${escapeHtml(s.id)}">${escapeHtml(label)}</option>`;
      })
    ].join('');
    if (prevValue !== 'all' && sortedSellers.some(s => s.id === prevValue)) {
      filterSelect.value = prevValue;
    } else {
      state.listingSellerFilter = 'all';
      filterSelect.value = 'all';
    }
  }

  const uploadSelect = document.getElementById('admin-upload-seller-select');
  if (uploadSelect) {
    const prevSelected = uploadSelect.value;
    uploadSelect.innerHTML = [
      '<option value="">Select a seller...</option>',
      ...sortedSellers.map(s => {
        const store = s.storeName || s.sellerName || 'Unnamed Seller';
        const phone = s.phone ? ` · ${s.phone}` : '';
        const flag = s.isSuspended ? ' [Suspended]' : '';
        return `<option value="${escapeHtml(s.id)}">${escapeHtml(`${store}${phone}${flag}`)}</option>`;
      })
    ].join('');
    if (prevSelected && sortedSellers.some(s => s.id === prevSelected)) {
      uploadSelect.value = prevSelected;
    }
    syncUploadSellerWarning();
  }
}

function renderSellersDirectory() {
  const counts = { all: state.sellers.length, verified: 0, unverified: 0, suspended: 0 };
  for (const s of state.sellers) {
    if (s.isVerified) counts.verified += 1;
    else counts.unverified += 1;
    if (s.isSuspended) counts.suspended += 1;
  }
  for (const key of Object.keys(counts)) {
    const el = document.querySelector(`[data-count-sellers="${key}"]`);
    if (el) el.textContent = String(counts[key]);
  }
  const sellerCountEl = document.getElementById('sellers-directory-count');
  if (sellerCountEl) sellerCountEl.textContent = String(state.sellers.length);

  const sellersTbody = document.getElementById('admin-sellers-tbody');
  if (!sellersTbody) return;

  const sq = state.sellerSearch.trim().toLowerCase();
  const filteredSellers = state.sellers.filter(s => {
    if (state.sellerFilter === 'verified' && !s.isVerified) return false;
    if (state.sellerFilter === 'unverified' && s.isVerified) return false;
    if (state.sellerFilter === 'suspended' && !s.isSuspended) return false;
    if (!sq) return true;
    return [
      s.storeName,
      s.sellerName,
      s.phone,
      s.governorate,
      s.area,
      s.email,
      buildSellerSpecialtiesSearchText(s)
    ]
      .join(' ')
      .toLowerCase()
      .includes(sq);
  });

  const pageData = paginateItems(filteredSellers, state.sellersPage, state.sellersPageSize);
  state.sellersPage = pageData.currentPage;
  renderPaginationBar('admin-sellers-pagination', pageData, {
    target: 'sellers',
    itemLabel: 'sellers',
    pageSizeOptions: [10, 15, 25, 50]
  });

  const isSuperAdmin = state.adminRole === 'super_admin';
  if (pageData.items.length === 0) {
    sellersTbody.innerHTML = '<tr><td colspan="8" class="px-5 py-8 text-center text-xs text-neutral-500">No sellers match the current filter.</td></tr>';
    return;
  }

  sellersTbody.innerHTML = pageData.items.map(s => {
    const location = [s.governorate, s.area].filter(Boolean).join(', ') || s.address || '—';
    const activeCount = Number(s.activeListings ?? s.approvedListings ?? 0);
    const totalCount = Number(s.listingCount ?? 0);
    const pendingCount = Number(s.pendingListings ?? 0);
    const lastActivity = formatAdminTimestamp(s.lastActivityAt || s.lastSignInAt || s.createdAt);
    const verifyTooltip = s.isVerified
      ? 'Verified seller (visible on marketplace) — click to remove verification'
      : 'Unverified seller (hidden from marketplace) — click to verify';

    const specialtyEntries = getSellerSpecialtyEntries(s, 'en');
    const fullSpecialtyTitle = formatSellerSpecialtiesSummary(s, { lang: 'en', maxMakes: 20, maxModelsPerMake: 10 });
    const specialtiesHtml = specialtyEntries.length === 0
      ? '<span class="text-xs text-neutral-400">Not specified</span>'
      : `<div class="flex flex-wrap gap-1 max-w-[230px]" title="${escapeHtml(fullSpecialtyTitle)}">${
          specialtyEntries.slice(0, 3).map(entry => {
            const modelsHint = entry.allModels
              ? ''
              : ` (${entry.models.slice(0, 2).map(m => m.label).join(', ')}${entry.models.length > 2 ? ` +${entry.models.length - 2}` : ''})`;
            return `<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-neutral-100 border border-neutral-200 text-[11px] font-medium text-neutral-800">${escapeHtml(entry.makeLabel + modelsHint)}</span>`;
          }).join('')
        }${specialtyEntries.length > 3 ? `<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-neutral-900 text-white text-[10px] font-semibold">+${specialtyEntries.length - 3}</span>` : ''}</div>`;

    return `
      <tr class="hover:bg-neutral-50">
        <td class="px-4 py-3.5 align-top">
          <p class="text-sm font-semibold text-neutral-900">${escapeHtml(s.storeName || 'Unnamed store')}</p>
          <p class="text-xs text-neutral-500">${escapeHtml(s.sellerName || '—')}</p>
        </td>
        <td class="px-4 py-3.5 align-top">
          <p class="text-xs font-mono text-neutral-800">${escapeHtml(s.phone || '—')}</p>
          <p class="text-xs text-neutral-500 mt-0.5">${escapeHtml(location)}</p>
        </td>
        <td class="px-4 py-3.5 align-top">
          ${specialtiesHtml}
        </td>
        <td class="px-4 py-3.5 align-top whitespace-nowrap">
          <button type="button" data-view-seller-listings="${escapeHtml(s.id)}" class="text-left group cursor-pointer" title="View this seller's listings">
            <p class="text-xs font-bold text-emerald-700 group-hover:underline underline-offset-2 tabular-nums">${escapeHtml(activeCount.toLocaleString('en-US'))} active</p>
            <p class="text-[11px] text-neutral-500 tabular-nums">${escapeHtml(totalCount.toLocaleString('en-US'))} total · ${escapeHtml(pendingCount.toLocaleString('en-US'))} pending</p>
          </button>
        </td>
        <td class="px-4 py-3.5 align-top whitespace-nowrap">
          <span class="text-xs font-mono text-neutral-600 tabular-nums">${escapeHtml(lastActivity)}</span>
        </td>
        <td class="px-4 py-3.5 align-top whitespace-nowrap text-center">
          <button type="button" data-toggle-verify-seller="${escapeHtml(s.id)}" data-current-verified="${s.isVerified ? 'true' : 'false'}" aria-label="${escapeHtml(verifyTooltip)}" title="${escapeHtml(verifyTooltip)}" class="inline-flex items-center justify-center w-9 h-9 rounded-lg border transition-colors cursor-pointer ${s.isVerified ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'border-neutral-200 bg-white text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100'}">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">${s.isVerified ? 'verified' : 'verified_user'}</span>
          </button>
        </td>
        <td class="px-4 py-3.5 align-top whitespace-nowrap">
          ${s.isSuspended
            ? '<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-red-800"><span class="h-2 w-2 rounded-full bg-red-600" aria-hidden="true"></span>Suspended</span>'
            : '<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800"><span class="h-2 w-2 rounded-full bg-emerald-600" aria-hidden="true"></span>Active</span>'}
        </td>
        <td class="px-4 py-3.5 align-top text-right whitespace-nowrap">
          <div class="inline-flex items-center justify-end gap-1.5">
            ${isSuperAdmin ? `
              <button type="button" data-upload-for-seller="${escapeHtml(s.id)}" class="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-md bg-neutral-900 text-white text-xs font-semibold hover:bg-neutral-800 cursor-pointer" title="Upload single or bulk products for this seller">
                <span class="material-symbols-outlined text-[15px]" aria-hidden="true">upload_file</span>
                <span>Upload</span>
              </button>
            ` : ''}
            <button type="button" data-suspend-user="${escapeHtml(s.id)}" data-account-type="seller" data-next-suspended="${s.isSuspended ? 'false' : 'true'}" data-user-label="${escapeHtml(s.storeName || s.sellerName || s.id)}" class="min-h-[34px] px-3 py-1 rounded-md border text-xs font-semibold cursor-pointer ${s.isSuspended ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'}">
              ${s.isSuspended ? 'Activate' : 'Suspend'}
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function renderBuyersDirectory() {
  const counts = { all: state.buyers.length, active: 0, suspended: 0, with_orders: 0 };
  for (const b of state.buyers) {
    if (b.isSuspended) counts.suspended += 1;
    else counts.active += 1;
    if (Number(b.orderCount || 0) > 0) counts.with_orders += 1;
  }
  for (const key of Object.keys(counts)) {
    const el = document.querySelector(`[data-count-buyers="${key}"]`);
    if (el) el.textContent = String(counts[key]);
  }
  const buyerCountEl = document.getElementById('buyers-directory-count');
  if (buyerCountEl) buyerCountEl.textContent = String(state.buyers.length);

  const buyersTbody = document.getElementById('admin-buyers-tbody');
  if (!buyersTbody) return;

  const bq = state.buyerSearch.trim().toLowerCase();
  const filteredBuyers = state.buyers.filter(b => {
    if (state.buyerFilter === 'active' && b.isSuspended) return false;
    if (state.buyerFilter === 'suspended' && !b.isSuspended) return false;
    if (state.buyerFilter === 'with_orders' && Number(b.orderCount || 0) <= 0) return false;
    if (!bq) return true;
    return [b.buyerName, b.phone, b.email].join(' ').toLowerCase().includes(bq);
  });

  const pageData = paginateItems(filteredBuyers, state.buyersPage, state.buyersPageSize);
  state.buyersPage = pageData.currentPage;
  renderPaginationBar('admin-buyers-pagination', pageData, {
    target: 'buyers',
    itemLabel: 'buyers',
    pageSizeOptions: [10, 15, 25, 50]
  });

  if (pageData.items.length === 0) {
    buyersTbody.innerHTML = '<tr><td colspan="6" class="px-5 py-8 text-center text-xs text-neutral-500">No buyers match the current filter.</td></tr>';
    return;
  }

  buyersTbody.innerHTML = pageData.items.map(b => `
    <tr class="hover:bg-neutral-50">
      <td class="px-4 py-3.5 align-top">
        <p class="text-sm font-semibold text-neutral-900">${escapeHtml(b.buyerName || 'Unnamed buyer')}</p>
        <p class="text-xs text-neutral-500">${escapeHtml(b.email || '—')}</p>
      </td>
      <td class="px-4 py-3.5 align-top font-mono text-xs text-neutral-800 whitespace-nowrap">${escapeHtml(b.phone || '—')}</td>
      <td class="px-4 py-3.5 align-top text-xs font-bold text-neutral-900 tabular-nums whitespace-nowrap">${escapeHtml(String(b.orderCount ?? 0))}</td>
      <td class="px-4 py-3.5 align-top text-xs text-neutral-500 tabular-nums whitespace-nowrap">${escapeHtml(formatAdminTimestamp(b.createdAt))}</td>
      <td class="px-4 py-3.5 align-top whitespace-nowrap">
        ${b.isSuspended
          ? '<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-red-800"><span class="h-2 w-2 rounded-full bg-red-600" aria-hidden="true"></span>Suspended</span>'
          : '<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800"><span class="h-2 w-2 rounded-full bg-emerald-600" aria-hidden="true"></span>Active</span>'}
      </td>
      <td class="px-4 py-3.5 align-top text-right whitespace-nowrap">
        <button type="button" data-suspend-user="${escapeHtml(b.id)}" data-account-type="buyer" data-next-suspended="${b.isSuspended ? 'false' : 'true'}" data-user-label="${escapeHtml(b.buyerName || b.phone || b.id)}" class="min-h-[34px] px-3 py-1 rounded-md border text-xs font-semibold cursor-pointer ${b.isSuspended ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'}">
          ${b.isSuspended ? 'Activate' : 'Suspend'}
        </button>
      </td>
    </tr>
  `).join('');
}

function renderUsersDirectory() {
  populateSellerSelectors();
  renderSellersDirectory();
  renderBuyersDirectory();
  renderAdminTeamTable();
  renderCustomRequestsTable();
}

function renderAdminTeamTable() {
  const tbody = document.getElementById('admin-team-tbody');
  if (!tbody) return;

  const rows = [
    {
      email: 'o.saleh.se@gmail.com',
      role: 'super_admin',
      createdAt: null,
      protected: true
    },
    ...state.admins.filter(a => a.email && a.email.toLowerCase() !== 'o.saleh.se@gmail.com')
  ];

  tbody.innerHTML = rows.map(a => `
    <tr class="hover:bg-neutral-50">
      <td class="px-4 py-2.5 text-xs font-semibold text-neutral-900">${escapeHtml(a.email)}</td>
      <td class="px-4 py-2.5 text-xs font-mono text-neutral-600">${escapeHtml(a.role === 'super_admin' ? 'super_admin' : 'admin')}</td>
      <td class="px-4 py-2.5 text-xs text-neutral-500 tabular-nums">${a.protected ? 'Primary owner' : escapeHtml(formatAdminTimestamp(a.createdAt))}</td>
      <td class="px-4 py-2.5 text-right">
        ${a.protected
          ? '<span class="text-xs text-neutral-400">Protected</span>'
          : `<button type="button" data-revoke-admin-email="${escapeHtml(a.email)}" class="min-h-[32px] px-2.5 py-1 rounded-md border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 cursor-pointer">Revoke</button>`}
      </td>
    </tr>
  `).join('');
}

function renderTrendingChipsEditor() {
  const container = document.getElementById('trending-chips-list');
  if (!container) return;
  const chips = state.settings.trendingChips || [];
  if (chips.length === 0) {
    container.innerHTML = '<span class="text-xs text-neutral-500">No trending chips configured. Add one above or reset defaults.</span>';
    return;
  }
  container.innerHTML = chips.map((chip, idx) => `
    <span class="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-800">
      <span>${escapeHtml(chip)}</span>
      <button type="button" data-remove-chip-index="${idx}" aria-label="Remove chip ${escapeHtml(chip)}" class="inline-flex items-center justify-center h-5 w-5 rounded text-neutral-400 hover:text-red-700 hover:bg-red-50 cursor-pointer">
        <span class="material-symbols-outlined text-[15px]" aria-hidden="true">close</span>
      </button>
    </span>
  `).join('');
}

function renderSettingsForm() {
  const bannerEnabledEl = document.getElementById('setting-banner-enabled');
  const bannerEnEl = document.getElementById('setting-banner-en');
  const bannerArEl = document.getElementById('setting-banner-ar');
  const autoApproveEl = document.getElementById('setting-auto-approve');
  const maintenanceEl = document.getElementById('setting-maintenance-mode');
  const showTrendingEl = document.getElementById('setting-show-trending-chips');
  const updatedEl = document.getElementById('settings-last-updated');

  if (bannerEnabledEl) bannerEnabledEl.checked = Boolean(state.settings.bannerEnabled);
  if (bannerEnEl) bannerEnEl.value = state.settings.bannerTextEn || '';
  if (bannerArEl) bannerArEl.value = state.settings.bannerTextAr || '';
  if (autoApproveEl) autoApproveEl.checked = Boolean(state.settings.autoApproveListings);
  if (maintenanceEl) maintenanceEl.checked = Boolean(state.settings.maintenanceMode);
  if (showTrendingEl) showTrendingEl.checked = Boolean(state.settings.showTrendingChips);
  if (updatedEl) {
    updatedEl.textContent = `Last updated: ${formatAdminTimestamp(state.settings.updatedAt)}`;
  }
  renderTrendingChipsEditor();
}

function renderReviewsModerationTable() {
  const badgeEl = document.getElementById('nav-badge-pending-reviews');
  const pendingCount = state.reviews.filter(r => r.reviewStatus === 'pending').length;
  const approvedCount = state.reviews.filter(r => r.reviewStatus === 'approved').length;
  const rejectedCount = state.reviews.filter(r => r.reviewStatus === 'rejected').length;
  const allCount = state.reviews.length;

  if (badgeEl) badgeEl.textContent = String(pendingCount);

  const countMap = { all: allCount, pending: pendingCount, approved: approvedCount, rejected: rejectedCount };
  document.querySelectorAll('[data-count-reviews]').forEach(el => {
    const key = el.getAttribute('data-count-reviews');
    el.textContent = String(countMap[key] ?? 0);
  });

  document.querySelectorAll('.review-filter-btn').forEach(btn => {
    const active = btn.dataset.reviewFilter === state.reviewFilter;
    btn.classList.toggle('bg-neutral-900', active);
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('font-semibold', active);
    btn.classList.toggle('text-neutral-600', !active);
    btn.classList.toggle('hover:bg-neutral-100', !active);
  });

  const tbody = document.getElementById('admin-reviews-tbody');
  const countEl = document.getElementById('reviews-table-count');
  if (!tbody) return;

  const q = String(state.reviewSearch || '').trim().toLowerCase();
  const filtered = state.reviews.filter(item => {
    if (state.reviewFilter !== 'all' && item.reviewStatus !== state.reviewFilter) return false;
    if (!q) return true;
    const haystack = [
      item.sellerName,
      item.buyerName,
      item.partName,
      item.reviewText,
      item.moderationNote
    ].join(' ').toLowerCase();
    return haystack.includes(q);
  });

  if (countEl) countEl.textContent = String(filtered.length);

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="px-5 py-10 text-center text-xs text-neutral-500">${
      state.reviewFilter === 'pending'
        ? 'No pending customer reviews waiting for Super Admin moderation.'
        : 'No customer reviews match the current filter.'
    }</td></tr>`;
    return;
  }

  const badgeStyle = {
    pending: 'bg-amber-50 text-amber-800 border-amber-200',
    approved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    rejected: 'bg-red-50 text-red-700 border-red-200'
  };

  tbody.innerHTML = filtered.map(item => {
    const st = item.reviewStatus || 'pending';
    const cls = badgeStyle[st] || 'bg-neutral-100 text-neutral-700 border-neutral-200';
    const stars = '★'.repeat(Math.max(1, Math.min(5, Number(item.rating) || 0))) + '☆'.repeat(Math.max(0, 5 - (Number(item.rating) || 0)));
    return `<tr class="align-top hover:bg-neutral-50/70">
      <td class="px-4 py-3.5 max-w-[200px]">
        <p class="text-xs font-bold text-neutral-900 truncate">${escapeHtml(item.sellerName || 'Verified Seller')}</p>
        ${item.partName ? `<p class="mt-0.5 text-[11px] text-neutral-500 truncate">${escapeHtml(item.partName)}</p>` : ''}
        <p class="mt-1 font-mono text-[10px] text-neutral-400">${escapeHtml(formatAdminTimestamp(item.createdAt))}</p>
      </td>
      <td class="px-4 py-3.5 whitespace-nowrap">
        <p class="text-xs font-semibold text-neutral-900">${escapeHtml(item.buyerName || 'Verified Buyer')}</p>
      </td>
      <td class="px-4 py-3.5 whitespace-nowrap">
        <span class="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-2 py-1 text-xs font-bold text-amber-800" dir="ltr">
          <span>${stars}</span>
          <span class="tabular-nums">${escapeHtml(item.rating)}/5</span>
        </span>
      </td>
      <td class="px-4 py-3.5 min-w-[260px] max-w-[380px]">
        <p class="text-xs leading-relaxed text-neutral-800 whitespace-pre-line break-words">${escapeHtml(item.reviewText)}</p>
      </td>
      <td class="px-4 py-3.5 whitespace-nowrap">
        <span class="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${cls}">${escapeHtml(st)}</span>
        ${item.moderatedAt ? `<p class="mt-1 font-mono text-[10px] text-neutral-400">${escapeHtml(formatAdminTimestamp(item.moderatedAt))}</p>` : ''}
      </td>
      <td class="px-4 py-3.5 min-w-[240px]">
        <div class="space-y-2">
          <input type="text" data-review-note-input="${escapeHtml(item.id)}" value="${escapeHtml(item.moderationNote || '')}" maxlength="400" placeholder="Optional moderation note..." class="w-full min-h-[34px] px-2.5 py-1 text-xs rounded-lg border border-neutral-200 bg-neutral-50 text-neutral-900 focus:bg-white focus:border-neutral-900 focus:ring-0">
          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" data-moderate-review="${escapeHtml(item.id)}" data-decision="approved" ${st === 'approved' ? 'disabled' : ''} class="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-40 cursor-pointer">
              Approve &amp; Publish
            </button>
            <button type="button" data-moderate-review="${escapeHtml(item.id)}" data-decision="rejected" ${st === 'rejected' ? 'disabled' : ''} class="min-h-[32px] px-2.5 py-1 rounded-lg border border-red-200 bg-white text-red-700 text-xs font-semibold hover:bg-red-50 disabled:opacity-40 cursor-pointer">
              Reject
            </button>
          </div>
        </div>
      </td>
    </tr>`;
  }).join('');
}

async function moderateCustomerReview(ratingId, decision, triggerBtn) {
  if (state.adminRole !== 'super_admin') {
    showToast('Only a Super Admin can moderate customer reviews.', 'error');
    return;
  }
  const noteInput = document.querySelector(`[data-review-note-input="${CSS.escape(ratingId)}"]`);
  const moderationNote = noteInput ? noteInput.value.trim() : '';
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    const res = await adminApiFetch(`/api/admin/reviews/${encodeURIComponent(ratingId)}/moderate`, {
      method: 'POST',
      body: { decision, moderationNote }
    });
    if (res?.review) {
      const idx = state.reviews.findIndex(r => r.id === ratingId);
      if (idx >= 0) {
        state.reviews[idx] = { ...state.reviews[idx], ...res.review };
      }
    }
    await loadAuditLogs();
    renderReviewsModerationTable();
    renderAuditLogTable();
    showToast(
      decision === 'approved'
        ? 'Review approved and published to the seller profile.'
        : 'Review rejected and hidden from public view.',
      'success'
    );
  } catch (err) {
    showToast(err?.message || 'Failed to moderate review.', 'error');
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

function getSupplyIndex() {
  if (!state.supplyIndex) {
    state.supplyIndex = buildMarketplaceSupplyIndex({
      listings: state.listings,
      sellers: state.sellers,
      customRequests: state.customRequests
    });
  }
  return state.supplyIndex;
}

function populateSupplyMakeSelect(makeSummaries = []) {
  const select = document.getElementById('supply-make-filter');
  if (!select) return;
  const current = state.supplyMakeFilter || 'all';
  const filteredMakes = state.supplyScope === 'popular'
    ? makeSummaries.filter(m => m.isPopularMake)
    : makeSummaries;

  const options = ['<option value="all">All Makes</option>'];
  for (const m of filteredMakes) {
    const gapLabel = m.gapModels > 0 ? `${m.gapModels} gaps` : 'full';
    options.push(
      `<option value="${escapeHtml(m.makeSlug)}">${escapeHtml(m.makeName)} (${escapeHtml(gapLabel)} · ${m.coveredModels}/${m.totalModels})</option>`
    );
  }
  select.innerHTML = options.join('');
  if (current !== 'all' && filteredMakes.some(m => m.makeSlug === current)) {
    select.value = current;
  } else {
    state.supplyMakeFilter = 'all';
    select.value = 'all';
  }
}

function renderSupplyKpis(index) {
  const s = index.summary;
  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };

  setText('nav-badge-supply-gaps', s.gapModels);
  setText('supply-kpi-coverage-pct', `${s.coveragePercent.toFixed(1)}%`);
  setText(
    'supply-kpi-covered-fraction',
    `${s.coveredModels.toLocaleString('en-US')} / ${s.totalCatalogModels.toLocaleString('en-US')}`
  );
  setText('supply-kpi-gap-models', s.gapModels.toLocaleString('en-US'));
  setText(
    'supply-kpi-popular-gaps',
    `${s.popularGapModels.toLocaleString('en-US')} / ${s.popularTotalModels.toLocaleString('en-US')}`
  );
  setText('supply-kpi-low-models', s.lowSupplyModels.toLocaleString('en-US'));
  setText('supply-kpi-active-parts', s.totalActiveParts.toLocaleString('en-US'));
  setText('supply-kpi-active-sellers', s.activeSellersWithInventory.toLocaleString('en-US'));
  setText('supply-kpi-pending-parts', s.totalPendingParts.toLocaleString('en-US'));
}

function getSupplyBaseScopedRows(index) {
  return filterAndSortSupplyRows(index.rows, {
    status: 'all',
    makeSlug: state.supplyMakeFilter,
    scope: state.supplyScope,
    missingYear: state.supplyMissingYear,
    search: state.supplySearch,
    sort: state.supplySort
  });
}

function getFilteredSupplyRows() {
  const index = getSupplyIndex();
  return filterAndSortSupplyRows(index.rows, {
    status: state.supplyFilter,
    makeSlug: state.supplyMakeFilter,
    scope: state.supplyScope,
    missingYear: state.supplyMissingYear,
    search: state.supplySearch,
    sort: state.supplySort
  });
}

function syncSupplyResetButton() {
  const btn = document.getElementById('reset-supply-filters-btn');
  if (!btn) return;
  const isDirty =
    state.supplyFilter !== 'all' ||
    state.supplyScope !== 'all' ||
    state.supplyMakeFilter !== 'all' ||
    state.supplyMissingYear !== 'all' ||
    Boolean(state.supplySearch.trim()) ||
    state.supplySort !== 'gaps_first';
  btn.classList.toggle('hidden', !isDirty);
}

function renderSupplyModerationTable() {
  const index = getSupplyIndex();
  renderSupplyKpis(index);

  const scopedRows = getSupplyBaseScopedRows(index);
  const statusCounts = {
    all: scopedRows.length,
    gap: scopedRows.filter(r => r.supplyStatus === 'gap').length,
    low: scopedRows.filter(r => r.supplyStatus === 'low').length,
    covered: scopedRows.filter(r => r.supplyStatus === 'covered').length,
    has_pending: scopedRows.filter(r => r.pendingPartsCount > 0).length,
    has_demand: scopedRows.filter(r => r.demandRequestsCount > 0).length
  };
  for (const [key, count] of Object.entries(statusCounts)) {
    const el = document.querySelector(`[data-count-supply="${key}"]`);
    if (el) el.textContent = count.toLocaleString('en-US');
  }

  syncSupplyResetButton();

  const filtered = getFilteredSupplyRows();
  const tableCountEl = document.getElementById('supply-table-count');
  if (tableCountEl) tableCountEl.textContent = filtered.length.toLocaleString('en-US');

  const pagination = paginateItems(filtered, state.supplyPage, state.supplyPageSize);
  state.supplyPage = pagination.currentPage;

  const tbody = document.getElementById('admin-supply-tbody');
  if (!tbody) return;

  const isSuperAdmin = state.adminRole === 'super_admin';

  if (pagination.items.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="px-5 py-10 text-center text-xs text-neutral-500">
          No car models match the selected supply filters. Try resetting filters or switching market scope.
        </td>
      </tr>
    `;
  } else {
    tbody.innerHTML = pagination.items.map(row => {
      const statusText = row.supplyStatus === 'gap'
        ? '<span class="text-xs font-semibold text-red-700">No Sellers</span>'
        : row.supplyStatus === 'low'
          ? '<span class="text-xs font-semibold text-amber-700">Low Supply</span>'
          : '<span class="text-xs font-semibold text-emerald-700">Covered</span>';

      const statusSub = row.supplyStatus === 'gap'
        ? (row.pendingPartsCount > 0 ? `${row.pendingPartsCount} pending review` : 'Zero live listings')
        : row.supplyStatus === 'low'
          ? (row.activeSellerCount === 1 ? 'Single-seller risk' : 'Under 3 active parts')
          : 'Multi-seller depth';

      const metaParts = [];
      if (row.isPopularMake) metaParts.push('Top 12 Egypt');
      if (!row.inCatalog) metaParts.push('Uncatalogued');
      const metaSubLine = metaParts.length > 0
        ? `<p class="text-[11px] text-neutral-500 mt-0.5">${escapeHtml(metaParts.join(' · '))}</p>`
        : '';

      const coveredSummary = row.coveredYearsLabel
        ? `<p class="text-xs font-mono text-neutral-800 tabular-nums">${escapeHtml(row.coveredYearsLabel)}</p>`
        : row.unspecifiedYearActiveParts > 0
          ? '<p class="text-xs text-neutral-600">Year unspecified</p>'
          : '<p class="text-xs font-medium text-red-700">No years covered</p>';

      const missingSummary = row.missingTargetYears.length === 0
        ? '<p class="text-[11px] text-emerald-700 mt-0.5">All 2015-2026 covered</p>'
        : row.coveredTargetYears.length === 0
          ? '<p class="text-[11px] text-neutral-500 mt-0.5">Missing all 2015-2026</p>'
          : `<p class="text-[11px] text-neutral-500 mt-0.5 truncate max-w-[240px]" title="Missing: ${escapeHtml(row.missingTargetYearsLabel)}">Missing: ${escapeHtml(row.missingTargetYearsLabel)}</p>`;

      const sellersSub = row.activeSellerCount > 0
        ? `<p class="text-[11px] text-neutral-500 tabular-nums">${row.verifiedSellerCount} verified</p>`
        : row.totalSellerCount > 0
          ? `<p class="text-[11px] text-amber-700 tabular-nums">${row.totalSellerCount} pending/inactive</p>`
          : '<p class="text-[11px] text-neutral-400">—</p>';

      const partsSub = row.pendingPartsCount > 0
        ? `<p class="text-[11px] text-amber-700 tabular-nums">+${row.pendingPartsCount} pending</p>`
        : row.activeStockUnits > 0
          ? `<p class="text-[11px] text-neutral-500 tabular-nums">${row.activeStockUnits.toLocaleString('en-US')} in stock</p>`
          : '<p class="text-[11px] text-neutral-400">—</p>';

      const demandHtml = row.demandRequestsCount > 0
        ? `<span class="text-xs font-semibold tabular-nums ${row.supplyStatus === 'gap' ? 'text-red-700' : 'text-neutral-900'}">${row.demandRequestsCount}</span>${row.openDemandRequestsCount > 0 ? `<p class="text-[11px] text-amber-700 tabular-nums">${row.openDemandRequestsCount} open</p>` : ''}`
        : '<span class="text-xs text-neutral-400 tabular-nums">—</span>';

      const suggestedYear = row.missingTargetYears.length > 0
        ? String(row.missingTargetYears[row.missingTargetYears.length - 1])
        : '';

      return `
        <tr class="hover:bg-neutral-50/80 transition-colors">
          <td class="px-4 py-3 align-top">
            <p class="text-sm font-semibold text-neutral-900 leading-snug">${escapeHtml(row.makeName)} <span class="font-medium text-neutral-700">${escapeHtml(row.modelName)}</span></p>
            ${metaSubLine}
          </td>
          <td class="px-4 py-3 align-top whitespace-nowrap">
            ${statusText}
            <p class="text-[11px] text-neutral-500 mt-0.5">${escapeHtml(statusSub)}</p>
          </td>
          <td class="px-4 py-3 align-top text-right whitespace-nowrap">
            <span class="text-sm font-bold tabular-nums ${row.activeSellerCount === 0 ? 'text-red-700' : 'text-neutral-900'}">${row.activeSellerCount.toLocaleString('en-US')}</span>
            ${sellersSub}
          </td>
          <td class="px-4 py-3 align-top text-right whitespace-nowrap">
            <span class="text-sm font-bold tabular-nums ${row.activePartsCount === 0 ? 'text-neutral-400' : 'text-neutral-900'}">${row.activePartsCount.toLocaleString('en-US')}</span>
            ${partsSub}
          </td>
          <td class="px-4 py-3 align-top">
            ${coveredSummary}
            ${missingSummary}
          </td>
          <td class="px-4 py-3 align-top text-right whitespace-nowrap">
            ${demandHtml}
          </td>
          <td class="px-4 py-3 align-top text-right whitespace-nowrap">
            <div class="inline-flex items-center justify-end gap-1.5">
              <button type="button" data-supply-action="inspect" data-supply-key="${escapeHtml(row.key)}" class="min-h-[32px] px-2.5 py-1 rounded-md border border-neutral-200 bg-white text-xs font-semibold text-neutral-800 hover:bg-neutral-100 cursor-pointer whitespace-nowrap">
                Inspect
              </button>
              ${isSuperAdmin ? `
                <button type="button" data-supply-action="upload" data-supply-key="${escapeHtml(row.key)}" data-supply-year="${escapeHtml(suggestedYear)}" class="min-h-[32px] px-2.5 py-1 rounded-md bg-neutral-900 text-white text-xs font-semibold hover:bg-neutral-800 cursor-pointer whitespace-nowrap">
                  Add Part
                </button>
              ` : `
                <button type="button" data-supply-action="listings" data-supply-key="${escapeHtml(row.key)}" class="min-h-[32px] px-2.5 py-1 rounded-md border border-neutral-200 bg-white text-xs font-semibold text-neutral-700 hover:bg-neutral-100 cursor-pointer whitespace-nowrap">
                  Listings
                </button>
              `}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  renderPaginationBar('admin-supply-pagination', pagination, {
    target: 'supply',
    itemLabel: 'car models',
    pageSizeOptions: [15, 25, 50, 100]
  });
}

function refreshSupplyModeration() {
  state.supplyIndex = buildMarketplaceSupplyIndex({
    listings: state.listings,
    sellers: state.sellers,
    customRequests: state.customRequests
  });
  populateSupplyMakeSelect(state.supplyIndex.makeSummaries);
  renderSupplyModerationTable();
  const detailDialog = document.getElementById('supply-detail-dialog');
  if (detailDialog?.open && state.activeSupplyDetailKey) {
    openSupplyDetailModal(state.activeSupplyDetailKey, { keepOpen: true });
  }
}

function openSupplyDetailModal(rowKey, { keepOpen = false } = {}) {
  const index = getSupplyIndex();
  const row = index.rows.find(r => r.key === rowKey);
  if (!row) return;
  state.activeSupplyDetailKey = rowKey;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };

  const statusLabel = row.supplyStatus === 'gap'
    ? 'No Sellers (Supply Gap)'
    : row.supplyStatus === 'low'
      ? 'Low Supply'
      : 'Covered';

  const tierLabel = row.isPopularMake
    ? 'Top 12 Egypt Make'
    : (row.inCatalog ? 'Standard Catalog' : 'Uncatalogued Model');

  setText('supply-detail-title', `${row.makeName} ${row.modelName}`);
  setText('supply-detail-subtitle', `${tierLabel} · ${statusLabel}`);
  setText('supply-detail-sellers-count', row.activeSellerCount.toLocaleString('en-US'));
  setText('supply-detail-parts-count', row.activePartsCount.toLocaleString('en-US'));
  setText('supply-detail-pending-count', row.pendingPartsCount.toLocaleString('en-US'));
  setText('supply-detail-demand-count', row.demandRequestsCount.toLocaleString('en-US'));
  setText('supply-detail-action-text', row.recommendedAction || 'Review coverage');

  const coveredCount = row.coveredTargetYears.length;
  const totalTarget = row.yearCoverage.length;
  setText('supply-detail-missing-summary', `${coveredCount}/${totalTarget} years covered`);

  const isSuperAdmin = state.adminRole === 'super_admin';
  const yearsGrid = document.getElementById('supply-detail-years-grid');
  if (yearsGrid) {
    yearsGrid.innerHTML = row.yearCoverage.map(yc => {
      const hasSupply = yc.activeParts > 0;
      const cellClass = hasSupply
        ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
        : 'border-red-200 bg-red-50/50 text-red-800';
      const subText = hasSupply
        ? `${yc.activeParts}p · ${yc.sellerCount}s`
        : 'No supply';
      if (!hasSupply && isSuperAdmin) {
        return `
          <button type="button" data-supply-detail-add-year="${yc.year}" title="Upload part for ${escapeHtml(row.makeName)} ${escapeHtml(row.modelName)} ${yc.year}" class="rounded-lg border px-2.5 py-2 text-left transition-colors hover:border-neutral-900 cursor-pointer ${cellClass}">
            <p class="font-mono text-xs font-bold tabular-nums">${yc.year}</p>
            <p class="text-[11px] font-medium mt-0.5 tabular-nums">${escapeHtml(subText)}</p>
          </button>
        `;
      }
      return `
        <div class="rounded-lg border px-2.5 py-2 ${cellClass}">
          <p class="font-mono text-xs font-bold tabular-nums">${yc.year}</p>
          <p class="text-[11px] font-medium mt-0.5 tabular-nums">${escapeHtml(subText)}</p>
        </div>
      `;
    }).join('');
  }

  const sellersBox = document.getElementById('supply-detail-sellers-container');
  if (sellersBox) {
    if (row.sellers.length === 0) {
      sellersBox.innerHTML = `
        <div class="px-4 py-6 text-center text-xs text-neutral-500 bg-neutral-50/60">
          No sellers currently list parts for <strong>${escapeHtml(row.makeName)} ${escapeHtml(row.modelName)}</strong>. Use Export CSV to assign this gap to sales outreach or upload initial inventory on behalf of a seller.
        </div>
      `;
    } else {
      sellersBox.innerHTML = `
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                <th class="px-3 py-2">Seller</th>
                <th class="px-3 py-2">Contact &amp; Area</th>
                <th class="px-3 py-2 text-right">Active</th>
                <th class="px-3 py-2 text-right">Pending</th>
                <th class="px-3 py-2">Years</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-neutral-200">
              ${row.sellers.map(s => {
                const loc = [s.governorate, s.area].filter(Boolean).join(', ');
                const flags = [];
                if (s.isVerified) flags.push('<span class="text-emerald-700 font-semibold">Verified</span>');
                if (s.isSuspended) flags.push('<span class="text-red-700 font-semibold">Suspended</span>');
                return `
                  <tr class="hover:bg-neutral-50">
                    <td class="px-3 py-2">
                      <p class="font-semibold text-neutral-900">${escapeHtml(s.storeName)}</p>
                      ${flags.length > 0 ? `<p class="text-[11px] mt-0.5">${flags.join(' · ')}</p>` : ''}
                    </td>
                    <td class="px-3 py-2 text-neutral-600">
                      <p class="font-mono tabular-nums">${escapeHtml(s.phone || '—')}</p>
                      ${loc ? `<p class="text-[11px] text-neutral-500">${escapeHtml(loc)}</p>` : ''}
                    </td>
                    <td class="px-3 py-2 text-right font-bold tabular-nums text-neutral-900">${s.activeParts}</td>
                    <td class="px-3 py-2 text-right font-semibold tabular-nums ${s.pendingParts > 0 ? 'text-amber-700' : 'text-neutral-400'}">${s.pendingParts}</td>
                    <td class="px-3 py-2 font-mono text-neutral-700 tabular-nums">${escapeHtml(s.coveredYearsLabel || '—')}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    }
  }

  const catEl = document.getElementById('supply-detail-categories');
  if (catEl) {
    catEl.textContent = row.categories.length > 0
      ? row.categories.map(c => `${c.label} (${c.count})`).join(' · ')
      : 'No active part categories listed yet for this model.';
  }

  const uploadBtn = document.getElementById('supply-detail-upload-btn');
  if (uploadBtn) {
    uploadBtn.classList.toggle('hidden', !isSuperAdmin);
    uploadBtn.classList.toggle('inline-flex', isSuperAdmin);
  }

  if (!keepOpen) {
    openDialog('supply-detail-dialog');
  }
}

function jumpFromSupplyToListings(row) {
  if (!row) return;
  closeDialog('supply-detail-dialog');
  state.listingFilter = 'all';
  state.listingSellerFilter = 'all';
  state.listingSearch = `${row.makeName} ${row.modelName}`.trim();
  state.listingsPage = 1;

  const searchInput = document.getElementById('listings-search-input');
  if (searchInput) searchInput.value = state.listingSearch;

  document.querySelectorAll('.listing-filter-btn').forEach(btn => {
    const active = btn.dataset.listingFilter === 'all';
    btn.classList.toggle('bg-neutral-900', active);
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('font-semibold', active);
    btn.classList.toggle('text-neutral-600', !active);
    btn.classList.toggle('hover:bg-neutral-100', !active);
  });

  setActiveTab('listings');
  renderListingsTable();
}

function exportSupplyModerationCsv() {
  const index = getSupplyIndex();
  const filtered = getFilteredSupplyRows();
  if (filtered.length === 0) {
    showToast('There are no vehicle models in the current view to export.', 'error');
    return;
  }
  const csv = buildSupplyModerationCsv(filtered, {
    targetYearStart: index.targetYearStart,
    targetYearEnd: index.targetYearEnd
  });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  const statusTag = state.supplyFilter === 'all' ? 'all' : state.supplyFilter;
  a.href = url;
  a.download = `souq-al-asli-supply-${statusTag}-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`Exported ${filtered.length.toLocaleString('en-US')} vehicle supply row(s) to CSV.`, 'success');
}

function populateShippingGovernorateSelect() {
  const select = document.getElementById('shipping-governorate-filter');
  if (!select || select.dataset.populated === '1') return;
  select.innerHTML = [
    '<option value="all">All Governorates (27)</option>',
    ...EGYPT_GOVERNORATES.map(gov => `<option value="${escapeHtml(gov.ar)}">${escapeHtml(gov.en)} (${escapeHtml(gov.ar)})</option>`)
  ].join('');
  select.dataset.populated = '1';
}

function renderShippingMonitorTable() {
  populateShippingGovernorateSelect();

  const allOrders = Array.isArray(state.shippingOrders) ? state.shippingOrders : [];
  const counts = {
    all: allOrders.length,
    pending_confirmation: 0,
    ready_for_pickup: 0,
    in_transit: 0,
    delivered: 0,
    cancelled: 0
  };
  for (const order of allOrders) {
    const st = normalizeShippingStatus(order.shippingStatus, order.status);
    if (counts[st] !== undefined) counts[st] += 1;
  }

  Object.entries(counts).forEach(([key, val]) => {
    const el = document.querySelector(`[data-count-shipping="${key}"]`);
    if (el) el.textContent = String(val);
  });

  const navBadge = document.getElementById('nav-badge-shipping-pending');
  if (navBadge) navBadge.textContent = String(counts.pending_confirmation);

  let filtered = allOrders;
  if (state.shippingStatusFilter && state.shippingStatusFilter !== 'all') {
    filtered = filtered.filter(o => normalizeShippingStatus(o.shippingStatus, o.status) === state.shippingStatusFilter);
  }
  if (state.shippingGovernorateFilter && state.shippingGovernorateFilter !== 'all') {
    filtered = filtered.filter(o => o.governorate === state.shippingGovernorateFilter);
  }
  const q = String(state.shippingSearch || '').trim().toLowerCase();
  if (q) {
    filtered = filtered.filter(o => [
      o.orderNumber,
      o.partName,
      o.sellerName,
      o.sellerPhone,
      o.buyerName,
      o.buyerContact,
      o.governorate,
      o.addressNotes,
      o.trackingCode,
      o.monitoringNotes
    ].join(' ').toLowerCase().includes(q));
  }

  const tbody = document.getElementById('admin-shipping-tbody');
  if (!tbody) return;

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="px-5 py-10 text-center text-xs text-neutral-500">No orders match the current shipping monitor filters.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(order => {
    const shippingStatus = normalizeShippingStatus(order.shippingStatus, order.status);
    const meta = SHIPPING_STATUS_META[shippingStatus] || SHIPPING_STATUS_META.pending_confirmation;
    const statusOptionsHtml = SHIPPING_STATUSES.map(code => {
      const m = SHIPPING_STATUS_META[code];
      return `<option value="${escapeHtml(code)}" ${code === shippingStatus ? 'selected' : ''}>${escapeHtml(m.en)}</option>`;
    }).join('');
    const total = (Number(order.listingPrice || 0) * Math.max(1, Number(order.quantity || 1)));
    const vehicle = [order.listingMake, order.listingModel, order.listingYear].filter(Boolean).join(' ');
    const orderCC = normalizeEngineCC(order.listingEngineCC);
    const orderCCBadge = orderCC && orderCC !== 'all'
      ? formatEngineCCLabel(orderCC, 'en', { compact: true })
      : '';

    return `<tr data-shipping-order-row="${escapeHtml(order.id)}" class="hover:bg-neutral-50/60 align-top">
      <td class="px-4 py-3 whitespace-nowrap">
        <div class="font-mono text-xs font-bold text-neutral-900">${escapeHtml(order.orderNumber || order.id.slice(0, 8))}</div>
        <div class="text-[11px] text-neutral-500 mt-0.5">${escapeHtml(formatAdminTimestamp(order.createdAt))}</div>
        <span class="mt-1 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}">${escapeHtml(meta.en)}</span>
      </td>
      <td class="px-4 py-3 min-w-[180px]">
        <div class="font-semibold text-xs text-neutral-900">${escapeHtml(order.partName || 'Spare Part')}</div>
        ${(vehicle || orderCCBadge) ? `<div class="flex items-center gap-1.5 flex-wrap text-[11px] text-neutral-500 mt-0.5">${vehicle ? `<span>${escapeHtml(vehicle)}</span>` : ''}${orderCCBadge ? `<span class="inline-flex items-center rounded bg-neutral-100 border border-neutral-200 px-1.5 py-0 text-[10px] font-mono font-bold text-neutral-700">${escapeHtml(orderCCBadge)}</span>` : ''}</div>` : ''}
        <div class="text-[11px] font-mono font-bold text-neutral-800 mt-1">Qty ${escapeHtml(order.quantity || 1)} · ${escapeHtml(formatEgpAmount(total))}</div>
      </td>
      <td class="px-4 py-3 min-w-[140px]">
        <div class="text-xs font-semibold text-neutral-900">${escapeHtml(order.sellerName || 'Seller')}</div>
        <div class="font-mono text-[11px] text-neutral-600 mt-0.5">${escapeHtml(order.sellerPhone || '—')}</div>
      </td>
      <td class="px-4 py-3 min-w-[150px]">
        <div class="flex items-center gap-1.5 flex-wrap">
          <span class="text-xs font-semibold text-neutral-900">${escapeHtml(order.buyerName || 'Buyer')}</span>
          ${order.isGuestOrder ? '<span class="rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Guest</span>' : ''}
        </div>
        <div class="font-mono text-[11px] text-neutral-600 mt-0.5">${escapeHtml(order.buyerContact || '—')}</div>
      </td>
      <td class="px-4 py-3 min-w-[150px]">
        <div class="text-xs font-bold text-neutral-900">${escapeHtml(order.governorate || 'Unspecified')}</div>
        ${order.addressNotes ? `<div class="text-[11px] text-neutral-600 mt-0.5 line-clamp-2">${escapeHtml(order.addressNotes)}</div>` : '<div class="text-[11px] text-neutral-400 mt-0.5">No address notes</div>'}
      </td>
      <td class="px-4 py-3 min-w-[270px] space-y-2">
        <select data-shipping-status-select class="w-full min-h-[34px] rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-900">
          ${statusOptionsHtml}
        </select>
        <input data-shipping-tracking-input type="text" maxlength="100" value="${escapeHtml(order.trackingCode || '')}" placeholder="Tracking code (e.g., Bosta / Aramex #)" class="w-full min-h-[32px] rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 font-mono text-xs text-neutral-900 focus:bg-white">
        <input data-shipping-notes-input type="text" maxlength="1000" value="${escapeHtml(order.monitoringNotes || '')}" placeholder="Internal monitoring notes..." class="w-full min-h-[32px] rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs text-neutral-900 focus:bg-white">
      </td>
      <td class="px-4 py-3 text-right whitespace-nowrap">
        <button type="button" data-save-shipping-order="${escapeHtml(order.id)}" class="inline-flex items-center gap-1 min-h-[34px] px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors cursor-pointer">
          <span class="material-symbols-outlined text-[15px]" aria-hidden="true">save</span>
          <span>Save</span>
        </button>
      </td>
    </tr>`;
  }).join('');
}

async function handleSaveShippingOrder(orderId, rowEl, buttonEl) {
  if (!orderId || !rowEl) return;
  const statusSelect = rowEl.querySelector('[data-shipping-status-select]');
  const trackingInput = rowEl.querySelector('[data-shipping-tracking-input]');
  const notesInput = rowEl.querySelector('[data-shipping-notes-input]');

  const payload = {
    shippingStatus: statusSelect?.value || 'pending_confirmation',
    trackingCode: trackingInput?.value?.trim() || '',
    monitoringNotes: notesInput?.value?.trim() || ''
  };

  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Saving...';
  }
  try {
    const result = await adminApiFetch(`/api/admin/orders/${encodeURIComponent(orderId)}/shipping`, {
      method: 'PATCH',
      body: payload
    });
    if (result?.order) {
      const idx = state.shippingOrders.findIndex(o => o.id === orderId);
      if (idx >= 0) {
        state.shippingOrders[idx] = { ...state.shippingOrders[idx], ...result.order };
      }
      renderShippingMonitorTable();
    }
    showToast('Shipping monitoring status saved.', 'success');
  } catch (err) {
    showToast(err?.message || 'Could not update shipping status.', 'error');
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = 'Save';
    }
  }
}


// ---------------------------------------------------------------------------
// Moderation Queue (pending sellers/listings + recent photo spot-check)
// ---------------------------------------------------------------------------

async function loadModerationQueue() {
  try {
    const data = await adminApiFetch('/api/admin/moderation-queue');
    state.moderationQueue = {
      pendingSellers: Array.isArray(data.pendingSellers) ? data.pendingSellers : [],
      pendingListings: Array.isArray(data.pendingListings) ? data.pendingListings : [],
      recentListings: Array.isArray(data.recentListings) ? data.recentListings : [],
      counts: data.counts || {}
    };
  } catch (err) {
    console.warn('Could not load moderation queue:', err?.message || err);
    state.moderationQueue = { pendingSellers: [], pendingListings: [], recentListings: [], counts: {}, error: err?.message || 'Failed to load.' };
  }
  const sellerIds = new Set(state.moderationQueue.pendingSellers.map(s => s.id));
  const listingIds = new Set(state.moderationQueue.pendingListings.map(l => l.id));
  state.modSelectedSellerIds = new Set([...state.modSelectedSellerIds].filter(id => sellerIds.has(id)));
  state.modSelectedListingIds = new Set([...state.modSelectedListingIds].filter(id => listingIds.has(id)));
}

function moderationHintBadges(hints) {
  if (!Array.isArray(hints) || !hints.length) return '';
  return `<div class="flex flex-wrap gap-1 mt-1.5">${hints.map(h => `
    <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-900" title="${escapeHtml(h.en || '')}">
      <span class="material-symbols-outlined text-[13px]" aria-hidden="true">warning</span>
      <span dir="rtl" lang="ar">${escapeHtml(h.ar || h.type)}</span>
      <span class="text-amber-700">· ${escapeHtml(h.en || h.type)}${h.count ? ` (${escapeHtml(String(h.count))})` : ''}${h.categoryMedian ? ` — median ${escapeHtml(formatEgpAmount(h.categoryMedian))}` : ''}</span>
    </span>`).join('')}</div>`;
}

function moderationListingCard(item, { selectable }) {
  const photos = (item.photoUrls || []).slice(0, 5);
  const checked = state.modSelectedListingIds.has(item.id);
  return `
  <article class="border border-neutral-200 rounded-lg p-3 flex flex-col sm:flex-row gap-3">
    <div class="flex gap-2 shrink-0 overflow-x-auto">
      ${photos.length ? photos.map(url => `<img src="${escapeHtml(sanitizeImageUrl(url, '/seller-app-icon.svg'))}" alt="${escapeHtml(item.partName || 'Part photo')}" loading="lazy" class="w-16 h-16 rounded-lg object-cover border border-neutral-200 bg-neutral-100">`).join('')
        : '<div class="w-16 h-16 rounded-lg border border-dashed border-neutral-300 bg-neutral-50 flex items-center justify-center text-neutral-400"><span class="material-symbols-outlined" aria-hidden="true">image_not_supported</span></div>'}
    </div>
    <div class="flex-1 min-w-0">
      <p class="text-sm font-semibold text-neutral-900 break-words">${escapeHtml(item.partName || '—')}</p>
      <p class="text-xs text-neutral-500 break-words">${escapeHtml([item.make, item.model, item.year].filter(Boolean).join(' '))}${item.category ? ` · ${escapeHtml(item.category)}${item.subcategory ? ` / ${escapeHtml(item.subcategory)}` : ''}` : ''}</p>
      <p class="text-xs text-neutral-600 mt-0.5">${escapeHtml(item.sellerName || '—')}${item.sellerVerified ? '' : ' <span class="text-amber-700 font-medium">(unverified seller)</span>'} · <span class="font-semibold tabular-nums">${escapeHtml(formatEgpAmount(item.price))}</span> · ${escapeHtml(formatAdminTimestamp(item.createdAt))}</p>
      ${moderationHintBadges(item.hints)}
    </div>
    <div class="flex sm:flex-col items-center gap-2 shrink-0">
      ${selectable ? `<label class="inline-flex items-center gap-1.5 text-xs text-neutral-600 min-h-[38px] cursor-pointer"><input type="checkbox" class="mod-listing-checkbox rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900" data-id="${escapeHtml(item.id)}" ${checked ? 'checked' : ''} aria-label="Select listing ${escapeHtml(item.partName || '')}">Select</label>` : ''}
      ${item.status === 'pending' ? `<button type="button" data-mod-action="approve-listing" data-id="${escapeHtml(item.id)}" class="min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 cursor-pointer">Approve</button>` : ''}
      <button type="button" data-mod-action="reject-listing" data-id="${escapeHtml(item.id)}" class="min-h-[38px] px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 cursor-pointer">${item.status === 'approved' ? 'Take down' : 'Reject'}</button>
    </div>
  </article>`;
}

function renderModerationQueue() {
  const q = state.moderationQueue;
  const countsEl = document.getElementById('moderation-queue-counts');
  if (countsEl) {
    const cards = [
      ['Pending sellers', '', q.counts.pendingSellers ?? q.pendingSellers.length],
      ['Pending listings', '', q.counts.pendingListings ?? q.pendingListings.length],
      ['Flagged listings', '', q.counts.flaggedListings ?? 0],
      ['Flagged sellers', '', q.counts.flaggedSellers ?? 0]
    ];
    countsEl.innerHTML = cards.map(([en, , n]) => `
      <div class="bg-white border border-neutral-200 rounded-xl p-4">
        <p class="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">${escapeHtml(en)}</p>
        <p class="text-2xl font-extrabold tabular-nums text-neutral-900 mt-1">${escapeHtml(Number(n || 0).toLocaleString('en-US'))}</p>
      </div>`).join('');
  }
  const badge = document.getElementById('nav-badge-moderation-queue');
  if (badge) badge.textContent = String((q.counts.pendingSellers ?? q.pendingSellers.length) + (q.counts.pendingListings ?? q.pendingListings.length));

  const empty = en => `<p class="text-xs text-neutral-500 py-6 text-center">${escapeHtml(en)}</p>`;
  const sellersEl = document.getElementById('moderation-pending-sellers');
  if (sellersEl) {
    sellersEl.innerHTML = q.error
      ? empty('Could not load the moderation queue.')
      : q.pendingSellers.length ? q.pendingSellers.map(s => `
      <article class="border border-neutral-200 rounded-lg p-3 flex flex-col sm:flex-row gap-3">
        <div class="flex-1 min-w-0">
          <p class="text-sm font-semibold text-neutral-900 break-words">${escapeHtml(s.storeName || s.sellerName || 'Unnamed store')}</p>
          <p class="text-xs text-neutral-500 break-words">${escapeHtml(s.sellerName || '')}${s.phone ? ` · <span class="font-mono">${escapeHtml(s.phone)}</span>` : ''}${[s.governorate, s.area].filter(Boolean).length ? ` · ${escapeHtml([s.governorate, s.area].filter(Boolean).join(', '))}` : ''}</p>
          <p class="text-xs text-neutral-600 mt-0.5"><span class="tabular-nums font-semibold">${escapeHtml(String(s.listingCount ?? 0))}</span> listings · joined ${escapeHtml(formatAdminTimestamp(s.createdAt))}</p>
          ${moderationHintBadges(s.hints)}
        </div>
        <div class="flex sm:flex-col items-center gap-2 shrink-0">
          <label class="inline-flex items-center gap-1.5 text-xs text-neutral-600 min-h-[38px] cursor-pointer"><input type="checkbox" class="mod-seller-checkbox rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900" data-id="${escapeHtml(s.id)}" ${state.modSelectedSellerIds.has(s.id) ? 'checked' : ''} aria-label="Select seller ${escapeHtml(s.storeName || s.sellerName || '')}">Select</label>
          <button type="button" data-mod-action="approve-seller" data-id="${escapeHtml(s.id)}" class="min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 cursor-pointer">Approve</button>
          <button type="button" data-mod-action="reject-seller" data-id="${escapeHtml(s.id)}" class="min-h-[38px] px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 cursor-pointer">Reject</button>
        </div>
      </article>`).join('') : empty('No pending sellers.');
  }
  const listingsEl = document.getElementById('moderation-pending-listings');
  if (listingsEl) {
    listingsEl.innerHTML = q.pendingListings.length
      ? q.pendingListings.map(item => moderationListingCard(item, { selectable: true })).join('')
      : empty('No pending listings.');
  }
  const recentEl = document.getElementById('moderation-recent-listings');
  if (recentEl) {
    recentEl.innerHTML = q.recentListings.length
      ? q.recentListings.map(item => moderationListingCard(item, { selectable: false })).join('')
      : empty('No recently approved listings.');
  }
  syncModerationBulkControls();
}

function syncModerationBulkControls() {
  const set = (id, count) => {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = count === 0;
  };
  set('mod-bulk-approve-sellers', state.modSelectedSellerIds.size);
  set('mod-bulk-reject-sellers', state.modSelectedSellerIds.size);
  set('mod-bulk-approve-listings', state.modSelectedListingIds.size);
  set('mod-bulk-reject-listings', state.modSelectedListingIds.size);
  const sc = document.getElementById('mod-selected-sellers-count');
  if (sc) sc.textContent = String(state.modSelectedSellerIds.size);
  const lc = document.getElementById('mod-selected-listings-count');
  if (lc) lc.textContent = String(state.modSelectedListingIds.size);
}

async function submitModerationDecision(kind, ids, decision, reason = '') {
  if (!ids.length) return;
  try {
    const result = await adminApiFetch(`/api/admin/moderation/${kind}`, {
      method: 'POST',
      body: { ids, decision, reason }
    });
    const failed = (result.results || []).filter(r => !r.ok);
    showToast(
      `${result.message || 'Done.'} (${result.updated}/${ids.length})${failed.length ? ` — ${failed[0].error}` : ''}`,
      failed.length && !result.updated ? 'error' : 'success'
    );
    if (kind === 'sellers') ids.forEach(id => state.modSelectedSellerIds.delete(id));
    else ids.forEach(id => state.modSelectedListingIds.delete(id));
    invalidateApprovedListingsCache();
    await Promise.all([loadModerationQueue(), loadListings(), loadUsersDirectory(), loadAuditLogs()]);
    renderAll();
  } catch (err) {
    showToast(err?.message || 'Moderation action failed.', 'error');
  }
}

function openModerationRejectDialog(kind, ids) {
  if (!ids.length) return;
  state.pendingModerationReject = { kind, ids: [...ids] };
  const title = document.getElementById('moderation-reject-title');
  if (title) title.textContent = ids.length === 1 ? 'Reject' : `Reject ${ids.length} items`;
  const textarea = document.getElementById('moderation-reject-reason');
  if (textarea) textarea.value = '';
  openDialog('moderation-reject-dialog');
}

function renderAll() {
  renderOverview();
  renderAuditLogTable();
  populateSellerSelectors();
  renderListingsTable();
  renderModerationQueue();
  refreshSupplyModeration();
  renderReviewsModerationTable();
  renderCustomRequestsTable();
  renderOrdersTable();
  renderShippingMonitorTable();
  renderSellersDirectory();
  renderBuyersDirectory();
  renderAdminTeamTable();
  renderSettingsForm();
}

// ---------------------------------------------------------------------------
// Tab Switching & Modals
// ---------------------------------------------------------------------------

function setActiveTab(tabId) {
  if (!TAB_META[tabId]) return;
  if (tabId === 'reviews' && state.adminRole !== 'super_admin') return;
  state.activeTab = tabId;

  document.querySelectorAll('[data-admin-panel]').forEach(panel => {
    panel.classList.toggle('hidden', panel.dataset.adminPanel !== tabId);
  });

  document.querySelectorAll('.admin-nav-btn').forEach(btn => {
    const active = btn.dataset.adminTab === tabId;
    btn.setAttribute('aria-selected', String(active));
    btn.classList.toggle('bg-neutral-900', active);
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('font-semibold', active);
    btn.classList.toggle('text-neutral-600', !active);
    btn.classList.toggle('hover:bg-neutral-100', !active);
    btn.classList.toggle('hover:text-neutral-900', !active);
  });

  document.querySelectorAll('.admin-mobile-tab').forEach(btn => {
    const active = btn.dataset.adminTab === tabId;
    btn.setAttribute('aria-selected', String(active));
    btn.classList.toggle('bg-neutral-900', active);
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('font-semibold', active);
    btn.classList.toggle('text-neutral-600', !active);
    btn.classList.toggle('hover:bg-neutral-100', !active);
  });

  const titleEl = document.getElementById('admin-page-title');
  const subtitleEl = document.getElementById('admin-page-subtitle');
  if (titleEl) titleEl.textContent = TAB_META[tabId].title;
  if (subtitleEl) subtitleEl.textContent = TAB_META[tabId].subtitle;
}

function openDialog(id) {
  const dlg = document.getElementById(id);
  if (!dlg) return;
  if (typeof dlg.showModal === 'function') {
    if (!dlg.open) dlg.showModal();
  } else {
    dlg.setAttribute('open', '');
  }
}

function closeDialog(id) {
  const dlg = document.getElementById(id);
  if (!dlg) return;
  if (typeof dlg.close === 'function' && dlg.open) {
    dlg.close();
  } else {
    dlg.removeAttribute('open');
  }
}

function openConfirmDialog({ title, message, confirmLabel = 'Confirm', onConfirm }) {
  const titleEl = document.getElementById('confirm-dialog-title');
  const msgEl = document.getElementById('confirm-dialog-message');
  const submitBtn = document.getElementById('confirm-dialog-submit');
  if (titleEl) titleEl.textContent = title;
  if (msgEl) msgEl.textContent = message;
  if (submitBtn) submitBtn.textContent = confirmLabel;
  state.pendingConfirmCallback = onConfirm;
  openDialog('confirm-action-dialog');
}

// ---------------------------------------------------------------------------
// Actions (Listings, Requests, Orders, Users, Team, Settings)
// ---------------------------------------------------------------------------

async function approveListings(ids) {
  if (!ids.length) return;
  const { error } = await supabase
    .from('listings')
    .update({ status: 'approved', rejection_reason: null, updated_at: new Date().toISOString() })
    .in('id', ids);

  if (error) {
    showToast('Failed to approve listing(s).', 'error');
    return;
  }

  const affectedSellerIds = new Set();
  let hasUnverifiedSeller = false;
  const sellerById = new Map(state.sellers.map(s => [s.id, s]));
  for (const l of state.listings) {
    if (ids.includes(l.id)) {
      l.status = 'approved';
      l.rejection_reason = null;
      state.selectedListingIds.delete(l.id);
      if (l.seller_id) {
        affectedSellerIds.add(l.seller_id);
        const sellerRec = sellerById.get(l.seller_id);
        if (sellerRec && !sellerRec.isVerified) {
          hasUnverifiedSeller = true;
        }
      }
    }
  }
  for (const sId of affectedSellerIds) {
    void syncSellerProfileVehiclesFromListings(sId);
  }
  invalidateApprovedListingsCache();
  renderOverview();
  renderListingsTable();
  refreshSupplyModeration();
  showToast(
    hasUnverifiedSeller
      ? 'Approved — note: seller is unverified, so this listing stays hidden on the marketplace until the seller is verified.'
      : (ids.length === 1 ? 'Listing approved and published to marketplace.' : `${ids.length} listings approved and published to marketplace.`),
    hasUnverifiedSeller ? 'info' : 'success'
  );
  await logAuditAction(
    ids.length === 1 ? 'listing.approve' : 'listing.bulk_approve',
    'listing',
    ids.length === 1 ? ids[0] : `${ids.length}_listings`,
    { count: ids.length, ids: ids.slice(0, 20) }
  );
}

function openRejectModal(ids) {
  if (!ids.length) return;
  state.pendingRejectIds = [...ids];
  const titleEl = document.getElementById('reject-dialog-title');
  const textarea = document.getElementById('reject-reason-textarea');
  if (titleEl) {
    titleEl.textContent = ids.length === 1 ? 'Reject Listing' : `Reject ${ids.length} Listings`;
  }
  if (textarea) textarea.value = '';
  openDialog('reject-listing-dialog');
}

async function submitRejectListings(reason) {
  const ids = [...state.pendingRejectIds];
  if (!ids.length) return;
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 4) {
    showToast('Please enter a rejection reason of at least 4 characters.', 'error');
    return;
  }

  const { error } = await supabase
    .from('listings')
    .update({
      status: 'rejected',
      rejection_reason: cleanReason,
      is_available: false,
      updated_at: new Date().toISOString()
    })
    .in('id', ids);

  if (error) {
    showToast('Failed to reject listing(s).', 'error');
    return;
  }

  for (const l of state.listings) {
    if (ids.includes(l.id)) {
      l.status = 'rejected';
      l.rejection_reason = cleanReason;
      l.is_available = false;
      state.selectedListingIds.delete(l.id);
    }
  }
  invalidateApprovedListingsCache();
  closeDialog('reject-listing-dialog');
  renderOverview();
  renderListingsTable();
  refreshSupplyModeration();
  showToast(ids.length === 1 ? 'Listing rejected.' : `${ids.length} listings rejected.`, 'success');
  await logAuditAction(
    ids.length === 1 ? 'listing.reject' : 'listing.bulk_reject',
    'listing',
    ids.length === 1 ? ids[0] : `${ids.length}_listings`,
    { count: ids.length, reason: cleanReason }
  );
}

function populateAdminEngineCCDropdown(selectEl, { make = '', model = '', value = 'all', showAllCatalog = false } = {}) {
  if (!selectEl) return;
  populateEngineCCSelect(selectEl, {
    make,
    model,
    value: normalizeEngineCC(value) || 'all',
    lang: 'en',
    includeAllOption: true,
    showAllCatalog,
    includeShowAllOption: !showAllCatalog
  });
}

function openEditListingModal(listingId) {
  const item = state.listings.find(l => l.id === listingId);
  if (!item) return;
  document.getElementById('edit-listing-id').value = item.id;
  document.getElementById('edit-part-name').value = item.part_name || '';
  document.getElementById('edit-part-number').value = item.part_number || '';
  document.getElementById('edit-make').value = item.make || '';
  document.getElementById('edit-model').value = item.model || '';
  document.getElementById('edit-year').value = item.year || '';
  const editCCEl = document.getElementById('edit-engine-cc');
  if (editCCEl) {
    editCCEl.dataset.showAllCatalog = 'false';
    populateAdminEngineCCDropdown(editCCEl, {
      make: item.make || '',
      model: item.model || '',
      value: item.engine_cc || 'all',
      showAllCatalog: false
    });
  }
  document.getElementById('edit-price').value = Number(item.price || 0);
  document.getElementById('edit-quantity').value = Number(item.quantity ?? 1);
  document.getElementById('edit-status').value = String(item.status || 'pending').toLowerCase();
  document.getElementById('edit-is-available').checked = item.is_available !== false;
  document.getElementById('edit-rejection-reason').value = item.rejection_reason || '';
  openDialog('edit-listing-dialog');
}

async function submitEditListingForm() {
  const id = document.getElementById('edit-listing-id').value;
  if (!id) return;
  const status = document.getElementById('edit-status').value;
  const rejectionReason = document.getElementById('edit-rejection-reason').value.trim();

  const patch = {
    part_name: document.getElementById('edit-part-name').value.trim(),
    part_number: document.getElementById('edit-part-number').value.trim(),
    make: document.getElementById('edit-make').value.trim(),
    model: document.getElementById('edit-model').value.trim(),
    year: document.getElementById('edit-year').value.trim(),
    engine_cc: normalizeEngineCC(document.getElementById('edit-engine-cc')?.value) || 'all',
    price: Math.max(0, Number(document.getElementById('edit-price').value || 0)),
    quantity: Math.max(0, Math.floor(Number(document.getElementById('edit-quantity').value || 0))),
    status,
    is_available: document.getElementById('edit-is-available').checked,
    rejection_reason: status === 'rejected' ? (rejectionReason || null) : null,
    updated_at: new Date().toISOString()
  };

  let { error } = await supabase.from('listings').update(patch).eq('id', id);
  if (error && (error.code === '42703' || error.code === 'PGRST204') && /engine_cc/i.test(String(error.message || ''))) {
    const { engine_cc: _ignoredCC, ...fallbackPatch } = patch;
    const retry = await supabase.from('listings').update(fallbackPatch).eq('id', id);
    error = retry.error;
  }
  if (error) {
    showToast('Failed to update listing details.', 'error');
    return;
  }

  const idx = state.listings.findIndex(l => l.id === id);
  if (idx !== -1) {
    state.listings[idx] = { ...state.listings[idx], ...patch };
  }
  invalidateApprovedListingsCache();
  closeDialog('edit-listing-dialog');
  renderOverview();
  renderListingsTable();
  refreshSupplyModeration();
  showToast('Listing updated.', 'success');
  await logAuditAction('listing.edit', 'listing', id, {
    partName: patch.part_name,
    engineCC: patch.engine_cc,
    price: patch.price,
    status: patch.status
  });
}

async function deleteListingViaServer(listingId) {
  try {
    const result = await adminApiFetch(`/api/admin/listings/${encodeURIComponent(listingId)}`, {
      method: 'DELETE'
    });
    state.listings = state.listings.filter(l => l.id !== listingId);
    state.selectedListingIds.delete(listingId);
    invalidateApprovedListingsCache();
    renderOverview();
    renderListingsTable();
    refreshSupplyModeration();
    await loadAuditLogs();
    renderAuditLogTable();
    showToast(
      result.removedPhotosCount > 0
        ? `Listing deleted along with ${result.removedPhotosCount} storage photo(s).`
        : 'Listing deleted.',
      'success'
    );
  } catch (err) {
    showToast(err?.message || 'Could not delete listing.', 'error');
  }
}

async function saveCustomRequestRow(requestId) {
  const statusEl = document.querySelector(`[data-request-status="${CSS.escape(requestId)}"]`);
  const notesEl = document.querySelector(`[data-request-notes="${CSS.escape(requestId)}"]`);
  const assignEl = document.querySelector(`[data-assign-request-seller="${CSS.escape(requestId)}"]`);
  if (!statusEl || !notesEl) return;

  const status = statusEl.value;
  const adminNotes = notesEl.value.trim();
  const target = state.customRequests.find(r => r.id === requestId);

  // If the admin changed the Assigned Seller dropdown and clicked Save directly, ensure assignment is persisted too
  if (assignEl) {
    const selectedSellerId = assignEl.value ? String(assignEl.value).trim() : null;
    const currentSellerId = target?.assigned_seller_id ? String(target.assigned_seller_id).trim() : null;
    if (selectedSellerId !== currentSellerId) {
      await assignCustomRequestToSeller(requestId, selectedSellerId);
    }
  }

  let updatedRow = null;
  let usedServerApi = false;
  try {
    const result = await adminApiFetch(`/api/admin/custom-requests/${encodeURIComponent(requestId)}`, {
      method: 'POST',
      body: { status, adminNotes }
    });
    updatedRow = result?.request || null;
    usedServerApi = true;
  } catch (err) {
    if (err?.status && err.status !== 503 && err.status !== 404 && err.status !== 502) {
      showToast(err.message || 'Failed to update custom request.', 'error');
      return;
    }
  }

  if (!usedServerApi) {
    const { error } = await supabase
      .from('custom_requests')
      .update({ status, admin_notes: adminNotes || null })
      .eq('id', requestId);

    if (error) {
      showToast('Failed to update custom request.', 'error');
      return;
    }
  }

  if (target) {
    if (updatedRow) {
      Object.assign(target, updatedRow);
    } else {
      target.status = status;
      target.admin_notes = adminNotes || null;
    }
  }
  renderOverview();
  renderCustomRequestsTable();
  showToast('Custom request saved.', 'success');
  if (usedServerApi) {
    await loadAuditLogs();
    renderAuditLogTable();
  } else {
    await logAuditAction('request.update', 'custom_request', requestId, { status, hasNotes: Boolean(adminNotes) });
  }
}

async function assignCustomRequestToSeller(requestId, sellerId) {
  const normalizedSellerId = sellerId ? String(sellerId).trim() : null;
  const selectEl = document.querySelector(`[data-assign-request-seller="${CSS.escape(requestId)}"]`);
  if (selectEl) selectEl.disabled = true;

  try {
    let updatedRequest = null;
    let sellerWhatsAppUrl = '';
    let whatsappNotification = null;
    if (state.usersApiAvailable) {
      const result = await adminApiFetch(`/api/admin/custom-requests/${encodeURIComponent(requestId)}/assign`, {
        method: 'POST',
        body: { sellerId: normalizedSellerId }
      });
      updatedRequest = result?.request || null;
      sellerWhatsAppUrl = String(result?.sellerWhatsAppUrl || '');
      whatsappNotification = result?.whatsappNotification || null;
    } else {
      const nowIso = new Date().toISOString();
      const patch = {
        assigned_seller_id: normalizedSellerId,
        assigned_at: normalizedSellerId ? nowIso : null,
        assigned_by: normalizedSellerId ? (state.user?.uid || null) : null,
        seller_response_status: 'new',
        seller_response_note: null
      };
      const { data, error } = await supabase
        .from('custom_requests')
        .update(patch)
        .eq('id', requestId)
        .select('*')
        .single();
      if (error) {
        const msg = String(error.message || '').toLowerCase();
        if (error.code === '42703' || error.code === 'PGRST204' || msg.includes('assigned_seller_id')) {
          throw new Error('Please run database migration 011_seller_specialties_and_request_assignment.sql in Supabase first.');
        }
        throw new Error(error.message || 'Could not assign custom request.');
      }
      updatedRequest = data;
      const targetSeller = normalizedSellerId ? state.sellers.find(s => s.id === normalizedSellerId) : null;
      await logAuditAction(
        normalizedSellerId ? 'request.assign' : 'request.unassign',
        'custom_request',
        requestId,
        {
          sellerId: normalizedSellerId,
          storeName: targetSeller?.storeName || targetSeller?.sellerName || ''
        }
      );
    }

    const target = state.customRequests.find(r => r.id === requestId);
    if (target && updatedRequest) {
      Object.assign(target, updatedRequest);
    } else if (target) {
      target.assigned_seller_id = normalizedSellerId;
      target.assigned_at = normalizedSellerId ? new Date().toISOString() : null;
      target.seller_response_status = 'new';
      target.seller_response_note = null;
    }
    if (target) {
      target._sellerWhatsAppUrl = normalizedSellerId ? sellerWhatsAppUrl : '';
    }

    renderCustomRequestsTable();
    await loadAuditLogs();
    renderAuditLogTable();

    const sellerObj = normalizedSellerId ? state.sellers.find(s => s.id === normalizedSellerId) : null;
    const sellerLabel = sellerObj ? (sellerObj.storeName || sellerObj.sellerName || 'seller') : '';
    let assignToast = 'Seller assignment removed.';
    if (normalizedSellerId) {
      if (whatsappNotification?.sent) {
        assignToast = `Assigned to ${sellerLabel} — WhatsApp notification sent automatically.`;
      } else if (sellerWhatsAppUrl) {
        assignToast = `Assigned to ${sellerLabel} — click "Notify Seller (WhatsApp)" to send alert.`;
      } else {
        assignToast = `Assigned to ${sellerLabel} — it now appears as a new request in their dashboard.`;
      }
    }
    showToast(assignToast, 'success');
  } catch (err) {
    showToast(err?.message || 'Failed to assign custom request.', 'error');
    renderCustomRequestsTable();
  }
}

async function forceCancelOrder(orderId, orderNumber) {
  const { error } = await supabase.rpc('transition_order_status', {
    p_order_id: orderId,
    p_new_status: 'cancelled'
  });
  if (error) {
    showToast('Could not cancel this order.', 'error');
    return;
  }
  const target = state.orders.find(o => o.id === orderId);
  if (target) {
    target.status = 'cancelled';
    target.stock_reserved = false;
  }
  renderOverview();
  renderOrdersTable();
  showToast(`Order ${orderNumber} has been cancelled and reserved stock released.`, 'success');
  await logAuditAction('order.force_cancel', 'order', orderId, { orderNumber });
}

function exportOrdersCsv() {
  const filtered = getFilteredOrders();
  if (filtered.length === 0) {
    showToast('There are no orders in the current view to export.', 'error');
    return;
  }
  const csv = buildOrdersCsv(filtered);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `souq-al-asli-orders-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`Exported ${filtered.length} order(s) to CSV.`, 'success');
}

async function toggleSellerVerification(sellerId, nextVerified) {
  let updatedViaApi = false;
  let apiMessage = '';

  try {
    const res = await adminApiFetch(`/api/admin/sellers/${encodeURIComponent(sellerId)}/verify`, {
      method: 'POST',
      body: { verified: Boolean(nextVerified) }
    });
    updatedViaApi = true;
    apiMessage = res?.message || '';
  } catch (err) {
    if (err?.status === 503) {
      const { data: updatedRow, error } = await supabase
        .from('seller_profiles')
        .update({ is_verified: nextVerified, updated_at: new Date().toISOString() })
        .eq('id', sellerId)
        .select('id, is_verified')
        .maybeSingle();

      if (error || !updatedRow) {
        showToast(error?.message || 'Failed to update seller verification status. Check database migration and admin permissions.', 'error');
        return;
      }
    } else {
      showToast(err?.message || 'Failed to update seller verification status.', 'error');
      return;
    }
  }

  const seller = state.sellers.find(s => s.id === sellerId);
  if (seller) seller.isVerified = nextVerified;
  invalidateApprovedListingsCache();
  renderUsersDirectory();
  renderListingsTable();
  refreshSupplyModeration();
  showToast(
    apiMessage || (nextVerified
      ? 'Seller verified. Verified badge is now active and new listings auto-approve.'
      : 'Seller verification removed.'),
    'success'
  );

  if (updatedViaApi) {
    await loadAuditLogs();
    renderAuditLogTable();
  } else {
    await logAuditAction(
      nextVerified ? 'seller.verify' : 'seller.unverify',
      'seller',
      sellerId,
      { storeName: seller?.storeName || '', isVerified: nextVerified }
    );
  }
}

async function toggleUserSuspension(userId, accountType, suspended) {
  try {
    const res = await adminApiFetch(`/api/admin/users/${encodeURIComponent(userId)}/suspend`, {
      method: 'POST',
      body: { suspended, accountType }
    });
    const seller = state.sellers.find(s => s.id === userId);
    if (seller) seller.isSuspended = suspended;
    const buyer = state.buyers.find(b => b.id === userId);
    if (buyer) buyer.isSuspended = suspended;
    if (seller) invalidateApprovedListingsCache();
    renderUsersDirectory();
    renderListingsTable();
    refreshSupplyModeration();
    await loadAuditLogs();
    renderAuditLogTable();
    showToast(res.message || (suspended ? 'Account suspended.' : 'Account activated.'), 'success');
  } catch (err) {
    showToast(err?.message || 'Failed to update account status.', 'error');
  }
}

async function handleAdminTeamMutation(action, email) {
  try {
    const res = await adminApiFetch('/api/admin/team', {
      method: 'POST',
      body: { action, email }
    });
    if (action === 'add' && res.admin) {
      state.admins = [...state.admins.filter(a => a.userId !== res.admin.userId), res.admin];
      showToast(`Granted admin access to ${res.admin.email}.`, 'success');
    } else if (action === 'remove') {
      state.admins = state.admins.filter(a => a.email.toLowerCase() !== email.toLowerCase());
      showToast(`Revoked admin access from ${email}.`, 'success');
    }
    renderAdminTeamTable();
    await loadAuditLogs();
    renderAuditLogTable();
  } catch (err) {
    showToast(err?.message || 'Failed to update admin team.', 'error');
  }
}

async function savePlatformSettings() {
  const saveBtn = document.getElementById('save-platform-settings-btn');
  if (saveBtn) saveBtn.disabled = true;

  const nextSettings = {
    bannerEnabled: Boolean(document.getElementById('setting-banner-enabled')?.checked),
    bannerTextEn: String(document.getElementById('setting-banner-en')?.value || '').trim(),
    bannerTextAr: String(document.getElementById('setting-banner-ar')?.value || '').trim(),
    autoApproveListings: Boolean(document.getElementById('setting-auto-approve')?.checked),
    maintenanceMode: Boolean(document.getElementById('setting-maintenance-mode')?.checked),
    showTrendingChips: Boolean(document.getElementById('setting-show-trending-chips')?.checked),
    trendingChips: sanitizeTrendingChips(state.settings.trendingChips)
  };

  try {
    try {
      const apiResult = await adminApiFetch('/api/admin/platform-settings', {
        method: 'PUT',
        body: nextSettings
      });
      const saved = apiResult?.settings || nextSettings;
      state.settings = {
        bannerEnabled: Boolean(saved.bannerEnabled),
        bannerTextEn: String(saved.bannerTextEn || ''),
        bannerTextAr: String(saved.bannerTextAr || ''),
        autoApproveListings: Boolean(saved.autoApproveListings),
        maintenanceMode: Boolean(saved.maintenanceMode),
        showTrendingChips: Boolean(saved.showTrendingChips),
        trendingChips: sanitizeTrendingChips(saved.trendingChips),
        updatedAt: saved.updatedAt || new Date().toISOString()
      };
      renderSettingsForm();
      showToast('Site settings saved and published.', 'success');
      return;
    } catch (apiErr) {
      // Fall back to direct Supabase upsert if server API is unavailable
      console.warn('Admin settings API failed, trying direct Supabase save:', apiErr?.message || apiErr);
    }

    const payload = {
      id: 1,
      banner_enabled: nextSettings.bannerEnabled,
      banner_text_en: nextSettings.bannerTextEn,
      banner_text_ar: nextSettings.bannerTextAr,
      auto_approve_listings: nextSettings.autoApproveListings,
      maintenance_mode: nextSettings.maintenanceMode,
      show_trending_chips: nextSettings.showTrendingChips,
      trending_chips: nextSettings.trendingChips,
      updated_at: new Date().toISOString(),
      updated_by: state.user?.uid || null
    };

    let { error } = await supabase
      .from('platform_settings')
      .upsert(payload, { onConflict: 'id' });

    if (error && (error.code === '42703' || error.code === 'PGRST204' || String(error.message || '').includes('show_trending_chips'))) {
      const { show_trending_chips: _omitted, ...legacyPayload } = payload;
      const retry = await supabase
        .from('platform_settings')
        .upsert(legacyPayload, { onConflict: 'id' });
      error = retry.error;
    }

    if (error) {
      showToast('Failed to save site settings. Confirm migration 007_admin_control_center.sql has been applied.', 'error');
      return;
    }

    state.settings = {
      bannerEnabled: payload.banner_enabled,
      bannerTextEn: payload.banner_text_en,
      bannerTextAr: payload.banner_text_ar,
      autoApproveListings: payload.auto_approve_listings,
      maintenanceMode: payload.maintenance_mode,
      showTrendingChips: payload.show_trending_chips,
      trendingChips: payload.trending_chips,
      updatedAt: payload.updated_at
    };
    renderSettingsForm();
    showToast('Site settings saved and published.', 'success');
    await logAuditAction('settings.update', 'platform_settings', '1', {
      bannerEnabled: payload.banner_enabled,
      autoApproveListings: payload.auto_approve_listings,
      maintenanceMode: payload.maintenance_mode,
      showTrendingChips: payload.show_trending_chips,
      trendingChipCount: payload.trending_chips.length
    });
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Super Admin Product Upload (Single & Bulk CSV on Behalf of Seller)
// ---------------------------------------------------------------------------

let adminAutoPartTitle = '';

function updateAdminSinglePositionOptions(selectedPosition = '') {
  const catVal = document.getElementById('admin-single-category')?.value || '';
  const subVal = document.getElementById('admin-single-subcategory')?.value || '';
  const posWrap = document.getElementById('admin-single-position-wrap');
  const posSelect = document.getElementById('admin-single-position');
  if (!posWrap || !posSelect) return;

  const posType = subVal ? getPartPositionType(subVal, catVal) : POSITION_TYPES.NONE;
  if (!posType || posType === POSITION_TYPES.NONE) {
    posSelect.innerHTML = '<option value="">Not applicable</option>';
    posSelect.value = '';
    posSelect.disabled = true;
    posSelect.required = false;
    posWrap.classList.add('hidden');
    return;
  }

  const options = getPositionOptions(posType);
  posSelect.innerHTML = [
    '<option value="">Select position / side...</option>',
    ...options.map((opt) => `<option value="${escapeHtml(opt.id)}">${escapeHtml(`${opt.en} (${opt.ar})`)}</option>`)
  ].join('');
  posSelect.disabled = false;
  posSelect.required = true;
  posSelect.value = selectedPosition && options.some((o) => o.id === selectedPosition) ? selectedPosition : '';
  posWrap.classList.remove('hidden');
}

function updateAdminSingleSubcategoryOptions(selectedSub = '', selectedPosition = '') {
  const catVal = document.getElementById('admin-single-category')?.value || '';
  const subSelect = document.getElementById('admin-single-subcategory');
  if (!subSelect) return;
  const parts = catVal ? getCategoryParts(catVal) : [];
  if (!parts.length) {
    subSelect.innerHTML = '<option value="">Select category first...</option>';
    subSelect.value = '';
    subSelect.disabled = true;
    updateAdminSinglePositionOptions('');
    return;
  }
  subSelect.innerHTML = [
    '<option value="">Select part...</option>',
    ...parts.map((part) => `<option value="${escapeHtml(part.name_ar)}">${escapeHtml(`${part.name_en} (${part.name_ar})`)}</option>`)
  ].join('');
  subSelect.disabled = false;
  subSelect.value = selectedSub && parts.some((p) => p.name_ar === selectedSub) ? selectedSub : '';
  updateAdminSinglePositionOptions(selectedPosition);
}

function syncAdminAutoPartName() {
  const partNameInput = document.getElementById('admin-single-part-name');
  const subVal = document.getElementById('admin-single-subcategory')?.value || '';
  const posVal = document.getElementById('admin-single-position')?.value || '';
  if (!partNameInput || !subVal) return;
  const current = partNameInput.value.trim();
  if (!current || current === adminAutoPartTitle) {
    const nextTitle = formatPartWithPosition(subVal, posVal, 'ar');
    partNameInput.value = nextTitle;
    adminAutoPartTitle = nextTitle;
  }
}

function initAdminUploadCatalogOptions() {
  const categorySelect = document.getElementById('admin-single-category');
  if (categorySelect) {
    categorySelect.innerHTML = [
      '<option value="">Select category...</option>',
      ...ADMIN_CATEGORY_OPTIONS.map(opt => `<option value="${escapeHtml(opt.value)}">${escapeHtml(`${opt.label} (${opt.value})`)}</option>`)
    ].join('');
  }
  updateAdminSingleSubcategoryOptions('', '');

  const makesList = document.getElementById('admin-upload-makes-list');
  if (makesList) {
    try {
      const makes = getAllMakes() || [];
      makesList.innerHTML = makes
        .map(m => `<option value="${escapeHtml(m.en || m.name_en || m.name || m.slug || '')}"></option>`)
        .join('');
    } catch {
      // Non-fatal if vehicle catalog fails to hydrate
    }
  }
}

function updateAdminUploadModelsList(makeQuery) {
  const modelsList = document.getElementById('admin-upload-models-list');
  if (!modelsList) return;
  try {
    const models = getModelsForMake(makeQuery) || [];
    modelsList.innerHTML = models
      .map(m => `<option value="${escapeHtml(m.en || m.name_en || m.name || m.slug || '')}"></option>`)
      .join('');
  } catch {
    modelsList.innerHTML = '';
  }
}

function syncUploadSellerWarning() {
  const select = document.getElementById('admin-upload-seller-select');
  const warning = document.getElementById('admin-upload-seller-warning');
  if (!select || !warning) return;
  const seller = state.sellers.find(s => s.id === select.value);
  warning.classList.toggle('hidden', !seller?.isSuspended);
}

function setAdminUploadMode(mode = 'single') {
  const next = mode === 'bulk' ? 'bulk' : 'single';
  state.uploadMode = next;
  const isBulk = next === 'bulk';
  const singleTab = document.getElementById('admin-upload-mode-single');
  const bulkTab = document.getElementById('admin-upload-mode-bulk');
  const singleForm = document.getElementById('admin-single-upload-form');
  const bulkForm = document.getElementById('admin-bulk-upload-form');

  singleForm?.classList.toggle('hidden', isBulk);
  bulkForm?.classList.toggle('hidden', !isBulk);

  if (singleTab) {
    singleTab.setAttribute('aria-selected', String(!isBulk));
    singleTab.classList.toggle('bg-white', !isBulk);
    singleTab.classList.toggle('text-neutral-900', !isBulk);
    singleTab.classList.toggle('font-semibold', !isBulk);
    singleTab.classList.toggle('shadow-sm', !isBulk);
    singleTab.classList.toggle('text-neutral-600', isBulk);
    singleTab.classList.toggle('font-medium', isBulk);
  }
  if (bulkTab) {
    bulkTab.setAttribute('aria-selected', String(isBulk));
    bulkTab.classList.toggle('bg-white', isBulk);
    bulkTab.classList.toggle('text-neutral-900', isBulk);
    bulkTab.classList.toggle('font-semibold', isBulk);
    bulkTab.classList.toggle('shadow-sm', isBulk);
    bulkTab.classList.toggle('text-neutral-600', !isBulk);
    bulkTab.classList.toggle('font-medium', !isBulk);
  }
}

function renderUploadPhotoPreviews() {
  const container = document.getElementById('admin-upload-photo-previews');
  if (!container) return;
  if (state.uploadPhotoUrls.length === 0) {
    container.innerHTML = '';
    container.classList.add('hidden');
    container.classList.remove('flex');
    return;
  }
  container.classList.remove('hidden');
  container.classList.add('flex');
  container.innerHTML = state.uploadPhotoUrls.map((url, idx) => `
    <div class="relative w-16 h-16 rounded-lg overflow-hidden border border-neutral-200 bg-neutral-100">
      <img src="${escapeHtml(sanitizeImageUrl(url, '/seller-app-icon.svg'))}" alt="Uploaded part photo ${idx + 1}" class="w-full h-full object-cover">
      <button type="button" data-remove-upload-photo="${idx}" aria-label="Remove photo ${idx + 1}" class="absolute top-0.5 right-0.5 h-5 w-5 rounded bg-black/75 text-white flex items-center justify-center hover:bg-red-700 cursor-pointer">
        <span class="material-symbols-outlined text-[13px]" aria-hidden="true">close</span>
      </button>
    </div>
  `).join('');
}

function openAdminUploadModal({ sellerId = '', mode = 'single', make = '', model = '', year = '' } = {}) {
  if (state.adminRole !== 'super_admin') {
    showToast('Only the super administrator can upload products on behalf of sellers.', 'error');
    return;
  }
  populateSellerSelectors();

  const singleForm = document.getElementById('admin-single-upload-form');
  singleForm?.reset();
  adminAutoPartTitle = '';
  updateAdminSingleSubcategoryOptions('', '');
  const bulkForm = document.getElementById('admin-bulk-upload-form');
  bulkForm?.reset();

  if (make) {
    const makeInput = document.getElementById('admin-single-make');
    if (makeInput) makeInput.value = make;
    updateAdminUploadModelsList(make);
  }
  if (model) {
    const modelInput = document.getElementById('admin-single-model');
    if (modelInput) modelInput.value = model;
  }
  if (year) {
    const yearInput = document.getElementById('admin-single-year');
    if (yearInput) yearInput.value = year;
  }
  const singleCCEl = document.getElementById('admin-single-engine-cc');
  if (singleCCEl) {
    singleCCEl.dataset.showAllCatalog = 'false';
    populateAdminEngineCCDropdown(singleCCEl, {
      make: make || '',
      model: model || '',
      value: 'all',
      showAllCatalog: false
    });
  }

  state.uploadPhotoUrls = [];
  renderUploadPhotoPreviews();
  const photoStatus = document.getElementById('admin-upload-photo-status');
  if (photoStatus) photoStatus.textContent = 'Upload image files or paste image URLs below';

  state.bulkParsed = { validItems: [], errors: [], totalRows: 0 };
  renderBulkPreview();

  const sellerSelect = document.getElementById('admin-upload-seller-select');
  if (sellerSelect) {
    if (sellerId && state.sellers.some(s => s.id === sellerId)) {
      sellerSelect.value = sellerId;
    } else if (!sellerSelect.value && state.listingSellerFilter !== 'all') {
      sellerSelect.value = state.listingSellerFilter;
    }
    syncUploadSellerWarning();
  }

  const statusSelect = document.getElementById('admin-upload-status');
  if (statusSelect) statusSelect.value = 'approved';

  setAdminUploadMode(mode);
  openDialog('admin-upload-dialog');
}

function renderBulkPreview() {
  const summaryBox = document.getElementById('admin-bulk-summary');
  const summaryText = document.getElementById('admin-bulk-summary-text');
  const errorsBox = document.getElementById('admin-bulk-errors-box');
  const errorsList = document.getElementById('admin-bulk-errors-list');
  const previewWrap = document.getElementById('admin-bulk-preview-wrap');
  const previewTbody = document.getElementById('admin-bulk-preview-tbody');
  const submitBtn = document.getElementById('admin-bulk-submit-btn');
  const submitLabel = document.getElementById('admin-bulk-submit-label');

  const { validItems, errors, totalRows } = state.bulkParsed;
  const hasInput = totalRows > 0 || errors.length > 0;

  if (summaryBox) {
    summaryBox.classList.toggle('hidden', !hasInput);
    summaryBox.classList.toggle('flex', hasInput);
  }
  if (summaryText) {
    summaryText.textContent = `${validItems.length} valid product(s) ready · ${errors.length} error(s) · ${totalRows} row(s) scanned`;
  }

  if (errorsBox && errorsList) {
    errorsBox.classList.toggle('hidden', errors.length === 0);
    if (errors.length > 0) {
      const shown = errors.slice(0, 15).map(e => `<li>Row ${escapeHtml(String(e.rowNumber))}: ${escapeHtml(e.error)}</li>`);
      if (errors.length > 15) {
        shown.push(`<li class="font-semibold">...and ${errors.length - 15} more validation error(s).</li>`);
      }
      errorsList.innerHTML = shown.join('');
    } else {
      errorsList.innerHTML = '';
    }
  }

  if (previewWrap && previewTbody) {
    previewWrap.classList.toggle('hidden', validItems.length === 0);
    if (validItems.length > 0) {
      previewTbody.innerHTML = validItems.slice(0, 15).map(entry => {
        const d = entry.draft;
        const vehicle = [d.make, d.model, d.year].filter(Boolean).join(' · ');
        return `
          <tr>
            <td class="px-3 py-1.5 font-mono text-neutral-500 tabular-nums">${escapeHtml(String(entry.rowNumber))}</td>
            <td class="px-3 py-1.5 font-semibold text-neutral-900">${escapeHtml(d.partName)}</td>
            <td class="px-3 py-1.5 text-neutral-600">${escapeHtml(vehicle)}</td>
            <td class="px-3 py-1.5 font-semibold text-neutral-900 tabular-nums">${escapeHtml(formatEgpAmount(d.price))}</td>
            <td class="px-3 py-1.5 text-neutral-600 tabular-nums">${escapeHtml(String(d.quantity))}</td>
          </tr>
        `;
      }).join('');
      if (validItems.length > 15) {
        previewTbody.innerHTML += `
          <tr class="bg-neutral-50">
            <td colspan="5" class="px-3 py-2 text-center text-[11px] font-medium text-neutral-500">
              Showing first 15 of ${validItems.length} valid products...
            </td>
          </tr>
        `;
      }
    } else {
      previewTbody.innerHTML = '';
    }
  }

  if (submitBtn) submitBtn.disabled = validItems.length === 0;
  if (submitLabel) {
    submitLabel.textContent = validItems.length > 0
      ? `Import ${validItems.length} Product${validItems.length === 1 ? '' : 's'} for Seller`
      : 'Import Valid Products';
  }
}

function updateBulkCsvPreview() {
  const rawText = document.getElementById('admin-bulk-csv-text')?.value || '';
  const defaultStatus = document.getElementById('admin-upload-status')?.value || 'approved';
  state.bulkParsed = parseAdminBulkCsv(rawText, { defaultStatus });
  renderBulkPreview();
}

function buildClientFallbackSellerRow(validatedListing, seller) {
  const location = [seller.governorate, seller.area].filter(Boolean).join(' - ') || seller.address || '';
  const nowIso = new Date().toISOString();
  return {
    ...validatedListing,
    seller_id: seller.id,
    seller_profile_id: seller.id,
    seller_name: String(seller.storeName || seller.sellerName || 'Seller').trim().slice(0, 200),
    seller_contact: String(seller.phone || '').trim().slice(0, 60),
    seller_location: String(location).trim().slice(0, 200),
    track_inventory: Boolean(seller.trackInventory),
    reserved_quantity: 0,
    rejection_reason: null,
    created_at: nowIso,
    updated_at: nowIso
  };
}

function bumpSellerListingCounts(sellerId, insertedListings) {
  const seller = state.sellers.find(s => s.id === sellerId);
  if (!seller || !Array.isArray(insertedListings)) return;
  for (const item of insertedListings) {
    seller.listingCount = Number(seller.listingCount || 0) + 1;
    const st = String(item.status || 'pending').toLowerCase();
    if (st === 'approved') {
      seller.approvedListings = Number(seller.approvedListings || 0) + 1;
      if (item.is_available !== false) {
        seller.activeListings = Number(seller.activeListings || 0) + 1;
      }
    } else if (st === 'rejected') {
      seller.rejectedListings = Number(seller.rejectedListings || 0) + 1;
    } else {
      seller.pendingListings = Number(seller.pendingListings || 0) + 1;
    }
    if (item.updated_at || item.created_at) {
      seller.lastActivityAt = item.updated_at || item.created_at;
    }
  }
}

async function submitAdminSingleUpload() {
  if (state.adminRole !== 'super_admin') {
    showToast('Super administrator privileges are required.', 'error');
    return;
  }
  const sellerId = document.getElementById('admin-upload-seller-select')?.value || '';
  const seller = state.sellers.find(s => s.id === sellerId);
  if (!seller) {
    showToast('Please select a target seller account first.', 'error');
    document.getElementById('admin-upload-seller-select')?.focus();
    return;
  }

  const status = document.getElementById('admin-upload-status')?.value === 'pending' ? 'pending' : 'approved';
  const pastedUrls = sanitizeListingPhotoUrls(document.getElementById('admin-upload-photo-urls')?.value || '');
  const mergedPhotos = sanitizeListingPhotoUrls([...state.uploadPhotoUrls, ...pastedUrls]);

  const draftPayload = {
    sellerId,
    status,
    partName: document.getElementById('admin-single-part-name')?.value || '',
    partNumber: document.getElementById('admin-single-part-number')?.value || '',
    make: document.getElementById('admin-single-make')?.value || '',
    model: document.getElementById('admin-single-model')?.value || '',
    year: document.getElementById('admin-single-year')?.value || '',
    engineCC: normalizeEngineCC(document.getElementById('admin-single-engine-cc')?.value) || 'all',
    category: document.getElementById('admin-single-category')?.value || '',
    subcategory: document.getElementById('admin-single-subcategory')?.value || '',
    position: document.getElementById('admin-single-position')?.disabled
      ? null
      : (document.getElementById('admin-single-position')?.value || null),
    source: document.getElementById('admin-single-source')?.value || '',
    price: document.getElementById('admin-single-price')?.value || '0',
    quantity: document.getElementById('admin-single-quantity')?.value || '1',
    warrantyDays: document.getElementById('admin-single-warranty')?.value || '14',
    deliveryTerms: document.getElementById('admin-single-delivery')?.value || '',
    photoUrls: mergedPhotos
  };

  const validated = validateAdminListingDraft(draftPayload, { defaultStatus: status });
  if (!validated.ok) {
    showToast(validated.error, 'error');
    return;
  }

  const submitBtn = document.getElementById('admin-single-submit-btn');
  if (submitBtn) submitBtn.disabled = true;

  try {
    let createdListing = null;
    try {
      const res = await adminApiFetch('/api/admin/listings', {
        method: 'POST',
        body: draftPayload
      });
      createdListing = res?.listing || null;
      await loadAuditLogs();
      renderAuditLogTable();
    } catch (apiErr) {
      if (apiErr?.status !== 503) throw apiErr;
      const fallbackRow = buildClientFallbackSellerRow(validated.listing, seller);
      const { data: inserted, error: rlsErr } = await supabase
        .from('listings')
        .insert(fallbackRow)
        .select('*')
        .single();
      if (rlsErr) throw new Error(rlsErr.message || 'Could not insert listing.');
      createdListing = inserted || fallbackRow;
      await logAuditAction('listing.admin_create', 'listing', createdListing.id || sellerId, {
        sellerId,
        storeName: seller.storeName || seller.sellerName || '',
        partName: createdListing.part_name,
        status: createdListing.status
      });
    }

    if (createdListing) {
      state.listings.unshift(createdListing);
      bumpSellerListingCounts(sellerId, [createdListing]);
    }
    state.listingsPage = 1;
    invalidateApprovedListingsCache();
    closeDialog('admin-upload-dialog');
    renderOverview();
    renderListingsTable();
    renderSellersDirectory();
    refreshSupplyModeration();
    showToast(`Published "${validated.listing.part_name}" for ${seller.storeName || seller.sellerName || 'seller'}.`, 'success');
  } catch (err) {
    showToast(err?.message || 'Failed to upload product.', 'error');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function submitAdminBulkUpload() {
  if (state.adminRole !== 'super_admin') {
    showToast('Super administrator privileges are required.', 'error');
    return;
  }
  const sellerId = document.getElementById('admin-upload-seller-select')?.value || '';
  const seller = state.sellers.find(s => s.id === sellerId);
  if (!seller) {
    showToast('Please select a target seller account first.', 'error');
    document.getElementById('admin-upload-seller-select')?.focus();
    return;
  }

  updateBulkCsvPreview();
  const { validItems } = state.bulkParsed;
  if (validItems.length === 0) {
    showToast('Add at least one valid CSV row before importing.', 'error');
    return;
  }

  const status = document.getElementById('admin-upload-status')?.value === 'pending' ? 'pending' : 'approved';
  const itemsPayload = validItems.map(entry => ({ ...entry.draft, status }));

  const submitBtn = document.getElementById('admin-bulk-submit-btn');
  const submitLabel = document.getElementById('admin-bulk-submit-label');
  if (submitBtn) submitBtn.disabled = true;
  if (submitLabel) submitLabel.textContent = `Importing ${itemsPayload.length} products...`;

  try {
    let insertedListings = [];
    try {
      const res = await adminApiFetch('/api/admin/listings/bulk', {
        method: 'POST',
        body: { sellerId, status, items: itemsPayload }
      });
      insertedListings = Array.isArray(res?.listings) ? res.listings : [];
      await loadAuditLogs();
      renderAuditLogTable();
    } catch (apiErr) {
      if (apiErr?.status !== 503) throw apiErr;
      const rows = itemsPayload.map(draft => {
        const checked = validateAdminListingDraft(draft, { defaultStatus: status });
        return buildClientFallbackSellerRow(checked.listing, seller);
      });
      for (let offset = 0; offset < rows.length; offset += 100) {
        const chunk = rows.slice(offset, offset + 100);
        const { data: chunkData, error: chunkErr } = await supabase
          .from('listings')
          .insert(chunk)
          .select('*');
        if (chunkErr) throw new Error(chunkErr.message || 'Bulk insert failed.');
        insertedListings.push(...(Array.isArray(chunkData) ? chunkData : chunk));
      }
      await logAuditAction('listing.admin_bulk_import', 'seller', sellerId, {
        sellerId,
        storeName: seller.storeName || seller.sellerName || '',
        importedCount: insertedListings.length,
        status
      });
    }

    if (insertedListings.length > 0) {
      state.listings = [...insertedListings, ...state.listings];
      bumpSellerListingCounts(sellerId, insertedListings);
    }
    state.listingsPage = 1;
    invalidateApprovedListingsCache();
    closeDialog('admin-upload-dialog');
    renderOverview();
    renderListingsTable();
    renderSellersDirectory();
    refreshSupplyModeration();
    showToast(
      `Imported ${insertedListings.length} product(s) for ${seller.storeName || seller.sellerName || 'seller'}.`,
      'success'
    );
  } catch (err) {
    showToast(err?.message || 'Bulk product import failed.', 'error');
  } finally {
    if (submitBtn) submitBtn.disabled = state.bulkParsed.validItems.length === 0;
    renderBulkPreview();
  }
}

function downloadAdminBulkTemplate() {
  const csv = buildAdminBulkTemplateCsv();
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'souq-al-asli-bulk-template.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Event Wiring
// ---------------------------------------------------------------------------

function wireEventListeners() {
  // Tab navigation (desktop + mobile)
  document.querySelectorAll('[data-admin-tab]').forEach(btn => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.adminTab));
  });

  // Overview KPI quick-jump links
  document.querySelectorAll('[data-jump-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.jumpTab;
      const targetFilter = btn.dataset.jumpFilter;
      if (targetTab === 'listings' && targetFilter) {
        setListingFilter(targetFilter);
      } else if (targetTab === 'requests' && targetFilter) {
        setRequestFilter(targetFilter);
      }
      setActiveTab(targetTab);
    });
  });

  // Independent Admin Sign-In form, password toggle, Google SSO & Switch Account
  document.getElementById('admin-password-toggle')?.addEventListener('click', () => {
    const input = document.getElementById('admin-login-password');
    const toggleBtn = document.getElementById('admin-password-toggle');
    if (!input || !toggleBtn) return;
    const reveal = input.type === 'password';
    input.type = reveal ? 'text' : 'password';
    toggleBtn.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
    const icon = toggleBtn.querySelector('.material-symbols-outlined');
    if (icon) icon.textContent = reveal ? 'visibility_off' : 'visibility';
  });

  document.getElementById('admin-login-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    setAdminLoginError('');

    const emailInput = document.getElementById('admin-login-email');
    const passwordInput = document.getElementById('admin-login-password');
    const validated = validateAdminLoginInput({
      email: emailInput?.value || '',
      password: passwordInput?.value || ''
    });
    if (!validated.ok) {
      setAdminLoginError(validated.error);
      return;
    }

    const limitResult = adminLoginLimiter.check('admin_login');
    if (!limitResult.allowed) {
      setAdminLoginError('Too many sign-in attempts. Please wait a moment and try again.');
      return;
    }

    setAdminLoginBusy(true);
    isManualSignInActive = true;
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: validated.email,
        password: validated.password
      });
      if (error) {
        setAdminLoginBusy(false);
        setAdminLoginError(formatAdminAuthError(error));
        return;
      }
      const signedInUser = data?.user || auth.currentUser;
      if (!signedInUser) {
        setAdminLoginBusy(false);
        setAdminLoginError('Unable to establish an administrator session. Please try again.');
        return;
      }
      await verifyAdminAccessAndBoot(
        {
          ...signedInUser,
          uid: signedInUser.id
        },
        data?.session?.access_token || ''
      );
    } catch (err) {
      setAdminLoginBusy(false);
      setAdminLoginError(formatAdminAuthError(err));
    } finally {
      isManualSignInActive = false;
    }
  });

  // Auth mode switcher (Password | Email Code)
  document.getElementById('admin-auth-mode-password')?.addEventListener('click', () => {
    setAdminAuthMode('password');
  });
  document.getElementById('admin-auth-mode-otp')?.addEventListener('click', () => {
    setAdminAuthMode('otp', { focusEmail: true });
  });
  document.getElementById('admin-preview-use-otp-btn')?.addEventListener('click', () => {
    setAdminAuthMode('otp', { focusEmail: true });
  });

  async function requestAdminOtpCode() {
    setAdminLoginError('');
    setAdminLoginSuccess('');
    const emailInput = document.getElementById('admin-otp-email');
    const validated = validateAdminOtpRequest({ email: emailInput?.value || '' });
    if (!validated.ok) {
      setAdminLoginError(validated.error);
      return;
    }

    const limitResult = adminLoginLimiter.check('admin_otp_send');
    if (!limitResult.allowed) {
      setAdminLoginError('Too many sign-in attempts. Please wait a moment and try again.');
      return;
    }

    setAdminLoginBusy(true);
    try {
      const response = await fetch(apiUrl('/api/admin/auth/send-otp'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({ email: validated.email })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setAdminLoginError(payload?.error || formatAdminAuthError({ status: response.status }, { embeddedPreview: IS_EMBEDDED_PREVIEW }));
        return;
      }
      adminOtpCodeSent = true;
      document.getElementById('admin-otp-code-group')?.classList.remove('hidden');
      setAdminLoginSuccess(`Verification request accepted for ${validated.email}. Check Inbox and Spam for a 6-digit code or sign-in link. If nothing arrives, Supabase's free mailer may be throttled (2 emails/hr) — use Password sign-in instead.`);
      document.getElementById('admin-otp-code')?.focus();
    } catch (err) {
      setAdminLoginError(formatAdminAuthError(err, { embeddedPreview: IS_EMBEDDED_PREVIEW }));
    } finally {
      setAdminLoginBusy(false);
    }
  }

  document.getElementById('admin-otp-email')?.addEventListener('input', () => {
    if (adminOtpCodeSent) {
      resetAdminOtpStep();
      setAdminLoginSuccess('');
    }
  });

  document.getElementById('admin-otp-resend-btn')?.addEventListener('click', () => {
    requestAdminOtpCode();
  });

  document.getElementById('admin-otp-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    if (!adminOtpCodeSent) {
      await requestAdminOtpCode();
      return;
    }

    setAdminLoginError('');
    const emailInput = document.getElementById('admin-otp-email');
    const codeInput = document.getElementById('admin-otp-code');
    const validated = validateAdminOtpVerify({
      email: emailInput?.value || '',
      token: codeInput?.value || ''
    });
    if (!validated.ok) {
      setAdminLoginError(validated.error);
      return;
    }

    const limitResult = adminLoginLimiter.check('admin_otp_verify');
    if (!limitResult.allowed) {
      setAdminLoginError('Too many sign-in attempts. Please wait a moment and try again.');
      return;
    }

    setAdminLoginBusy(true);
    isManualSignInActive = true;
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        email: validated.email,
        token: validated.token,
        type: 'email'
      });
      if (error) {
        setAdminLoginBusy(false);
        setAdminLoginError(formatAdminAuthError(error, { embeddedPreview: IS_EMBEDDED_PREVIEW }));
        return;
      }
      const signedInUser = data?.user || auth.currentUser;
      if (!signedInUser) {
        setAdminLoginBusy(false);
        setAdminLoginError('Unable to establish an administrator session. Please try again.');
        return;
      }
      await verifyAdminAccessAndBoot(
        {
          ...signedInUser,
          uid: signedInUser.id
        },
        data?.session?.access_token || ''
      );
    } catch (err) {
      setAdminLoginBusy(false);
      setAdminLoginError(formatAdminAuthError(err, { embeddedPreview: IS_EMBEDDED_PREVIEW }));
    } finally {
      isManualSignInActive = false;
    }
  });

  document.getElementById('admin-google-signin-btn')?.addEventListener('click', async () => {
    setAdminLoginError('');
    setAdminLoginSuccess('');
    if (IS_EMBEDDED_PREVIEW) {
      setAdminLoginError('Google Sign-In is blocked by Google AI Studio\'s auth bridge (403) inside embedded hosts. Use Password sign-in above instead.');
      return;
    }
    setAdminLoginBusy(true);
    isManualSignInActive = true;
    try {
      const result = await signInWithGoogle({
        redirectTo: `${window.location.origin}/admin`
      });
      if (result?.user) {
        await verifyAdminAccessAndBoot(result.user);
      }
    } catch (err) {
      setAdminLoginBusy(false);
      setAdminLoginError(formatAdminAuthError(err, { embeddedPreview: IS_EMBEDDED_PREVIEW }));
    } finally {
      isManualSignInActive = false;
    }
  });

  document.getElementById('admin-switch-account-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('admin-switch-account-btn');
    if (btn) btn.disabled = true;
    try {
      await signOut(auth);
      clearAuthLocalStorage();
    } catch {
      clearAuthLocalStorage();
    } finally {
      if (btn) btn.disabled = false;
      resetAdminMemoryState();
      showAdminLoginScreen();
      document.getElementById('admin-login-email')?.focus();
    }
  });

  // Global refresh & sign-out (stays on independent /admin sign-in screen)
  document.getElementById('admin-refresh-btn')?.addEventListener('click', () => loadAllAdminData());
  const handleSignOut = async () => {
    try {
      await signOut(auth);
      clearAuthLocalStorage();
      resetAdminMemoryState();
      showAdminLoginScreen();
      document.getElementById('admin-login-email')?.focus();
    } catch {
      showToast('Could not sign out. Please try again.', 'error');
    }
  };
  document.getElementById('admin-sign-out-btn')?.addEventListener('click', handleSignOut);
  document.getElementById('admin-mobile-sign-out-btn')?.addEventListener('click', handleSignOut);
  document.getElementById('admin-header-sign-out-btn')?.addEventListener('click', handleSignOut);

  // Admin top-bar Account Dropdown Pill
  const adminMenuRoot = document.getElementById('admin-account-menu-root');
  const adminMenuTrigger = document.getElementById('admin-account-menu-trigger');
  const adminMenuPanel = document.getElementById('admin-account-dropdown-panel');
  const adminMenuChevron = document.getElementById('admin-account-chevron');
  const setAdminAccountMenuOpen = (open) => {
    if (!adminMenuTrigger || !adminMenuPanel) return;
    adminMenuPanel.classList.toggle('hidden', !open);
    adminMenuTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (adminMenuChevron) adminMenuChevron.classList.toggle('rotate-180', open);
  };
  adminMenuTrigger?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = adminMenuPanel && !adminMenuPanel.classList.contains('hidden');
    setAdminAccountMenuOpen(!isOpen);
  });
  adminMenuPanel?.querySelectorAll('[data-admin-dropdown-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.getAttribute('data-admin-dropdown-tab');
      if (targetTab) setActiveTab(targetTab);
      setAdminAccountMenuOpen(false);
    });
  });
  adminMenuPanel?.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => setAdminAccountMenuOpen(false));
  });
  document.addEventListener('click', (e) => {
    if (adminMenuRoot && !adminMenuRoot.contains(e.target)) {
      setAdminAccountMenuOpen(false);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setAdminAccountMenuOpen(false);
  });
  window.addEventListener('hashchange', () => {
    const hashTab = (window.location.hash || '').replace(/^#/, '').trim();
    if (hashTab && document.querySelector(`[data-admin-panel="${hashTab}"]`)) {
      setActiveTab(hashTab);
    }
  });

  // Audit filter
  document.getElementById('audit-action-filter')?.addEventListener('change', e => {
    state.auditFilter = e.target.value;
    renderAuditLogTable();
  });

  // Listings filters, seller filter, search, checkboxes, pagination, bulk & row actions
  function setListingFilter(filter) {
    state.listingFilter = filter;
    state.listingsPage = 1;
    document.querySelectorAll('.listing-filter-btn').forEach(btn => {
      const active = btn.dataset.listingFilter === filter;
      btn.classList.toggle('bg-neutral-900', active);
      btn.classList.toggle('text-white', active);
      btn.classList.toggle('font-semibold', active);
      btn.classList.toggle('text-neutral-600', !active);
      btn.classList.toggle('hover:bg-neutral-100', !active);
    });
    renderListingsTable();
  }

  document.querySelectorAll('.listing-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => setListingFilter(btn.dataset.listingFilter));
  });

  document.getElementById('listings-search-input')?.addEventListener('input', e => {
    state.listingSearch = e.target.value;
    state.listingsPage = 1;
    renderListingsTable();
  });

  document.getElementById('listings-seller-filter')?.addEventListener('change', e => {
    state.listingSellerFilter = e.target.value || 'all';
    state.listingsPage = 1;
    renderListingsTable();
  });

  document.getElementById('clear-listings-seller-filter-btn')?.addEventListener('click', () => {
    state.listingSellerFilter = 'all';
    state.listingsPage = 1;
    renderListingsTable();
  });

  document.getElementById('select-all-admin-listings')?.addEventListener('change', e => {
    const visiblePage = getCurrentListingsPage().items;
    if (e.target.checked) {
      visiblePage.forEach(item => state.selectedListingIds.add(item.id));
    } else {
      visiblePage.forEach(item => state.selectedListingIds.delete(item.id));
    }
    renderListingsTable();
  });


  // Moderation queue: bulk select + approve/reject (server-authorized, audited)
  document.querySelector('[data-admin-panel="moderation"]')?.addEventListener('change', e => {
    const sellerBox = e.target.closest('.mod-seller-checkbox');
    const listingBox = e.target.closest('.mod-listing-checkbox');
    if (sellerBox) {
      if (sellerBox.checked) state.modSelectedSellerIds.add(sellerBox.dataset.id);
      else state.modSelectedSellerIds.delete(sellerBox.dataset.id);
    }
    if (listingBox) {
      if (listingBox.checked) state.modSelectedListingIds.add(listingBox.dataset.id);
      else state.modSelectedListingIds.delete(listingBox.dataset.id);
    }
    if (sellerBox || listingBox) syncModerationBulkControls();
  });

  document.querySelector('[data-admin-panel="moderation"]')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-mod-action]');
    if (!btn) return;
    const { modAction, id } = btn.dataset;
    if (modAction === 'approve-seller') void submitModerationDecision('sellers', [id], 'approved');
    else if (modAction === 'reject-seller') openModerationRejectDialog('sellers', [id]);
    else if (modAction === 'approve-listing') void submitModerationDecision('listings', [id], 'approved');
    else if (modAction === 'reject-listing') openModerationRejectDialog('listings', [id]);
  });

  document.getElementById('mod-bulk-approve-sellers')?.addEventListener('click', () => {
    void submitModerationDecision('sellers', [...state.modSelectedSellerIds], 'approved');
  });
  document.getElementById('mod-bulk-reject-sellers')?.addEventListener('click', () => {
    openModerationRejectDialog('sellers', [...state.modSelectedSellerIds]);
  });
  document.getElementById('mod-bulk-approve-listings')?.addEventListener('click', () => {
    void submitModerationDecision('listings', [...state.modSelectedListingIds], 'approved');
  });
  document.getElementById('mod-bulk-reject-listings')?.addEventListener('click', () => {
    openModerationRejectDialog('listings', [...state.modSelectedListingIds]);
  });
  document.getElementById('moderation-reject-submit')?.addEventListener('click', () => {
    const pending = state.pendingModerationReject;
    const reason = document.getElementById('moderation-reject-reason')?.value.trim() || '';
    if (!pending) return;
    if (reason.length < 4) {
      showToast('Enter a rejection reason (at least 4 characters).', 'error');
      return;
    }
    closeDialog('moderation-reject-dialog');
    state.pendingModerationReject = null;
    void submitModerationDecision(pending.kind, pending.ids, 'rejected', reason);
  });

  document.getElementById('bulk-approve-listings-btn')?.addEventListener('click', () => {
    approveListings([...state.selectedListingIds]);
  });

  document.getElementById('bulk-reject-listings-btn')?.addEventListener('click', () => {
    openRejectModal([...state.selectedListingIds]);
  });

  document.getElementById('admin-listings-tbody')?.addEventListener('change', e => {
    const box = e.target.closest('.admin-listing-checkbox');
    if (!box) return;
    const id = box.dataset.id;
    if (box.checked) state.selectedListingIds.add(id);
    else state.selectedListingIds.delete(id);
    syncListingBulkControls(getCurrentListingsPage().items);
  });

  document.getElementById('admin-listings-tbody')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-listing-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const action = btn.dataset.listingAction;
    if (action === 'approve') {
      approveListings([id]);
    } else if (action === 'reject') {
      openRejectModal([id]);
    } else if (action === 'edit') {
      openEditListingModal(id);
    } else if (action === 'delete') {
      const item = state.listings.find(l => l.id === id);
      openConfirmDialog({
        title: 'Delete Listing',
        message: `Permanently delete "${item?.part_name || 'this listing'}" and remove its uploaded photos from storage?`,
        confirmLabel: 'Delete Permanently',
        onConfirm: () => deleteListingViaServer(id)
      });
    }
  });

  // Custom Requests filters, search, inline save
  function setRequestFilter(filter) {
    state.requestFilter = filter;
    document.querySelectorAll('.request-filter-btn').forEach(btn => {
      const active = btn.dataset.requestFilter === filter;
      btn.classList.toggle('bg-neutral-900', active);
      btn.classList.toggle('text-white', active);
      btn.classList.toggle('font-semibold', active);
      btn.classList.toggle('text-neutral-600', !active);
      btn.classList.toggle('hover:bg-neutral-100', !active);
    });
    renderCustomRequestsTable();
  }

  document.querySelectorAll('.request-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => setRequestFilter(btn.dataset.requestFilter));
  });

  document.getElementById('requests-search-input')?.addEventListener('input', e => {
    state.requestSearch = e.target.value;
    renderCustomRequestsTable();
  });

  document.getElementById('admin-requests-tbody')?.addEventListener('click', e => {
    const saveBtn = e.target.closest('[data-save-request]');
    if (!saveBtn) return;
    saveCustomRequestRow(saveBtn.dataset.saveRequest);
  });

  document.getElementById('admin-requests-tbody')?.addEventListener('change', e => {
    const assignSelect = e.target.closest('[data-assign-request-seller]');
    if (assignSelect) {
      assignCustomRequestToSeller(assignSelect.dataset.assignRequestSeller, assignSelect.value);
      return;
    }
    const select = e.target.closest('[data-request-status]');
    if (!select) return;
    saveCustomRequestRow(select.dataset.requestStatus);
  });

  // Orders filters, search, CSV export, Force Cancel
  document.querySelectorAll('.order-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const filter = btn.dataset.orderFilter;
      state.orderFilter = filter;
      document.querySelectorAll('.order-filter-btn').forEach(b => {
        const active = b.dataset.orderFilter === filter;
        b.classList.toggle('bg-neutral-900', active);
        b.classList.toggle('text-white', active);
        b.classList.toggle('font-semibold', active);
        b.classList.toggle('text-neutral-600', !active);
        b.classList.toggle('hover:bg-neutral-100', !active);
      });
      renderOrdersTable();
    });
  });

  document.getElementById('orders-search-input')?.addEventListener('input', e => {
    state.orderSearch = e.target.value;
    renderOrdersTable();
  });

  document.getElementById('export-orders-csv-btn')?.addEventListener('click', exportOrdersCsv);

  document.getElementById('admin-orders-tbody')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-force-cancel-order]');
    if (!btn) return;
    const orderId = btn.dataset.forceCancelOrder;
    const orderNumber = btn.dataset.orderNumber || orderId;
    openConfirmDialog({
      title: 'Force Cancel Order',
      message: `Cancel order ${orderNumber} and automatically release any reserved stock back to the seller's listing?`,
      confirmLabel: 'Force Cancel Order',
      onConfirm: () => forceCancelOrder(orderId, orderNumber)
    });
  });

  // Shared Pagination Event Delegation (Listings, Sellers, Buyers)
  const handlePaginationInteraction = e => {
    const pageBtn = e.target.closest('[data-page-target][data-page-number]');
    if (pageBtn && !pageBtn.disabled) {
      const target = pageBtn.dataset.pageTarget;
      const nextPage = Math.max(1, Number(pageBtn.dataset.pageNumber || 1));
      if (target === 'listings') {
        state.listingsPage = nextPage;
        renderListingsTable();
      } else if (target === 'supply') {
        state.supplyPage = nextPage;
        renderSupplyModerationTable();
      } else if (target === 'sellers') {
        state.sellersPage = nextPage;
        renderSellersDirectory();
      } else if (target === 'buyers') {
        state.buyersPage = nextPage;
        renderBuyersDirectory();
      }
    }
  };
  const handlePageSizeChange = e => {
    const select = e.target.closest('[data-page-size-target]');
    if (!select) return;
    const target = select.dataset.pageSizeTarget;
    const nextSize = Math.max(5, Math.min(200, Number(select.value || 20)));
    if (target === 'listings') {
      state.listingsPageSize = nextSize;
      state.listingsPage = 1;
      renderListingsTable();
    } else if (target === 'supply') {
      state.supplyPageSize = nextSize;
      state.supplyPage = 1;
      renderSupplyModerationTable();
    } else if (target === 'sellers') {
      state.sellersPageSize = nextSize;
      state.sellersPage = 1;
      renderSellersDirectory();
    } else if (target === 'buyers') {
      state.buyersPageSize = nextSize;
      state.buyersPage = 1;
      renderBuyersDirectory();
    }
  };
  for (const pagId of ['admin-listings-pagination', 'admin-supply-pagination', 'admin-sellers-pagination', 'admin-buyers-pagination']) {
    const el = document.getElementById(pagId);
    el?.addEventListener('click', handlePaginationInteraction);
    el?.addEventListener('change', handlePageSizeChange);
  }

  // Supply Moderation filters, sorting, inspection, upload prefill, and CSV export
  function setSupplyFilter(filter) {
    state.supplyFilter = filter || 'all';
    state.supplyPage = 1;
    document.querySelectorAll('.supply-filter-btn').forEach(btn => {
      const active = btn.dataset.supplyFilter === state.supplyFilter;
      btn.classList.toggle('bg-neutral-900', active);
      btn.classList.toggle('text-white', active);
      btn.classList.toggle('font-semibold', active);
      btn.classList.toggle('text-neutral-600', !active);
      btn.classList.toggle('hover:bg-neutral-100', !active);
    });
    renderSupplyModerationTable();
  }

  document.querySelectorAll('.supply-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => setSupplyFilter(btn.dataset.supplyFilter));
  });

  document.querySelectorAll('[data-supply-quick-filter]').forEach(btn => {
    btn.addEventListener('click', () => setSupplyFilter(btn.dataset.supplyQuickFilter));
  });

  document.getElementById('supply-search-input')?.addEventListener('input', e => {
    state.supplySearch = e.target.value || '';
    state.supplyPage = 1;
    renderSupplyModerationTable();
  });

  document.getElementById('supply-scope-filter')?.addEventListener('change', e => {
    state.supplyScope = e.target.value || 'all';
    state.supplyPage = 1;
    populateSupplyMakeSelect(getSupplyIndex().makeSummaries);
    renderSupplyModerationTable();
  });

  document.getElementById('supply-make-filter')?.addEventListener('change', e => {
    state.supplyMakeFilter = e.target.value || 'all';
    state.supplyPage = 1;
    renderSupplyModerationTable();
  });

  document.getElementById('supply-missing-year-filter')?.addEventListener('change', e => {
    state.supplyMissingYear = e.target.value || 'all';
    state.supplyPage = 1;
    renderSupplyModerationTable();
  });

  document.getElementById('supply-sort-select')?.addEventListener('change', e => {
    state.supplySort = e.target.value || 'gaps_first';
    state.supplyPage = 1;
    renderSupplyModerationTable();
  });

  document.getElementById('reset-supply-filters-btn')?.addEventListener('click', () => {
    state.supplyScope = 'all';
    state.supplyMakeFilter = 'all';
    state.supplyMissingYear = 'all';
    state.supplySearch = '';
    state.supplySort = 'gaps_first';
    state.supplyPage = 1;
    const searchInput = document.getElementById('supply-search-input');
    const scopeSel = document.getElementById('supply-scope-filter');
    const yearSel = document.getElementById('supply-missing-year-filter');
    const sortSel = document.getElementById('supply-sort-select');
    if (searchInput) searchInput.value = '';
    if (scopeSel) scopeSel.value = 'all';
    if (yearSel) yearSel.value = 'all';
    if (sortSel) sortSel.value = 'gaps_first';
    populateSupplyMakeSelect(getSupplyIndex().makeSummaries);
    setSupplyFilter('all');
  });

  document.getElementById('export-supply-csv-btn')?.addEventListener('click', exportSupplyModerationCsv);

  document.getElementById('admin-supply-tbody')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-supply-action]');
    if (!btn) return;
    const action = btn.dataset.supplyAction;
    const key = btn.dataset.supplyKey;
    const row = getSupplyIndex().rows.find(r => r.key === key);
    if (!row) return;
    if (action === 'inspect') {
      openSupplyDetailModal(key);
    } else if (action === 'upload') {
      const year = btn.dataset.supplyYear || '';
      openAdminUploadModal({ make: row.makeName, model: row.modelName, year });
    } else if (action === 'listings') {
      jumpFromSupplyToListings(row);
    }
  });

  document.getElementById('supply-detail-view-listings-btn')?.addEventListener('click', () => {
    const row = getSupplyIndex().rows.find(r => r.key === state.activeSupplyDetailKey);
    if (row) jumpFromSupplyToListings(row);
  });

  document.getElementById('supply-detail-upload-btn')?.addEventListener('click', () => {
    const row = getSupplyIndex().rows.find(r => r.key === state.activeSupplyDetailKey);
    if (!row) return;
    closeDialog('supply-detail-dialog');
    const suggestedYear = row.missingTargetYears.length > 0
      ? String(row.missingTargetYears[row.missingTargetYears.length - 1])
      : '';
    openAdminUploadModal({ make: row.makeName, model: row.modelName, year: suggestedYear });
  });

  document.getElementById('supply-detail-years-grid')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-supply-detail-add-year]');
    if (!btn) return;
    const row = getSupplyIndex().rows.find(r => r.key === state.activeSupplyDetailKey);
    if (!row) return;
    const year = btn.dataset.supplyDetailAddYear || '';
    closeDialog('supply-detail-dialog');
    openAdminUploadModal({ make: row.makeName, model: row.modelName, year });
  });

  // Sellers filters, search, verify toggle, quick upload, view catalog, suspend/activate
  document.querySelectorAll('.seller-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const filter = btn.dataset.sellerFilter;
      state.sellerFilter = filter;
      state.sellersPage = 1;
      document.querySelectorAll('.seller-filter-btn').forEach(b => {
        const active = b.dataset.sellerFilter === filter;
        b.classList.toggle('bg-neutral-900', active);
        b.classList.toggle('text-white', active);
        b.classList.toggle('font-semibold', active);
        b.classList.toggle('text-neutral-600', !active);
        b.classList.toggle('hover:bg-neutral-100', !active);
      });
      renderSellersDirectory();
    });
  });

  document.getElementById('sellers-search-input')?.addEventListener('input', e => {
    state.sellerSearch = e.target.value;
    state.sellersPage = 1;
    renderSellersDirectory();
  });

  // Buyers filters, search
  document.querySelectorAll('.buyer-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const filter = btn.dataset.buyerFilter;
      state.buyerFilter = filter;
      state.buyersPage = 1;
      document.querySelectorAll('.buyer-filter-btn').forEach(b => {
        const active = b.dataset.buyerFilter === filter;
        b.classList.toggle('bg-neutral-900', active);
        b.classList.toggle('text-white', active);
        b.classList.toggle('font-semibold', active);
        b.classList.toggle('text-neutral-600', !active);
        b.classList.toggle('hover:bg-neutral-100', !active);
      });
      renderBuyersDirectory();
    });
  });

  document.getElementById('buyers-search-input')?.addEventListener('input', e => {
    state.buyerSearch = e.target.value;
    state.buyersPage = 1;
    renderBuyersDirectory();
  });

  const handleUserTableClick = e => {
    const viewListingsBtn = e.target.closest('[data-view-seller-listings]');
    if (viewListingsBtn) {
      const sellerId = viewListingsBtn.dataset.viewSellerListings;
      state.listingSellerFilter = sellerId;
      state.listingsPage = 1;
      setListingFilter('all');
      setActiveTab('listings');
      return;
    }
    const uploadForSellerBtn = e.target.closest('[data-upload-for-seller]');
    if (uploadForSellerBtn) {
      openAdminUploadModal({ sellerId: uploadForSellerBtn.dataset.uploadForSeller, mode: 'single' });
      return;
    }
    const verifyBtn = e.target.closest('[data-toggle-verify-seller]');
    if (verifyBtn) {
      const sellerId = verifyBtn.dataset.toggleVerifySeller;
      const currentlyVerified = verifyBtn.dataset.currentVerified === 'true';
      toggleSellerVerification(sellerId, !currentlyVerified);
      return;
    }
    const suspendBtn = e.target.closest('[data-suspend-user]');
    if (suspendBtn) {
      const userId = suspendBtn.dataset.suspendUser;
      const accountType = suspendBtn.dataset.accountType || 'user';
      const nextSuspended = suspendBtn.dataset.nextSuspended === 'true';
      const label = suspendBtn.dataset.userLabel || userId;
      openConfirmDialog({
        title: nextSuspended ? 'Suspend Account' : 'Reactivate Account',
        message: nextSuspended
          ? `Suspend "${label}"? They will be signed out and blocked from signing in or publishing new listings.`
          : `Reactivate "${label}" and restore their marketplace access?`,
        confirmLabel: nextSuspended ? 'Suspend Account' : 'Activate Account',
        onConfirm: () => toggleUserSuspension(userId, accountType, nextSuspended)
      });
    }
  };

  document.getElementById('admin-sellers-tbody')?.addEventListener('click', handleUserTableClick);
  document.getElementById('admin-buyers-tbody')?.addEventListener('click', handleUserTableClick);

  // Super Admin Upload Modal Triggers, Mode Switch, Photo Upload, Single & Bulk Forms
  initAdminUploadCatalogOptions();

  document.getElementById('open-admin-upload-btn')?.addEventListener('click', () => {
    openAdminUploadModal({ mode: 'single' });
  });
  document.getElementById('sellers-open-upload-btn')?.addEventListener('click', () => {
    openAdminUploadModal({ mode: 'single' });
  });
  document.getElementById('admin-upload-seller-select')?.addEventListener('change', syncUploadSellerWarning);
  document.getElementById('admin-upload-status')?.addEventListener('change', () => {
    if (state.uploadMode === 'bulk') updateBulkCsvPreview();
  });
  document.getElementById('admin-upload-mode-single')?.addEventListener('click', () => setAdminUploadMode('single'));
  document.getElementById('admin-upload-mode-bulk')?.addEventListener('click', () => {
    setAdminUploadMode('bulk');
    updateBulkCsvPreview();
  });
  const refreshAdminSingleEngineCC = () => {
    const ccEl = document.getElementById('admin-single-engine-cc');
    if (!ccEl) return;
    populateAdminEngineCCDropdown(ccEl, {
      make: document.getElementById('admin-single-make')?.value || '',
      model: document.getElementById('admin-single-model')?.value || '',
      value: ccEl.value === ENGINE_CC_SHOW_ALL_SENTINEL ? 'all' : (ccEl.value || 'all'),
      showAllCatalog: ccEl.dataset.showAllCatalog === 'true'
    });
  };
  document.getElementById('admin-single-make')?.addEventListener('input', e => {
    updateAdminUploadModelsList(e.target.value);
    const ccEl = document.getElementById('admin-single-engine-cc');
    if (ccEl) ccEl.dataset.showAllCatalog = 'false';
    refreshAdminSingleEngineCC();
  });
  document.getElementById('admin-single-model')?.addEventListener('input', () => {
    const ccEl = document.getElementById('admin-single-engine-cc');
    if (ccEl) ccEl.dataset.showAllCatalog = 'false';
    refreshAdminSingleEngineCC();
  });
  document.getElementById('admin-single-engine-cc')?.addEventListener('change', e => {
    const ccEl = e.target;
    if (ccEl.value === ENGINE_CC_SHOW_ALL_SENTINEL) {
      ccEl.dataset.showAllCatalog = 'true';
      refreshAdminSingleEngineCC();
      ccEl.focus();
    }
  });
  const refreshEditListingEngineCC = () => {
    const ccEl = document.getElementById('edit-engine-cc');
    if (!ccEl) return;
    populateAdminEngineCCDropdown(ccEl, {
      make: document.getElementById('edit-make')?.value || '',
      model: document.getElementById('edit-model')?.value || '',
      value: ccEl.value === ENGINE_CC_SHOW_ALL_SENTINEL ? 'all' : (ccEl.value || 'all'),
      showAllCatalog: ccEl.dataset.showAllCatalog === 'true'
    });
  };
  document.getElementById('edit-make')?.addEventListener('input', refreshEditListingEngineCC);
  document.getElementById('edit-model')?.addEventListener('input', refreshEditListingEngineCC);
  document.getElementById('edit-engine-cc')?.addEventListener('change', e => {
    const ccEl = e.target;
    if (ccEl.value === ENGINE_CC_SHOW_ALL_SENTINEL) {
      ccEl.dataset.showAllCatalog = 'true';
      refreshEditListingEngineCC();
      ccEl.focus();
    }
  });
  document.getElementById('admin-single-category')?.addEventListener('change', () => {
    updateAdminSingleSubcategoryOptions('', '');
  });
  document.getElementById('admin-single-subcategory')?.addEventListener('change', () => {
    updateAdminSinglePositionOptions('');
    syncAdminAutoPartName();
  });
  document.getElementById('admin-single-position')?.addEventListener('change', () => {
    syncAdminAutoPartName();
  });

  document.getElementById('admin-upload-photo-files')?.addEventListener('change', async e => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const remaining = Math.max(0, ADMIN_MAX_LISTING_PHOTOS - state.uploadPhotoUrls.length);
    if (remaining === 0) {
      showToast(`Maximum of ${ADMIN_MAX_LISTING_PHOTOS} photos allowed per listing.`, 'error');
      e.target.value = '';
      return;
    }
    const batch = files.slice(0, remaining);
    const statusEl = document.getElementById('admin-upload-photo-status');
    if (statusEl) statusEl.textContent = `Uploading ${batch.length} photo(s)...`;
    try {
      const results = await Promise.allSettled(batch.map(file => uploadListingPhoto(file)));
      let added = 0;
      for (const res of results) {
        if (res.status === 'fulfilled' && typeof res.value === 'string' && res.value) {
          state.uploadPhotoUrls.push(res.value);
          added += 1;
        }
      }
      renderUploadPhotoPreviews();
      if (statusEl) {
        statusEl.textContent = added > 0
          ? `${state.uploadPhotoUrls.length}/${ADMIN_MAX_LISTING_PHOTOS} photo(s) attached`
          : 'Could not upload selected image(s). You can paste https:// URLs below.';
      }
    } catch {
      if (statusEl) statusEl.textContent = 'Photo upload failed. You can paste https:// URLs below.';
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('admin-upload-photo-previews')?.addEventListener('click', e => {
    const removeBtn = e.target.closest('[data-remove-upload-photo]');
    if (!removeBtn) return;
    const idx = Number(removeBtn.dataset.removeUploadPhoto);
    if (!Number.isInteger(idx)) return;
    state.uploadPhotoUrls = state.uploadPhotoUrls.filter((_, i) => i !== idx);
    renderUploadPhotoPreviews();
  });

  document.getElementById('admin-single-upload-form')?.addEventListener('submit', e => {
    e.preventDefault();
    submitAdminSingleUpload();
  });

  document.getElementById('admin-download-csv-template-btn')?.addEventListener('click', downloadAdminBulkTemplate);

  document.getElementById('admin-bulk-csv-file')?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const textarea = document.getElementById('admin-bulk-csv-text');
      if (textarea) textarea.value = text;
      updateBulkCsvPreview();
    } catch {
      showToast('Could not read the selected CSV file.', 'error');
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('admin-bulk-csv-text')?.addEventListener('input', updateBulkCsvPreview);

  document.getElementById('admin-bulk-clear-btn')?.addEventListener('click', () => {
    const textarea = document.getElementById('admin-bulk-csv-text');
    if (textarea) textarea.value = '';
    updateBulkCsvPreview();
  });

  document.getElementById('admin-bulk-upload-form')?.addEventListener('submit', e => {
    e.preventDefault();
    submitAdminBulkUpload();
  });

  document.getElementById('admin-team-add-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const input = document.getElementById('admin-team-email-input');
    const email = String(input?.value || '').trim().toLowerCase();
    if (!email) return;
    const btn = document.getElementById('admin-team-add-btn');
    if (btn) btn.disabled = true;
    try {
      await handleAdminTeamMutation('add', email);
      if (input) input.value = '';
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('admin-team-tbody')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-revoke-admin-email]');
    if (!btn) return;
    const email = btn.dataset.revokeAdminEmail;
    openConfirmDialog({
      title: 'Revoke Admin Access',
      message: `Remove ${email} from the administrator team immediately?`,
      confirmLabel: 'Revoke Access',
      onConfirm: () => handleAdminTeamMutation('remove', email)
    });
  });

  // Site Settings & Trending Chips Editor
  const addTrendingChip = () => {
    const input = document.getElementById('new-trending-chip-input');
    const val = String(input?.value || '').trim();
    if (!val) return;
    if ((state.settings.trendingChips || []).length >= 12) {
      showToast('Maximum of 12 trending chips allowed.', 'error');
      return;
    }
    state.settings.trendingChips = sanitizeTrendingChips([...(state.settings.trendingChips || []), val]);
    if (input) input.value = '';
    renderTrendingChipsEditor();
  };

  document.getElementById('add-trending-chip-btn')?.addEventListener('click', addTrendingChip);
  document.getElementById('new-trending-chip-input')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addTrendingChip();
    }
  });

  document.getElementById('trending-chips-list')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-remove-chip-index]');
    if (!btn) return;
    const idx = Number(btn.dataset.removeChipIndex);
    if (!Number.isInteger(idx)) return;
    state.settings.trendingChips = (state.settings.trendingChips || []).filter((_, i) => i !== idx);
    renderTrendingChipsEditor();
  });

  document.getElementById('reset-trending-chips-btn')?.addEventListener('click', () => {
    state.settings.trendingChips = [...DEFAULT_TRENDING_CHIPS];
    renderTrendingChipsEditor();
  });

  document.getElementById('platform-settings-form')?.addEventListener('submit', e => {
    e.preventDefault();
    savePlatformSettings();
  });
  document.getElementById('demo-rates-save-all')?.addEventListener('click', async e => {
    e.preventDefault();
    const button = e.currentTarget;
    const inputs = Array.from(document.querySelectorAll('#demo-rates-tbody input[data-rate-gov]'));
    const updates = [];
    for (const input of inputs) {
      const raw = String(input.value || '').trim();
      if (!raw) continue;
      const amount = Number(raw);
      if (!Number.isFinite(amount) || amount < 0) {
        input.classList.add('border-rose-500');
        showToast('Shipping prices must be positive numbers.', 'error');
        return;
      }
      input.classList.remove('border-rose-500');
      const key = `${input.dataset.rateGov}:${input.dataset.rateSize}`;
      const amountPiasters = Math.round(amount * 100);
      if (demoShipRatesCache.get(key) !== amountPiasters) {
        updates.push({ governorate: input.dataset.rateGov, packageSize: input.dataset.rateSize, amountPiasters });
      }
    }
    if (!updates.length) {
      showToast('No shipping rate changes to save.', 'success');
      return;
    }
    button.disabled = true;
    try {
      for (const update of updates) {
        await adminApiFetch('/api/admin/demo-shipping-rates', { method: 'PUT', body: update });
      }
      await loadDemoShippingRates();
      showToast(`${updates.length} shipping rate${updates.length === 1 ? '' : 's'} saved.`, 'success');
    } catch (err) {
      showToast(err.message || 'Unable to save shipping rates.', 'error');
    } finally { button.disabled = false; }
  });

  // Dialog buttons & forms
  document.querySelectorAll('[data-close-dialog]').forEach(btn => {
    btn.addEventListener('click', () => closeDialog(btn.dataset.closeDialog));
  });

  document.querySelectorAll('[data-reject-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      const textarea = document.getElementById('reject-reason-textarea');
      if (textarea) {
        textarea.value = btn.dataset.rejectPreset;
        textarea.focus();
      }
    });
  });

  document.getElementById('reject-listing-form')?.addEventListener('submit', e => {
    e.preventDefault();
    const reason = document.getElementById('reject-reason-textarea')?.value || '';
    submitRejectListings(reason);
  });

  document.getElementById('edit-listing-form')?.addEventListener('submit', e => {
    e.preventDefault();
    submitEditListingForm();
  });

  document.querySelectorAll('.review-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.reviewFilter = btn.dataset.reviewFilter || 'pending';
      renderReviewsModerationTable();
    });
  });

  document.getElementById('reviews-search-input')?.addEventListener('input', e => {
    state.reviewSearch = e.target.value || '';
    renderReviewsModerationTable();
  });

  document.getElementById('admin-reviews-tbody')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-moderate-review]');
    if (!btn) return;
    const ratingId = btn.getAttribute('data-moderate-review');
    const decision = btn.getAttribute('data-decision');
    if (ratingId && (decision === 'approved' || decision === 'rejected')) {
      moderateCustomerReview(ratingId, decision, btn);
    }
  });

  document.getElementById('confirm-dialog-submit')?.addEventListener('click', async () => {
    const fn = state.pendingConfirmCallback;
    state.pendingConfirmCallback = null;
    closeDialog('confirm-action-dialog');
    if (typeof fn === 'function') {
      await fn();
    }
  });

  wireOnboardingChecklistConfigurator();
}

// ---------------------------------------------------------------------------
// Printable Seller Onboarding Checklist Configurator & Live A4 Preview
// ---------------------------------------------------------------------------

function populateChecklistMakeDatalist() {
  const makesList = document.getElementById('checklist-makes-datalist');
  if (!makesList) return;
  const makes = getAllMakes();
  makesList.innerHTML = makes
    .map((m) => `<option value="${escapeHtml(m.name_ar || m.name_en)}">${escapeHtml(m.name_en)}</option>`)
    .join('');
}

function populateChecklistEngineCCDatalist() {
  const ccList = document.getElementById('checklist-engine-cc-datalist');
  if (!ccList) return;
  ccList.innerHTML = ENGINE_CC_OPTIONS
    .filter((o) => o.code !== 'all')
    .map((o) => `<option value="${escapeHtml(o.ar)}">${escapeHtml(o.en)}</option>`)
    .join('');
}

function updateChecklistModelDatalist(makeInputValue) {
  const modelsList = document.getElementById('checklist-models-datalist');
  if (!modelsList) return;
  const query = String(makeInputValue || '').trim().toLowerCase();
  if (!query) {
    modelsList.innerHTML = '';
    return;
  }
  const matchedMake = getAllMakes().find(
    (m) =>
      String(m.name_en || '').toLowerCase() === query ||
      String(m.name_ar || '').toLowerCase() === query ||
      String(m.id || '').toLowerCase() === query
  );
  if (!matchedMake) {
    modelsList.innerHTML = '';
    return;
  }
  const models = getModelsForMake(matchedMake.id);
  modelsList.innerHTML = models
    .map((mod) => `<option value="${escapeHtml(mod.name_ar || mod.name_en)}">${escapeHtml(mod.name_en)}</option>`)
    .join('');
}

function renderChecklistCategoryCheckboxes() {
  const container = document.getElementById('checklist-categories-list');
  if (!container) return;
  const selectedSet = new Set(state.checklistConfig.selectedCategoryIds || []);
  const includeConsumables = Boolean(state.checklistConfig.includeConsumables);

  container.innerHTML = CATALOG_CATEGORIES.map((category) => {
    const count = category.parts.filter((part) => includeConsumables || !part.is_consumable).length;
    const checked = selectedSet.has(category.id);
    return `<label class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-neutral-50/70 hover:bg-neutral-100/70 transition-colors cursor-pointer select-none">
      <span class="flex items-center gap-2 min-w-0">
        <input type="checkbox" data-checklist-category-id="${escapeHtml(category.id)}" ${checked ? 'checked' : ''} class="rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900 h-4 w-4 shrink-0 cursor-pointer">
        <span class="min-w-0">
          <span class="block text-xs font-semibold text-neutral-900 truncate" dir="rtl">${escapeHtml(category.name_ar)}</span>
          <span class="block text-[10px] text-neutral-500 truncate">${escapeHtml(category.name_en)}</span>
        </span>
      </span>
      <span class="text-[11px] font-mono font-semibold text-neutral-500 tabular-nums shrink-0">${count}</span>
    </label>`;
  }).join('');
}

function syncChecklistThemeButtons() {
  const activeTheme = state.checklistConfig.theme || CHECKLIST_THEMES.BRANDED;
  document.querySelectorAll('[data-checklist-theme-btn]').forEach((btn) => {
    const isSelected = btn.dataset.checklistThemeBtn === activeTheme;
    btn.setAttribute('aria-pressed', String(isSelected));
    btn.classList.toggle('bg-white', isSelected);
    btn.classList.toggle('text-neutral-900', isSelected);
    btn.classList.toggle('font-semibold', isSelected);
    btn.classList.toggle('shadow-sm', isSelected);
    btn.classList.toggle('text-neutral-600', !isSelected);
    btn.classList.toggle('font-medium', !isSelected);
  });
}

function renderOnboardingChecklistPreview() {
  const root = document.getElementById('admin-checklist-print-root');
  if (!root) return;

  const doc = buildPrintableChecklistDocument(state.checklistConfig);
  root.innerHTML = doc.html;

  const pagesEl = document.getElementById('checklist-stat-pages');
  const catsEl = document.getElementById('checklist-stat-categories');
  const partsEl = document.getElementById('checklist-stat-parts');
  const metaEl = document.getElementById('checklist-preview-meta');

  if (pagesEl) pagesEl.textContent = String(doc.stats.totalPages);
  if (catsEl) catsEl.textContent = String(doc.stats.totalCategories);
  if (partsEl) partsEl.textContent = String(doc.stats.totalParts);
  if (metaEl) {
    const themeLabel = doc.config.theme === CHECKLIST_THEMES.BW ? 'Ink-Saver B&W' : 'Branded Color';
    const priceLabel = doc.config.includePriceColumn ? 'With Price Column' : 'Stock Ticking Only';
    metaEl.textContent = `A4 Portrait (210 × 297 mm) · ${doc.stats.totalPages} ${doc.stats.totalPages === 1 ? 'page' : 'pages'} · ${themeLabel} · ${priceLabel}`;
  }
}

function syncChecklistInputsFromState() {
  const cfg = state.checklistConfig;
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  setVal('checklist-seller-name', cfg.sellerName);
  setVal('checklist-seller-phone', cfg.sellerPhone);
  setVal('checklist-vehicle-make', cfg.vehicleMake);
  setVal('checklist-vehicle-model', cfg.vehicleModel);
  setVal('checklist-vehicle-year', cfg.vehicleYear);
  setVal('checklist-vehicle-engine-cc', cfg.vehicleEngineCC || '');
  setVal('checklist-default-condition', cfg.defaultCondition);

  const consEl = document.getElementById('checklist-include-consumables');
  if (consEl) consEl.checked = Boolean(cfg.includeConsumables);

  const priceEl = document.getElementById('checklist-include-price');
  if (priceEl) priceEl.checked = Boolean(cfg.includePriceColumn);

  updateChecklistModelDatalist(cfg.vehicleMake);
  renderChecklistCategoryCheckboxes();
  syncChecklistThemeButtons();
  renderOnboardingChecklistPreview();
}

function triggerOnboardingChecklistPrint() {
  if ((state.checklistConfig.selectedCategoryIds || []).length === 0) {
    showToast('Select at least one category before printing the onboarding sheet.', 'error');
    return;
  }
  renderOnboardingChecklistPreview();
  window.print();
}

function wireOnboardingChecklistConfigurator() {
  const printRoot = document.getElementById('admin-checklist-print-root');
  if (!printRoot) return;

  populateChecklistMakeDatalist();
  populateChecklistEngineCCDatalist();
  syncChecklistInputsFromState();

  const bindText = (id, key, onChangeExtra = null) => {
    document.getElementById(id)?.addEventListener('input', (event) => {
      state.checklistConfig[key] = event.target.value;
      if (typeof onChangeExtra === 'function') {
        onChangeExtra(event.target.value);
      }
      renderOnboardingChecklistPreview();
    });
  };

  bindText('checklist-seller-name', 'sellerName');
  bindText('checklist-seller-phone', 'sellerPhone');
  bindText('checklist-vehicle-make', 'vehicleMake', (val) => updateChecklistModelDatalist(val));
  bindText('checklist-vehicle-model', 'vehicleModel');
  bindText('checklist-vehicle-year', 'vehicleYear');
  bindText('checklist-vehicle-engine-cc', 'vehicleEngineCC');

  document.getElementById('checklist-default-condition')?.addEventListener('change', (event) => {
    state.checklistConfig.defaultCondition = event.target.value;
    renderOnboardingChecklistPreview();
  });

  document.getElementById('checklist-categories-list')?.addEventListener('change', (event) => {
    const checkbox = event.target.closest('input[data-checklist-category-id]');
    if (!checkbox) return;
    const catId = checkbox.dataset.checklistCategoryId;
    const nextSet = new Set(state.checklistConfig.selectedCategoryIds || []);
    if (checkbox.checked) {
      nextSet.add(catId);
    } else {
      nextSet.delete(catId);
    }
    state.checklistConfig.selectedCategoryIds = CATALOG_CATEGORIES
      .map((c) => c.id)
      .filter((id) => nextSet.has(id));
    renderOnboardingChecklistPreview();
  });

  document.getElementById('checklist-select-all-cats-btn')?.addEventListener('click', () => {
    state.checklistConfig.selectedCategoryIds = CATALOG_CATEGORIES.map((c) => c.id);
    renderChecklistCategoryCheckboxes();
    renderOnboardingChecklistPreview();
  });

  document.getElementById('checklist-clear-cats-btn')?.addEventListener('click', () => {
    state.checklistConfig.selectedCategoryIds = [];
    renderChecklistCategoryCheckboxes();
    renderOnboardingChecklistPreview();
  });

  document.getElementById('checklist-include-consumables')?.addEventListener('change', (event) => {
    state.checklistConfig.includeConsumables = Boolean(event.target.checked);
    renderChecklistCategoryCheckboxes();
    renderOnboardingChecklistPreview();
  });

  document.getElementById('checklist-include-price')?.addEventListener('change', (event) => {
    state.checklistConfig.includePriceColumn = Boolean(event.target.checked);
    renderOnboardingChecklistPreview();
  });

  document.querySelectorAll('[data-checklist-theme-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.checklistConfig.theme = btn.dataset.checklistThemeBtn === CHECKLIST_THEMES.BW
        ? CHECKLIST_THEMES.BW
        : CHECKLIST_THEMES.BRANDED;
      syncChecklistThemeButtons();
      renderOnboardingChecklistPreview();
    });
  });

  document.getElementById('checklist-reset-btn')?.addEventListener('click', () => {
    state.checklistConfig = getDefaultChecklistConfig();
    syncChecklistInputsFromState();
    showToast('Onboarding sheet settings reset to defaults.', 'info');
  });

  async function downloadOnboardingWordDocx() {
    try {
      const response = await fetch('/downloads/parts-onboarding-categories.docx', { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'parts-onboarding-categories.docx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Word document downloaded (parts-onboarding-categories.docx).', 'success');
    } catch (error) {
      showToast(`Failed to download Word document: ${error.message || 'Unknown error'}`, 'error');
    }
  }

  document.getElementById('checklist-print-btn')?.addEventListener('click', triggerOnboardingChecklistPrint);
  document.getElementById('checklist-toolbar-print-btn')?.addEventListener('click', triggerOnboardingChecklistPrint);
  document.getElementById('checklist-download-docx-btn')?.addEventListener('click', downloadOnboardingWordDocx);
  document.getElementById('checklist-toolbar-docx-btn')?.addEventListener('click', downloadOnboardingWordDocx);
}

// ---------------------------------------------------------------------------
// Bootstrap (handles direct OAuth callback back to /admin + session state)
// ---------------------------------------------------------------------------

  document.querySelectorAll('.shipping-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.shippingStatusFilter = btn.dataset.shippingFilter || 'all';
      document.querySelectorAll('.shipping-filter-btn').forEach(other => {
        const active = other.dataset.shippingFilter === state.shippingStatusFilter;
        other.classList.toggle('bg-neutral-900', active);
        other.classList.toggle('text-white', active);
        other.classList.toggle('font-semibold', active);
        other.classList.toggle('text-neutral-600', !active);
        other.classList.toggle('hover:bg-neutral-100', !active);
      });
      renderShippingMonitorTable();
    });
  });

  document.getElementById('shipping-governorate-filter')?.addEventListener('change', event => {
    state.shippingGovernorateFilter = event.target.value || 'all';
    renderShippingMonitorTable();
  });

  document.getElementById('shipping-search-input')?.addEventListener('input', event => {
    state.shippingSearch = event.target.value || '';
    renderShippingMonitorTable();
  });

  document.getElementById('shipping-refresh-btn')?.addEventListener('click', async () => {
    await loadShippingMonitorOrders();
    renderShippingMonitorTable();
  });

  document.getElementById('admin-shipping-tbody')?.addEventListener('click', event => {
    const saveBtn = event.target.closest('[data-save-shipping-order]');
    if (!saveBtn) return;
    const orderId = saveBtn.getAttribute('data-save-shipping-order');
    const rowEl = saveBtn.closest('[data-shipping-order-row]');
    handleSaveShippingOrder(orderId, rowEl, saveBtn);
  });

wireEventListeners();

async function bootstrapAdminConsole() {
  const searchParams = new URLSearchParams(window.location.search);
  const tokenHash = searchParams.get('token_hash');
  const tokenType = searchParams.get('type') || 'magiclink';
  const hasOAuthParams =
    Boolean(tokenHash) ||
    window.location.search.includes('code=') ||
    window.location.hash.includes('access_token=') ||
    window.location.search.includes('error=') ||
    window.location.hash.includes('error=');

  if (hasOAuthParams) {
    showAuthLoading('Completing administrator sign-in...');
    try {
      let signedInUser = null;
      let explicitToken = '';
      if (tokenHash) {
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: tokenType
        });
        if (error) throw error;
        if (data?.user) {
          signedInUser = { ...data.user, uid: data.user.id };
          explicitToken = data?.session?.access_token || '';
        }
      } else {
        signedInUser = await completeOAuthCallback({
          hash: window.location.hash,
          search: window.location.search
        });
      }
      window.history.replaceState({}, '', '/admin');
      await verifyAdminAccessAndBoot(signedInUser, explicitToken);
    } catch (err) {
      window.history.replaceState({}, '', '/admin');
      showAdminLoginScreen(formatAdminAuthError(err, { embeddedPreview: IS_EMBEDDED_PREVIEW }));
    }
  }

  let initialHandled = hasOAuthParams;
  onAuthStateChanged(auth, user => {
    if (!initialHandled) {
      initialHandled = true;
      setTimeout(() => verifyAdminAccessAndBoot(user), 0);
      return;
    }
    if (isManualSignInActive) {
      return;
    }
    if (!user || user.isAnonymous) {
      resetAdminMemoryState();
      showAdminLoginScreen();
      return;
    }
    if (!state.user && !isVerifyingAdmin) {
      setTimeout(() => verifyAdminAccessAndBoot(user), 0);
    }
  });
}

bootstrapAdminConsole();
