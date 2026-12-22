import { invalidateApprovedListingsCache } from '/src/features/listings/listings-api.js';
import { supabase } from '/src/features/auth/auth-api.js';
import { escapeHtml } from '/src/shared/lib/html-utils.js';
import {
  buildSellerSpecialtiesSearchText,
  deriveSellerVehiclesFromListings,
  formatSellerSpecialtiesSummary,
  getSellerSpecialtyEntries
} from '/src/features/seller/seller-specialties.js';
import { formatAdminTimestamp, paginateItems } from '/src/features/admin/admin-helpers.js';

export function createUsersAndTeamModule({
  state,
  adminApiFetch,
  showToast,
  showSystemNotice,
  logAuditAction,
  loadAuditLogs,
  renderAuditLogTable,
  renderPaginationBar,
  renderListingsTable,
  renderCustomRequestsTable,
  refreshSupplyModeration,
  setActiveTab,
  setListingFilter,
  openConfirmDialog,
  syncUploadSellerWarning,
  openAdminUploadModal
}) {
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


  function wireEvents() {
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

  }

  return {
    loadUsersDirectory,
    populateSellerSelectors,
    renderSellersDirectory,
    renderBuyersDirectory,
    renderUsersDirectory,
    renderAdminTeamTable,
    toggleSellerVerification,
    toggleUserSuspension,
    handleAdminTeamMutation,
    wireEvents
  };
}
