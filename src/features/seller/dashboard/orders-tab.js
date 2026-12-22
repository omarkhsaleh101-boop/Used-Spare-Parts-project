import { supabase, auth, signOut, clearAuthLocalStorage } from '/src/features/auth/auth-api.js';
import {
  subscribeSellerOrders,
  updateOrderStatus,
  updateOrderShippingStatus,
  submitBuyerRating,
  fetchMyOrderRatings
} from '/src/features/orders/orders-api.js';
import {
  subscribeSellerAssignedCustomRequests,
  updateSellerCustomRequestResponse
} from '/src/features/orders/custom-requests-api.js';
import { apiUrl } from '/src/shared/lib/api-client.js';
import { escapeHtml } from '/src/shared/lib/html-utils.js';
import { formatOrderDate, formatOrderDeliveredDate } from '/src/features/orders/order-date.js';
import { getOrderNumber } from '/src/features/orders/order-number.js';
import { DEFAULT_PAGE_SIZE_OPTIONS, getOrderPage, renderPaginationControls, scrollSectionIntoView } from '/src/features/orders/order-pagination.js';
import { formatVehicleDisplay } from '/src/features/listings/vehicle-catalog.js';
import { isOrderEligibleForRating, getRatingLabel, renderStarsHtml } from '/src/features/orders/ratings.js';
import { getManualCheckoutStatusMeta, normalizeVisualStatus, sanitizeInspectionMediaUrl, sanitizeInspectionPhotoList } from '/src/features/orders/order-visual-proof.js';

export function createOrdersTabController({ state, showToast, updateKPIs, renderTable, renderTopViewed, renderMediaQueue, openVisualLinksDialog }) {

  let activeOrdersSellerId = null;
  let manualSpecialSubmenuExpanded = null;

  function syncOrdersSubmenuState() {
    const submenuEl = document.getElementById('orders-submenu');
    const toggleBtn = document.getElementById('orders-submenu-toggle');
    const chevronEl = document.getElementById('orders-submenu-chevron');
    const badgeEl = document.getElementById('sidebar-special-requests-count');
    if (!submenuEl) return;

    const list = Array.isArray(state.assignedSpecialRequests) ? state.assignedSpecialRequests : [];
    const totalSpecial = list.length;
    const newSpecialCount = list.filter(r => String(r.sellerResponseStatus || 'new').toLowerCase() === 'new').length;
    const isViewingSpecial = document.documentElement.dataset.sellerPage === 'special_requests';

    if (badgeEl) {
      const displayCount = newSpecialCount > 0 ? newSpecialCount : totalSpecial;
      badgeEl.textContent = String(displayCount);
      badgeEl.className = newSpecialCount > 0
        ? 'ms-auto px-2 py-0.5 bg-blue-600 text-white rounded-full text-[11px] font-bold'
        : 'ms-auto px-2 py-0.5 bg-surface-container text-on-surface-variant rounded-full text-[11px] font-bold';
    }

    // Rule: Always collapsed when there are no special request orders.
    // Auto-expanded only when there is at least one new special request order (or actively viewing the screen with existing requests).
    let shouldExpand = false;
    if (totalSpecial === 0) {
      manualSpecialSubmenuExpanded = null;
      shouldExpand = false;
    } else if (manualSpecialSubmenuExpanded !== null) {
      shouldExpand = Boolean(manualSpecialSubmenuExpanded);
    } else {
      shouldExpand = newSpecialCount > 0 || isViewingSpecial;
    }

    submenuEl.classList.toggle('hidden', !shouldExpand);
    if (toggleBtn) {
      toggleBtn.disabled = totalSpecial === 0;
      toggleBtn.classList.toggle('hidden', totalSpecial === 0);
      toggleBtn.classList.toggle('inline-flex', totalSpecial > 0);
      toggleBtn.setAttribute('aria-expanded', String(shouldExpand));
    }
    if (chevronEl) {
      chevronEl.classList.toggle('rotate-180', shouldExpand);
    }

    const mobileShortcut = document.getElementById('mobile-special-requests-shortcut');
    const mobileShortcutCount = document.getElementById('mobile-special-requests-shortcut-count');
    if (mobileShortcut) {
      const showMobileShortcut = totalSpecial > 0 && !isViewingSpecial;
      mobileShortcut.classList.toggle('hidden', !showMobileShortcut);
      mobileShortcut.classList.toggle('flex', showMobileShortcut);
    }
    if (mobileShortcutCount) {
      mobileShortcutCount.textContent = String(newSpecialCount > 0 ? newSpecialCount : totalSpecial);
    }
  }

  document.getElementById('orders-submenu-toggle')?.addEventListener('click', () => {
    if (!Array.isArray(state.assignedSpecialRequests) || state.assignedSpecialRequests.length === 0) {
      manualSpecialSubmenuExpanded = null;
      syncOrdersSubmenuState();
      return;
    }
    const submenuEl = document.getElementById('orders-submenu');
    const currentlyOpen = submenuEl ? !submenuEl.classList.contains('hidden') : false;
    manualSpecialSubmenuExpanded = !currentlyOpen;
    syncOrdersSubmenuState();
  });

  function syncPendingNotificationsBadges() {
    const pendingOrdersCount = (state.sellerOrders || []).filter(o => o.status === 'pending').length;
    const newSpecialCount = (state.assignedSpecialRequests || []).filter(r => String(r.sellerResponseStatus || 'new').toLowerCase() === 'new').length;
    const combinedPending = pendingOrdersCount + newSpecialCount;

    const badge = document.getElementById('seller-notifications-badge');
    if (badge) {
      if (combinedPending > 0) {
        badge.textContent = combinedPending > 99 ? '99+' : String(combinedPending);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }

    const sidebarOrdersBadge = document.getElementById('orders-pending-count');
    if (sidebarOrdersBadge) {
      sidebarOrdersBadge.textContent = String(pendingOrdersCount);
    }
    const mobilePendingCount = document.getElementById('mobile-orders-pending-count');
    if (mobilePendingCount) {
      mobilePendingCount.textContent = String(combinedPending);
      mobilePendingCount.classList.toggle('hidden', combinedPending === 0);
    }
    syncOrdersSubmenuState();
  }

  function buildSpecialRequestWhatsAppUrl(req) {
    const digits = String(req?.whatsappPhone || '').replace(/[^0-9]/g, '');
    if (!digits) return '';
    const fullPhone = digits.startsWith('20') ? digits : `20${digits.replace(/^0+/, '')}`;
    const isEn = String(document.documentElement.lang || 'ar').toLowerCase().startsWith('en');
    const msg = isEn
      ? `Hello ${req?.requesterName || ''}, we received your special spare part request on Souq Al-Asli for ${req?.carDetails || 'your car'} (${req?.partDescription || ''}).`
      : `السلام عليكم${req?.requesterName ? ' أستاذ ' + req.requesterName : ''}، بخصوص طلبكم الخاص على سوق الأصلي لسيارة ${req?.carDetails || ''} (${req?.partDescription || ''}).`;
    return `https://wa.me/${fullPhone}?text=${encodeURIComponent(msg)}`;
  }

  function renderAssignedSpecialRequests() {
    const container = document.getElementById('seller-special-requests-list');
    if (!container) return;
    container.setAttribute('aria-busy', 'false');
    const isEn = String(document.documentElement.lang || 'ar').toLowerCase().startsWith('en');

    const total = state.assignedSpecialRequests.length;
    const newCount = state.assignedSpecialRequests.filter(r => String(r.sellerResponseStatus || 'new').toLowerCase() === 'new').length;

    const totalEl = document.getElementById('special-requests-total-count');
    if (totalEl) {
      totalEl.textContent = isEn
        ? `${total} ${total === 1 ? 'request' : 'requests'}`
        : `${total} طلب خاص`;
    }
    const newBadgeEl = document.getElementById('special-requests-new-badge');
    if (newBadgeEl) {
      newBadgeEl.textContent = isEn ? `${newCount} new` : `${newCount} جديد`;
      newBadgeEl.classList.toggle('hidden', newCount === 0);
    }
    syncPendingNotificationsBadges();

    if (total === 0) {
      container.innerHTML = `<p class="p-6 text-center text-sm text-on-surface-variant">${isEn ? 'No special requests have been assigned to your store yet.' : 'لا توجد طلبات خاصة محوّلة لمتجرك حالياً.'}</p>`;
      return;
    }

    const statusMeta = {
      new: {
        ar: 'طلب خاص جديد',
        en: 'New Request',
        cls: 'bg-blue-50 text-blue-800 ring-1 ring-blue-200'
      },
      reviewing: {
        ar: 'جاري الفحص',
        en: 'Reviewing',
        cls: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
      },
      available: {
        ar: 'القطعة متوفرة / تم التواصل',
        en: 'Available / Contacted',
        cls: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
      },
      unavailable: {
        ar: 'غير متوفرة لدي',
        en: 'Unavailable',
        cls: 'bg-red-50 text-red-700 ring-1 ring-red-200'
      },
      fulfilled: {
        ar: 'تم التنفيذ',
        en: 'Fulfilled',
        cls: 'bg-emerald-100 text-emerald-900 ring-1 ring-emerald-300'
      }
    };

    container.innerHTML = `<div class="divide-y divide-outline-variant/70">${state.assignedSpecialRequests.map(req => {
      const respStatus = String(req.sellerResponseStatus || 'new').toLowerCase();
      const meta = statusMeta[respStatus] || statusMeta.new;
      const isNew = respStatus === 'new';
      const waHref = buildSpecialRequestWhatsAppUrl(req);
      const assignedDate = formatOrderDate(req.assignedAt || req.createdAt, document.documentElement.lang || 'ar');

      return `
        <article data-special-request-card="${escapeHtml(req.id)}" class="p-4 md:p-5 space-y-3 ${isNew ? 'bg-blue-50/35' : ''}">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="space-y-1 min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold ${meta.cls}">
                  ${isNew ? '<span class="h-1.5 w-1.5 rounded-full bg-blue-600" aria-hidden="true"></span>' : ''}
                  <span>${escapeHtml(isEn ? meta.en : meta.ar)}</span>
                </span>
                <h3 class="text-sm md:text-base font-bold text-on-surface">${escapeHtml(req.carDetails || (isEn ? 'Vehicle details' : 'بيانات السيارة'))}</h3>
              </div>
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-surface-variant">
                ${req.vin ? `<span class="font-mono">VIN: ${escapeHtml(req.vin)}</span>` : ''}
                ${assignedDate ? `<span>${isEn ? 'Assigned:' : 'تاريخ التحويل:'} ${escapeHtml(assignedDate)}</span>` : ''}
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2 shrink-0">
              <div class="text-xs text-on-surface-variant text-end">
                <p class="font-bold text-on-surface">${escapeHtml(req.requesterName || (isEn ? 'Buyer' : 'المشتري'))}</p>
                <p dir="ltr" class="font-mono">${escapeHtml(req.whatsappPhone || '')}</p>
              </div>
              ${waHref ? `
                <a href="${escapeHtml(waHref)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 transition-colors">
                  <span class="material-symbols-outlined text-[16px]" aria-hidden="true">chat</span>
                  <span>${isEn ? 'WhatsApp Buyer' : 'واتساب المشتري'}</span>
                </a>
              ` : ''}
            </div>
          </div>

          <div class="rounded-lg bg-surface-container-low border border-outline-variant/60 p-3 text-sm text-on-surface leading-relaxed whitespace-pre-wrap break-words">
            ${escapeHtml(req.partDescription || '—')}
          </div>

          <div class="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
            <input type="text" data-special-request-note="${escapeHtml(req.id)}" value="${escapeHtml(req.sellerResponseNote || '')}" maxlength="500" placeholder="${isEn ? 'Add a quick note (price, availability, ETA)...' : 'أضف ملاحظة سريعة (السعر، الحالة، مدة التوفير)...'}" class="flex-1 min-h-[38px] rounded-lg border border-outline-variant bg-surface px-3 py-1.5 text-xs text-on-surface">
            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
              <button type="button" data-special-request-action="available" data-id="${escapeHtml(req.id)}" class="min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${respStatus === 'available' ? 'bg-emerald-700 text-white' : 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'}">${isEn ? 'Part Available' : 'القطعة متوفرة'}</button>
              <button type="button" data-special-request-action="reviewing" data-id="${escapeHtml(req.id)}" class="min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${respStatus === 'reviewing' ? 'bg-amber-700 text-white' : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'}">${isEn ? 'Checking' : 'جاري الفحص'}</button>
              <button type="button" data-special-request-action="fulfilled" data-id="${escapeHtml(req.id)}" class="min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${respStatus === 'fulfilled' ? 'bg-slate-900 text-white' : 'bg-surface-container text-on-surface border border-outline-variant hover:bg-surface-container-high'}">${isEn ? 'Fulfilled' : 'تم التنفيذ'}</button>
              <button type="button" data-special-request-action="unavailable" data-id="${escapeHtml(req.id)}" class="min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${respStatus === 'unavailable' ? 'bg-red-700 text-white' : 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'}">${isEn ? 'Unavailable' : 'غير متوفرة'}</button>
            </div>
          </div>
        </article>
      `;
    }).join('')}</div>`;
  }

  function loadAssignedSpecialRequests(sellerId) {
    state.unsubscribeSpecialRequests?.();
    let hasReceivedInitial = false;
    try {
      state.unsubscribeSpecialRequests = subscribeSellerAssignedCustomRequests(
        sellerId,
        requests => {
          const prevIds = new Set((state.assignedSpecialRequests || []).map(r => r.id));
          state.assignedSpecialRequests = Array.isArray(requests) ? requests : [];
          state.specialRequestsLoaded = true;
          renderAssignedSpecialRequests();

          if (hasReceivedInitial) {
            const newlyAssigned = state.assignedSpecialRequests.filter(
              r => String(r.sellerResponseStatus || 'new').toLowerCase() === 'new' && !prevIds.has(r.id)
            );
            if (newlyAssigned.length > 0) {
              manualSpecialSubmenuExpanded = null;
              syncOrdersSubmenuState();
              const first = newlyAssigned[0];
              const isEn = String(document.documentElement.lang || 'ar').toLowerCase().startsWith('en');
              showToast(
                isEn
                  ? `New special request assigned: ${first.carDetails || 'Spare part'}`
                  : `🔔 طلب خاص جديد محوّل لك: ${first.carDetails || 'قطعة غيار'}`,
                'success'
              );
            }
          }
          hasReceivedInitial = true;
        },
        err => {
          console.warn('Could not load assigned special requests:', err);
          state.assignedSpecialRequests = [];
          state.specialRequestsLoaded = true;
          renderAssignedSpecialRequests();
        }
      );
    } catch (err) {
      console.warn('Assigned special requests listener error:', err);
    }
  }

  document.getElementById('seller-special-requests-list')?.addEventListener('click', async event => {
    const btn = event.target.closest('button[data-special-request-action]');
    if (!btn) return;
    const requestId = btn.dataset.id;
    const responseStatus = btn.dataset.specialRequestAction;
    const noteInput = document.querySelector(`[data-special-request-note="${CSS.escape(requestId)}"]`);
    const responseNote = noteInput ? noteInput.value.trim() : '';
    btn.disabled = true;
    try {
      const updated = await updateSellerCustomRequestResponse(requestId, { responseStatus, responseNote });
      const idx = state.assignedSpecialRequests.findIndex(r => r.id === requestId);
      if (idx >= 0 && updated) {
        state.assignedSpecialRequests[idx] = updated;
      }
      renderAssignedSpecialRequests();
      const isEn = String(document.documentElement.lang || 'ar').toLowerCase().startsWith('en');
      showToast(isEn ? 'Your response has been saved.' : 'تم حفظ ردك على الطلب الخاص بنجاح.', 'success');
    } catch (err) {
      console.error('Failed to update special request response:', err);
      const isEn = String(document.documentElement.lang || 'ar').toLowerCase().startsWith('en');
      showToast((isEn ? 'Failed to update response: ' : 'تعذر تحديث الرد: ') + (err?.message || ''), 'error');
      btn.disabled = false;
    }
  });

  async function refreshSellerOrderRatings() {
    try {
      const data = await fetchMyOrderRatings();
      state.buyerRatingsByOrderId = data.buyerRatingsByOrderId || {};
      state.buyerSummariesById = data.buyerSummariesById || {};
      if (state.sellerOrdersLoaded) renderOrders();
    } catch (err) {
      console.warn('Could not load seller order ratings:', err?.message || err);
    }
  }



  function mergeVisualMetaIntoOrder(order) {
    if (!order || typeof order !== 'object') return order;
    const meta = state.visualMetaByOrderId[order.id];
    if (!meta) return order;
    return {
      ...order,
      visualStatus: normalizeVisualStatus(meta.visualStatus ?? order.visualStatus),
      inspectionPhotos: sanitizeInspectionPhotoList(meta.inspectionPhotos ?? order.inspectionPhotos ?? []),
      inspectionVideoUrl: sanitizeInspectionMediaUrl(meta.inspectionVideoUrl ?? order.inspectionVideoUrl ?? '', { allowVideoDataUrl: true }),
      workerName: String(meta.workerName ?? order.workerName ?? '').trim(),
      visualUpdatedAt: meta.visualUpdatedAt ?? order.visualUpdatedAt ?? null,
      buyerDecisionAt: meta.buyerDecisionAt ?? order.buyerDecisionAt ?? null,
      listingPosition: meta.listingPosition || order.listingPosition || '',
      shippingStatus: meta.shippingStatus || order.shippingStatus || '',
      directCheckout: Boolean(meta.directCheckout ?? order.directCheckout),
      manualCheckout: meta.manualCheckout !== undefined ? meta.manualCheckout : (order.manualCheckout || null)
    };
  }

  async function refreshSellerMonthlyRoiStats() {
    try {
      const sessionRes = await supabase?.auth?.getSession?.();
      const token = sessionRes?.data?.session?.access_token || '';
      if (!token) return;
      const res = await fetch(apiUrl('/api/seller/roi-stats'), {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      const ordersEl = document.getElementById('seller-roi-orders');
      const waEl = document.getElementById('seller-roi-whatsapp');
      const callsEl = document.getElementById('seller-roi-calls');
      if (ordersEl) ordersEl.textContent = Number(data?.orderRequests || 0).toLocaleString('en-US');
      if (waEl) waEl.textContent = Number(data?.whatsappClicks || 0).toLocaleString('en-US');
      if (callsEl) callsEl.textContent = Number(data?.phoneCallClicks || 0).toLocaleString('en-US');
      state.sellerViewStats = data?.viewStats || null;
      const setNum=(id,v)=>{const el=document.getElementById(id); if(el) el.textContent=Number(v||0).toLocaleString('en-US');};
      setNum('seller-roi-views-month', state.sellerViewStats?.viewsThisMonth);
      setNum('seller-roi-views-30', state.sellerViewStats?.viewsLast30Days);
      setNum('seller-roi-views-total', state.sellerViewStats?.totalViews);
      document.getElementById('seller-views-note')?.classList.toggle('hidden', !state.sellerViewStats?.pendingMigration);
      const trendEl=document.getElementById('seller-views-trend');
      if(trendEl){const daily=state.sellerViewStats?.trend||[];const max=Math.max(1,...daily.map(d=>d.views));trendEl.innerHTML=daily.map(d=>`<span title="${escapeHtml(d.date)}: ${d.views}" class="flex-1 rounded-t bg-indigo-500/80 min-w-[2px]" style="height:${Math.max(4,Math.round(d.views/max*100))}%"></span>`).join('');}
      renderTopViewed(); if(state.allListings.length) renderTable();

      if (data?.visualMetaByOrderId && typeof data.visualMetaByOrderId === 'object') {
        state.visualMetaByOrderId = data.visualMetaByOrderId;
      }

      if (Array.isArray(data?.extraOrders)) {
        state.sellerExtraGuestOrders = data.extraOrders.map(mergeVisualMetaIntoOrder);
      }

      if (state.sellerOrdersLoaded) {
        const seen = new Set();
        const merged = [];
        for (const existing of state.sellerOrders || []) {
          seen.add(existing.id);
          merged.push(mergeVisualMetaIntoOrder(existing));
        }
        for (const extra of state.sellerExtraGuestOrders) {
          if (!seen.has(extra.id)) merged.push(mergeVisualMetaIntoOrder(extra));
        }
        merged.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        state.sellerOrders = merged;
        renderOrders();
        syncPendingNotificationsBadges();
      }
    } catch {
      // Keep default 0 counts if stats API is temporarily unreachable
    }
  }

  function appendCreatedSellerOrder(createdResult) {
    const createdOrder = createdResult?.order || null;
    if (!createdOrder || !createdOrder.id) return;
    const normalized = mergeVisualMetaIntoOrder(createdOrder);
    if (!createdResult?.storedInOrdersTable) {
      const nextExtras = [normalized, ...(state.sellerExtraGuestOrders || []).filter(o => o.id !== normalized.id)];
      state.sellerExtraGuestOrders = nextExtras;
    }
    const deduped = [normalized, ...(state.sellerOrders || []).filter(o => o.id !== normalized.id)];
    deduped.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    state.sellerOrders = deduped;
    state.sellerOrdersLoaded = true;
    state.ordersPage = 1;
    renderOrders();
    syncPendingNotificationsBadges();
    refreshSellerMonthlyRoiStats();
  }

  function loadOrders(sellerId) {
    activeOrdersSellerId = sellerId;
    loadAssignedSpecialRequests(sellerId);
    refreshSellerOrderRatings();
    refreshSellerMonthlyRoiStats();
    state.unsubscribeSellerOrders?.();
    let hasReceivedInitialOrders = false;
    const handleOrdersError = err => {
      console.error('Failed to load seller orders:', err);
      state.sellerOrdersLoaded = false;
      document.getElementById('seller-media-queue')?.classList.add('hidden');
      document.getElementById('orders-pagination').classList.add('hidden');
      const container = document.getElementById('seller-orders-list');
      const errorText = err.code === 'permission-denied'
        ? 'رفضت سياسات الأمان (RLS) قراءة الطلبات في Supabase. تحقق من تشغيل ملف الترحيل 001_initial_schema.sql.'
        : (err.message || 'خطأ غير معروف');
      if (container) container.innerHTML = `<p class="p-6 text-center text-sm text-error">تعذر تحميل الطلبات: ${escapeHtml(errorText)}</p>`;
    };
    try {
      state.unsubscribeSellerOrders = subscribeSellerOrders(sellerId, orders => {
        const previousOrderIds = new Set((state.sellerOrders || []).map(o => o.id));
        const seenIds = new Set((orders || []).map(o => o.id));
        const mergedOrders = (orders || []).map(mergeVisualMetaIntoOrder);
        for (const extra of state.sellerExtraGuestOrders) {
          if (!seenIds.has(extra.id)) mergedOrders.push(mergeVisualMetaIntoOrder(extra));
        }
        mergedOrders.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        state.sellerOrders = mergedOrders;
        state.sellerOrdersLoaded = true;
        renderOrders();
        syncPendingNotificationsBadges();
        if (hasReceivedInitialOrders) {
          refreshSellerMonthlyRoiStats();
        }

        if (hasReceivedInitialOrders) {
          const newPending = mergedOrders.filter(o => o.status === 'pending' && !previousOrderIds.has(o.id));
          if (newPending.length > 0) {
            const first = newPending[0];
            const msg = newPending.length === 1
              ? `🔔 طلب شراء جديد: ${first.partName || 'قطعة غيار'} (${first.quantity || 1} قطعة) من ${first.buyerName || 'المشتري'}`
              : `🔔 لديك ${newPending.length} طلبات شراء جديدة بانتظار ردك`;
            showToast(msg, 'success');
          }
        }

        window.dispatchEvent(new CustomEvent('seller-orders-updated', {
          detail: { orders: mergedOrders, initial: !hasReceivedInitialOrders }
        }));
        hasReceivedInitialOrders = true;
      }, handleOrdersError);
    } catch (err) {
      handleOrdersError(err);
    }
  }

  window.addEventListener('pagehide', () => {
    state.unsubscribeSellerOrders?.();
    state.unsubscribeSellerOrders = null;
    state.unsubscribeSpecialRequests?.();
    state.unsubscribeSpecialRequests = null;
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && activeOrdersSellerId && !state.unsubscribeSellerOrders) {
      loadOrders(activeOrdersSellerId);
    }
  });
  window.addEventListener('seller-language-changed', () => {
    if (state.sellerOrdersLoaded) renderOrders();
    if (state.specialRequestsLoaded) renderAssignedSpecialRequests();
    if (state.allListings.length > 0) renderTable();
  });

  document.getElementById('seller-sign-out')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await signOut(auth);
      clearAuthLocalStorage();
      location.href = '/login';
    } catch (err) {
      console.error('Seller sign-out failed:', err);
      const message = document.documentElement.lang === 'en' ? 'Could not sign out' : 'تعذر تسجيل الخروج';
      showToast(`${message}: ${err.message || ''}`, 'error');
      button.disabled = false;
    }
  });

  function renderOrders() {
    if (typeof renderMediaQueue === 'function') renderMediaQueue();
    const container = document.getElementById('seller-orders-list');
    if (!container) return;
    container.setAttribute?.('aria-busy', 'false');
    if (typeof syncPendingNotificationsBadges === 'function') {
      syncPendingNotificationsBadges();
    } else {
      const pendingCount = state.sellerOrders.filter(order => order.status === 'pending').length;
      const pendingEl = document.getElementById('orders-pending-count');
      if (pendingEl) pendingEl.textContent = pendingCount;
      const mobilePendingCount = document.getElementById('mobile-orders-pending-count');
      if (mobilePendingCount) {
        mobilePendingCount.textContent = pendingCount;
        mobilePendingCount.classList.toggle('hidden', pendingCount === 0);
      }
    }
    document.getElementById('orders-total-count').textContent = `${state.sellerOrders.length} طلب`;
    const pagination = document.getElementById('orders-pagination');
    let page;
    if (typeof renderPaginationControls === 'function') {
      const currentOrdersPageSize = typeof state.ordersPageSize === 'number' ? state.ordersPageSize : 10;
      const pageSizeOptions = typeof DEFAULT_PAGE_SIZE_OPTIONS !== 'undefined' ? DEFAULT_PAGE_SIZE_OPTIONS : [10, 25, 50, 100];
      page = renderPaginationControls(pagination, {
        total: state.sellerOrders.length,
        page: state.ordersPage,
        pageSize: currentOrdersPageSize,
        pageSizeOptions,
        pageSizeSelectId: 'orders-page-size',
        lang: document.documentElement.lang || 'ar',
        itemLabelAr: 'طلب',
        itemLabelEn: 'orders',
        summaryId: 'orders-page-summary',
        prevId: 'orders-previous',
        nextId: 'orders-next',
        onPageChange: nextPage => {
          state.ordersPage = nextPage;
          renderOrders();
          if (typeof scrollSectionIntoView === 'function') {
            scrollSectionIntoView(document.getElementById('seller-orders'));
          }
        },
        onPageSizeChange: nextSize => {
          state.ordersPageSize = nextSize;
          state.ordersPage = 1;
          renderOrders();
          if (typeof scrollSectionIntoView === 'function') {
            scrollSectionIntoView(document.getElementById('seller-orders'));
          }
        }
      });
      state.ordersPage = page.page;
    } else {
      page = getOrderPage(state.sellerOrders.length, state.ordersPage);
      state.ordersPage = page.page;
      pagination.classList.toggle('hidden', page.pageCount <= 1);
      document.getElementById('orders-previous').disabled = page.page === 1;
      document.getElementById('orders-next').disabled = page.page === page.pageCount;
      document.getElementById('orders-page-summary').textContent = document.documentElement.lang === 'en'
        ? `Page ${page.page} of ${page.pageCount} · Orders ${page.start + 1}–${page.end} of ${state.sellerOrders.length}`
        : `الصفحة ${page.page} من ${page.pageCount} · الطلبات ${page.start + 1}–${page.end} من ${state.sellerOrders.length}`;
    }
    if (state.sellerOrders.length === 0) {
      container.innerHTML = '<p class="p-8 text-center text-sm text-on-surface-variant">لا توجد طلبات شراء حتى الآن.</p>';
      return;
    }

    // Single neutral chip style for every status; a small dot carries the tone
    // so the orders screen stays calm instead of stacking one color per state.
    const SELLER_STATUS_CHIP = 'border border-outline-variant bg-surface-container text-on-surface';
    const SELLER_STATUS_META = {
      pending: { label: 'بانتظار ردك', dot: 'bg-amber-500' },
      accepted: { label: 'مقبول', dot: 'bg-emerald-600' },
      capture: { label: 'بانتظار تصوير القطعة', dot: 'bg-amber-500' },
      waiting_buyer: { label: 'بانتظار موافقة المشتري', dot: 'bg-outline' },
      reshoot: { label: 'مطلوب إعادة تصوير', dot: 'bg-amber-500' },
      ready: { label: 'جاهز للشحن', dot: 'bg-emerald-600' },
      shipped: { label: 'قيد الشحن', dot: 'bg-outline' },
      delivered: { label: 'تم التسليم', dot: 'bg-emerald-600' },
      cancelled: { label: 'ملغي', dot: 'bg-red-600' },
      declined: { label: 'مرفوض', dot: 'bg-red-600' }
    };

    // One seller-facing status per order: order, inspection, and shipping
    // statuses collapse into the single next step the seller must handle.
    function resolveSellerOrderStatus(order) {
      const raw = String(order?.status || 'pending').trim().toLowerCase();
      if (raw === 'cancelled') return SELLER_STATUS_META.cancelled;
      if (raw === 'declined') return SELLER_STATUS_META.declined;
      if (raw === 'delivered' || raw === 'completed') return SELLER_STATUS_META.delivered;
      const shippingStatus = String(order?.shippingStatus || '').trim().toLowerCase();
      if (shippingStatus === 'delivered') return SELLER_STATUS_META.delivered;
      const manual = typeof getManualCheckoutStatusMeta === 'function' ? getManualCheckoutStatusMeta(order) : null;
      if (manual) {
        return { label: manual.ar, dot: 'bg-emerald-600' };
      }
      const visual = String(order?.visualStatus || '').trim().toLowerCase();
      if (visual === 'reshoot_requested') return SELLER_STATUS_META.reshoot;
      if (visual === 'pending_buyer_approval') return SELLER_STATUS_META.waiting_buyer;
      if (shippingStatus === 'in_transit') return SELLER_STATUS_META.shipped;
      if (visual === 'buyer_approved' || shippingStatus === 'ready_for_pickup') return SELLER_STATUS_META.ready;
      if (visual === 'awaiting_capture' && raw === 'accepted') return SELLER_STATUS_META.capture;
      if (raw === 'accepted') return SELLER_STATUS_META.accepted;
      return SELLER_STATUS_META.pending;
    }

    const safeBuyerRatingsMap = typeof state.buyerRatingsByOrderId !== 'undefined' && state.buyerRatingsByOrderId ? state.buyerRatingsByOrderId : {};
    const safeBuyerSummariesMap = typeof state.buyerSummariesById !== 'undefined' && state.buyerSummariesById ? state.buyerSummariesById : {};
    const checkOrderEligibleForRating = order => typeof isOrderEligibleForRating === 'function'
      ? isOrderEligibleForRating(order)
      : (order?.status === 'delivered' || order?.status === 'completed');
    const safeRenderStars = (score, opts) => typeof renderStarsHtml === 'function'
      ? renderStarsHtml(score, opts)
      : '★'.repeat(Math.max(1, Math.min(5, Number(score) || 0)));

    const resolveDeliveredDate = order => {
      if (typeof formatOrderDeliveredDate === 'function') {
        return formatOrderDeliveredDate(order, document.documentElement.lang);
      }
      const st = String(order?.status || '').trim().toLowerCase();
      const raw = order?.deliveredAt || order?.delivered_at || ((st === 'delivered' || st === 'completed') ? (order?.updatedAt || order?.updated_at || '') : '');
      if (!raw) return '';
      const formatted = formatOrderDate(raw, document.documentElement.lang);
      return formatted === '—' ? '' : formatted;
    };

    const currentOrders = state.sellerOrders.slice(page.start, page.end);

    const mobileCards = currentOrders.map(order => {
      const orderNumber = getOrderNumber(order);
      const statusMeta = resolveSellerOrderStatus(order);
      const status = escapeHtml(statusMeta.label);
      const statusDot = statusMeta.dot;
      const listingHref = `/product_info_page?id=${encodeURIComponent(order.listingId || '')}`;
      const buyerPhone = String(order.buyerContact || '').trim();
      const buyerTel = buyerPhone.replace(/[^\d+]/g, '');
      const canCallBuyer = /^\+?\d{7,15}$/.test(buyerTel);
      const vehicle = typeof formatVehicleDisplay === 'function'
        ? formatVehicleDisplay({ make: order.listingMake, model: order.listingModel, year: order.listingYear })
        : [order.listingMake, order.listingModel, order.listingYear].filter(Boolean).join(' ');
      const formattedDate = formatOrderDate(order.createdAt, document.documentElement.lang);
      const deliveredDate = resolveDeliveredDate(order);

      const buyerSummary = order.buyerId ? safeBuyerSummariesMap[order.buyerId] : null;
      const buyerRatingBadge = buyerSummary && buyerSummary.count > 0
        ? `<span class="inline-flex items-center gap-0.5 rounded-md bg-surface-container border border-outline-variant px-1.5 py-0.5 text-[11px] font-bold text-on-surface-variant" dir="ltr" title="تقييم المشتري">★ ${Number(buyerSummary.average).toFixed(1)} (${buyerSummary.count})</span>`
        : '';
      const existingBuyerRating = safeBuyerRatingsMap[order.id];
      const completedBuyerRatingMobile = checkOrderEligibleForRating(order)
        ? existingBuyerRating
          ? `<div class="flex items-center justify-between gap-2 pt-3 border-t border-outline-variant/60 text-xs">
               <span class="font-bold text-on-surface-variant">تقييمك للمشتري</span>
               <span class="inline-flex items-center gap-1.5 font-extrabold text-on-surface">${safeRenderStars(existingBuyerRating.rating, { sizeClass: 'text-[15px]' })} <span dir="ltr">${escapeHtml(existingBuyerRating.rating)}/5</span></span>
             </div>`
          : order.buyerId
            ? `<div class="pt-3 border-t border-outline-variant/60">
                 <button data-open-rate-buyer="${escapeHtml(order.id)}" type="button" class="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-700 bg-white px-4 py-2.5 text-sm font-bold text-emerald-800 hover:bg-emerald-50 active:scale-[0.98] transition-all cursor-pointer">
                   <span class="material-symbols-outlined text-[18px]" style="font-variation-settings:'FILL' 1;">star</span>
                   <span>قيّم المشتري</span>
                 </button>
               </div>`
            : ''
        : '';

      const safeInspectionPhotos = (list) => (typeof sanitizeInspectionPhotoList === 'function'
        ? sanitizeInspectionPhotoList(list)
        : (Array.isArray(list) ? list : []));
      const safeInspectionVideo = (url) => (typeof sanitizeInspectionMediaUrl === 'function'
        ? sanitizeInspectionMediaUrl(url, { allowVideoDataUrl: true })
        : '');

      const inspectionPhotos = safeInspectionPhotos(order.inspectionPhotos || []);
      const hasInspectionVideo = Boolean(safeInspectionVideo(order.inspectionVideoUrl));
      const hasAnyProofMedia = inspectionPhotos.length > 0 || hasInspectionVideo;
      const isReshootNeeded = order.visualStatus === 'reshoot_requested';
      const captureButtonLabel = !hasAnyProofMedia
        ? 'صوّر القطعة للمشتري'
        : isReshootNeeded
          ? 'إعادة تصوير القطعة'
          : 'عرض وإرسال الصور للمشتري';
      const isShipped = String(order.shippingStatus || '').trim().toLowerCase() === 'in_transit';
      const canMarkShipped = !isShipped && !(order.manualCheckout && order.manualCheckout.enabled);

      const cancelIconButton = label => `<button data-order-action="cancelled" data-id="${escapeHtml(order.id)}" type="button" class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-outline-variant bg-white text-on-surface-variant hover:bg-red-50 hover:text-red-700 active:scale-95 transition-all cursor-pointer" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">
        <span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
      </button>`;

      const hasSellerSentProof = !isReshootNeeded && (
        hasAnyProofMedia ||
        order.visualStatus === 'pending_buyer_approval' ||
        order.visualStatus === 'buyer_approved'
      );
      const sentPhotoLabel = inspectionPhotos.length > 0
        ? (inspectionPhotos.length === 1 ? 'صورة واحدة' : inspectionPhotos.length === 2 ? 'صورتين' : `${inspectionPhotos.length} صور`)
        : '';
      const sentPriceNum = Number(order.listingPrice || 0);
      const sentPackageLabels = { small: 'طرد صغير', medium: 'طرد متوسط', large: 'طرد كبير' };
      const sentPackageLabel = sentPackageLabels[String(order.manualCheckout?.packageSize || order.packageSize || '').trim().toLowerCase()] || '';
      const sentMediaParts = [
        sentPhotoLabel,
        hasInspectionVideo ? 'فيديو' : '',
        sentPriceNum > 0 ? `${sentPriceNum.toLocaleString('en-US')} ج.م` : '',
        sentPackageLabel
      ].filter(Boolean);
      const sentSummaryText = sentMediaParts.length > 0
        ? `تم الإرسال: ${sentMediaParts.join(' · ')}`
        : 'تم إرسال المعاينة للمشتري';

      const mobileActions = order.status === 'pending'
        ? hasSellerSentProof
          ? `<div class="flex items-center gap-2 pt-3 border-t border-outline-variant/60">
               <button type="button" data-open-visual-links="${escapeHtml(order.id)}" class="flex-1 inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-outline-variant bg-surface-container-low px-3 py-1.5 text-xs font-bold text-on-surface hover:bg-surface-container transition-colors cursor-pointer" aria-label="${escapeHtml(sentSummaryText)}" title="عرض ما تم إرساله للمشتري">
                 <span class="material-symbols-outlined text-[16px] text-on-surface-variant shrink-0" aria-hidden="true">photo_library</span>
                 <span class="text-start leading-snug">${escapeHtml(sentSummaryText)}</span>
               </button>
               ${cancelIconButton('إلغاء الطلب')}
             </div>`
          : `<div class="flex items-start gap-2 pt-3 border-t border-outline-variant/60">
               <button data-order-action="accepted" data-id="${escapeHtml(order.id)}" type="button" class="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-800 active:scale-[0.98] transition-all cursor-pointer" aria-label="قبول الطلب وتصوير القطعة" title="قبول الطلب وتصوير القطعة">
                 <span class="material-symbols-outlined text-[16px]">photo_camera</span>
                 <span>قبول وتصوير</span>
               </button>
               ${cancelIconButton('إلغاء الطلب')}
             </div>`
        : order.status === 'accepted'
          ? `<div class="flex items-center gap-2 pt-3 border-t border-outline-variant/60">
               ${hasAnyProofMedia && !isReshootNeeded
                 ? `<button type="button" data-open-visual-links="${escapeHtml(order.id)}" class="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-lg border border-outline-variant bg-white px-2.5 text-xs font-bold text-zinc-800 hover:bg-zinc-50 transition-colors cursor-pointer" aria-label="عرض صور المعاينة" title="عرض صور المعاينة">
                      <span class="material-symbols-outlined text-[17px]" aria-hidden="true">visibility</span>
                      <span>الصور</span>
                    </button>`
                 : order.directCheckout
                   ? `<button type="button" data-open-visual-links="${escapeHtml(order.id)}" class="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-lg border border-outline-variant bg-white px-2.5 text-xs font-bold text-zinc-800 hover:bg-zinc-50 transition-colors cursor-pointer" title="إضافة صور إذا طلبها المشتري">
                        <span class="material-symbols-outlined text-[17px]" aria-hidden="true">photo_camera</span>
                        <span>صور (اختياري)</span>
                      </button>`
                   : `<button type="button" data-open-visual-links="${escapeHtml(order.id)}" class="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-lg bg-zinc-900 px-2.5 text-xs font-bold text-white hover:bg-zinc-800 transition-colors cursor-pointer" title="${escapeHtml(captureButtonLabel)}">
                        <span class="material-symbols-outlined text-[17px]" aria-hidden="true">photo_camera</span>
                        <span>${isReshootNeeded ? 'إعادة تصوير' : 'صوّر القطعة'}</span>
                      </button>`}
               ${order.manualCheckout?.enabled && order.manualCheckout?.paidAt && !order.manualCheckout?.shipmentStartedAt
                 ? `<button type="button" data-open-visual-links="${escapeHtml(order.id)}" class="flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white shadow-sm hover:bg-emerald-800 active:scale-[0.98] transition-all cursor-pointer">
                      <span class="material-symbols-outlined text-[17px]" aria-hidden="true">local_shipping</span>
                      <span>إضافة رقم الشحنة</span>
                    </button>`
                 : canMarkShipped
                 ? `<button data-order-action="shipped" data-id="${escapeHtml(order.id)}" type="button" class="flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white shadow-sm hover:bg-emerald-800 active:scale-[0.98] transition-all cursor-pointer" aria-label="تأكيد شحن الطلب" title="تأكيد شحن الطلب">
                      <span class="material-symbols-outlined text-[17px]" aria-hidden="true">local_shipping</span>
                      <span>تم الشحن</span>
                    </button>`
                 : `<button data-order-action="delivered" data-id="${escapeHtml(order.id)}" type="button" class="flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white shadow-sm hover:bg-emerald-800 active:scale-[0.98] transition-all cursor-pointer">
                      <span class="material-symbols-outlined text-[17px]" aria-hidden="true">done_all</span>
                      <span>تأكيد التسليم</span>
                    </button>`}
               ${cancelIconButton('إلغاء الطلب وإرجاع المخزون')}
             </div>`
          : completedBuyerRatingMobile;

      return `<article class="p-4 space-y-3 bg-surface-container-lowest">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${SELLER_STATUS_CHIP}">
              <span class="inline-block rounded-full ${statusDot}" style="width:7px;height:7px" aria-hidden="true"></span>
              <span>${status}</span>
            </span>
            <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-container font-mono text-xs font-bold text-on-surface" dir="ltr" title="رقم الطلب">
              <span class="text-[10px] text-on-surface-variant font-sans font-medium">#</span>${escapeHtml(orderNumber)}
            </span>
          </div>
          <span class="inline-flex items-center gap-1 text-xs text-on-surface-variant font-medium" dir="auto">
            <span class="material-symbols-outlined text-[15px] text-outline">schedule</span>
            <span>${escapeHtml(formattedDate)}</span>
          </span>
        </div>
        <div class="space-y-1.5">
          ${order.listingId ? `
            <a data-preserve-language class="font-bold text-base text-on-surface hover:text-emerald-800 hover:underline leading-snug block" href="${listingHref}">
              ${escapeHtml(order.partName)}
            </a>
          ` : `
            <span data-preserve-language class="font-bold text-base text-on-surface leading-snug block">
              ${escapeHtml(order.partName)}
            </span>
          `}
          <div class="flex flex-wrap items-center gap-2">
            <span class="inline-flex items-center gap-1 rounded-md bg-surface-container px-2 py-0.5 text-[11px] font-bold text-on-surface">
              <span class="material-symbols-outlined text-[14px] text-on-surface-variant">inventory_2</span>
              <span>${escapeHtml(order.quantity)} قطعة</span>
            </span>
            ${Number(order.listingPrice || 0) > 0 ? `<span class="inline-flex items-center rounded-md bg-surface-container-low border border-outline-variant/60 px-2 py-0.5 text-[11px] font-bold text-on-surface tabular-nums" dir="ltr">${escapeHtml(Number(order.listingPrice).toLocaleString('en-US'))} ج.م</span>` : ''}
            ${vehicle ? `<span data-preserve-language class="inline-flex items-center gap-1 rounded-md bg-surface-container-low border border-outline-variant/60 px-2 py-0.5 text-[11px] text-on-surface-variant">
              <span class="material-symbols-outlined text-[14px]">directions_car</span>
              <span>${escapeHtml(vehicle)}</span>
            </span>` : ''}
          </div>
          ${order.monitoringNotes ? `<p class="text-[11px] text-on-surface-variant line-clamp-2">${escapeHtml(order.monitoringNotes)}</p>` : ''}
        </div>
        ${deliveredDate ? `<div class="flex items-center justify-between gap-2 rounded-xl bg-surface-container-low border border-outline-variant/70 px-3 py-2 text-xs text-on-surface-variant">
          <span class="inline-flex items-center gap-1.5 font-bold text-on-surface-variant"><span class="material-symbols-outlined text-[15px]" aria-hidden="true">task_alt</span><span>تاريخ ووقت التسليم</span></span>
          <strong class="font-bold tabular-nums" dir="auto" data-order-delivered-at>${escapeHtml(deliveredDate)}</strong>
        </div>` : ''}
        <div class="rounded-xl border border-outline-variant/70 bg-surface-container-low/70 p-3 flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-9 h-9 rounded-full bg-surface-container flex items-center justify-center shrink-0 text-on-surface-variant">
              <span class="material-symbols-outlined text-[18px]">person</span>
            </div>
            <div class="min-w-0">
              <span class="text-[11px] text-on-surface-variant block font-medium">المشتري</span>
              <div class="flex items-center gap-1.5 flex-wrap">
                <strong data-preserve-language class="text-sm font-bold text-on-surface truncate">${escapeHtml(order.buyerName)}</strong>
                ${buyerRatingBadge}
              </div>
              ${buyerPhone ? `<span class="text-xs text-on-surface-variant font-normal block" dir="ltr">${escapeHtml(buyerPhone)}</span>` : ''}
            </div>
          </div>
          ${buyerPhone && canCallBuyer ? `<a href="tel:${encodeURIComponent(buyerTel)}" class="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-white px-3 py-2 text-xs font-bold text-on-surface hover:bg-surface-container active:scale-95 transition-all" aria-label="اتصل بالمشتري ${escapeHtml(order.buyerName || '')}" title="اتصل بالمشتري">
            <span class="material-symbols-outlined text-[16px]">call</span>
            <span>اتصال</span>
          </a>` : ''}
        </div>
        ${mobileActions}
      </article>`;
    }).join('');

    const desktopRows = currentOrders.map(order => {
      const orderNumber = getOrderNumber(order);
      const statusMeta = resolveSellerOrderStatus(order);
      const status = escapeHtml(statusMeta.label);
      const statusDot = statusMeta.dot;
      const listingHref = `/product_info_page?id=${encodeURIComponent(order.listingId || '')}`;
      const buyerPhone = String(order.buyerContact || '').trim();
      const buyerTel = buyerPhone.replace(/[^\d+]/g, '');
      const canCallBuyer = /^\+?\d{7,15}$/.test(buyerTel);
      const vehicle = typeof formatVehicleDisplay === 'function'
        ? formatVehicleDisplay({ make: order.listingMake, model: order.listingModel, year: order.listingYear })
        : [order.listingMake, order.listingModel, order.listingYear].filter(Boolean).join(' ');
      const buyerSummary = order.buyerId ? safeBuyerSummariesMap[order.buyerId] : null;
      const buyerRatingBadge = buyerSummary && buyerSummary.count > 0
        ? `<span class="mt-1 inline-flex items-center gap-0.5 rounded-md bg-surface-container border border-outline-variant px-1.5 py-0.5 text-[11px] font-bold text-on-surface-variant" dir="ltr" title="تقييم المشتري">★ ${Number(buyerSummary.average).toFixed(1)} (${buyerSummary.count})</span>`
        : '';
      const existingBuyerRating = safeBuyerRatingsMap[order.id];
      const completedBuyerRatingDesktop = checkOrderEligibleForRating(order)
        ? existingBuyerRating
          ? `<div class="inline-flex items-center gap-1.5 text-xs font-bold text-on-surface">${safeRenderStars(existingBuyerRating.rating, { sizeClass: 'text-[15px]' })} <span dir="ltr">${escapeHtml(existingBuyerRating.rating)}/5</span></div>`
          : order.buyerId
            ? `<button data-open-rate-buyer="${escapeHtml(order.id)}" type="button" class="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-white px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50 transition-colors cursor-pointer"><span class="material-symbols-outlined text-[15px]" style="font-variation-settings:'FILL' 1;">star</span><span>قيّم المشتري</span></button>`
            : ''
        : '';
      const safeInspectionPhotos = (list) => (typeof sanitizeInspectionPhotoList === 'function'
        ? sanitizeInspectionPhotoList(list)
        : (Array.isArray(list) ? list : []));
      const safeInspectionVideo = (url) => (typeof sanitizeInspectionMediaUrl === 'function'
        ? sanitizeInspectionMediaUrl(url, { allowVideoDataUrl: true })
        : '');
      const inspectionPhotos = safeInspectionPhotos(order.inspectionPhotos || []);
      const hasInspectionVideo = Boolean(safeInspectionVideo(order.inspectionVideoUrl));
      const hasAnyProofMedia = inspectionPhotos.length > 0 || hasInspectionVideo;
      const isReshootNeeded = order.visualStatus === 'reshoot_requested';
      const captureButtonLabel = !hasAnyProofMedia
        ? 'صوّر القطعة للمشتري'
        : isReshootNeeded
          ? 'إعادة تصوير القطعة'
          : 'عرض وإرسال الصور للمشتري';
      const isShipped = String(order.shippingStatus || '').trim().toLowerCase() === 'in_transit';
      const canMarkShipped = !isShipped && !(order.manualCheckout && order.manualCheckout.enabled);

      const cancelIconAction = label => `<button data-order-action="cancelled" data-id="${escapeHtml(order.id)}" class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-outline-variant bg-white text-on-surface-variant hover:bg-red-50 hover:text-red-700 cursor-pointer" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">
        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
      </button>`;

      const hasSellerSentProof = !isReshootNeeded && (
        hasAnyProofMedia ||
        order.visualStatus === 'pending_buyer_approval' ||
        order.visualStatus === 'buyer_approved'
      );
      const sentPhotoLabel = inspectionPhotos.length > 0
        ? (inspectionPhotos.length === 1 ? 'صورة واحدة' : inspectionPhotos.length === 2 ? 'صورتين' : `${inspectionPhotos.length} صور`)
        : '';
      const sentPriceNum = Number(order.listingPrice || 0);
      const sentPackageLabels = { small: 'طرد صغير', medium: 'طرد متوسط', large: 'طرد كبير' };
      const sentPackageLabel = sentPackageLabels[String(order.manualCheckout?.packageSize || order.packageSize || '').trim().toLowerCase()] || '';
      const sentMediaParts = [
        sentPhotoLabel,
        hasInspectionVideo ? 'فيديو' : '',
        sentPriceNum > 0 ? `${sentPriceNum.toLocaleString('en-US')} ج.م` : '',
        sentPackageLabel
      ].filter(Boolean);
      const sentSummaryText = sentMediaParts.length > 0
        ? `تم الإرسال: ${sentMediaParts.join(' · ')}`
        : 'تم إرسال المعاينة للمشتري';

      const actions = order.status === 'pending'
        ? hasSellerSentProof
          ? `<div class="flex flex-wrap items-center gap-1.5">
               <button type="button" data-open-visual-links="${escapeHtml(order.id)}" class="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-outline-variant bg-surface-container-low px-2.5 py-1 text-xs font-bold text-on-surface hover:bg-surface-container transition-colors cursor-pointer" aria-label="${escapeHtml(sentSummaryText)}" title="عرض ما تم إرساله للمشتري">
                 <span class="material-symbols-outlined text-[15px] text-on-surface-variant shrink-0" aria-hidden="true">photo_library</span>
                 <span class="text-start leading-snug">${escapeHtml(sentSummaryText)}</span>
               </button>
               ${cancelIconAction('إلغاء الطلب')}
             </div>`
          : `<div class="flex flex-wrap items-center gap-1.5">
               <button data-order-action="accepted" data-id="${escapeHtml(order.id)}" class="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer" aria-label="قبول الطلب وتصوير القطعة" title="قبول الطلب وتصوير القطعة">
                 <span class="material-symbols-outlined text-[15px]" aria-hidden="true">photo_camera</span>
                 <span>قبول وتصوير</span>
               </button>
               ${cancelIconAction('إلغاء الطلب')}
             </div>`
        : order.status === 'accepted'
          ? `<div class="flex flex-wrap items-center gap-1.5">
               ${hasAnyProofMedia && !isReshootNeeded
                 ? `<button type="button" data-open-visual-links="${escapeHtml(order.id)}" class="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-outline-variant bg-white px-2 text-xs font-bold text-zinc-800 hover:bg-zinc-50 cursor-pointer" aria-label="عرض صور المعاينة" title="عرض صور المعاينة">
                      <span class="material-symbols-outlined text-[16px]" aria-hidden="true">visibility</span>
                      <span>الصور</span>
                    </button>`
                 : order.directCheckout
                   ? `<button type="button" data-open-visual-links="${escapeHtml(order.id)}" class="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-outline-variant bg-white px-2 text-xs font-bold text-zinc-800 hover:bg-zinc-50 cursor-pointer" title="إضافة صور إذا طلبها المشتري">
                        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">photo_camera</span>
                        <span>صور (اختياري)</span>
                      </button>`
                   : `<button type="button" data-open-visual-links="${escapeHtml(order.id)}" class="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-zinc-900 px-2 text-xs font-bold text-white hover:bg-zinc-800 cursor-pointer" title="${escapeHtml(captureButtonLabel)}">
                        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">photo_camera</span>
                        <span>${isReshootNeeded ? 'إعادة تصوير' : 'صوّر القطعة'}</span>
                      </button>`}
               ${order.manualCheckout?.enabled && order.manualCheckout?.paidAt && !order.manualCheckout?.shipmentStartedAt
                 ? `<button type="button" data-open-visual-links="${escapeHtml(order.id)}" class="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-emerald-700 px-2.5 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer">
                      <span class="material-symbols-outlined text-[15px]" aria-hidden="true">local_shipping</span>
                      <span>إضافة رقم الشحنة</span>
                    </button>`
                 : canMarkShipped
                 ? `<button data-order-action="shipped" data-id="${escapeHtml(order.id)}" class="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-emerald-700 px-2.5 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer" aria-label="تأكيد شحن الطلب" title="تأكيد شحن الطلب">
                      <span class="material-symbols-outlined text-[15px]" aria-hidden="true">local_shipping</span>
                      <span>تم الشحن</span>
                    </button>`
                 : `<button data-order-action="delivered" data-id="${escapeHtml(order.id)}" class="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-emerald-700 px-2.5 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer">
                      <span class="material-symbols-outlined text-[15px]" aria-hidden="true">done_all</span>
                      <span>تأكيد التسليم</span>
                    </button>`}
               ${cancelIconAction('إلغاء الطلب وإرجاع المخزون')}
             </div>`
          : completedBuyerRatingDesktop;
      const deliveredDate = resolveDeliveredDate(order);
      return `<tr class="align-middle">
        <td class="min-w-64 px-4 py-3">
          ${order.listingId ? `
            <a data-preserve-language class="font-bold text-on-surface hover:text-emerald-800 hover:underline leading-snug block" href="${listingHref}">${escapeHtml(order.partName)}</a>
          ` : `
            <span data-preserve-language class="font-bold text-on-surface leading-snug block">${escapeHtml(order.partName)}</span>
          `}
          ${vehicle ? `<span data-preserve-language class="mt-0.5 block text-xs text-on-surface-variant">${escapeHtml(vehicle)}</span>` : ''}
          <div class="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-on-surface-variant">
            <span class="inline-flex items-center gap-1 rounded-md bg-surface-container px-1.5 py-0.5 font-mono font-bold text-on-surface" dir="ltr" title="رقم الطلب"><span class="text-[10px] font-sans font-medium text-on-surface-variant">#</span>${escapeHtml(orderNumber)}</span>
            ${Number(order.listingPrice || 0) > 0 ? `<span class="inline-flex items-center rounded-md bg-surface-container-low border border-outline-variant/60 px-1.5 py-0.5 font-bold text-on-surface tabular-nums" dir="ltr">${escapeHtml(Number(order.listingPrice).toLocaleString('en-US'))} ج.م</span>` : ''}
            <span class="inline-flex items-center gap-1" dir="auto"><span class="material-symbols-outlined text-[12px] text-outline">schedule</span><span>${escapeHtml(formatOrderDate(order.createdAt, document.documentElement.lang))}</span></span>
          </div>
          ${order.monitoringNotes ? `<p class="mt-1 text-[11px] text-on-surface-variant line-clamp-1" title="${escapeHtml(order.monitoringNotes)}">${escapeHtml(order.monitoringNotes)}</p>` : ''}
        </td>
        <td class="whitespace-nowrap px-4 py-3 text-center"><strong>${escapeHtml(order.quantity)} قطعة</strong></td>
        <td class="min-w-44 px-4 py-3"><div class="flex flex-col items-center text-center"><strong data-preserve-language>${escapeHtml(order.buyerName)}</strong>${buyerRatingBadge}${buyerPhone ? `<div class="mt-1 flex items-center justify-center gap-1" dir="rtl">${canCallBuyer ? `<a href="tel:${encodeURIComponent(buyerTel)}" class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-container text-on-surface-variant hover:bg-surface-container-high" aria-label="اتصل بالمشتري ${escapeHtml(order.buyerName || '')}" title="اتصل بالمشتري"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">call</span></a>` : ''}<span class="font-normal" dir="ltr">${escapeHtml(buyerPhone)}</span></div>` : ''}</div></td>
        <td class="whitespace-nowrap px-4 py-3 text-center">
          <div class="flex flex-col items-center gap-1">
            <span class="inline-flex items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container px-3 py-1 text-xs font-bold text-on-surface">
              <span class="inline-block rounded-full ${statusDot}" style="width:7px;height:7px" aria-hidden="true"></span>
              <span>${status}</span>
            </span>
            ${deliveredDate ? `<span class="inline-flex items-center gap-1 text-[11px] font-medium text-on-surface-variant tabular-nums" dir="auto" data-order-delivered-at title="تاريخ ووقت التسليم"><span class="material-symbols-outlined text-[13px]" aria-hidden="true">task_alt</span><span>${escapeHtml(deliveredDate)}</span></span>` : ''}
          </div>
        </td>
        <td class="px-4 py-3"><div class="flex flex-wrap items-center gap-1.5">${actions || '<span class="text-xs text-on-surface-variant">—</span>'}</div></td>
      </tr>`;
    }).join('');
    container.innerHTML = `
      <!-- Mobile / Responsive View: Interactive Order Cards (no horizontal scroll) -->
      <div class="block lg:hidden divide-y divide-outline-variant">
        ${mobileCards}
      </div>
      <!-- Desktop View: Full Data Table -->
      <div class="hidden lg:block overflow-x-auto">
        <table class="w-full min-w-[760px] text-sm">
          <thead class="bg-surface-container-low text-on-surface-variant"><tr class="text-right text-xs font-bold">
            <th scope="col" class="px-4 py-3 text-start">الطلب</th>
            <th scope="col" class="px-4 py-3 text-center">الكمية</th>
            <th scope="col" class="px-4 py-3 text-center">المشتري</th>
            <th scope="col" class="px-4 py-3 text-center">حالة الطلب</th>
            <th scope="col" class="px-4 py-3">تأكيد</th>
          </tr></thead>
          <tbody class="divide-y divide-outline-variant">${desktopRows}</tbody>
        </table>
      </div>`;
  }


  const ordersList = document.getElementById('seller-orders-list');
  const orderConfirmationDialog = document.getElementById('seller-order-confirmation');
  const orderConfirmationForm = orderConfirmationDialog?.querySelector('form');
  const orderConfirmationButton = document.getElementById('seller-order-confirm');
  const orderConfirmationCancelButton = document.getElementById('seller-order-cancel');
  let confirmingOrderAction = null;

  function openOrderConfirmation(orderId, nextStatus) {
    const order = state.sellerOrders.find(item => item.id === orderId);
    if (!order || !orderConfirmationDialog || !orderConfirmationButton) return;

    confirmingOrderAction = { orderId, nextStatus };
    const orderNumber = getOrderNumber(order);
    const isCancelling = nextStatus === 'cancelled';
    const isPendingCancellation = isCancelling && order.status === 'pending';
    document.getElementById('seller-order-confirmation-title').textContent =
      isCancelling ? 'تأكيد إلغاء الطلب' : 'تأكيد تسليم الطلب';
    document.getElementById('seller-order-confirmation-message').textContent = isCancelling
      ? isPendingCancellation
        ? `هل تؤكد إلغاء طلب "${orderNumber}" (${order.quantity || ''} قطعة من "${order.partName || 'الطلب'}") قبل قبوله؟ لم يتم حجز أي كمية، ولن يتغير المخزون.`
        : `هل تؤكد إلغاء طلب "${orderNumber}" (${order.quantity || ''} قطعة من "${order.partName || 'الطلب'}")؟ سيتم إرجاع الكمية المحجوزة إلى المخزون وإبلاغ المشتري.`
      : `هل تؤكد تسليم طلب "${orderNumber}" (${order.quantity || ''} قطعة من "${order.partName || 'الطلب'}") للمشتري؟ سيتم خصم الكمية المحجوزة من إجمالي مخزونك.`;
    orderConfirmationButton.textContent = isCancelling ? 'نعم، ألغِ الطلب' : 'نعم، تم التسليم';
    orderConfirmationButton.className = isCancelling
      ? 'rounded-lg bg-red-700 px-4 py-2 text-sm font-bold text-white hover:bg-red-800'
      : 'rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800';
    if (!orderConfirmationDialog.open) orderConfirmationDialog.showModal();
  }

  const sellerRateBuyerDialog = document.getElementById('seller-rate-buyer-modal');
  const sellerRateBuyerForm = document.getElementById('seller-rate-buyer-form');
  const sellerRateBuyerContext = document.getElementById('seller-rate-buyer-context');
  const sellerRateBuyerLabel = document.getElementById('seller-rate-buyer-label');
  const sellerRateBuyerError = document.getElementById('seller-rate-buyer-error');
  const sellerRateBuyerSubmit = document.getElementById('seller-rate-buyer-submit');
  const sellerRateBuyerStarButtons = Array.from(document.querySelectorAll('[data-seller-buyer-star]'));

  function updateSellerBuyerStars(score) {
    state.selectedBuyerRatingScore = score;
    sellerRateBuyerStarButtons.forEach(btn => {
      const val = Number(btn.getAttribute('data-seller-buyer-star'));
      const active = val <= score;
      btn.setAttribute('aria-pressed', String(val === score));
      btn.className = active
        ? 'inline-flex h-12 w-12 items-center justify-center rounded-xl border border-amber-400 bg-amber-50 text-amber-500 transition-colors cursor-pointer'
        : 'inline-flex h-12 w-12 items-center justify-center rounded-xl border border-outline-variant bg-surface-container-low text-slate-300 hover:border-amber-400 hover:bg-amber-50 transition-colors cursor-pointer';
    });
    if (sellerRateBuyerLabel) {
      sellerRateBuyerLabel.textContent = score ? `${score} / 5 — ${getRatingLabel(score, document.documentElement.lang)}` : '';
    }
  }

  sellerRateBuyerStarButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      updateSellerBuyerStars(Number(btn.getAttribute('data-seller-buyer-star')));
    });
  });

  function closeSellerRateBuyerDialog() {
    state.activeBuyerRatingOrder = null;
    if (sellerRateBuyerDialog?.open) sellerRateBuyerDialog.close();
  }

  document.getElementById('seller-rate-buyer-close')?.addEventListener('click', closeSellerRateBuyerDialog);
  document.getElementById('seller-rate-buyer-cancel')?.addEventListener('click', closeSellerRateBuyerDialog);

  function openSellerRateBuyerDialog(orderId) {
    const order = state.sellerOrders.find(item => item.id === orderId);
    if (!order || !sellerRateBuyerDialog) return;
    state.activeBuyerRatingOrder = order;
    updateSellerBuyerStars(0);
    if (sellerRateBuyerError) {
      sellerRateBuyerError.classList.add('hidden');
      sellerRateBuyerError.textContent = '';
    }
    if (sellerRateBuyerContext) {
      sellerRateBuyerContext.textContent = `${order.buyerName || 'المشتري'} — ${order.partName || 'قطعة غيار'}`;
    }
    if (!sellerRateBuyerDialog.open) sellerRateBuyerDialog.showModal();
  }

  sellerRateBuyerForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!state.activeBuyerRatingOrder) return;
    if (state.selectedBuyerRatingScore < 1 || state.selectedBuyerRatingScore > 5) {
      sellerRateBuyerError.textContent = 'يرجى اختيار التقييم من 1 إلى 5 نجوم.';
      sellerRateBuyerError.classList.remove('hidden');
      return;
    }
    sellerRateBuyerSubmit.disabled = true;
    sellerRateBuyerSubmit.textContent = 'جارٍ الحفظ...';
    sellerRateBuyerError.classList.add('hidden');
    try {
      const result = await submitBuyerRating({
        orderId: state.activeBuyerRatingOrder.id,
        rating: state.selectedBuyerRatingScore
      });
      if (result?.rating) {
        state.buyerRatingsByOrderId[state.activeBuyerRatingOrder.id] = result.rating;
      }
      if (result?.summary && state.activeBuyerRatingOrder.buyerId) {
        state.buyerSummariesById[state.activeBuyerRatingOrder.buyerId] = result.summary;
      }
      closeSellerRateBuyerDialog();
      renderOrders();
      showToast('تم حفظ تقييم المشتري بنجاح.', 'success');
    } catch (err) {
      sellerRateBuyerError.textContent = err?.message || 'تعذر حفظ تقييم المشتري.';
      sellerRateBuyerError.classList.remove('hidden');
    } finally {
      sellerRateBuyerSubmit.disabled = false;
      sellerRateBuyerSubmit.textContent = 'حفظ التقييم';
    }
  });


  ordersList?.addEventListener('click', event => {
    const visualBtn = event.target.closest('button[data-open-visual-links]');
    if (visualBtn) {
      event.preventDefault();
      openVisualLinksDialog(visualBtn.getAttribute('data-open-visual-links'));
      return;
    }
    const rateBtn = event.target.closest('button[data-open-rate-buyer]');
    if (rateBtn) {
      event.preventDefault();
      openSellerRateBuyerDialog(rateBtn.getAttribute('data-open-rate-buyer'));
    }
  });

  async function applyOrderStatus(orderId, nextStatus, button) {
    if (button) button.disabled = true;
    try {
      const result = await updateOrderStatus(orderId, nextStatus);
      const order = state.sellerOrders.find(item => item.id === orderId);
      const prevStatus = order?.status || '';
      if (order) {
        order.status = nextStatus;
        if (nextStatus === 'delivered' || nextStatus === 'cancelled') order.stockReserved = false;
        order.updatedAt = result.order?.updatedAt || new Date().toISOString();
        if (nextStatus === 'delivered') {
          order.deliveredAt = result.order?.deliveredAt || order.updatedAt;
        }
      }
      if (result.remainingQuantity !== null) {
        const listingId = result.order?.listingId || order?.listingId;
        const listing = state.allListings.find(item => item.id === listingId);
        if (listing) {
          listing.quantity = result.remainingQuantity;
          listing.reservedQuantity = result.remainingReserved;
          listing.isAvailable = result.remainingAvailable > 0;
        }
        updateKPIs();
        renderTable();
      }
      renderOrders();
      const stockTracked = result.stockTracked !== false && result.remainingQuantity !== null;
      showToast(nextStatus === 'accepted'
        ? stockTracked
          ? 'تم قبول الطلب وحجز الكمية — صوّر القطعة للمشتري الآن.'
          : 'تم قبول الطلب — صوّر القطعة للمشتري الآن.'
        : nextStatus === 'declined' ? 'تم رفض الطلب.'
          : nextStatus === 'cancelled' ? (prevStatus === 'pending' || !stockTracked)
            ? 'تم إلغاء الطلب بنجاح.'
            : 'تم إلغاء الطلب وإرجاع الكمية إلى المخزون.'
            : stockTracked
              ? 'تم تأكيد التسليم وخصم الكمية من المخزون.'
              : 'تم تأكيد تسليم الطلب بنجاح.');
      if (nextStatus === 'accepted') {
        openVisualLinksDialog(orderId, { justAccepted: true });
      }
      return true;
    } catch (err) {
      console.error('Failed to update order:', err);
      showToast('تعذر تحديث حالة الطلب: ' + err.message, 'error');
      if (button) button.disabled = false;
      return false;
    }
  }

  async function applyOrderShipping(orderId, button) {
    if (button) button.disabled = true;
    try {
      const result = await updateOrderShippingStatus(orderId, 'in_transit');
      const order = state.sellerOrders.find(item => item.id === orderId);
      if (order) {
        order.shippingStatus = 'in_transit';
        order.updatedAt = result.order?.updatedAt || new Date().toISOString();
      }
      renderOrders();
      showToast('تم تأكيد شحن الطلب — بانتظار تأكيد التسليم.');
      return true;
    } catch (err) {
      console.error('Failed to mark order shipped:', err);
      showToast('تعذر تحديث حالة الشحن: ' + err.message, 'error');
      if (button) button.disabled = false;
      return false;
    }
  }

  ordersList?.addEventListener('click', async event => {
    const button = event.target.closest('button[data-order-action]');
    if (!button) return;
    const orderId = button.dataset.id;
    const nextStatus = button.dataset.orderAction;
    if (!orderId || !nextStatus) return;

    if (nextStatus === 'shipped') {
      await applyOrderShipping(orderId, button);
      return;
    }
    if (nextStatus === 'cancelled') {
      openOrderConfirmation(orderId, nextStatus);
      return;
    }
    if (nextStatus === 'delivered') {
      openOrderConfirmation(orderId, nextStatus);
      return;
    }
    await applyOrderStatus(orderId, nextStatus, button);
  });

  orderConfirmationCancelButton?.addEventListener('click', () => {
    confirmingOrderAction = null;
    orderConfirmationDialog?.close();
  });
  orderConfirmationDialog?.addEventListener('click', event => {
    if (event.target === orderConfirmationDialog) {
      confirmingOrderAction = null;
      orderConfirmationDialog.close();
    }
  });
  orderConfirmationForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!confirmingOrderAction || !orderConfirmationButton) return;
    const { orderId, nextStatus } = confirmingOrderAction;
    orderConfirmationButton.disabled = true;
    orderConfirmationButton.textContent = nextStatus === 'cancelled' ? 'جارٍ إلغاء الطلب...' : 'جارٍ تأكيد التسليم...';
    const success = await applyOrderStatus(orderId, nextStatus, null);
    if (success) {
      confirmingOrderAction = null;
      orderConfirmationDialog.close();
    }
    orderConfirmationButton.disabled = false;
    orderConfirmationButton.textContent = nextStatus === 'cancelled' ? 'نعم، ألغِ الطلب' : 'نعم، تم التسليم';
  });


  return {
    syncOrdersSubmenuState,
    syncPendingNotificationsBadges,
    renderAssignedSpecialRequests,
    loadAssignedSpecialRequests,
    refreshSellerOrderRatings,
    mergeVisualMetaIntoOrder,
    refreshSellerMonthlyRoiStats,
    appendCreatedSellerOrder,
    loadOrders,
    renderOrders,
    openOrderConfirmation,
    openSellerRateBuyerDialog
  };

}
