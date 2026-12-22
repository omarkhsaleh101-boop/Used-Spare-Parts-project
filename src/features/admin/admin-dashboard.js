import { apiUrl } from '/src/shared/lib/api-client.js';
import {
  auth,
  clearAuthLocalStorage,
  completeOAuthCallback,
  getSessionAccessToken,
  onAuthStateChanged,
  signInWithGoogle,
  signOut,
  supabase
} from '/src/features/auth/auth-api.js';
import { invalidateApprovedListingsCache } from '/src/features/listings/listings-api.js';
import { syncSellerProfileVehiclesFromListings } from '/src/features/seller/seller-api.js';
import { escapeHtml } from '/src/shared/lib/html-utils.js';
import { DEFAULT_RATE_LIMITS, createClientRateLimiter } from '/src/shared/lib/limits-and-guards.js';
import { getAllMakes, getModelsForMake } from '/src/features/listings/vehicle-catalog.js';
import { getPartPlaceholderUrl, resolveProductThumbnail } from '/src/shared/ui/part-placeholders.js';
import {
  ADMIN_CATEGORY_OPTIONS,
  DEFAULT_TRENDING_CHIPS,
  buildOrdersCsv,
  buildPageWindow,
  computeAdminOverviewKpis,
  formatAdminAuthError,
  formatAdminTimestamp,
  formatEgpAmount,
  isEmbeddedPreviewHost,
  paginateItems,
  validateAdminListingDraft,
  validateAdminLoginInput,
  validateAdminOtpRequest,
  validateAdminOtpVerify
} from '/src/features/admin/admin-helpers.js';
import { CATALOG_CATEGORIES } from '/src/shared/lib/product-categories.js';
import {
  CHECKLIST_THEMES,
  buildPrintableChecklistDocument,
  getDefaultChecklistConfig
} from '/src/features/seller/seller-onboarding-checklist.js';
import {
  ENGINE_CC_OPTIONS,
  ENGINE_CC_SHOW_ALL_SENTINEL,
  formatEngineCCLabel,
  normalizeEngineCC,
  populateEngineCCSelect
} from '/src/data/engineDisplacements.js';
import { createReviewsModule } from './reviews.js';
import { createShippingModule } from './shipping.js';
import { createSupplyModerationModule } from './supply-moderation-tab.js';
import { createModerationQueueModule } from './moderation-queue-tab.js';
import { createCustomRequestsModule } from './custom-requests.js';
import { createSettingsModule } from './settings.js';
import { createListingsUploadModule } from './listings-upload.js';
import { createUsersAndTeamModule } from './users-and-team.js';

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


async function loadOrders() {
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw new Error('Could not load orders.');
  state.orders = Array.isArray(data) ? data : [];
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
          <p class="text-[11px] text-neutral-500 mt-0.5">Qty: ${escapeHtml(String(qty))}</p>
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


// ---------------------------------------------------------------------------
// Extracted feature modules (explicit deps, zero circular imports)
// ---------------------------------------------------------------------------

const reviewsModule = createReviewsModule({
  state,
  adminApiFetch,
  showToast,
  loadAuditLogs,
  renderAuditLogTable
});

const shippingModule = createShippingModule({
  state,
  adminApiFetch,
  showToast
});

const settingsModule = createSettingsModule({
  state,
  adminApiFetch,
  showToast,
  logAuditAction
});

const customRequestsModule = createCustomRequestsModule({
  state,
  adminApiFetch,
  showToast,
  logAuditAction,
  loadAuditLogs,
  renderOverview,
  renderAuditLogTable
});

const usersAndTeamModule = createUsersAndTeamModule({
  state,
  adminApiFetch,
  showToast,
  showSystemNotice,
  logAuditAction,
  loadAuditLogs,
  renderAuditLogTable,
  renderPaginationBar,
  renderListingsTable,
  renderCustomRequestsTable: (...args) => customRequestsModule.renderCustomRequestsTable(...args),
  refreshSupplyModeration: (...args) => supplyModerationModule.refreshSupplyModeration(...args),
  setActiveTab,
  setListingFilter,
  openConfirmDialog,
  syncUploadSellerWarning: (...args) => listingsUploadModule.syncUploadSellerWarning(...args),
  openAdminUploadModal: (...args) => listingsUploadModule.openAdminUploadModal(...args)
});

const listingsUploadModule = createListingsUploadModule({
  state,
  adminApiFetch,
  showToast,
  logAuditAction,
  loadAuditLogs,
  renderOverview,
  renderAuditLogTable,
  renderListingsTable,
  populateSellerSelectors: (...args) => usersAndTeamModule.populateSellerSelectors(...args),
  renderSellersDirectory: (...args) => usersAndTeamModule.renderSellersDirectory(...args),
  refreshSupplyModeration: (...args) => supplyModerationModule.refreshSupplyModeration(...args),
  openDialog,
  closeDialog,
  populateAdminEngineCCDropdown
});

const supplyModerationModule = createSupplyModerationModule({
  state,
  showToast,
  renderPaginationBar,
  renderListingsTable,
  setActiveTab,
  openDialog,
  closeDialog,
  openAdminUploadModal: (...args) => listingsUploadModule.openAdminUploadModal(...args)
});

const moderationQueueModule = createModerationQueueModule({
  state,
  adminApiFetch,
  showToast,
  loadListings,
  loadUsersDirectory: (...args) => usersAndTeamModule.loadUsersDirectory(...args),
  loadAuditLogs,
  renderAll,
  openDialog,
  closeDialog
});

const { loadAdminReviews, renderReviewsModerationTable } = reviewsModule;
const {
  loadDemoShippingRates,
  loadShippingMonitorOrders,
  populateShippingGovernorateSelect,
  renderShippingMonitorTable,
  handleSaveShippingOrder
} = shippingModule;
const {
  loadPlatformSettings,
  renderSettingsForm
} = settingsModule;
const {
  loadCustomRequests,
  renderCustomRequestsTable,
  setRequestFilter
} = customRequestsModule;
const {
  loadUsersDirectory,
  populateSellerSelectors,
  renderSellersDirectory,
  renderBuyersDirectory,
  renderUsersDirectory,
  renderAdminTeamTable
} = usersAndTeamModule;
const {
  getSupplyIndex,
  populateSupplyMakeSelect,
  renderSupplyModerationTable,
  refreshSupplyModeration
} = supplyModerationModule;
const {
  loadModerationQueue,
  renderModerationQueue
} = moderationQueueModule;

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


  // Edit listing modal engine CC dropdown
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

  // Dialog buttons & forms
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


  document.getElementById('confirm-dialog-submit')?.addEventListener('click', async () => {
    const fn = state.pendingConfirmCallback;
    state.pendingConfirmCallback = null;
    closeDialog('confirm-action-dialog');
    if (typeof fn === 'function') {
      await fn();
    }
  });

  wireOnboardingChecklistConfigurator();

  // Wire extracted feature module event listeners
  moderationQueueModule.wireEvents();
  customRequestsModule.wireEvents();
  supplyModerationModule.wireEvents();
  usersAndTeamModule.wireEvents();
  listingsUploadModule.wireEvents();
  settingsModule.wireEvents();
  shippingModule.wireEvents();
  reviewsModule.wireEvents();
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

