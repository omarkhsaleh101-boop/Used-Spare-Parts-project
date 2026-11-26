import {
  auth,
  clearAuthLocalStorage,
  getSessionAccessToken,
  onAuthStateChanged,
  signOut,
  supabase
} from '/supabase-client.js';
import { escapeHtml, sanitizeImageUrl } from '/html-utils.js';
import {
  DEFAULT_TRENDING_CHIPS,
  buildAdminWhatsAppLink,
  buildOrdersCsv,
  computeAdminOverviewKpis,
  formatAdminTimestamp,
  formatEgpAmount,
  sanitizeTrendingChips
} from '/admin-helpers.js';

const TAB_META = Object.freeze({
  overview: {
    title: 'Overview',
    subtitle: 'Live marketplace operations, moderation queues, and audit activity'
  },
  listings: {
    title: 'Listings Moderation',
    subtitle: 'Review, approve, reject with seller feedback, edit, or delete marketplace listings'
  },
  requests: {
    title: 'Custom Requests',
    subtitle: 'Track buyer sourcing requests, follow up via WhatsApp, and record internal notes'
  },
  orders: {
    title: 'All Orders',
    subtitle: 'Monitor marketplace orders, force-cancel active orders safely, and export CSV reports'
  },
  users: {
    title: 'Sellers & Buyers',
    subtitle: 'Verify storefronts, manage account suspensions, and administer team access'
  },
  settings: {
    title: 'Site Settings',
    subtitle: 'Control storefront announcements, auto-approval rules, maintenance banner, and trending chips'
  }
});

const state = {
  user: null,
  adminRole: null,
  adminEmail: '',
  activeTab: 'overview',
  listings: [],
  listingFilter: 'all',
  listingSearch: '',
  selectedListingIds: new Set(),
  customRequests: [],
  requestFilter: 'all',
  requestSearch: '',
  orders: [],
  orderFilter: 'all',
  orderSearch: '',
  sellers: [],
  sellerSearch: '',
  buyers: [],
  buyerSearch: '',
  admins: [],
  auditLogs: [],
  auditFilter: 'all',
  settings: {
    bannerEnabled: false,
    bannerTextEn: '',
    bannerTextAr: '',
    autoApproveListings: false,
    maintenanceMode: false,
    trendingChips: [...DEFAULT_TRENDING_CHIPS],
    updatedAt: null
  },
  pendingRejectIds: [],
  pendingConfirmCallback: null,
  usersApiAvailable: true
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

async function adminApiFetch(path, { method = 'GET', body = undefined } = {}) {
  const token = await getSessionAccessToken();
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
    init.body = JSON.stringify(body);
  }
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status}).`);
    err.status = res.status;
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
// Access Guard
// ---------------------------------------------------------------------------

function revealAdminWorkspace() {
  const gate = document.getElementById('admin-auth-gate');
  if (gate) {
    gate.setAttribute('aria-busy', 'false');
    gate.classList.add('hidden');
  }
}

async function verifyAdminAccessAndBoot(user) {
  const gateMsg = document.getElementById('admin-auth-gate-message');
  if (!user || user.isAnonymous) {
    window.location.replace('/login?returnTo=%2Fadmin');
    return;
  }

  try {
    if (gateMsg) gateMsg.textContent = 'Checking administrator permissions...';
    const me = await adminApiFetch('/api/admin/me');
    if (!me?.isAdmin) {
      window.location.replace('/');
      return;
    }

    state.user = user;
    state.adminRole = me.role || 'admin';
    state.adminEmail = me.email || user.email || '';

    const emailEl = document.getElementById('admin-identity-email');
    const roleEl = document.getElementById('admin-identity-role');
    if (emailEl) emailEl.textContent = state.adminEmail || 'Administrator';
    if (roleEl) roleEl.textContent = state.adminRole === 'super_admin' ? 'Super Admin' : 'Admin';

    const teamCard = document.getElementById('admin-team-card');
    if (teamCard) {
      teamCard.classList.toggle('hidden', state.adminRole !== 'super_admin');
    }

    revealAdminWorkspace();
    await loadAllAdminData();
  } catch (err) {
    if (err?.status === 401) {
      window.location.replace('/login?returnTo=%2Fadmin');
      return;
    }
    window.location.replace('/');
  }
}

// ---------------------------------------------------------------------------
// Data Loaders
// ---------------------------------------------------------------------------

async function loadListings() {
  const { data, error } = await supabase
    .from('listings')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw new Error('Could not load listings.');
  state.listings = Array.isArray(data) ? data : [];
}

async function loadCustomRequests() {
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

    const listingCountBySeller = new Map();
    for (const l of state.listings) {
      listingCountBySeller.set(l.seller_id, (listingCountBySeller.get(l.seller_id) || 0) + 1);
    }
    const orderCountByBuyer = new Map();
    for (const o of state.orders) {
      orderCountByBuyer.set(o.buyer_id, (orderCountByBuyer.get(o.buyer_id) || 0) + 1);
    }

    state.sellers = (sellersRes.data || []).map(row => ({
      id: row.id,
      sellerName: row.seller_name || '',
      storeName: row.store_name || '',
      phone: row.phone || '',
      governorate: row.governorate || '',
      area: row.area || '',
      address: row.address || '',
      isVerified: Boolean(row.is_verified),
      isSuspended: Boolean(row.is_suspended),
      listingCount: listingCountBySeller.get(row.id) || 0,
      createdAt: row.created_at || null
    }));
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

async function loadAuditLogs() {
  try {
    const { data, error } = await supabase
      .from('admin_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    if (!error && Array.isArray(data)) {
      state.auditLogs = data;
    } else {
      state.auditLogs = [];
    }
  } catch {
    state.auditLogs = [];
  }
}

async function loadPlatformSettings() {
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
        trendingChips: sanitizeTrendingChips(data.trending_chips),
        updatedAt: data.updated_at || null
      };
    }
  } catch {
    // Keep defaults if migration 006 hasn't been applied yet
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
      loadAuditLogs(),
      loadPlatformSettings()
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
  setText('kpi-pending-requests', kpis.pendingRequests.toLocaleString('en-US'));
  setText('kpi-total-orders', kpis.totalOrders.toLocaleString('en-US'));
  setText('kpi-delivered-gmv', formatEgpAmount(kpis.deliveredGmv));
  setText('kpi-total-sellers', kpis.totalSellers.toLocaleString('en-US'));
  setText('kpi-total-buyers', kpis.totalBuyers.toLocaleString('en-US'));

  setText('nav-badge-pending-listings', kpis.pendingListings);
  setText('nav-badge-pending-requests', kpis.pendingRequests);
  setText('nav-badge-total-orders', kpis.totalOrders);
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

function getFilteredListings() {
  const q = state.listingSearch.trim().toLowerCase();
  return state.listings.filter(item => {
    const status = String(item.status || 'pending').toLowerCase();
    if (state.listingFilter !== 'all' && status !== state.listingFilter) return false;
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

function syncListingBulkControls(visibleItems) {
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
    const visibleSelected = visibleItems.filter(i => state.selectedListingIds.has(i.id)).length;
    selectAll.checked = visibleItems.length > 0 && visibleSelected === visibleItems.length;
    selectAll.indeterminate = visibleSelected > 0 && visibleSelected < visibleItems.length;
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
  if (normalized === 'closed') {
    return `<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-600"><span class="h-2 w-2 rounded-full bg-neutral-400" aria-hidden="true"></span>Closed</span>`;
  }
  return `<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800"><span class="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true"></span>Pending</span>`;
}

function renderListingsTable() {
  const counts = { all: state.listings.length, pending: 0, approved: 0, rejected: 0 };
  for (const item of state.listings) {
    const st = String(item.status || 'pending').toLowerCase();
    if (st === 'approved') counts.approved += 1;
    else if (st === 'rejected') counts.rejected += 1;
    else counts.pending += 1;
  }
  for (const key of Object.keys(counts)) {
    const el = document.querySelector(`[data-count-listings="${key}"]`);
    if (el) el.textContent = String(counts[key]);
  }

  const tbody = document.getElementById('admin-listings-tbody');
  if (!tbody) return;
  const visible = getFilteredListings();
  syncListingBulkControls(visible);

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

  const fallbackImg = '/seller-app-icon.svg';
  tbody.innerHTML = visible.map(item => {
    const status = String(item.status || 'pending').toLowerCase();
    const checked = state.selectedListingIds.has(item.id);
    const firstPhoto = Array.isArray(item.photo_urls) && item.photo_urls.length > 0 ? item.photo_urls[0] : '';
    const photoUrl = sanitizeImageUrl(firstPhoto, fallbackImg);
    const vehicle = [item.make, item.model, item.year].filter(Boolean).join(' · ') || 'Unspecified vehicle';

    return `
      <tr class="hover:bg-neutral-50 ${checked ? 'bg-neutral-100/70' : ''}" data-listing-row="${escapeHtml(item.id)}">
        <td class="px-4 py-3 text-center align-top">
          <input type="checkbox" class="admin-listing-checkbox mt-1 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900 cursor-pointer" data-id="${escapeHtml(item.id)}" ${checked ? 'checked' : ''} aria-label="Select ${escapeHtml(item.part_name || 'listing')}">
        </td>
        <td class="px-4 py-3 align-top">
          <div class="flex items-start gap-3">
            <img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(item.part_name || 'Part photo')}" class="w-12 h-12 rounded-lg object-cover border border-neutral-200 bg-neutral-100 shrink-0" loading="lazy">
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
  const q = state.requestSearch.trim().toLowerCase();
  const visible = state.customRequests.filter(req => {
    const st = String(req.status || 'pending').toLowerCase();
    if (state.requestFilter !== 'all' && st !== state.requestFilter) return false;
    if (!q) return true;
    return [req.car_details, req.vin, req.part_description, req.requester_name, req.whatsapp_phone, req.admin_notes]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  if (visible.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="px-5 py-10 text-center text-xs text-neutral-500">
          No custom part requests match the current filter.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = visible.map(req => {
    const status = String(req.status || 'pending').toLowerCase();
    const waHref = buildAdminWhatsAppLink(req);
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
        <td class="px-4 py-3.5 align-top">
          <select data-request-status="${escapeHtml(req.id)}" aria-label="Status for request ${escapeHtml(req.car_details || req.id)}" class="min-h-[36px] text-xs font-semibold rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-neutral-800 focus:border-neutral-900 focus:ring-0 cursor-pointer">
            <option value="pending" ${status === 'pending' ? 'selected' : ''}>Pending</option>
            <option value="contacted" ${status === 'contacted' ? 'selected' : ''}>Contacted</option>
            <option value="fulfilled" ${status === 'fulfilled' ? 'selected' : ''}>Fulfilled</option>
            <option value="closed" ${status === 'closed' ? 'selected' : ''}>Closed</option>
          </select>
        </td>
        <td class="px-4 py-3.5 align-top min-w-[260px]">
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

function renderUsersDirectory() {
  const sellerCountEl = document.getElementById('sellers-directory-count');
  const buyerCountEl = document.getElementById('buyers-directory-count');
  if (sellerCountEl) sellerCountEl.textContent = String(state.sellers.length);
  if (buyerCountEl) buyerCountEl.textContent = String(state.buyers.length);

  const sellersTbody = document.getElementById('admin-sellers-tbody');
  if (sellersTbody) {
    const sq = state.sellerSearch.trim().toLowerCase();
    const visibleSellers = state.sellers.filter(s => {
      if (!sq) return true;
      return [s.storeName, s.sellerName, s.phone, s.governorate, s.area, s.email]
        .join(' ')
        .toLowerCase()
        .includes(sq);
    });

    if (visibleSellers.length === 0) {
      sellersTbody.innerHTML = `<tr><td colspan="6" class="px-5 py-8 text-center text-xs text-neutral-500">No sellers found.</td></tr>`;
    } else {
      sellersTbody.innerHTML = visibleSellers.map(s => {
        const location = [s.governorate, s.area].filter(Boolean).join(', ') || s.address || '—';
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
            <td class="px-4 py-3.5 align-top whitespace-nowrap">
              <p class="text-xs font-bold text-neutral-900 tabular-nums">${escapeHtml(String(s.listingCount ?? 0))} total</p>
              ${s.pendingListings !== undefined ? `<p class="text-[11px] text-neutral-500 tabular-nums">${escapeHtml(String(s.approvedListings || 0))} approved · ${escapeHtml(String(s.pendingListings || 0))} pending</p>` : ''}
            </td>
            <td class="px-4 py-3.5 align-top whitespace-nowrap">
              <button type="button" data-toggle-verify-seller="${escapeHtml(s.id)}" data-current-verified="${s.isVerified ? 'true' : 'false'}" class="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-md border text-xs font-semibold cursor-pointer ${s.isVerified ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-100'}">
                <span class="material-symbols-outlined text-[15px]" aria-hidden="true">${s.isVerified ? 'verified' : 'verified_user'}</span>
                <span>${s.isVerified ? 'Verified' : 'Verify Seller'}</span>
              </button>
            </td>
            <td class="px-4 py-3.5 align-top whitespace-nowrap">
              ${s.isSuspended
                ? '<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-red-800"><span class="h-2 w-2 rounded-full bg-red-600" aria-hidden="true"></span>Suspended</span>'
                : '<span class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800"><span class="h-2 w-2 rounded-full bg-emerald-600" aria-hidden="true"></span>Active</span>'}
            </td>
            <td class="px-4 py-3.5 align-top text-right whitespace-nowrap">
              <button type="button" data-suspend-user="${escapeHtml(s.id)}" data-account-type="seller" data-next-suspended="${s.isSuspended ? 'false' : 'true'}" data-user-label="${escapeHtml(s.storeName || s.sellerName || s.id)}" class="min-h-[34px] px-3 py-1 rounded-md border text-xs font-semibold cursor-pointer ${s.isSuspended ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'}">
                ${s.isSuspended ? 'Activate' : 'Suspend'}
              </button>
            </td>
          </tr>
        `;
      }).join('');
    }
  }

  const buyersTbody = document.getElementById('admin-buyers-tbody');
  if (buyersTbody) {
    const bq = state.buyerSearch.trim().toLowerCase();
    const visibleBuyers = state.buyers.filter(b => {
      if (!bq) return true;
      return [b.buyerName, b.phone, b.email].join(' ').toLowerCase().includes(bq);
    });

    if (visibleBuyers.length === 0) {
      buyersTbody.innerHTML = `<tr><td colspan="5" class="px-5 py-8 text-center text-xs text-neutral-500">No buyers found.</td></tr>`;
    } else {
      buyersTbody.innerHTML = visibleBuyers.map(b => `
        <tr class="hover:bg-neutral-50">
          <td class="px-4 py-3.5 align-top">
            <p class="text-sm font-semibold text-neutral-900">${escapeHtml(b.buyerName || 'Unnamed buyer')}</p>
            <p class="text-xs text-neutral-500">${escapeHtml(b.email || '—')}</p>
          </td>
          <td class="px-4 py-3.5 align-top font-mono text-xs text-neutral-800 whitespace-nowrap">${escapeHtml(b.phone || '—')}</td>
          <td class="px-4 py-3.5 align-top text-xs font-bold text-neutral-900 tabular-nums whitespace-nowrap">${escapeHtml(String(b.orderCount ?? 0))}</td>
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
  }

  renderAdminTeamTable();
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
  const updatedEl = document.getElementById('settings-last-updated');

  if (bannerEnabledEl) bannerEnabledEl.checked = Boolean(state.settings.bannerEnabled);
  if (bannerEnEl) bannerEnEl.value = state.settings.bannerTextEn || '';
  if (bannerArEl) bannerArEl.value = state.settings.bannerTextAr || '';
  if (autoApproveEl) autoApproveEl.checked = Boolean(state.settings.autoApproveListings);
  if (maintenanceEl) maintenanceEl.checked = Boolean(state.settings.maintenanceMode);
  if (updatedEl) {
    updatedEl.textContent = `Last updated: ${formatAdminTimestamp(state.settings.updatedAt)}`;
  }
  renderTrendingChipsEditor();
}

function renderAll() {
  renderOverview();
  renderAuditLogTable();
  renderListingsTable();
  renderCustomRequestsTable();
  renderOrdersTable();
  renderUsersDirectory();
  renderSettingsForm();
}

// ---------------------------------------------------------------------------
// Tab Switching & Modals
// ---------------------------------------------------------------------------

function setActiveTab(tabId) {
  if (!TAB_META[tabId]) return;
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

  for (const l of state.listings) {
    if (ids.includes(l.id)) {
      l.status = 'approved';
      l.rejection_reason = null;
      state.selectedListingIds.delete(l.id);
    }
  }
  renderOverview();
  renderListingsTable();
  showToast(ids.length === 1 ? 'Listing approved.' : `${ids.length} listings approved.`, 'success');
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
  closeDialog('reject-listing-dialog');
  renderOverview();
  renderListingsTable();
  showToast(ids.length === 1 ? 'Listing rejected.' : `${ids.length} listings rejected.`, 'success');
  await logAuditAction(
    ids.length === 1 ? 'listing.reject' : 'listing.bulk_reject',
    'listing',
    ids.length === 1 ? ids[0] : `${ids.length}_listings`,
    { count: ids.length, reason: cleanReason }
  );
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
    price: Math.max(0, Number(document.getElementById('edit-price').value || 0)),
    quantity: Math.max(0, Math.floor(Number(document.getElementById('edit-quantity').value || 0))),
    status,
    is_available: document.getElementById('edit-is-available').checked,
    rejection_reason: status === 'rejected' ? (rejectionReason || null) : null,
    updated_at: new Date().toISOString()
  };

  const { error } = await supabase.from('listings').update(patch).eq('id', id);
  if (error) {
    showToast('Failed to update listing details.', 'error');
    return;
  }

  const idx = state.listings.findIndex(l => l.id === id);
  if (idx !== -1) {
    state.listings[idx] = { ...state.listings[idx], ...patch };
  }
  closeDialog('edit-listing-dialog');
  renderOverview();
  renderListingsTable();
  showToast('Listing updated.', 'success');
  await logAuditAction('listing.edit', 'listing', id, {
    partName: patch.part_name,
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
    renderOverview();
    renderListingsTable();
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
  if (!statusEl || !notesEl) return;

  const status = statusEl.value;
  const adminNotes = notesEl.value.trim();

  const { error } = await supabase
    .from('custom_requests')
    .update({ status, admin_notes: adminNotes || null })
    .eq('id', requestId);

  if (error) {
    showToast('Failed to update custom request.', 'error');
    return;
  }

  const target = state.customRequests.find(r => r.id === requestId);
  if (target) {
    target.status = status;
    target.admin_notes = adminNotes || null;
  }
  renderOverview();
  renderCustomRequestsTable();
  showToast('Custom request saved.', 'success');
  await logAuditAction('request.update', 'custom_request', requestId, { status, hasNotes: Boolean(adminNotes) });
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
  const { error } = await supabase
    .from('seller_profiles')
    .update({ is_verified: nextVerified, updated_at: new Date().toISOString() })
    .eq('id', sellerId);

  if (error) {
    showToast('Failed to update seller verification status.', 'error');
    return;
  }
  const seller = state.sellers.find(s => s.id === sellerId);
  if (seller) seller.isVerified = nextVerified;
  renderUsersDirectory();
  showToast(nextVerified ? 'Seller marked as verified.' : 'Seller verification removed.', 'success');
  await logAuditAction(
    nextVerified ? 'seller.verify' : 'seller.unverify',
    'seller',
    sellerId,
    { storeName: seller?.storeName || '', isVerified: nextVerified }
  );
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
    renderUsersDirectory();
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

  const payload = {
    id: 1,
    banner_enabled: Boolean(document.getElementById('setting-banner-enabled')?.checked),
    banner_text_en: String(document.getElementById('setting-banner-en')?.value || '').trim(),
    banner_text_ar: String(document.getElementById('setting-banner-ar')?.value || '').trim(),
    auto_approve_listings: Boolean(document.getElementById('setting-auto-approve')?.checked),
    maintenance_mode: Boolean(document.getElementById('setting-maintenance-mode')?.checked),
    trending_chips: sanitizeTrendingChips(state.settings.trendingChips),
    updated_at: new Date().toISOString(),
    updated_by: state.user?.uid || null
  };

  try {
    const { error } = await supabase
      .from('platform_settings')
      .upsert(payload, { onConflict: 'id' });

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
      trendingChips: payload.trending_chips,
      updatedAt: payload.updated_at
    };
    renderSettingsForm();
    showToast('Site settings saved and published.', 'success');
    await logAuditAction('settings.update', 'platform_settings', '1', {
      bannerEnabled: payload.banner_enabled,
      autoApproveListings: payload.auto_approve_listings,
      maintenanceMode: payload.maintenance_mode,
      trendingChipCount: payload.trending_chips.length
    });
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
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

  // Global refresh & sign-out
  document.getElementById('admin-refresh-btn')?.addEventListener('click', () => loadAllAdminData());
  const handleSignOut = async () => {
    try {
      await signOut(auth);
      clearAuthLocalStorage();
      window.location.assign('/login');
    } catch {
      showToast('Could not sign out. Please try again.', 'error');
    }
  };
  document.getElementById('admin-sign-out-btn')?.addEventListener('click', handleSignOut);
  document.getElementById('admin-mobile-sign-out-btn')?.addEventListener('click', handleSignOut);

  // Audit filter
  document.getElementById('audit-action-filter')?.addEventListener('change', e => {
    state.auditFilter = e.target.value;
    renderAuditLogTable();
  });

  // Listings filters, search, checkboxes, bulk & row actions
  function setListingFilter(filter) {
    state.listingFilter = filter;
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
    renderListingsTable();
  });

  document.getElementById('select-all-admin-listings')?.addEventListener('change', e => {
    const visible = getFilteredListings();
    if (e.target.checked) {
      visible.forEach(item => state.selectedListingIds.add(item.id));
    } else {
      visible.forEach(item => state.selectedListingIds.delete(item.id));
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
    syncListingBulkControls(getFilteredListings());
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

  // Users search, verify toggle, suspend/activate, Admin Team
  document.getElementById('sellers-search-input')?.addEventListener('input', e => {
    state.sellerSearch = e.target.value;
    renderUsersDirectory();
  });

  document.getElementById('buyers-search-input')?.addEventListener('input', e => {
    state.buyerSearch = e.target.value;
    renderUsersDirectory();
  });

  const handleUserTableClick = e => {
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
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

wireEventListeners();

let booted = false;
onAuthStateChanged(auth, user => {
  if (booted) {
    if (!user || user.isAnonymous) {
      window.location.replace('/login?returnTo=%2Fadmin');
    }
    return;
  }
  booted = true;
  verifyAdminAccessAndBoot(user);
});
