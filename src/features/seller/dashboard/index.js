import { supabase, auth, onAuthStateChanged, ensureSellerAuth, checkIsAdmin } from '/src/features/auth/auth-api.js';
import { fetchSellerListings } from '/src/features/listings/listings-api.js';
import { getSellerProfile } from '/src/features/seller/seller-api.js';
import { createSellerManualOrder } from '/src/features/orders/orders-api.js';
import { apiUrl } from '/src/shared/lib/api-client.js';
import { escapeHtml, lockPageScroll, sanitizeImageUrl, unlockPageScroll } from '/src/shared/lib/html-utils.js';
import { guardSellerPage } from '/seller-auth-guard.js';
import { hasUploadedProductPhoto } from '/src/shared/ui/part-placeholders.js';
import { openHandwrittenSheetScannerModal } from '/src/features/seller/handwritten-sheet-ui.js';
import { createFirstStepsController } from '/src/features/seller/dashboard/first-steps.js';
import { createManualOrderModalController, buildScannedSalesOrderPayload } from '/src/features/seller/dashboard/manual-order-modal.js';
import { createOrdersTabController } from '/src/features/seller/dashboard/orders-tab.js';
import { createInventoryTableController } from '/src/features/seller/dashboard/inventory-table.js';
import { createVisualProofDialogController } from '/src/features/seller/dashboard/visual-proof-dialog.js';

  const PENDING_HANDWRITTEN_INVENTORY_KEY = 'souq_pending_handwritten_inventory_v1';
  const ORDERS_PAGE_SIZE = 10;
  const INVENTORY_PAGE_SIZE = 25;

  const state = {
    allListings: [],
    selectedListingIds: new Set(),
    isBulkActionRunning: false,
    sellerOrders: [],
    sellerOrdersLoaded: false,
    buyerRatingsByOrderId: {},
    buyerSummariesById: {},
    activeBuyerRatingOrder: null,
    selectedBuyerRatingScore: 0,
    assignedSpecialRequests: [],
    specialRequestsLoaded: false,
    ordersPage: 1,
    ordersPageSize: ORDERS_PAGE_SIZE,
    inventoryPage: 1,
    inventoryPageSize: INVENTORY_PAGE_SIZE,
    unsubscribeSellerOrders: null,
    unsubscribeSpecialRequests: null,
    currentStatusFilter: 'all',
    sellerTrackInventory: false,
    currentSellerProfile: null,
    sellerViewStats: null,
    currentSellerId: '',
    isCurrentUserAdmin: false,
    sellerExtraGuestOrders: [],
    visualMetaByOrderId: {}
  };

  let firstSteps = null;
  let manualOrderModal = null;
  let ordersTab = null;
  let inventoryTable = null;
  let visualProofDialog = null;

  const renderSellerFirstSteps = () => firstSteps?.renderSellerFirstSteps();
  const populateManualOrderListingSelect = () => manualOrderModal?.populateManualOrderListingSelect();
  const appendCreatedSellerOrder = (result) => ordersTab?.appendCreatedSellerOrder(result);
  const loadOrders = (sellerId) => ordersTab?.loadOrders(sellerId);
  const renderOrders = () => ordersTab?.renderOrders();
  const refreshSellerMonthlyRoiStats = () => ordersTab?.refreshSellerMonthlyRoiStats();
  const syncPendingNotificationsBadges = () => ordersTab?.syncPendingNotificationsBadges();
  const renderTable = () => inventoryTable?.renderTable();
  const closeBulkActionsMenu = () => inventoryTable?.closeBulkActionsMenu();
  const renderTopViewed = () => inventoryTable?.renderTopViewed();
  const renderLowStockAlerts = () => inventoryTable?.renderLowStockAlerts();
  const renderMediaQueue = () => visualProofDialog?.renderMediaQueue();
  const openVisualLinksDialog = (...args) => visualProofDialog?.openVisualLinksDialog(...args);

  // Enforce seller-only access before revealing UI or loading inventory/orders.
  // Arm the auth gate BEFORE instantiating dashboard controllers: if a
  // controller throws during creation, the gate timeout still fires and
  // swaps the spinner for an honest error + retry instead of hanging on
  // «جارٍ التحقق من حساب التاجر...» forever (auth callback is async, and
  // loadInventory is a hoisted function declaration).
  guardSellerPage({
    auth,
    onAuthStateChanged,
    buyerRedirect: '/buyer_account',
    guestRedirect: '/login',
    onAuthorized: (seller) => loadInventory(seller),
    onUnauthorized: () => {
      state.unsubscribeSellerOrders?.();
      state.unsubscribeSellerOrders = null;
      state.unsubscribeSpecialRequests?.();
      state.unsubscribeSpecialRequests = null;
    }
  });

  firstSteps = createFirstStepsController({ state });
  manualOrderModal = createManualOrderModalController({
    state,
    appendCreatedSellerOrder,
    showToast
  });
  ordersTab = createOrdersTabController({
    state,
    showToast,
    updateKPIs,
    renderTable,
    renderTopViewed,
    renderMediaQueue,
    openVisualLinksDialog
  });
  inventoryTable = createInventoryTableController({
    state,
    isItemAvailable,
    applyInventoryTrackingMode,
    showToast,
    updateKPIs,
    loadInventory
  });
  visualProofDialog = createVisualProofDialogController({
    state,
    showToast,
    renderOrders,
    renderTable,
    refreshSellerMonthlyRoiStats,
    syncPendingNotificationsBadges
  });

  document.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-open-handwritten-scanner]');
    if (!btn) return;
    document.getElementById('add-part-dropdown-menu')?.classList.add('hidden');
    const createOrderModalEl = document.getElementById('seller-create-order-modal');
    if (createOrderModalEl?.open) {
      createOrderModalEl.close();
    }
    const mode = btn.getAttribute('data-open-handwritten-scanner') === 'inventory' ? 'inventory' : 'sales_order';
    openHandwrittenSheetScannerModal({
      defaultMode: mode,
      lockedMode: true,
      applyButtonLabel: mode === 'inventory' ? 'متابعة لإضافة القطع للمخزون' : 'إضافة إلى طلبات الشراء',
      getAccessToken: async () => {
        const sessionRes = await supabase?.auth?.getSession?.();
        return sessionRes?.data?.session?.access_token || null;
      },
      onApplyInventoryRows: mode === 'inventory'
        ? ({ items = [], sheet_meta = {} }) => {
            if (!Array.isArray(items) || items.length === 0) return;
            try {
              sessionStorage.setItem(PENDING_HANDWRITTEN_INVENTORY_KEY, JSON.stringify({ items, sheet_meta }));
            } catch {}
            window.location.href = '/seller_product_import?from=handwritten_scan';
          }
        : null,
      onApplySalesOrder: mode === 'sales_order'
        ? async (scannedPayload) => {
            const payload = buildScannedSalesOrderPayload(scannedPayload);
            const result = await createSellerManualOrder(payload);
            if (typeof appendCreatedSellerOrder === 'function') {
              appendCreatedSellerOrder(result);
            }
            if (typeof showToast === 'function') {
              showToast('تم استيراد الطلب وإضافته إلى قائمة طلبات الشراء بنجاح.', 'success');
            }
          }
        : null,
      onToast: (msg, isError) => {
        if (typeof showToast === 'function') {
          showToast(msg, isError ? 'error' : 'success');
        }
      }
    });
  });

  function isItemAvailable(item) {
    if (item?.isAvailable === false) return false;
    const trackItemInventory = item?.trackInventory !== undefined ? Boolean(item.trackInventory) : state.sellerTrackInventory;
    if (!trackItemInventory) return true;
    return Number(item?.quantity ?? 1) - Number(item?.reservedQuantity || 0) > 0;
  }

  function applyInventoryTrackingMode(enabled) {
    state.sellerTrackInventory = Boolean(enabled);
    const toggle = document.getElementById('seller-track-inventory-toggle');
    if (toggle) toggle.checked = state.sellerTrackInventory;
    document.getElementById('inventory-quantity-header')?.classList.toggle('hidden', !state.sellerTrackInventory);
    document.getElementById('inventory-summary-units-wrap')?.classList.toggle('hidden', !state.sellerTrackInventory);
    renderLowStockAlerts();
  }
  function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    const isSuccess = type === 'success';
    toast.className = `pointer-events-auto px-4 py-3 rounded-xl shadow-lg border text-sm font-bold flex items-center gap-2 transform transition-all duration-300 translate-y-4 opacity-0 ${
      isSuccess ? 'bg-emerald-900 text-white border-emerald-700' : 'bg-red-900 text-white border-red-700'
    }`;
    toast.innerHTML = `
      <span class="material-symbols-outlined text-lg">${isSuccess ? 'check_circle' : 'error'}</span>
      <span>${escapeHtml(message)}</span>
    `;
    container.appendChild(toast);
    requestAnimationFrame(() => {
      toast.classList.remove('translate-y-4', 'opacity-0');
    });
    setTimeout(() => {
      toast.classList.add('opacity-0', 'translate-y-2');
      setTimeout(() => toast.remove(), 300);
    }, 3500);
  }

  async function loadSellerIdentity(seller) {
    const welcomeName = document.getElementById('seller-welcome-name');
    const storeName = document.getElementById('seller-store-name');
    welcomeName.textContent = seller.displayName ? ` ${seller.displayName}` : '';
    if (seller.isAnonymous) return null;
    try {
      const profile = await getSellerProfile(seller.uid);
      const name = profile?.sellerName?.trim() || seller.displayName || '';
      welcomeName.textContent = name ? ` ${name}` : '';
      if (profile?.storeName?.trim()) {
        storeName.setAttribute('data-preserve-language', '');
        storeName.textContent = profile.storeName.trim();
      }
      const sidebarAvatarEl = document.getElementById('seller-sidebar-avatar');
      if (sidebarAvatarEl) {
        const avatarUrl = sanitizeImageUrl(profile?.avatarUrl || '', '');
        if (avatarUrl) {
          const img = document.createElement('img');
          img.src = avatarUrl;
          img.alt = profile?.storeName?.trim() || '';
          img.className = 'w-full h-full object-cover';
          img.decoding = 'async';
          img.addEventListener('error', () => {
            sidebarAvatarEl.innerHTML = '<span class="material-symbols-outlined">storefront</span>';
          });
          sidebarAvatarEl.replaceChildren(img);
        }
      }
      const verifiedBadge = document.getElementById('seller-verified-badge');
      const unverifiedBanner = document.getElementById('seller-unverified-banner');
      const isVerified = Boolean(profile?.isVerified);
      if (verifiedBadge) {
        verifiedBadge.classList.toggle('hidden', !isVerified);
        verifiedBadge.classList.toggle('inline-flex', isVerified);
      }
      if (unverifiedBanner) {
        unverifiedBanner.classList.toggle('hidden', isVerified);
      }
      document.getElementById('seller-store-address').textContent = profile?.address?.trim() || '';
      return profile || null;
    } catch (err) {
      console.error('Failed to load seller profile:', err);
      document.getElementById('seller-profile-error').classList.remove('hidden');
      return null;
    }
  }

  async function loadInventory(verifiedSeller = null) {
    let seller = verifiedSeller;
    if (!seller) {
      try {
        seller = await ensureSellerAuth();
      } catch (err) {
        if (err?.isBuyer) {
          window.location.replace('/buyer_account');
          return;
        }
        if (err?.code === 'auth/seller-required') {
          const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
          window.location.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
          return;
        }
        console.error('Failed to authenticate seller:', err);
        const message = `تعذر تسجيل الدخول إلى Supabase: ${err.message || ''}`;
        document.getElementById('seller-orders-list').innerHTML = `<p class="p-6 text-center text-sm text-error">${escapeHtml(message)}</p>`;
        document.getElementById('inventory-table-body').innerHTML = `<tr><td colspan="7" class="p-8 text-center text-error">${escapeHtml(message)}</td></tr>`;
        showToast(message, 'error');
        return;
      }
    }
    state.isCurrentUserAdmin = await checkIsAdmin(seller);
    if (!state.isCurrentUserAdmin && !seller.isAnonymous && typeof fetch === 'function') {
      try {
        const sessionRes = await supabase?.auth?.getSession?.();
        const accessToken = sessionRes?.data?.session?.access_token;
        if (accessToken) {
          const meRes = await fetch(apiUrl('/api/admin/me'), {
            headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }
          });
          if (meRes.ok) {
            const meData = await meRes.json().catch(() => ({}));
            if (meData?.isAdmin) state.isCurrentUserAdmin = true;
          }
        }
      } catch {
        // Ignore admin probe errors on seller dashboard
      }
    }
    document.getElementById('seller-profile-link')?.classList.toggle('hidden', seller.isAnonymous);
    state.currentSellerId = seller.uid || '';
    loadOrders(seller.uid);
    const profilePromise = loadSellerIdentity(seller);
    // Always scope the Seller Dashboard's own Products table to this seller's seller_id
    // (cross-seller moderation lives in /admin so counts match between Seller Dashboard and Admin).
    const listingsPromise = fetchSellerListings(seller.uid, false);
    const profile = await profilePromise;
    state.currentSellerProfile = profile;
    applyInventoryTrackingMode(Boolean(!seller.isAnonymous && profile?.trackInventory));
    try {
      state.allListings = await listingsPromise;
      document.getElementById('inventory-table-body')?.setAttribute('aria-busy', 'false');
      populateManualOrderListingSelect();
      updateKPIs();
      renderSellerFirstSteps();
      renderTable();
    } catch (err) {
      console.error('Failed to load listings:', err);
      const tbody = document.getElementById('inventory-table-body');
      if (tbody) {
        tbody.setAttribute('aria-busy', 'false');
        tbody.innerHTML = `
          <tr>
            <td colspan="7" class="p-8 text-center text-error">
              <p class="font-bold">تعذر تحميل بياناتك المخزن من </p>
              <p class="text-xs text-on-surface-variant mt-1">${escapeHtml(err.message || '')}</p>
              <button onclick="window.location.reload()" class="mt-3 px-4 py-1.5 bg-primary text-white rounded text-xs font-bold">إعادة المحاولة</button>
            </td>
          </tr>
        `;
      }
    }
  }

  function updateKPIs() { renderLowStockAlerts();
    const totalCount = state.allListings.length;
    let totalUnits = 0;
    let pendingCount = 0;
    let approvedCount = 0;
    let unavailableCount = 0;
    let draftCount = 0;

    for (let i = 0; i < totalCount; i += 1) {
      const item = state.allListings[i];
      totalUnits += Math.max(0, Number(item.quantity ?? 1));
      const status = (item.status || '').toLowerCase();
      const available = isItemAvailable(item);
      if (status === 'pending') pendingCount += 1;
      if (status === 'approved' && available) approvedCount += 1;
      if (status === 'draft') draftCount += 1;
      if (!available && status !== 'draft') unavailableCount += 1;
    }

    const tabAll = document.getElementById('tab-count-all');
    const tabPending = document.getElementById('tab-count-pending');
    const tabApproved = document.getElementById('tab-count-approved');
    const tabUnavail = document.getElementById('tab-count-unavailable');
    const tabDraft = document.getElementById('tab-count-draft');
    const tabMissingPhoto = document.getElementById('tab-count-missing-photo');
    const inventoryCount = document.getElementById('inventory-summary-count');
    const inventoryUnits = document.getElementById('inventory-summary-units');
    const sidebarInventoryCount = document.getElementById('sidebar-inventory-count');
    if (tabAll) tabAll.textContent = totalCount;
    if (tabPending) tabPending.textContent = pendingCount;
    if (tabApproved) tabApproved.textContent = approvedCount;
    if (tabUnavail) tabUnavail.textContent = unavailableCount;
    if (tabDraft) tabDraft.textContent = draftCount;
    if (tabMissingPhoto) tabMissingPhoto.textContent = state.allListings.filter(item => !hasUploadedProductPhoto(item)).length;
    if (inventoryCount) inventoryCount.textContent = totalCount;
    if (inventoryUnits) inventoryUnits.textContent = totalUnits;
    if (sidebarInventoryCount) sidebarInventoryCount.textContent = totalCount;
  }

  const mobileNavToggle = document.getElementById('mobile-nav-toggle');
  const mobileNavClose = document.getElementById('mobile-nav-close');
  const mobileNav = document.getElementById('seller-sidebar');
  const mobileNavBackdrop = document.getElementById('mobile-nav-backdrop');

  function closeMobileNav() {
    if (!mobileNav || !mobileNavBackdrop || !mobileNavToggle) return;
    mobileNav.classList.add('hidden');
    mobileNav.classList.remove('flex');
    mobileNavBackdrop.classList.add('hidden');
    mobileNavToggle.setAttribute('aria-expanded', 'false');
    unlockPageScroll('seller-sidebar');
    mobileNavToggle.focus();
  }

  mobileNavToggle?.addEventListener('click', () => {
    if (!mobileNav || !mobileNavBackdrop) return;
    const isOpen = mobileNavToggle.getAttribute('aria-expanded') === 'true';
    if (isOpen) {
      closeMobileNav();
      return;
    }

    mobileNav.classList.remove('hidden');
    mobileNav.classList.add('flex');
    mobileNavBackdrop.classList.remove('hidden');
    mobileNavToggle.setAttribute('aria-expanded', 'true');
    lockPageScroll('seller-sidebar');
    mobileNav.querySelector('a')?.focus();
  });

  mobileNavClose?.addEventListener('click', closeMobileNav);
  mobileNavBackdrop?.addEventListener('click', closeMobileNav);
  mobileNav?.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', () => {
      if (!window.matchMedia('(min-width: 1024px)').matches) closeMobileNav();
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (mobileNavToggle?.getAttribute('aria-expanded') === 'true') {
        closeMobileNav();
      }
      closeBulkActionsMenu();
    }
  });
  window.matchMedia('(min-width: 1024px)').addEventListener('change', event => {
    if (event.matches && mobileNavToggle?.getAttribute('aria-expanded') === 'true') closeMobileNav();
  });

  // Desktop collapsible / expandable side navigation
  const SIDEBAR_COLLAPSE_STORAGE_KEY = 'souq_seller_sidebar_collapsed_v1';
  const desktopSidebarToggle = document.getElementById('desktop-sidebar-toggle');
  const desktopSidebarToggleIcon = document.getElementById('desktop-sidebar-toggle-icon');
  const sidebarRailCollapseBtn = document.getElementById('sidebar-rail-collapse-btn');

  function syncDesktopSidebarUi(collapsed) {
    if (collapsed) {
      document.documentElement.dataset.sidebarCollapsed = 'true';
    } else {
      delete document.documentElement.dataset.sidebarCollapsed;
    }
    const label = collapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية';
    if (desktopSidebarToggle) {
      desktopSidebarToggle.setAttribute('aria-expanded', String(!collapsed));
      desktopSidebarToggle.setAttribute('aria-label', label);
      desktopSidebarToggle.setAttribute('title', label);
    }
    if (desktopSidebarToggleIcon) {
      desktopSidebarToggleIcon.textContent = collapsed ? 'chevron_left' : 'chevron_right';
    }
  }

  function setDesktopSidebarCollapsed(collapsed) {
    syncDesktopSidebarUi(Boolean(collapsed));
    try {
      localStorage.setItem(SIDEBAR_COLLAPSE_STORAGE_KEY, collapsed ? 'true' : 'false');
    } catch {}
  }

  syncDesktopSidebarUi(document.documentElement.dataset.sidebarCollapsed === 'true');

  desktopSidebarToggle?.addEventListener('click', () => {
    const isCollapsed = document.documentElement.dataset.sidebarCollapsed === 'true';
    setDesktopSidebarCollapsed(!isCollapsed);
  });

  sidebarRailCollapseBtn?.addEventListener('click', () => {
    setDesktopSidebarCollapsed(true);
  });

  // Close dropdowns
  document.addEventListener('click', function(e) {
    const dropdownBtn = document.getElementById('add-part-dropdown-btn');
    const dropdownMenu = document.getElementById('add-part-dropdown-menu');
    if (dropdownBtn && dropdownMenu && !dropdownBtn.contains(e.target) && !dropdownMenu.contains(e.target)) {
      dropdownMenu.classList.add('hidden');
    }
    const bulkContainer = document.getElementById('bulk-actions-dropdown-container');
    if (bulkContainer && !bulkContainer.contains(e.target)) {
      closeBulkActionsMenu();
    }
  });
