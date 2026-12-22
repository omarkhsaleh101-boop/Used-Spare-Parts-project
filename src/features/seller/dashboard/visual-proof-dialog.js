import { supabase } from '/src/features/auth/auth-api.js';
import { apiUrl } from '/src/shared/lib/api-client.js';
import { escapeHtml, sanitizeImageUrl } from '/src/shared/lib/html-utils.js';
import { getOrderNumber } from '/src/features/orders/order-number.js';
import { formatVehicleDisplay } from '/src/features/listings/vehicle-catalog.js';
import { blobToDataUrl, compressImage, imageExtensionForType } from '/src/shared/lib/image-compress.js';
import { formatEngineCCLabel } from '/src/data/engineDisplacements.js';
import {
  MIN_INSPECTION_PHOTOS,
  MAX_INSPECTION_PHOTOS,
  MAX_INSPECTION_PHOTO_DATA_URL_LENGTH,
  MAX_INSPECTION_VIDEO_BYTES,
  getVisualStatusMeta,
  normalizeVisualStatus,
  sanitizeInspectionMediaUrl,
  sanitizeInspectionPhotoList
} from '/src/features/orders/order-visual-proof.js';

export function createVisualProofDialogController({ state, showToast, renderOrders, renderTable, refreshSellerMonthlyRoiStats, syncPendingNotificationsBadges }) {

  const visualLinksDialog = document.getElementById('seller-visual-links-modal');
  const visualAcceptedBanner = document.getElementById('seller-visual-accepted-banner');
  const visualPhotoCameraInput = document.getElementById('seller-visual-photo-camera');
  const visualPhotoGalleryInput = document.getElementById('seller-visual-photo-gallery');
  const visualVideoCameraInput = document.getElementById('seller-visual-video-camera');
  const visualVideoGalleryInput = document.getElementById('seller-visual-video-gallery');
  const visualUploadProgressEl = document.getElementById('seller-visual-upload-progress');
  const visualUploadProgressTextEl = document.getElementById('seller-visual-upload-progress-text');
  const visualPhotoCountEl = document.getElementById('seller-visual-photo-count');
  const visualRequirementHintEl = document.getElementById('seller-visual-requirement-hint');
  const visualSaveBtn = document.getElementById('seller-visual-save-btn');
  const visualSaveBtnLabel = document.getElementById('seller-visual-save-btn-label');
  const visualBuyerSection = document.getElementById('seller-visual-buyer-section');
  const visualKeepPhotosBox = document.getElementById('seller-visual-keep-photos-box');
  const visualKeepPromptBanner = document.getElementById('seller-visual-keep-prompt-banner');

  let activeVisualLinksOrderId = '';
  let activeVisualLinksData = null;
  let modalDraftPhotos = [];
  let modalDraftVideoUrl = '';
  let modalDraftPackageSize = '';
  let modalSavedPhotosSet = new Set();
  let modalHasUnsavedChanges = false;
  let modalIsUploading = false;
  let modalIsSaving = false;
  let queueCaptureOrderId = '';
  const dismissedKeepPromptOrderIds = new Set();
  const MEDIA_QUEUE_DISMISS_STORAGE_KEY = 'souq_seller_media_queue_dismissed_v1';
  const dismissedMediaQueueEntries = (() => {
    try {
      const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(MEDIA_QUEUE_DISMISS_STORAGE_KEY) : null;
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string') : []);
    } catch {
      return new Set();
    }
  })();

  function saveDismissedMediaQueueEntries() {
    try {
      if (typeof sessionStorage === 'undefined') return;
      sessionStorage.setItem(MEDIA_QUEUE_DISMISS_STORAGE_KEY, JSON.stringify(Array.from(dismissedMediaQueueEntries)));
    } catch {
      // Ignore storage quota or sandbox restrictions
    }
  }

  function getPendingMediaQueueOrders() {
    return (Array.isArray(state.sellerOrders) ? state.sellerOrders : []).filter(order =>
      !order.directCheckout &&
      ['pending', 'accepted'].includes(order.status) &&
      ['awaiting_capture', 'reshoot_requested'].includes(normalizeVisualStatus(order.visualStatus))
    );
  }

  function renderMediaQueue() {
    const section = document.getElementById('seller-media-queue');
    const list = document.getElementById('seller-media-queue-list');
    if (!section || !list) return;
    const isEn = document.documentElement.lang === 'en';
    const pending = state.sellerOrders.filter(order =>
      !order.directCheckout &&
      ['pending', 'accepted'].includes(order.status) &&
      ['awaiting_capture', 'reshoot_requested'].includes(normalizeVisualStatus(order.visualStatus))
    ).sort((a, b) => {
      const requestTime = order => {
        const date = order.visualStatus === 'reshoot_requested'
          ? (order.buyerDecisionAt || order.visualUpdatedAt || order.createdAt)
          : order.createdAt;
        return Date.parse(date) || 0;
      };
      return requestTime(b) - requestTime(a);
    });
    const dismissedSet = typeof dismissedMediaQueueEntries !== 'undefined' ? dismissedMediaQueueEntries : null;
    const hasUndismissedPending = !dismissedSet || pending.some(
      order => !dismissedSet.has(`${order.id}:${normalizeVisualStatus(order.visualStatus)}`)
    );
    section.classList.toggle('hidden', pending.length === 0 || !hasUndismissedPending);
    document.getElementById('seller-media-queue-title').textContent = isEn
      ? `Photo requests awaiting response (${pending.length})`
      : `طلبات صور بانتظار الرد (${pending.length})`;
    document.getElementById('seller-media-queue-hint').textContent = isEn
      ? 'Capture at least two photos or a short video, then save them for the buyer. Accept new orders separately.'
      : 'صوّر صورتين على الأقل أو فيديو قصير، ثم احفظها للمشتري. قبول الطلبات الجديدة يتم بشكل منفصل.';
    const cancelAllBtn = document.getElementById('seller-media-queue-cancel-all');
    if (cancelAllBtn) {
      cancelAllBtn.classList.toggle('hidden', pending.length <= 1);
      cancelAllBtn.classList.toggle('inline-flex', pending.length > 1);
      cancelAllBtn.textContent = isEn ? 'Cancel all' : 'إلغاء الكل';
      cancelAllBtn.setAttribute('aria-label', isEn ? 'Cancel all photo requests' : 'إلغاء جميع طلبات التصوير');
    }
    const dismissBtn = document.getElementById('seller-media-queue-dismiss');
    if (dismissBtn) {
      const dismissLabel = isEn ? 'Hide photo requests banner' : 'إخفاء تنبيه طلبات الصور';
      dismissBtn.setAttribute('aria-label', dismissLabel);
      dismissBtn.setAttribute('title', dismissLabel);
    }
    list.innerHTML = pending.map(order => {
      const vehicle = formatVehicleDisplay({ make: order.listingMake, model: order.listingModel, year: order.listingYear });
      const cc = formatEngineCCLabel(order.listingEngineCC, isEn ? 'en' : 'ar') || (isEn ? 'Engine CC not specified' : 'سعة المحرك غير محددة');
      const details = [vehicle || (isEn ? 'Vehicle not specified' : 'السيارة غير محددة'), cc].join(' — ');
      return `<div class="flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg border border-amber-200 bg-white p-3">
        <div class="min-w-0 flex-1">
          <p class="text-sm font-extrabold text-slate-900" data-preserve-language>${escapeHtml(order.partName || (isEn ? 'Part not specified' : 'القطعة غير محددة'))}</p>
          <p class="text-xs text-slate-700" data-preserve-language>${escapeHtml(details)}</p>
          ${order.visualStatus === 'reshoot_requested' ? `<p class="text-xs font-bold text-rose-700">${isEn ? 'Reshoot requested' : 'مطلوب إعادة التصوير'}</p>` : ''}
        </div>
        <div class="flex flex-col sm:flex-row gap-2 sm:ml-auto">
          <button type="button" data-queue-capture="${escapeHtml(order.id)}" class="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-bold text-white hover:bg-zinc-800 cursor-pointer">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">photo_camera</span>
            <span>${isEn ? 'Capture and upload now' : 'تصوير ورفع الآن'}</span>
          </button>
          <button type="button" data-queue-cancel="${escapeHtml(order.id)}" class="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-bold text-red-700 hover:bg-red-50 cursor-pointer" title="${isEn ? 'Cancel photo request' : 'إلغاء طلب التصوير'}">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">cancel</span>
            <span>${isEn ? 'Cancel request' : 'إلغاء الطلب'}</span>
          </button>
        </div>
      </div>`;
    }).join('');
  }

  const mediaQueueConfirmDialog = document.getElementById('seller-media-queue-confirmation');
  const mediaQueueConfirmForm = mediaQueueConfirmDialog?.querySelector('form');
  const mediaQueueConfirmTitle = document.getElementById('seller-media-queue-confirmation-title');
  const mediaQueueConfirmMessage = document.getElementById('seller-media-queue-confirmation-message');
  const mediaQueueConfirmCancel = document.getElementById('seller-media-queue-confirm-cancel');
  const mediaQueueConfirmSubmit = document.getElementById('seller-media-queue-confirm-submit');
  let pendingCancelVisualOrderIds = [];
  let isCancellingVisualQueue = false;

  function dismissMediaQueueBanner() {
    const pending = getPendingMediaQueueOrders();
    pending.forEach(order => {
      dismissedMediaQueueEntries.add(`${order.id}:${normalizeVisualStatus(order.visualStatus)}`);
    });
    saveDismissedMediaQueueEntries();
    renderMediaQueue();
    const isEn = document.documentElement.lang === 'en';
    showToast(isEn ? 'Photo requests banner hidden.' : 'تم إخفاء تنبيه طلبات الصور.', 'success');
  }

  function openCancelVisualRequestConfirmation(orderIds) {
    const ids = (Array.isArray(orderIds) ? orderIds : [orderIds])
      .map(id => String(id || '').trim())
      .filter(Boolean);
    if (ids.length === 0 || isCancellingVisualQueue) return;
    pendingCancelVisualOrderIds = ids;

    if (!mediaQueueConfirmDialog || !mediaQueueConfirmSubmit) {
      executeCancelVisualRequests(ids);
      return;
    }

    const isEn = document.documentElement.lang === 'en';
    const isBulk = ids.length > 1;
    const singleOrder = !isBulk ? state.sellerOrders.find(item => item.id === ids[0]) : null;
    if (mediaQueueConfirmTitle) {
      mediaQueueConfirmTitle.textContent = isBulk
        ? (isEn ? 'Cancel all photo requests' : 'إلغاء جميع طلبات التصوير')
        : (isEn ? 'Confirm photo request cancellation' : 'تأكيد إلغاء طلب التصوير');
    }
    if (mediaQueueConfirmMessage) {
      const partLabel = singleOrder?.partName || (isEn ? 'this part' : 'هذه القطعة');
      mediaQueueConfirmMessage.textContent = isBulk
        ? (isEn
            ? `Cancel all ${ids.length} pending photo requests? The banner will close without cancelling the underlying orders.`
            : `هل تريد إلغاء جميع طلبات التصوير المعلقة (${ids.length})؟ سيختفي التنبيه ولن تُلغى طلبات الشراء.`)
        : (isEn
            ? `Cancel the photo request for "${partLabel}"? It will be removed from the photo queue without cancelling the order.`
            : `هل تريد إلغاء طلب التصوير للقطعة "${partLabel}"؟ سيتم إزالته من قائمة التصوير دون إلغاء طلب الشراء.`);
    }
    if (mediaQueueConfirmCancel) {
      mediaQueueConfirmCancel.textContent = isEn ? 'Back' : 'رجوع';
    }
    mediaQueueConfirmSubmit.textContent = isBulk
      ? (isEn ? 'Yes, cancel all' : 'نعم، ألغِ الكل')
      : (isEn ? 'Yes, cancel request' : 'نعم، ألغِ الطلب');
    mediaQueueConfirmSubmit.disabled = false;
    if (!mediaQueueConfirmDialog.open) mediaQueueConfirmDialog.showModal();
  }

  async function executeCancelVisualRequests(orderIds) {
    const ids = (Array.isArray(orderIds) ? orderIds : [orderIds])
      .map(id => String(id || '').trim())
      .filter(Boolean);
    if (ids.length === 0 || isCancellingVisualQueue) return false;

    const isEn = document.documentElement.lang === 'en';
    isCancellingVisualQueue = true;

    const cancelButtons = typeof document.querySelectorAll === 'function'
      ? Array.from(document.querySelectorAll('button[data-queue-cancel]'))
      : [];
    const affectedButtons = cancelButtons.filter(btn => ids.includes(btn.getAttribute('data-queue-cancel')));
    affectedButtons.forEach(btn => { btn.disabled = true; });
    const cancelAllBtn = document.getElementById('seller-media-queue-cancel-all');
    if (cancelAllBtn) cancelAllBtn.disabled = true;

    try {
      const sessionRes = await supabase?.auth?.getSession?.();
      const token = sessionRes?.data?.session?.access_token || '';
      if (!token) throw new Error(isEn ? 'Please log in with your seller account.' : 'يرجى تسجيل الدخول بحساب التاجر.');

      let cancelledCount = 0;
      let lastError = null;
      const nowIso = new Date().toISOString();

      for (const orderId of ids) {
        try {
          const res = await fetch(apiUrl(`/api/seller/orders/${encodeURIComponent(orderId)}/cancel-visual-request`), {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json'
            }
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(payload?.error || (isEn ? 'Failed to cancel photo request.' : 'تعذر إلغاء طلب التصوير.'));
          }

          const order = state.sellerOrders.find(item => item.id === orderId);
          const updatedAt = payload?.order?.visualUpdatedAt || nowIso;
          if (order) {
            order.visualStatus = 'cancelled_by_seller';
            order.visualUpdatedAt = updatedAt;
          }
          if (typeof state.visualMetaByOrderId === 'object' && state.visualMetaByOrderId) {
            state.visualMetaByOrderId[orderId] = {
              ...(state.visualMetaByOrderId[orderId] || {}),
              visualStatus: 'cancelled_by_seller',
              visualUpdatedAt: updatedAt
            };
          }
          cancelledCount += 1;
        } catch (err) {
          lastError = err;
        }
      }

      if (cancelledCount > 0) {
        renderMediaQueue();
        if (typeof renderOrders === 'function') renderOrders();
        if (typeof syncPendingNotificationsBadges === 'function') syncPendingNotificationsBadges();
      }

      if (lastError) {
        const prefix = cancelledCount > 0
          ? (isEn ? `Cancelled ${cancelledCount} of ${ids.length} requests. ` : `تم إلغاء ${cancelledCount} من أصل ${ids.length} طلبات. `)
          : '';
        showToast(`${prefix}${lastError.message}`, 'error');
        return false;
      }

      const successMessage = ids.length > 1
        ? (isEn ? `Cancelled ${cancelledCount} photo requests successfully.` : `تم إلغاء ${cancelledCount} طلبات تصوير بنجاح.`)
        : (isEn ? 'Photo request cancelled successfully.' : 'تم إلغاء طلب التصوير بنجاح.');
      showToast(successMessage, 'success');
      return true;
    } catch (err) {
      showToast(isEn ? `Failed to cancel: ${err.message}` : `فشل الإلغاء: ${err.message}`, 'error');
      return false;
    } finally {
      isCancellingVisualQueue = false;
      affectedButtons.forEach(btn => { btn.disabled = false; });
      if (cancelAllBtn) cancelAllBtn.disabled = false;
    }
  }

  mediaQueueConfirmCancel?.addEventListener('click', () => {
    pendingCancelVisualOrderIds = [];
    mediaQueueConfirmDialog?.close();
  });

  mediaQueueConfirmDialog?.addEventListener('click', event => {
    if (event.target === mediaQueueConfirmDialog) {
      pendingCancelVisualOrderIds = [];
      mediaQueueConfirmDialog.close();
    }
  });

  mediaQueueConfirmForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (pendingCancelVisualOrderIds.length === 0 || !mediaQueueConfirmSubmit) return;
    const isEn = document.documentElement.lang === 'en';
    const targetIds = [...pendingCancelVisualOrderIds];
    mediaQueueConfirmSubmit.disabled = true;
    mediaQueueConfirmSubmit.textContent = isEn ? 'Cancelling...' : 'جارٍ الإلغاء...';
    const success = await executeCancelVisualRequests(targetIds);
    if (success) {
      pendingCancelVisualOrderIds = [];
      mediaQueueConfirmDialog?.close();
    }
    mediaQueueConfirmSubmit.disabled = false;
    mediaQueueConfirmSubmit.textContent = targetIds.length > 1
      ? (isEn ? 'Yes, cancel all' : 'نعم، ألغِ الكل')
      : (isEn ? 'Yes, cancel request' : 'نعم، ألغِ الطلب');
  });

  document.getElementById('seller-media-queue')?.addEventListener('click', event => {
    const captureButton = event.target.closest('button[data-queue-capture]');
    if (captureButton && !modalIsUploading && !modalIsSaving) {
      const orderId = captureButton.getAttribute('data-queue-capture');
      const order = state.sellerOrders.find(item => item.id === orderId);
      if (order && visualPhotoCameraInput && visualLinksDialog) {
        queueCaptureOrderId = orderId;
        openVisualLinksDialog(orderId);
        visualPhotoCameraInput.click();
      }
      return;
    }

    const cancelButton = event.target.closest('button[data-queue-cancel]');
    if (cancelButton && !modalIsUploading && !modalIsSaving) {
      const orderId = cancelButton.getAttribute('data-queue-cancel');
      openCancelVisualRequestConfirmation([orderId]);
      return;
    }

    if (event.target.closest('#seller-media-queue-cancel-all') && !modalIsUploading && !modalIsSaving) {
      const ids = getPendingMediaQueueOrders().map(order => order.id);
      openCancelVisualRequestConfirmation(ids);
      return;
    }

    if (event.target.closest('#seller-media-queue-dismiss')) {
      dismissMediaQueueBanner();
    }
  });

  function setVisualLinksFeedback(msg, isError = false) {
    const el = document.getElementById('seller-visual-links-feedback');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.textContent = msg;
    el.className = isError ? 'text-xs font-bold text-error' : 'text-xs font-bold text-emerald-700';
    el.classList.remove('hidden');
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function getSelectedKeepPhotosScope() {
    const checked = document.querySelector('input[name="seller-visual-keep-scope"]:checked');
    const val = String(checked?.value || 'similar').trim().toLowerCase();
    return ['similar', 'listing', 'none'].includes(val) ? val : 'similar';
  }

  function syncKeepPhotosPromptVisibility() {
    const order = state.sellerOrders.find(item => item.id === activeVisualLinksOrderId);
    const parentListing = order ? state.allListings.find(l => l.id === order.listingId) : null;
    const parentPhotos = new Set(Array.isArray(parentListing?.photoUrls) ? parentListing.photoUrls : []);
    const savedList = Array.from(modalSavedPhotosSet);
    const hasUnpromotedSavedPhotos = savedList.length > 0 && savedList.some(url => !parentPhotos.has(url));
    const canOfferPostCaptureKeep = !modalHasUnsavedChanges
      && hasUnpromotedSavedPhotos
      && !dismissedKeepPromptOrderIds.has(activeVisualLinksOrderId)
      && (parentPhotos.size < 5);

    visualKeepPhotosBox?.classList.toggle('hidden', modalDraftPhotos.length === 0 || !modalHasUnsavedChanges);
    visualKeepPromptBanner?.classList.toggle('hidden', !canOfferPostCaptureKeep);
  }

  function syncSellerVisualSaveState() {
    const activeOrder = (typeof state.sellerOrders !== 'undefined' && Array.isArray(state.sellerOrders))
      ? state.sellerOrders.find(item => item.id === activeVisualLinksOrderId)
      : null;
    const savedPhotosList = Array.from(modalSavedPhotosSet || []);
    const photosChanged = modalDraftPhotos.length !== savedPhotosList.length
      || modalDraftPhotos.some((url, idx) => url !== savedPhotosList[idx]);
    const savedVideo = typeof sanitizeInspectionMediaUrl === 'function'
      ? sanitizeInspectionMediaUrl(activeOrder?.inspectionVideoUrl, { allowVideoDataUrl: true })
      : String(activeOrder?.inspectionVideoUrl || '');
    const videoChanged = String(modalDraftVideoUrl || '') !== String(savedVideo || '');
    const packageChanged = Boolean(activeVisualLinksData?.demo?.enabled)
      && String(modalDraftPackageSize || '') !== String(activeVisualLinksData?.demo?.packageSize || '');
    const priceEl = document.getElementById('seller-order-price-input');
    const savedPriceNum = Number(activeOrder?.listingPrice || 0);
    const currentPriceRaw = priceEl ? String(priceEl.value ?? '').trim() : '';
    const currentPriceNum = currentPriceRaw === '' ? 0 : Number(currentPriceRaw);
    const priceChanged = Boolean(
      priceEl &&
      currentPriceRaw !== '' &&
      Number.isFinite(currentPriceNum) &&
      currentPriceNum > 0 &&
      currentPriceNum !== savedPriceNum
    );
    modalHasUnsavedChanges = photosChanged || videoChanged || packageChanged || priceChanged;

    const hasVideo = Boolean(modalDraftVideoUrl);
    const photoCount = modalDraftPhotos.length;
    const meetsRule = hasVideo || photoCount >= MIN_INSPECTION_PHOTOS;
    if (visualPhotoCountEl) {
      visualPhotoCountEl.textContent = `${photoCount} / ${MAX_INSPECTION_PHOTOS} صور`;
    }
    if (visualRequirementHintEl) {
      if (meetsRule) {
        visualRequirementHintEl.textContent = modalHasUnsavedChanges
          ? 'تمام! اضغط «حفظ الصور وإرسالها للمشتري».'
          : 'تم الحفظ — ابعت الرابط للمشتري تحت، أو عدّل الصور أو السعر للحفظ من جديد.';
        visualRequirementHintEl.className = 'text-[11px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2';
      } else if (photoCount === 1) {
        visualRequirementHintEl.textContent = 'ممتاز! فاضل صورة واحدة كمان (أو فيديو قصير).';
        visualRequirementHintEl.className = 'text-[11px] font-bold text-amber-800 bg-amber-50/70 border border-amber-200/80 rounded-lg px-3 py-2';
      } else {
        visualRequirementHintEl.textContent = 'صوّر صورتين على الأقل أو ارفع فيديو قصير.';
        visualRequirementHintEl.className = 'text-[11px] font-bold text-amber-800 bg-amber-50/70 border border-amber-200/80 rounded-lg px-3 py-2';
      }
    }
    if (visualSaveBtn) {
      visualSaveBtn.disabled = modalIsUploading || modalIsSaving || !meetsRule || !modalHasUnsavedChanges;
    }
    document.getElementById('seller-demo-package-size').disabled = modalIsSaving || Boolean(activeVisualLinksData?.demo?.paidAt);
    const savedPillEl = document.getElementById('seller-visual-media-saved-pill');
    if (savedPillEl) {
      const isSavedState = !modalHasUnsavedChanges && (
        modalSavedPhotosSet.size >= MIN_INSPECTION_PHOTOS ||
        Boolean(savedVideo) ||
        activeVisualLinksData?.visualStatus === 'pending_buyer_approval' ||
        activeVisualLinksData?.visualStatus === 'buyer_approved'
      );
      savedPillEl.classList.toggle('hidden', !isSavedState);
    }
    if (visualBuyerSection) {
      const hasSavedProof = modalSavedPhotosSet.size >= MIN_INSPECTION_PHOTOS || Boolean(modalDraftVideoUrl && !modalHasUnsavedChanges) || activeVisualLinksData?.visualStatus === 'pending_buyer_approval' || activeVisualLinksData?.visualStatus === 'buyer_approved';
      visualBuyerSection.classList.toggle('border-emerald-300', Boolean(hasSavedProof));
      visualBuyerSection.classList.toggle('bg-emerald-50/50', Boolean(hasSavedProof));
    }
    syncKeepPhotosPromptVisibility();
  }

  function renderVisualLinksMediaOnly() {
    const mediaEmptyEl = document.getElementById('seller-visual-media-empty');
    const mediaGridEl = document.getElementById('seller-visual-media-grid');
    const videoBoxEl = document.getElementById('seller-visual-video-box');
    const videoPlayerEl = document.getElementById('seller-visual-video-player');
    const safeVideo = sanitizeInspectionMediaUrl(modalDraftVideoUrl, { allowVideoDataUrl: true });

    if (mediaEmptyEl) mediaEmptyEl.classList.toggle('hidden', modalDraftPhotos.length > 0 || Boolean(safeVideo));
    if (mediaGridEl) {
      mediaGridEl.innerHTML = modalDraftPhotos.map((src, idx) => {
        const safeSrc = sanitizeImageUrl(src);
        if (!safeSrc) return '';
        const isAlreadySaved = modalSavedPhotosSet.has(src);
        return `<div class="relative rounded-xl border border-outline-variant overflow-hidden bg-surface-container-low flex flex-col">
          <div class="relative aspect-square">
            <img src="${escapeHtml(safeSrc)}" alt="صورة الطلب ${idx + 1}" class="w-full h-full object-cover"/>
            <button type="button" data-remove-visual-photo="${idx}" aria-label="حذف الصورة ${idx + 1}" class="absolute top-1.5 left-1.5 inline-flex items-center justify-center w-7 h-7 rounded-full bg-black/75 text-white hover:bg-rose-600 shadow cursor-pointer">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
            </button>
          </div>
          ${isAlreadySaved ? `<button type="button" data-promote-order-photo="${escapeHtml(src)}" class="w-full min-h-[32px] px-2 py-1 text-[11px] font-bold text-zinc-900 bg-white hover:bg-zinc-100 border-t border-outline-variant transition-colors cursor-pointer">+ حفظ في الإعلان</button>` : `<span class="w-full px-2 py-1 text-[10px] font-bold text-amber-800 bg-amber-50 border-t border-amber-200 text-center">غير محفوظة بعد</span>`}
        </div>`;
      }).join('');
    }
    if (videoBoxEl && videoPlayerEl) {
      if (safeVideo) {
        if (videoPlayerEl.src !== safeVideo) videoPlayerEl.src = safeVideo;
        videoBoxEl.classList.remove('hidden');
      } else {
        videoPlayerEl.removeAttribute('src');
        videoPlayerEl.load();
        videoBoxEl.classList.add('hidden');
      }
    }
    syncSellerVisualSaveState();
  }

  function renderVisualLinksDialogContent(order, linkData, { preserveDraft = false } = {}) {
    if (!order) return;
    const orderNum = getOrderNumber(order);
    document.getElementById('seller-visual-links-subtitle').textContent = `#${orderNum} — ${order.partName || 'قطعة غيار'}`;

    const visualMeta = getVisualStatusMeta(linkData?.visualStatus || order.visualStatus);
    const demo = linkData?.demo;
    document.getElementById('seller-demo-package').classList.toggle('hidden', !demo?.enabled);
    const orderPriceInput = document.getElementById('seller-order-price-input');
    if (orderPriceInput && !preserveDraft) {
      orderPriceInput.value = Number(order.listingPrice || 0) > 0 ? order.listingPrice : '';
    }
    if (!preserveDraft) modalDraftPackageSize = demo?.packageSize || '';
    document.getElementById('seller-demo-package-size').value = modalDraftPackageSize;
    document.getElementById('seller-demo-status').textContent = demo?.paidAt
      ? (demo.shipmentStartedAt
          ? `تم الشحن${demo.trackingNumber ? ` — رقم الشحنة: ${demo.trackingNumber}` : ''}`
          : (order.directCheckout ? 'مدفوع — أضف رقم الشحنة عند تسليمها لشركة الشحن.' : 'مدفوع — بانتظار تأكيد الشحن.'))
      : (order.directCheckout
          ? 'طلب مباشر (جديد/استهلاكي) — بانتظار دفع المشتري. يمكنك إضافة صور إذا طلبها المشتري.'
          : (modalSavedPhotosSet.size >= MIN_INSPECTION_PHOTOS || order.inspectionPhotos?.length >= MIN_INSPECTION_PHOTOS ? 'تم حفظ المعاينة — بانتظار موافقة المشتري والدفع من حسابه.' : 'بانتظار حفظ المعاينة وحجم الطرد.'));
    document.getElementById('seller-demo-tracking-form').classList.toggle('hidden', !demo?.paidAt || Boolean(demo?.shipmentStartedAt));
    if (!preserveDraft) document.getElementById('seller-demo-tracking-number').value = '';
    const statusBanner = document.getElementById('seller-visual-links-status-banner');
    const statusText = document.getElementById('seller-visual-links-status-text');
    const workerNameEl = document.getElementById('seller-visual-links-worker-name');
    if (statusBanner) statusBanner.className = `rounded-xl border px-3.5 py-2.5 text-xs font-bold flex items-center justify-between gap-2 ${visualMeta.badgeClass}`;
    if (statusText) statusText.textContent = visualMeta.ar;
    if (workerNameEl) {
      if (order.workerName) {
        workerNameEl.textContent = `بواسطة: ${order.workerName}`;
        workerNameEl.classList.remove('hidden');
      } else {
        workerNameEl.classList.add('hidden');
      }
    }

    const workerWaEl = document.getElementById('seller-visual-worker-wa');
    const buyerWaEl = document.getElementById('seller-visual-buyer-wa');
    const workerOpenEl = document.getElementById('seller-visual-worker-open');
    const buyerOpenEl = document.getElementById('seller-visual-buyer-open');
    if (workerWaEl && linkData?.workerWhatsAppUrl) workerWaEl.href = linkData.workerWhatsAppUrl;
    if (buyerWaEl && linkData?.buyerWhatsAppUrl) buyerWaEl.href = linkData.buyerWhatsAppUrl;
    if (workerOpenEl) workerOpenEl.href = linkData?.workerCaptureUrl || '#';
    if (buyerOpenEl) buyerOpenEl.href = linkData?.buyerProofUrl || '#';

    const savedPhotos = sanitizeInspectionPhotoList(order.inspectionPhotos || []);
    const savedVideo = sanitizeInspectionMediaUrl(order.inspectionVideoUrl, { allowVideoDataUrl: true });
    modalSavedPhotosSet = new Set(savedPhotos);
    if (!preserveDraft) {
      modalDraftPhotos = [...savedPhotos];
      modalDraftVideoUrl = savedVideo;
      modalHasUnsavedChanges = false;
    }
    renderVisualLinksMediaOnly();
  }

  async function ensureSellerVisualCaptureSession() {
    if (activeVisualLinksData?.orderId === activeVisualLinksOrderId && activeVisualLinksData?.workerToken) {
      return activeVisualLinksData;
    }
    const sessionRes = await supabase?.auth?.getSession?.();
    const token = sessionRes?.data?.session?.access_token || '';
    if (!token) throw new Error('يرجى تسجيل الدخول بحساب التاجر.');
    const res = await fetch(apiUrl(`/api/seller/orders/${encodeURIComponent(activeVisualLinksOrderId)}/capture-link`), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ lang: document.documentElement.lang === 'en' ? 'en' : 'ar' })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'تعذر تجهيز جلسة التصوير.');
    activeVisualLinksData = data;
    return data;
  }

  // Shared compression: max 1600px, WebP/JPEG q~0.8, target <400KB,
  // EXIF orientation baked in, already-small files untouched. On failure
  // the original is uploaded as-is (server presign validation still
  // applies), except undecodable HEIC/HEIF or oversized originals.
  async function prepareSellerOrderPhoto(file) {
    const result = await compressImage(file);
    if (!result.compressed && !result.skipped) {
      const type = String(file?.type || '').toLowerCase();
      const uploadableOriginal = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(type) &&
        file.size <= 5 * 1024 * 1024;
      if (!uploadableOriginal) throw new Error('تعذر قراءة الصورة.');
    }
    return result;
  }

  async function uploadSellerVisualPhoto(file, linkData) {
    const prepared = await prepareSellerOrderPhoto(file);
    const blob = prepared.blob || file;
    const contentType = prepared.contentType || String(file.type || 'image/jpeg').toLowerCase();
    try {
      const presignRes = await fetch(apiUrl('/api/order-capture/presign'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({          token: linkData.workerToken,
          contentType,
          sizeBytes: blob.size
        })
      });
      if (presignRes.ok) {
        const presign = await presignRes.json();
        if (presign?.uploadUrl && presign?.publicUrl) {
          const putRes = await fetch(presign.uploadUrl, {
            method: presign.method || 'PUT',
            headers: presign.headers || { 'Content-Type': contentType },
            body: blob
          });
          if (putRes.ok) return presign.publicUrl;
        }
      }
    } catch {
      // Fallback to Cloudinary or inline photo below
    }

    const cfg = linkData?.mediaConfig;
    if (cfg?.provider === 'cloudinary' && cfg?.cloudinary?.cloudName && cfg?.cloudinary?.uploadPreset) {
      const formData = new FormData();
      formData.append('file', blob, `order-inspection.${imageExtensionForType(contentType)}`);
      formData.append('upload_preset', cfg.cloudinary.uploadPreset);
      if (cfg.cloudinary.folder) formData.append('folder', cfg.cloudinary.folder);
      const cloudUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudinary.cloudName)}/image/upload`;
      const cloudRes = await fetch(cloudUrl, { method: 'POST', body: formData });
      if (cloudRes.ok) {
        const cloudData = await cloudRes.json();
        if (cloudData?.secure_url) return cloudData.secure_url;
      }
    }

    // Inline fallback must fit the per-photo data-URL budget, so re-encode
    // tighter than the upload budget only on this degraded path.
    const inline = blob.size <= 180_000
      ? prepared
      : await compressImage(file, { maxDimension: 1280, targetBytes: 180_000 });
    const dataUrl = await blobToDataUrl(inline.blob || file).catch(() => '');
    if (dataUrl && dataUrl.length <= MAX_INSPECTION_PHOTO_DATA_URL_LENGTH) {
      return dataUrl;
    }
    throw new Error('حجم الصورة كبير جدًا — جرّب صورة أصغر.');
  }

  async function handleSellerSelectedPhotos(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (files.length === 0) return;
    setVisualLinksFeedback('');
    const remaining = MAX_INSPECTION_PHOTOS - modalDraftPhotos.length;
    if (remaining <= 0) {
      setVisualLinksFeedback(`الحد الأقصى ${MAX_INSPECTION_PHOTOS} صور للطلب.`, true);
      return;
    }
    const toProcess = files.slice(0, remaining);
    modalIsUploading = true;
    syncSellerVisualSaveState();
    visualUploadProgressEl?.classList.remove('hidden');
    try {
      const linkData = await ensureSellerVisualCaptureSession();
      for (let i = 0; i < toProcess.length; i += 1) {
        if (visualUploadProgressTextEl) {
          visualUploadProgressTextEl.textContent = `جارٍ تجهيز الصورة ${i + 1} من ${toProcess.length}...`;
        }
        const uploadedUrl = await uploadSellerVisualPhoto(toProcess[i], linkData);
        if (uploadedUrl && !modalDraftPhotos.includes(uploadedUrl)) {
          modalDraftPhotos.push(uploadedUrl);
          modalHasUnsavedChanges = true;
          renderVisualLinksMediaOnly();
        }
      }
    } catch (err) {
      setVisualLinksFeedback(err?.message || 'تعذر تجهيز الصورة.', true);
    } finally {
      modalIsUploading = false;
      visualUploadProgressEl?.classList.add('hidden');
      syncSellerVisualSaveState();
    }
  }

  async function handleSellerSelectedVideo(file) {
    if (!file) return;
    setVisualLinksFeedback('');
    if (file.size > MAX_INSPECTION_VIDEO_BYTES) {
      setVisualLinksFeedback('حجم الفيديو أكبر من 25 ميجابايت — صوّر فيديو أقصر (5 إلى 15 ثانية).', true);
      return;
    }
    const mimeType = String(file.type || 'video/mp4').trim().toLowerCase();
    modalIsUploading = true;
    syncSellerVisualSaveState();
    visualUploadProgressEl?.classList.remove('hidden');
    if (visualUploadProgressTextEl) visualUploadProgressTextEl.textContent = 'جارٍ تجهيز الفيديو...';
    try {
      const linkData = await ensureSellerVisualCaptureSession();
      let uploadedVideo = '';
      try {
        const presignRes = await fetch(apiUrl('/api/order-capture/presign'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: linkData.workerToken,
            contentType: mimeType,
            sizeBytes: file.size
          })
        });
        if (presignRes.ok) {
          const presign = await presignRes.json();
          if (presign?.uploadUrl && presign?.publicUrl) {
            const putRes = await fetch(presign.uploadUrl, {
              method: presign.method || 'PUT',
              headers: presign.headers || { 'Content-Type': mimeType },
              body: file
            });
            if (putRes.ok) uploadedVideo = presign.publicUrl;
          }
        }
      } catch {
        // Fallback below
      }

      const cfg = linkData?.mediaConfig;
      if (!uploadedVideo && cfg?.provider === 'cloudinary' && cfg?.cloudinary?.cloudName && cfg?.cloudinary?.uploadPreset) {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('upload_preset', cfg.cloudinary.uploadPreset);
        if (cfg.cloudinary.folder) formData.append('folder', cfg.cloudinary.folder);
        const cloudUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudinary.cloudName)}/video/upload`;
        const cloudRes = await fetch(cloudUrl, { method: 'POST', body: formData });
        if (cloudRes.ok) {
          const cloudData = await cloudRes.json();
          if (cloudData?.secure_url) uploadedVideo = cloudData.secure_url;
        }
      }

      if (!uploadedVideo && file.size <= 550 * 1024) {
        uploadedVideo = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => resolve('');
          reader.readAsDataURL(file);
        });
      }

      if (!uploadedVideo) {
        throw new Error('تعذر رفع الفيديو الكبير الآن — يمكنك تصوير صورتين أو فيديو أقصر.');
      }
      modalDraftVideoUrl = uploadedVideo;
      modalHasUnsavedChanges = true;
      renderVisualLinksMediaOnly();
    } catch (err) {
      setVisualLinksFeedback(err?.message || 'تعذر تجهيز الفيديو.', true);
    } finally {
      modalIsUploading = false;
      visualUploadProgressEl?.classList.add('hidden');
      syncSellerVisualSaveState();
    }
  }

  async function openVisualLinksDialog(orderId, { justAccepted = false, preserveDraft = false } = {}) {
    const order = state.sellerOrders.find(item => item.id === orderId);
    if (!order || !visualLinksDialog) return;
    activeVisualLinksOrderId = orderId;
    setVisualLinksFeedback('');
    if (visualAcceptedBanner) {
      visualAcceptedBanner.classList.toggle('hidden', !justAccepted);
    }
    const mediaSectionEl = document.getElementById('seller-visual-media-section');
    if (mediaSectionEl && !preserveDraft) {
      const hasSavedProof = (Array.isArray(order.inspectionPhotos) && order.inspectionPhotos.length >= MIN_INSPECTION_PHOTOS)
        || Boolean(sanitizeInspectionMediaUrl(order.inspectionVideoUrl, { allowVideoDataUrl: true }));
      mediaSectionEl.open = !(hasSavedProof && !justAccepted && queueCaptureOrderId !== orderId);
    }
    renderVisualLinksDialogContent(order, activeVisualLinksData?.orderId === orderId ? activeVisualLinksData : null, { preserveDraft });
    if (!visualLinksDialog.open) visualLinksDialog.showModal();

    try {
      const sessionRes = await supabase?.auth?.getSession?.();
      const token = sessionRes?.data?.session?.access_token || '';
      if (!token) throw new Error('يرجى تسجيل الدخول بحساب التاجر.');
      const res = await fetch(apiUrl(`/api/seller/orders/${encodeURIComponent(orderId)}/capture-link`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ lang: document.documentElement.lang === 'en' ? 'en' : 'ar' })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'تعذر تجهيز روابط التصوير.');
      activeVisualLinksData = data;
      const latestOrder = state.sellerOrders.find(item => item.id === orderId) || order;
      latestOrder.manualCheckout = data.demo;
      state.visualMetaByOrderId[orderId] = { ...state.visualMetaByOrderId[orderId], manualCheckout: data.demo };
      renderOrders();
      renderVisualLinksDialogContent(latestOrder, data, { preserveDraft: preserveDraft || modalHasUnsavedChanges });
    } catch (err) {
      setVisualLinksFeedback(err?.message || 'تعذر إنشاء الروابط حاليًا.', true);
    }
  }

  document.getElementById('seller-visual-take-photo')?.addEventListener('click', () => {
    if (modalDraftPhotos.length >= MAX_INSPECTION_PHOTOS) {
      setVisualLinksFeedback(`الحد الأقصى ${MAX_INSPECTION_PHOTOS} صور للطلب.`, true);
      return;
    }
    visualPhotoCameraInput?.click();
  });
  document.getElementById('seller-visual-pick-photo')?.addEventListener('click', () => {
    if (modalDraftPhotos.length >= MAX_INSPECTION_PHOTOS) {
      setVisualLinksFeedback(`الحد الأقصى ${MAX_INSPECTION_PHOTOS} صور للطلب.`, true);
      return;
    }
    visualPhotoGalleryInput?.click();
  });
  document.getElementById('seller-visual-record-video')?.addEventListener('click', () => visualVideoCameraInput?.click());
  document.getElementById('seller-visual-pick-video')?.addEventListener('click', () => visualVideoGalleryInput?.click());

  visualPhotoCameraInput?.addEventListener('change', (e) => {
    const order = state.sellerOrders.find(item => item.id === queueCaptureOrderId);
    if (e.target.files?.length && queueCaptureOrderId === activeVisualLinksOrderId &&
        order?.visualStatus === 'reshoot_requested' && modalDraftPhotos.length >= MAX_INSPECTION_PHOTOS) {
      modalDraftPhotos = [];
      modalDraftVideoUrl = '';
      modalHasUnsavedChanges = true;
      renderVisualLinksMediaOnly();
    }
    queueCaptureOrderId = '';
    handleSellerSelectedPhotos(e.target.files);
    e.target.value = '';
  });
  visualPhotoGalleryInput?.addEventListener('change', (e) => {
    handleSellerSelectedPhotos(e.target.files);
    e.target.value = '';
  });
  visualVideoCameraInput?.addEventListener('change', (e) => {
    handleSellerSelectedVideo(e.target.files?.[0]);
    e.target.value = '';
  });
  visualVideoGalleryInput?.addEventListener('change', (e) => {
    handleSellerSelectedVideo(e.target.files?.[0]);
    e.target.value = '';
  });

  document.getElementById('seller-visual-remove-video')?.addEventListener('click', () => {
    modalDraftVideoUrl = '';
    modalHasUnsavedChanges = true;
    renderVisualLinksMediaOnly();
  });

  async function promoteOrderPhotosToListings(orderId, photoUrls, scope = 'similar') {
    const cleanUrls = (Array.isArray(photoUrls) ? photoUrls : [photoUrls]).filter(Boolean);
    if (!orderId || cleanUrls.length === 0) return null;
    const sessionRes = await supabase?.auth?.getSession?.();
    const token = sessionRes?.data?.session?.access_token || '';
    const res = await fetch(apiUrl(`/api/seller/orders/${encodeURIComponent(orderId)}/promote-photo`), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        photoUrls: cleanUrls,
        scope: scope === 'listing' ? 'listing' : 'similar'
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'تعذر حفظ الصور في الإعلان.');

    const updatedSet = new Set(Array.isArray(data?.updatedListingIds) ? data.updatedListingIds : []);
    let touchedInventory = false;
    state.allListings.forEach(listing => {
      if (!updatedSet.has(listing.id)) return;
      const existing = Array.isArray(listing.photoUrls) ? [...listing.photoUrls] : [];
      cleanUrls.forEach(u => {
        if (existing.length < 5 && !existing.includes(u)) existing.push(u);
      });
      listing.photoUrls = existing;
      touchedInventory = true;
    });
    if (touchedInventory) renderTable();
    return data;
  }

  visualSaveBtn?.addEventListener('click', async () => {
    if (modalIsSaving || modalIsUploading || !activeVisualLinksOrderId) return;
    setVisualLinksFeedback('');
    if (!modalDraftVideoUrl && modalDraftPhotos.length < MIN_INSPECTION_PHOTOS) {
      setVisualLinksFeedback(`صوّر على الأقل ${MIN_INSPECTION_PHOTOS} صور أو ارفع فيديو قصير.`, true);
      return;
    }
    if (activeVisualLinksData?.demo?.enabled && !['small', 'medium', 'large'].includes(modalDraftPackageSize)) {
      setVisualLinksFeedback('اختر حجم الطرد للشحن أولاً، ثم احفظ الصور.', true);
      document.getElementById('seller-demo-package-size').focus();
      return;
    }
    const keepScope = getSelectedKeepPhotosScope();
    modalIsSaving = true;
    syncSellerVisualSaveState();
    if (visualSaveBtnLabel) visualSaveBtnLabel.textContent = 'جارٍ الحفظ...';
    try {
      const linkData = await ensureSellerVisualCaptureSession();
      const orderPriceInput = document.getElementById('seller-order-price-input');
      const rawOrderPrice = orderPriceInput ? String(orderPriceInput.value).trim() : '';
      const orderPrice = rawOrderPrice === '' ? null : Number(rawOrderPrice);
      const res = await fetch(apiUrl('/api/order-capture/submit'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: linkData.workerToken,
          photos: modalDraftPhotos,
          videoUrl: modalDraftVideoUrl,
          packageSize: modalDraftPackageSize,
          orderPrice: Number.isFinite(orderPrice) && orderPrice > 0 ? orderPrice : null
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'تعذر حفظ الصور الآن.');
      const updated = data?.order || {};
      const order = state.sellerOrders.find(item => item.id === activeVisualLinksOrderId);
      const savedPhotos = Array.isArray(updated.inspectionPhotos) ? updated.inspectionPhotos : [...modalDraftPhotos];
      if (order) {
        order.visualStatus = updated.visualStatus || 'pending_buyer_approval';
        order.inspectionPhotos = savedPhotos;
        order.inspectionVideoUrl = updated.inspectionVideoUrl ?? modalDraftVideoUrl;
        order.visualUpdatedAt = updated.visualUpdatedAt || new Date().toISOString();
        if (updated.listingPrice !== undefined && Number(updated.listingPrice) > 0) {
          order.listingPrice = Number(updated.listingPrice);
        } else if (Number.isFinite(orderPrice) && orderPrice > 0) {
          order.listingPrice = orderPrice;
        }
        if (data.packageSize || modalDraftPackageSize) {
          order.packageSize = data.packageSize || modalDraftPackageSize;
        }
        state.visualMetaByOrderId[order.id] = { ...state.visualMetaByOrderId[order.id], ...order };
      }
      if (activeVisualLinksData) {
        activeVisualLinksData.visualStatus = updated.visualStatus || 'pending_buyer_approval';
        if (data.demo) activeVisualLinksData.demo = { ...activeVisualLinksData.demo, ...data.demo };
      }
      if (order) {
        order.manualCheckout = activeVisualLinksData?.demo;
        state.visualMetaByOrderId[order.id] = { ...state.visualMetaByOrderId[order.id], manualCheckout: order.manualCheckout };
      }
      modalSavedPhotosSet = new Set(savedPhotos);
      modalHasUnsavedChanges = false;
      const mediaSectionEl = document.getElementById('seller-visual-media-section');
      if (mediaSectionEl) mediaSectionEl.open = false;
      renderOrders();
      if (order) renderVisualLinksDialogContent(order, activeVisualLinksData, { preserveDraft: false });
      setVisualLinksFeedback('تم حفظ صور الطلب وحجم الطرد.', false);

      let promoteSummaryText = 'تم حفظ الصور وحجم الطرد للطلب!';
      let promotionFailed = false;
      if (savedPhotos.length > 0 && keepScope !== 'none') {
        try {
          const promoteRes = await promoteOrderPhotosToListings(activeVisualLinksOrderId, savedPhotos, keepScope);
          const count = Number(promoteRes?.updatedListingsCount || 0);
          if (keepScope === 'similar' && count > 1) {
            promoteSummaryText = `تم حفظ الصور في إعلانك و(${count - 1}) قطع مشابهة عندك!`;
          } else if (count >= 1) {
            promoteSummaryText = 'تم حفظ الصور في إعلان القطعة بنجاح!';
          }
          dismissedKeepPromptOrderIds.add(activeVisualLinksOrderId);
        } catch (err) {
          promotionFailed = true;
          promoteSummaryText = `تم حفظ صور الطلب وحجم الطرد، لكن تعذر نسخ الصور للإعلان: ${err?.message || 'حاول مرة أخرى.'}`;
        }
      } else if (keepScope === 'none') {
        dismissedKeepPromptOrderIds.add(activeVisualLinksOrderId);
      }

      setVisualLinksFeedback(`${promoteSummaryText} ابعتها للمشتري على واتساب بالزر الأخضر.`, promotionFailed);
      showToast(promoteSummaryText, promotionFailed ? 'error' : 'success');
    } catch (err) {
      setVisualLinksFeedback(err?.message || 'تعذر حفظ الصور حاليًا.', true);
    } finally {
      modalIsSaving = false;
      if (visualSaveBtnLabel) visualSaveBtnLabel.textContent = 'حفظ الصور وإرسالها للمشتري';
      syncSellerVisualSaveState();
    }
  });

  document.getElementById('seller-demo-package-size')?.addEventListener('change', event => {
    modalDraftPackageSize = event.target.value;
    modalHasUnsavedChanges = true;
    syncSellerVisualSaveState();
  });

  const handleSellerOrderPriceChange = () => {
    syncSellerVisualSaveState();
  };
  document.getElementById('seller-order-price-input')?.addEventListener('input', handleSellerOrderPriceChange);
  document.getElementById('seller-order-price-input')?.addEventListener('change', handleSellerOrderPriceChange);

  async function handlePostCaptureKeepAction(scope) {
    if (!activeVisualLinksOrderId) return;
    if (scope === 'none') {
      dismissedKeepPromptOrderIds.add(activeVisualLinksOrderId);
      syncKeepPhotosPromptVisibility();
      setVisualLinksFeedback('تمام، الصور محفوظة للطلب ده فقط ومش هتظهر في الإعلانات.', false);
      return;
    }
    const savedPhotos = Array.from(modalSavedPhotosSet);
    if (savedPhotos.length === 0) return;
    try {
      const promoteRes = await promoteOrderPhotosToListings(activeVisualLinksOrderId, savedPhotos, scope);
      dismissedKeepPromptOrderIds.add(activeVisualLinksOrderId);
      syncKeepPhotosPromptVisibility();
      const count = Number(promoteRes?.updatedListingsCount || 0);
      const msg = scope === 'similar' && count > 1
        ? `تم حفظ الصور في إعلانك و(${count - 1}) قطع مشابهة بنجاح ✓`
        : count >= 1
          ? 'تم حفظ الصور في الإعلان بنجاح ✓'
          : 'الصور موجودة بالفعل في الإعلان ✓';
      setVisualLinksFeedback(msg, false);
      showToast(msg, 'success');
    } catch (err) {
      setVisualLinksFeedback(err?.message || 'تعذر حفظ الصور في الإعلانات.', true);
    }
  }

  document.getElementById('seller-visual-keep-similar-btn')?.addEventListener('click', () => handlePostCaptureKeepAction('similar'));
  document.getElementById('seller-visual-keep-listing-btn')?.addEventListener('click', () => handlePostCaptureKeepAction('listing'));
  document.getElementById('seller-visual-keep-none-btn')?.addEventListener('click', () => handlePostCaptureKeepAction('none'));

  visualLinksDialog?.addEventListener('close', () => { queueCaptureOrderId = ''; });
  document.getElementById('seller-visual-links-close')?.addEventListener('click', () => visualLinksDialog?.close());
  document.getElementById('seller-visual-links-refresh')?.addEventListener('click', async () => {
    setVisualLinksFeedback('جارٍ تحديث الصور...', false);
    await refreshSellerMonthlyRoiStats();
    if (activeVisualLinksOrderId) {
      await openVisualLinksDialog(activeVisualLinksOrderId, { preserveDraft: false });
      setVisualLinksFeedback('تم تحديث الصور.', false);
    }
  });

  async function copyVisualUrl(url, label) {
    if (!url) {
      setVisualLinksFeedback('الرابط قيد التجهيز، انتظر لحظة وحاول مرة أخرى.', true);
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setVisualLinksFeedback(`تم نسخ ${label} بنجاح.`, false);
      showToast(`تم نسخ ${label}`, 'success');
    } catch {
      setVisualLinksFeedback(`تعذر النسخ التلقائي — افتح زر الواتساب مباشرة.`, true);
    }
  }

  document.getElementById('seller-visual-worker-copy')?.addEventListener('click', () => {
    copyVisualUrl(activeVisualLinksData?.workerCaptureUrl, 'رابط التصوير للعامل');
  });
  document.getElementById('seller-visual-revoke-links')?.addEventListener('click', async () => {
    const btn = document.getElementById('seller-visual-revoke-links');
    if (!activeVisualLinksOrderId || btn?.disabled) return;
    if (btn) btn.disabled = true;
    try {
      const sessionRes = await supabase?.auth?.getSession?.();
      const token = sessionRes?.data?.session?.access_token || '';
      if (!token) throw new Error('يرجى تسجيل الدخول بحساب التاجر.');
      const res = await fetch(apiUrl(`/api/seller/orders/${encodeURIComponent(activeVisualLinksOrderId)}/capture-link`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ lang: document.documentElement.lang === 'en' ? 'en' : 'ar', rotateCaptureToken: true })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'تعذر إلغاء الروابط القديمة.');
      activeVisualLinksData = data;
      const latestOrder = state.sellerOrders.find(item => item.id === activeVisualLinksOrderId);
      if (latestOrder) renderVisualLinksDialogContent(latestOrder, data, { preserveDraft: modalHasUnsavedChanges });
      setVisualLinksFeedback('تم إلغاء كل الروابط القديمة وإنشاء روابط جديدة. ابعت الرابط الجديد بس.', false);
      showToast('تم إلغاء الروابط القديمة', 'success');
    } catch (err) {
      setVisualLinksFeedback(err?.message || 'تعذر إلغاء الروابط القديمة.', true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  document.getElementById('seller-demo-ship')?.addEventListener('click', async () => {
    const btn = document.getElementById('seller-demo-ship');
    btn.disabled = true;
    try {
      const sessionRes = await supabase.auth.getSession();
      const token = sessionRes?.data?.session?.access_token;
      if (!token) throw new Error('سجّل الدخول بحساب التاجر.');
      const trackingNumber = document.getElementById('seller-demo-tracking-number').value.trim().toUpperCase();
      if (trackingNumber && !/^[A-Z0-9][A-Z0-9-]{0,64}$/.test(trackingNumber)) throw new Error('رقم الشحنة يجب أن يحتوي على حروف إنجليزية وأرقام وشرطات فقط.');
      const res = await fetch(apiUrl(`/api/seller/orders/${encodeURIComponent(activeVisualLinksOrderId)}/demo-shipment`), {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackingNumber })
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'تعذر تأكيد الشحن.');
      activeVisualLinksData.demo = result.demo;
      const order = state.sellerOrders.find(item => item.id === activeVisualLinksOrderId);
      if (order) {
        order.manualCheckout = result.demo;
        state.visualMetaByOrderId[order.id] = { ...state.visualMetaByOrderId[order.id], manualCheckout: result.demo };
        renderOrders();
      }
      document.getElementById('seller-demo-status').textContent = `تم الشحن${result.demo.trackingNumber ? ` — رقم الشحنة: ${result.demo.trackingNumber}` : ''}`;
      document.getElementById('seller-demo-tracking-form').classList.add('hidden');
      setVisualLinksFeedback('تم تأكيد الشحن.', false);
    } catch (err) {
      setVisualLinksFeedback(err.message || 'تعذر تأكيد الشحن.', true);
    } finally { btn.disabled = false; }
  });
  document.getElementById('seller-visual-buyer-copy')?.addEventListener('click', () => {
    copyVisualUrl(activeVisualLinksData?.buyerProofUrl, 'رابط معاينة المشتري');
  });

  document.getElementById('seller-visual-media-grid')?.addEventListener('click', async (event) => {
    const removeBtn = event.target.closest('button[data-remove-visual-photo]');
    if (removeBtn) {
      const idx = Number(removeBtn.getAttribute('data-remove-visual-photo'));
      if (Number.isInteger(idx) && idx >= 0 && idx < modalDraftPhotos.length) {
        modalDraftPhotos.splice(idx, 1);
        modalHasUnsavedChanges = true;
        renderVisualLinksMediaOnly();
      }
      return;
    }

    const promoteBtn = event.target.closest('button[data-promote-order-photo]');
    if (!promoteBtn || !activeVisualLinksOrderId) return;
    const photoUrl = promoteBtn.getAttribute('data-promote-order-photo') || '';
    if (!photoUrl) return;
    promoteBtn.disabled = true;
    const prevLabel = promoteBtn.textContent;
    promoteBtn.textContent = 'جارٍ الحفظ...';
    try {
      const data = await promoteOrderPhotosToListings(activeVisualLinksOrderId, [photoUrl], 'similar');
      const count = Number(data?.updatedListingsCount || 0);
      promoteBtn.textContent = data?.added ? 'تمت الإضافة ✓' : 'موجودة بالإعلان ✓';
      setVisualLinksFeedback(
        data?.added
          ? (count > 1 ? `تم حفظ الصورة في إعلانك و(${count - 1}) قطع مشابهة بنجاح.` : 'تم حفظ الصورة في صور الإعلان بنجاح.')
          : 'الصورة مضافة بالفعل للإعلان.',
        false
      );
      syncKeepPhotosPromptVisibility();
    } catch (err) {
      promoteBtn.disabled = false;
      promoteBtn.textContent = prevLabel;
      setVisualLinksFeedback(err?.message || 'تعذر حفظ الصورة في الإعلان.', true);
    }
  });


  function getActiveVisualLinksOrderId() {
    return activeVisualLinksOrderId;
  }

  return {
    renderMediaQueue,
    openVisualLinksDialog,
    openCancelVisualRequestConfirmation,
    getActiveVisualLinksOrderId
  };

}
