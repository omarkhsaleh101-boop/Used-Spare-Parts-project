  import {
    createListing,
    fetchSellerListings,
    uploadListingPhoto,
    updateDraftListing,
    publishDraftListing,
    deleteDraftListing
  } from "/src/features/listings/listings-api.js";
  import { getSellerProfile, fetchSellerWarrantySettings } from "/src/features/seller/seller-api.js";
  import { auth, onAuthStateChanged, getAccessToken } from "/src/features/auth/auth-api.js";
  import { apiUrl } from "/src/shared/lib/api-client.js";
  import { photoAnalysisPayload } from "/src/features/seller/photo-prefill.js";
  import { MAX_BULK_PHOTOS, applyBatchVehicleDefaults, applySuggestionToDraft, bulkPublishDefaults, capBulkPhotos, draftFromSuggestion, runBulkPhotoQueue, validateDraftForPublish } from "/src/features/seller/bulk-photo-listing.js";
  import { confirmMissingPrice } from "/src/features/listings/optional-price.js";
  import { guardSellerPage } from "/seller-auth-guard.js";
  import { PRODUCT_CATEGORIES, getPartPositionOptions, getPositionLabel } from "/src/shared/lib/product-categories.js";
  import { escapeHtml, sanitizeImageUrl } from "/src/shared/lib/html-utils.js";
  import { validateImageFile } from "/src/shared/lib/limits-and-guards.js";
  import { createVehicleComboboxPair } from "/src/features/listings/vehicle-combobox.js";
  import { ENGINE_CC_OPTIONS, normalizeEngineCC } from "/src/data/engineDisplacements.js";
  import { scaledDimensions } from "/src/shared/lib/image-compress.js";

  const t = (message) => window.sellerTranslate?.(message) || message;
  const isEn = () => document.documentElement.lang === 'en';
  const input = document.getElementById('bulk-photos-input');
  const cameraInput = document.getElementById('bulk-camera-input');
  const dropzone = document.getElementById('bulk-dropzone');
  const statusEl = document.getElementById('bulk-status');
  const progressWrap = document.getElementById('bulk-progress-wrap');
  const progressText = document.getElementById('bulk-progress-text');
  const progressBar = document.getElementById('bulk-progress-bar');
  const progressBarWrap = document.getElementById('bulk-progress-bar-wrap');
  const cancelBtn = document.getElementById('bulk-cancel-btn');
  const grid = document.getElementById('bulk-drafts-grid');
  const emptyEl = document.getElementById('bulk-drafts-empty');
  const countEl = document.getElementById('bulk-drafts-count');
  const selectAllEl = document.getElementById('bulk-select-all');
  const publishSelectedBtn = document.getElementById('bulk-publish-selected');
  const pendingWrap = document.getElementById('bulk-pending-wrap');
  const pendingText = document.getElementById('bulk-pending-text');
  const pendingGrid = document.getElementById('bulk-pending-grid');
  const startBtn = document.getElementById('bulk-start-btn');
  const cameraBox = document.getElementById('bulk-camera-box');
  const video = document.getElementById('bulk-camera-video');
  const cameraCount = document.getElementById('bulk-camera-count');
  const defaultYearEl = document.getElementById('bulk-default-year');
  const defaultCcEl = document.getElementById('bulk-default-cc');

  let sellerUid = null;
  let sellerProfile = null;
  let drafts = [];
  let running = false;
  let cancelRequested = false;
  let pendingFiles = []; // { file, previewUrl } from camera/gallery/drop, <=20 total
  let cameraStream = null;
  let cameraRequest = 0;
  let snapping = false;
  let warrantyPolicyPromise = null;
  // Session-only review state per draft id: AI confidence at creation /
  // last retry (low/medium/manual drafts need an explicit confirm) and
  // the original file for retry without refetching the stored photo.
  const draftMeta = new Map();
  const selectedIds = new Set();

  const vehiclePair = createVehicleComboboxPair({
    makeEl: document.getElementById('bulk-default-make'),
    modelEl: document.getElementById('bulk-default-model'),
    allowAll: false,
    autoAdvance: false
  });
  defaultCcEl.innerHTML = [`<option value="">${escapeHtml(t('سعة المحرك (اختياري)'))}</option>`]
    .concat(ENGINE_CC_OPTIONS.filter((option) => option.code !== 'all')
      .map((option) => `<option value="${escapeHtml(option.code)}">${escapeHtml(isEn() ? option.en : option.ar)}</option>`))
    .join('');

  function vehicleDefaults() {
    const values = vehiclePair.getValues();
    return {
      make: values.make || '',
      model: values.model || '',
      year: defaultYearEl.value.trim(),
      engineCC: defaultCcEl.value || ''
    };
  }

  function setStatus(message) {
    statusEl.textContent = message ? t(message) : '';
    statusEl.classList.toggle('hidden', !message);
  }

  // ---- Pending photos (camera snaps + gallery + drag/drop, one pool) ----
  function renderPending() {
    pendingWrap.classList.toggle('hidden', pendingFiles.length === 0);
    pendingText.textContent = `${t('صور جاهزة لعمل مسودات')}: ${pendingFiles.length} / ${MAX_BULK_PHOTOS}`;
    cameraCount.textContent = pendingFiles.length
      ? `${t('صور جاهزة لعمل مسودات')}: ${pendingFiles.length} / ${MAX_BULK_PHOTOS}`
      : '';
    startBtn.disabled = running || pendingFiles.length === 0;
    pendingGrid.innerHTML = pendingFiles.map((item, index) => `
      <div class="relative rounded-lg overflow-hidden border border-outline-variant bg-surface-container aspect-square">
        <img src="${escapeHtml(item.previewUrl)}" alt="${escapeHtml(t('صورة القطعة'))} ${index + 1}" class="w-full h-full object-cover">
        <button type="button" data-remove-pending="${index}" aria-label="${escapeHtml(t('شيل الصورة دي'))}" class="absolute top-1 end-1 min-h-[36px] min-w-[36px] rounded-lg bg-white/90 border border-outline-variant text-sm font-extrabold text-red-700 cursor-pointer">✕</button>
      </div>`).join('');
  }

  function addPendingFiles(files) {
    if (running || !files.length) return;
    const { accepted, dropped } = capBulkPhotos(files, pendingFiles.length);
    for (const file of accepted) {
      pendingFiles.push({ file, previewUrl: URL.createObjectURL(file) });
    }
    renderPending();
    if (dropped) {
      setStatus(`الحد الأقصى ${MAX_BULK_PHOTOS} صورة في المرة من كل المصادر، فمش هنضيف ${dropped} صورة زيادة.`);
    } else if (accepted.length) {
      setStatus('');
    }
  }

  function clearPending() {
    for (const item of pendingFiles) URL.revokeObjectURL(item.previewUrl);
    pendingFiles = [];
    renderPending();
  }

  pendingGrid.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-remove-pending]');
    if (!button || running) return;
    const [removed] = pendingFiles.splice(Number(button.dataset.removePending), 1);
    if (removed) URL.revokeObjectURL(removed.previewUrl);
    renderPending();
  });
  document.getElementById('bulk-clear-pending').addEventListener('click', () => { if (!running) clearPending(); });
  startBtn.addEventListener('click', () => {
    if (running || !pendingFiles.length) return;
    const files = pendingFiles.map((item) => item.file);
    clearPending();
    stopCamera();
    startBulk(files);
  });

  // ---- Live camera snap loop (ported from the old quick capture) ----
  function stopCamera() {
    cameraRequest += 1;
    cameraStream?.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    video.srcObject = null;
    cameraBox.classList.add('hidden');
  }

  document.getElementById('bulk-start-camera').addEventListener('click', async () => {
    let request;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error(t('الكاميرا المباشرة مش متاحة هنا. استخدم كاميرا الموبايل.'));
      stopCamera();
      request = cameraRequest;
      const nextStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (request !== cameraRequest) {
        nextStream.getTracks().forEach((track) => track.stop());
        return;
      }
      cameraStream = nextStream;
      video.srcObject = cameraStream;
      cameraBox.classList.remove('hidden');
      renderPending();
      await video.play();
    } catch (err) {
      if (request !== undefined && request !== cameraRequest) return;
      stopCamera();
      setStatus(err?.message || 'تعذر تشغيل الكاميرا. استخدم كاميرا الموبايل.');
    }
  });
  document.getElementById('bulk-stop-camera').addEventListener('click', stopCamera);
  window.addEventListener('pagehide', stopCamera);

  document.getElementById('bulk-snap-btn').addEventListener('click', async () => {
    if (running || snapping) return;
    if (pendingFiles.length >= MAX_BULK_PHOTOS) {
      setStatus(`الحد الأقصى ${MAX_BULK_PHOTOS} صورة في المرة من كل المصادر.`);
      return;
    }
    if (!video.videoWidth || !video.videoHeight) {
      setStatus('استنى لما الكاميرا تجهز.');
      return;
    }
    snapping = true;
    try {
      const canvas = document.createElement('canvas');
      const snapSize = scaledDimensions(video.videoWidth, video.videoHeight, 1280);
      canvas.width = snapSize.width;
      canvas.height = snapSize.height;
      const context = canvas.getContext('2d');
      if (!context) { setStatus('تعذر التقاط الصورة.'); return; }
      context.drawImage(video, 0, 0, snapSize.width, snapSize.height);
      let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
      if (!blob || blob.type !== 'image/webp') {
        blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      }
      canvas.width = 0;
      canvas.height = 0;
      if (!blob) { setStatus('تعذر التقاط الصورة.'); return; }
      const extension = blob.type === 'image/webp' ? 'webp' : 'jpg';
      addPendingFiles([new File([blob], `capture-${Date.now()}.${extension}`, { type: blob.type })]);
    } finally {
      snapping = false;
    }
  });

  document.getElementById('bulk-device-camera').addEventListener('click', () => { if (!running) cameraInput.click(); });
  document.getElementById('bulk-gallery-btn').addEventListener('click', () => { if (!running) input.click(); });
  cameraInput.addEventListener('change', () => {
    if (cameraInput.files.length) addPendingFiles([...cameraInput.files]);
    cameraInput.value = '';
  });

  // ---- Draft cards ----
  function categoryOptions(selected) {
    const opts = [`<option value="">${escapeHtml(t('اختار التصنيف'))}</option>`];
    for (const category of Object.keys(PRODUCT_CATEGORIES)) {
      opts.push(`<option value="${escapeHtml(category)}" ${category === selected ? 'selected' : ''}>${escapeHtml(category)}</option>`);
    }
    return opts.join('');
  }

  function subcategoryOptions(category, selected) {
    const parts = PRODUCT_CATEGORIES[category] || [];
    const opts = [`<option value="">${escapeHtml(t('اختار نوع القطعة'))}</option>`];
    for (const part of parts) {
      opts.push(`<option value="${escapeHtml(part)}" ${part === selected ? 'selected' : ''}>${escapeHtml(part)}</option>`);
    }
    return opts.join('');
  }

  function positionOptions(draft) {
    const options = getPartPositionOptions(draft.subcategory || '', draft.category || '');
    const placeholder = options.length ? t('اختار الجهة') : t('لا تنطبق');
    const opts = [`<option value="">${escapeHtml(placeholder)}</option>`];
    for (const option of options) {
      opts.push(`<option value="${escapeHtml(option.id)}" ${option.id === draft.position ? 'selected' : ''}>${escapeHtml(isEn() ? option.en : option.ar)}</option>`);
    }
    return opts.join('');
  }

  function engineCcOptions(selected) {
    const current = normalizeEngineCC(selected) || '';
    const opts = [`<option value="">${escapeHtml(t('غير محددة'))}</option>`];
    for (const option of ENGINE_CC_OPTIONS) {
      if (option.code === 'all') continue;
      opts.push(`<option value="${escapeHtml(option.code)}" ${option.code === current ? 'selected' : ''}>${escapeHtml(isEn() ? option.en : option.ar)}</option>`);
    }
    return opts.join('');
  }

  const fieldClass = 'w-full min-h-[44px] bg-surface-container-lowest border border-outline-variant rounded-lg p-2.5 text-sm focus:border-secondary focus:ring-1 focus:ring-secondary text-on-surface';
  const labelClass = 'block text-xs font-extrabold text-on-surface mb-1';

  function renderDrafts() {
    countEl.textContent = String(drafts.length);
    emptyEl.classList.toggle('hidden', drafts.length > 0);
    publishSelectedBtn.disabled = drafts.length === 0;
    grid.innerHTML = drafts.map((draft) => {
      const photo = sanitizeImageUrl(draft.photoUrls?.[0] || '');
      const meta = draftMeta.get(draft.id) || {};
      const needsConfirm = Boolean(meta.confidence && meta.confidence !== 'high');
      const partType = draft.partType === 'new' ? 'new' : 'used';
      return `
      <article class="rounded-xl border border-outline-variant bg-surface-container-lowest shadow-sm overflow-hidden flex flex-col" data-draft-id="${escapeHtml(draft.id)}">
        <div class="relative aspect-video bg-surface-container">
          ${photo ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(draft.partName || t('صورة القطعة'))}" class="w-full h-full object-cover" loading="lazy">` : `<div class="w-full h-full flex items-center justify-center text-on-surface-variant"><span class="material-symbols-outlined text-4xl" aria-hidden="true">image</span></div>`}
          <span class="absolute top-2 start-2 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-extrabold">${escapeHtml(t('مسودة — مش منشورة'))}</span>
          <label class="absolute top-2 end-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-white/90 border border-outline-variant cursor-pointer" title="${escapeHtml(t('تحديد للنشر'))}">
            <input type="checkbox" class="bulk-draft-select w-5 h-5 rounded border-outline-variant text-primary focus:ring-secondary cursor-pointer" data-id="${escapeHtml(draft.id)}" aria-label="${escapeHtml(t('تحديد للنشر'))}" ${selectedIds.has(draft.id) ? 'checked' : ''}>
          </label>
        </div>
        <div class="p-4 space-y-3 flex-1 flex flex-col">
          ${meta.confidence ? `<p class="text-xs font-extrabold ${needsConfirm ? 'text-amber-800' : 'text-on-surface-variant'}">${escapeHtml(needsConfirm ? t('اقتراح ذكاء اصطناعي محتاج مراجعة دقيقة') : t('اقتراح ذكاء اصطناعي — راجعه قبل النشر'))}</p>` : ''}
          <div>
            <label class="${labelClass}">${escapeHtml(t('اسم القطعة'))}</label>
            <input type="text" data-field="partName" value="${escapeHtml(draft.partName || '')}" maxlength="200" placeholder="${escapeHtml(t('اكتب اسم القطعة'))}" class="${fieldClass}">
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="${labelClass}">${escapeHtml(t('التصنيف الرئيسي'))}</label>
              <select data-field="category" class="${fieldClass}">${categoryOptions(draft.category || '')}</select>
            </div>
            <div>
              <label class="${labelClass}">${escapeHtml(t('اسم القطعة (النوع)'))}</label>
              <select data-field="subcategory" class="${fieldClass}">${subcategoryOptions(draft.category || '', draft.subcategory || '')}</select>
            </div>
            <div>
              <label class="${labelClass}">${escapeHtml(t('الماركة'))}</label>
              <input type="text" data-field="make" value="${escapeHtml(draft.make || '')}" maxlength="100" placeholder="${escapeHtml(t('مثال: هيونداي'))}" class="${fieldClass}">
            </div>
            <div>
              <label class="${labelClass}">${escapeHtml(t('الموديل'))}</label>
              <input type="text" data-field="model" value="${escapeHtml(draft.model || '')}" maxlength="100" placeholder="${escapeHtml(t('مثال: النترا'))}" class="${fieldClass}">
            </div>
            <div>
              <label class="${labelClass}">${escapeHtml(t('السنة أو النطاق'))}</label>
              <input type="text" data-field="year" value="${escapeHtml(draft.year || '')}" maxlength="40" dir="ltr" placeholder="2015-2022" class="${fieldClass}">
            </div>
            <div>
              <label class="${labelClass}">${escapeHtml(t('سعة المحرك'))}</label>
              <select data-field="engineCC" class="${fieldClass}">${engineCcOptions(draft.engineCC)}</select>
            </div>
            <div>
              <label class="${labelClass}">${escapeHtml(t('جهة القطعة'))}</label>
              <select data-field="position" class="${fieldClass}">${positionOptions(draft)}</select>
            </div>
            <div>
              <label class="${labelClass}">${escapeHtml(t('جديدة ولا مستعملة'))}</label>
              <select data-field="partType" class="${fieldClass}">
                <option value="used" ${partType === 'used' ? 'selected' : ''}>${escapeHtml(t('مستعملة'))}</option>
                <option value="new" ${partType === 'new' ? 'selected' : ''}>${escapeHtml(t('جديدة'))}</option>
              </select>
            </div>
            ${partType === 'new' ? `
            <div class="col-span-2">
              <label class="${labelClass}">${escapeHtml(t('بلد التصنيع'))}</label>
              <input type="text" data-field="manufacturerCountry" value="${escapeHtml(draft.manufacturerCountry || '')}" maxlength="80" placeholder="${escapeHtml(t('مثال: اليابان'))}" class="${fieldClass}">
            </div>` : `
            <div class="col-span-2">
              <label class="${labelClass}">${escapeHtml(t('حالة القطعة'))}</label>
              <select data-field="conditionGrade" class="${fieldClass}">
                <option value="" ${!draft.conditionGrade ? 'selected' : ''}>${escapeHtml(t('اختار الحالة'))}</option>
                <option value="perfect" ${draft.conditionGrade === 'perfect' ? 'selected' : ''}>${escapeHtml(t('ممتازة'))}</option>
                <option value="good" ${draft.conditionGrade === 'good' ? 'selected' : ''}>${escapeHtml(t('جيدة جداً'))}</option>
                <option value="fair" ${draft.conditionGrade === 'fair' ? 'selected' : ''}>${escapeHtml(t('جيدة'))}</option>
              </select>
            </div>`}
          </div>
          <div>
            <label class="${labelClass}">${escapeHtml(t('السعر (جنيه) — اختياري'))}</label>
            <input type="number" data-field="price" dir="ltr" min="0" step="any" inputmode="decimal" value="${draft.price > 0 ? escapeHtml(draft.price) : ''}" placeholder="السعر عند التواصل" class="${fieldClass} tabular-nums">
          </div>
          ${needsConfirm ? `
          <label class="min-h-[44px] inline-flex items-center gap-2 text-sm font-extrabold text-on-surface cursor-pointer">
            <input type="checkbox" data-field="confirmedReview" class="w-5 h-5 rounded border-outline-variant text-primary focus:ring-secondary cursor-pointer" ${meta.confirmedReview ? 'checked' : ''}>
            ${escapeHtml(t('راجعت بيانات القطعة دي ومتأكد إنها صح'))}
          </label>` : ''}
          <p data-draft-error role="alert" class="hidden rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-800"></p>
          <div class="mt-auto flex flex-wrap gap-2 pt-1">
            <button type="button" data-action="publish" class="flex-1 min-h-[44px] px-3 py-2 rounded-lg bg-primary text-white text-sm font-bold hover:bg-secondary transition-colors cursor-pointer disabled:opacity-50">${escapeHtml(t('نشر'))}</button>
            <button type="button" data-action="save" class="min-h-[44px] px-3 py-2 rounded-lg border border-outline text-sm font-bold text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer disabled:opacity-50">${escapeHtml(t('حفظ التعديلات'))}</button>
            <button type="button" data-action="retry" class="min-h-[44px] px-3 py-2 rounded-lg border border-outline text-sm font-bold text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer disabled:opacity-50">${escapeHtml(t('إعادة تحليل الصورة'))}</button>
            <button type="button" data-action="delete" class="min-h-[44px] px-3 py-2 rounded-lg border border-red-200 text-sm font-bold text-red-700 hover:bg-red-50 transition-colors cursor-pointer disabled:opacity-50">${escapeHtml(t('حذف المسودة'))}</button>
          </div>
        </div>
      </article>`;
    }).join('');
  }

  async function loadDrafts() {
    if (!sellerUid) return;
    const listings = await fetchSellerListings(sellerUid);
    const loaded = (listings || []).filter((item) => String(item.status || '').toLowerCase() === 'draft');
    // Preserve unsaved card edits for drafts we already had on screen.
    const localById = new Map(drafts.map((draft) => [draft.id, draft]));
    drafts = loaded.map((draft) => {
      const local = localById.get(draft.id);
      return local ? { ...draft, ...readCardValues(local) } : draft;
    });
    renderDrafts();
  }

  function readCard(card) {
    const get = (field) => card.querySelector(`[data-field="${field}"]`)?.value?.trim() || '';
    const partType = get('partType') === 'new' ? 'new' : 'used';
    return {
      partName: get('partName'),
      category: get('category'),
      subcategory: get('subcategory'),
      make: get('make'),
      model: get('model'),
      year: get('year'),
      engineCC: normalizeEngineCC(get('engineCC')) || null,
      position: get('position') || null,
      partType,
      conditionGrade: partType === 'used' ? (get('conditionGrade') || null) : null,
      manufacturerCountry: partType === 'new' ? get('manufacturerCountry') : '',
      price: get('price'),
      confirmedReview: Boolean(card.querySelector('[data-field="confirmedReview"]')?.checked)
    };
  }

  // Keep unsaved card edits in the drafts array so re-renders (category
  // change, publish of a sibling, retry) never wipe them.
  function syncCard(card) {
    const id = card?.dataset.draftId;
    if (!id) return null;
    const values = readCard(card);
    const meta = draftMeta.get(id) || {};
    meta.confirmedReview = values.confirmedReview;
    draftMeta.set(id, meta);
    drafts = drafts.map((item) => (item.id === id ? { ...item, ...values } : item));
    return drafts.find((item) => item.id === id) || null;
  }

  function syncAllCards() {
    grid.querySelectorAll('[data-draft-id]').forEach((card) => syncCard(card));
  }

  // Partial condition (used without grade / new without country) cannot
  // be stored yet; save everything else and let publish validation ask
  // for the missing piece.
  function savePayload(values) {
    const { confirmedReview, ...rest } = values;
    const conditionComplete = rest.partType === 'new'
      ? Boolean(rest.manufacturerCountry)
      : Boolean(rest.conditionGrade);
    if (!conditionComplete) {
      delete rest.partType;
      delete rest.conditionGrade;
      delete rest.manufacturerCountry;
    }
    return rest;
  }

  function showCardError(card, message) {
    const el = card?.querySelector('[data-draft-error]');
    if (!el) return;
    el.textContent = message ? t(message) : '';
    el.classList.toggle('hidden', !message);
  }

  function loadWarrantyPolicy() {
    if (!warrantyPolicyPromise) {
      warrantyPolicyPromise = fetchSellerWarrantySettings().catch(() => null);
    }
    return warrantyPolicyPromise;
  }

  async function publishCard(card, { skipPriceReminder = false } = {}) {
    const id = card.dataset.draftId;
    const draft = syncCard(card) || {};
    const meta = draftMeta.get(id) || {};
    const values = { ...draft, confidence: meta.confidence || '', confirmedReview: Boolean(meta.confirmedReview) };
    const check = validateDraftForPublish(values);
    if (!check.ok) {
      showCardError(card, check.errors[0]);
      return false;
    }
    if (!skipPriceReminder && !confirmMissingPrice([values], { lang: document.documentElement.lang === 'en' ? 'en' : 'ar' })) {
      card.querySelector('[data-field="price"]')?.focus();
      return false;
    }
    showCardError(card, '');
    const warrantyPolicy = await loadWarrantyPolicy();
    const publishValues = {
      ...values,
      ...bulkPublishDefaults({ profile: sellerProfile, warrantyPolicy, category: values.category })
    };
    const result = await publishDraftListing(id, publishValues, { isVerified: Boolean(sellerProfile?.isVerified) });
    drafts = drafts.filter((item) => item.id !== id);
    draftMeta.delete(id);
    selectedIds.delete(id);
    renderDrafts();
    setStatus(result.status === 'approved'
      ? 'اتنشرت القطعة وبقت ظاهرة للزبائن.'
      : 'اتبعتت القطعة للمراجعة، وهتظهر للزبائن بعد اعتماد الإدارة.');
    return true;
  }

  async function retryCard(card) {
    const id = card.dataset.draftId;
    const draft = syncCard(card);
    if (!draft) return;
    const meta = draftMeta.get(id) || {};
    let file = meta.file || null;
    if (!file) {
      const photoUrl = sanitizeImageUrl(draft.photoUrls?.[0] || '');
      if (!photoUrl) throw new Error('مفيش صورة للمسودة دي عشان نعيد تحليلها.');
      const response = await fetch(photoUrl);
      if (!response.ok) throw new Error('تعذر تحميل صورة المسودة لإعادة التحليل.');
      const blob = await response.blob();
      file = new File([blob], 'draft-photo', { type: blob.type || 'image/jpeg' });
    }
    const suggestion = await analyzePhoto(file);
    if (!suggestion) throw new Error('تعذر تحليل الصورة. حاول تاني.');
    const { draft: merged } = applySuggestionToDraft(draft, suggestion, { vehicleDefaults: vehicleDefaults() });
    drafts = drafts.map((item) => (item.id === id ? { ...item, ...merged } : item));
    draftMeta.set(id, { ...meta, confidence: suggestion.confidence || 'low', confirmedReview: false });
    await updateDraftListing(id, savePayload(readCardValues(merged)));
    renderDrafts();
    setStatus('اتحلّلت الصورة من جديد واتملّت البيانات الناقصة. راجع المسودة قبل النشر.');
  }

  function readCardValues(draft) {
    return {
      partName: draft.partName || '',
      category: draft.category || '',
      subcategory: draft.subcategory || '',
      make: draft.make || '',
      model: draft.model || '',
      year: draft.year || '',
      engineCC: normalizeEngineCC(draft.engineCC) || null,
      position: draft.position || null,
      partType: draft.partType === 'new' ? 'new' : 'used',
      conditionGrade: draft.conditionGrade || null,
      manufacturerCountry: draft.manufacturerCountry || '',
      price: draft.price > 0 ? draft.price : null
    };
  }

  grid.addEventListener('change', (event) => {
    const selectBox = event.target.closest?.('.bulk-draft-select');
    if (selectBox) {
      if (selectBox.checked) selectedIds.add(selectBox.dataset.id);
      else selectedIds.delete(selectBox.dataset.id);
      return;
    }
    const field = event.target.closest?.('[data-field]')?.dataset.field;
    if (!['category', 'subcategory', 'partType'].includes(field)) return;
    const card = event.target.closest('[data-draft-id]');
    syncAllCards();
    const draft = drafts.find((item) => item.id === card?.dataset.draftId);
    if (!draft) return;
    if (field === 'category') {
      draft.subcategory = '';
      draft.position = null;
    }
    if (field === 'subcategory') draft.position = null;
    renderDrafts();
  });

  grid.addEventListener('click', async (event) => {
    const button = event.target.closest?.('[data-action]');
    if (!button || button.disabled) return;
    const card = button.closest('[data-draft-id]');
    const id = card?.dataset.draftId;
    if (!card || !id) return;
    button.disabled = true;
    try {
      if (button.dataset.action === 'publish') {
        syncAllCards();
        await publishCard(card);
      } else if (button.dataset.action === 'save') {
        syncCard(card);
        await updateDraftListing(id, savePayload(readCard(card)));
        showCardError(card, '');
        setStatus('اتحفظت تعديلات المسودة.');
      } else if (button.dataset.action === 'retry') {
        syncAllCards();
        await retryCard(card);
      } else if (button.dataset.action === 'delete') {
        if (!window.confirm(t('متأكد إنك عايز تحذف المسودة دي؟'))) return;
        await deleteDraftListing(id);
        drafts = drafts.filter((item) => item.id !== id);
        draftMeta.delete(id);
        selectedIds.delete(id);
        syncAllCards();
        renderDrafts();
        setStatus('اتحذفت المسودة.');
      }
    } catch (err) {
      showCardError(card, err?.message || 'حصلت مشكلة. حاول تاني.');
    } finally {
      button.disabled = false;
    }
  });

  selectAllEl.addEventListener('change', () => {
    selectedIds.clear();
    if (selectAllEl.checked) drafts.forEach((draft) => selectedIds.add(draft.id));
    grid.querySelectorAll('.bulk-draft-select').forEach((box) => { box.checked = selectAllEl.checked; });
  });

  publishSelectedBtn.addEventListener('click', async () => {
    syncAllCards();
    const ids = drafts.filter((draft) => selectedIds.has(draft.id)).map((draft) => draft.id);
    if (!ids.length) {
      setStatus('حدّد مسودة واحدة على الأقل عشان تنشرها.');
      return;
    }
    const selectedCards = ids
      .map((id) => grid.querySelector(`[data-draft-id="${CSS.escape(id)}"]`))
      .filter(Boolean);
    const missingPriceDrafts = selectedCards
      .map((card) => ({ ...(drafts.find((item) => item.id === card.dataset.draftId) || {}), ...readCard(card) }))
      .filter((values) => validateDraftForPublish(values).ok);
    if (!confirmMissingPrice(missingPriceDrafts, { lang: document.documentElement.lang === 'en' ? 'en' : 'ar' })) return;
    publishSelectedBtn.disabled = true;
    let published = 0;
    let blocked = 0;
    try {
      for (const id of ids) {
        const card = grid.querySelector(`[data-draft-id="${CSS.escape(id)}"]`);
        if (!card) continue;
        try {
          if (await publishCard(card, { skipPriceReminder: true })) published += 1;
          else blocked += 1;
        } catch (err) {
          blocked += 1;
          showCardError(card, err?.message || 'حصلت مشكلة. حاول تاني.');
        }
      }
      setStatus(blocked
        ? `اتنشر ${published}، ولسه ${blocked} مسودة محتاجة تكملة بيانات.`
        : `اتنشرت ${published} قطعة بنجاح.`);
    } finally {
      publishSelectedBtn.disabled = drafts.length === 0;
    }
  });

  document.getElementById('bulk-apply-defaults').addEventListener('click', async (event) => {
    const defaults = vehicleDefaults();
    if (!defaults.make && !defaults.year && !defaults.engineCC) {
      setStatus('املّي بيانات العربية الأول (الماركة والموديل أو السنة أو سعة المحرك).');
      return;
    }
    syncAllCards();
    const button = event.currentTarget;
    button.disabled = true;
    let updated = 0;
    try {
      for (const draft of [...drafts]) {
        const { draft: next, changed } = applyBatchVehicleDefaults(draft, defaults);
        if (!changed) continue;
        await updateDraftListing(draft.id, {
          make: next.make || '',
          model: next.model || '',
          year: next.year || '',
          engineCC: normalizeEngineCC(next.engineCC) || null
        });
        drafts = drafts.map((item) => (item.id === draft.id ? { ...item, ...next } : item));
        updated += 1;
      }
      renderDrafts();
      setStatus(updated
        ? `اتطبّقت بيانات العربية على ${updated} مسودة كانت ناقصها.`
        : 'مفيش مسودات ناقصها بيانات العربية دي.');
    } catch (err) {
      renderDrafts();
      setStatus(err?.message || 'حصلت مشكلة أثناء تطبيق بيانات العربية. حاول تاني.');
    } finally {
      button.disabled = false;
    }
  });

  async function analyzePhoto(file) {
    const [image, token] = await Promise.all([photoAnalysisPayload(file), getAccessToken()]);
    if (!token) throw new Error('سجّل دخولك كتاجر عشان نفعّل تحليل الصور.');
    const response = await fetch(apiUrl('/api/seller/analyze-photo'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      // source:'bulk' draws on the bulk 120/hour bucket, not the
      // handwritten-sheet / creation 30/hour bucket.
      body: JSON.stringify({ image, source: 'bulk' })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const err = new Error(result.error || 'تعذر تحليل الصورة.');
      err.status = response.status;
      throw err;
    }
    return result.suggestion || null;
  }

  async function startBulk(files) {
    if (running || !files.length) return;
    const { accepted, dropped } = capBulkPhotos(files);
    const defaults = vehicleDefaults();
    running = true;
    cancelRequested = false;
    cancelBtn.disabled = false;
    progressWrap.classList.remove('hidden');
    renderPending();
    setStatus(dropped ? `اخترنا أول ${MAX_BULK_PHOTOS} صورة بس — الحد الأقصى ${MAX_BULK_PHOTOS} صورة في المرة.` : '');
    try {
      const summary = await runBulkPhotoQueue(accepted, {
        isCancelled: () => cancelRequested,
        prepare: async (file) => {
          validateImageFile(file);
          return uploadListingPhoto(file);
        },
        analyze: (file) => analyzePhoto(file),
        createDraft: async (file, suggestion, photoUrl) => {
          const payload = draftFromSuggestion(suggestion, {
            photoUrl,
            vehicleDefaults: defaults,
            seller: {
              sellerName: sellerProfile?.sellerName || sellerProfile?.storeName || '',
              sellerContact: sellerProfile?.phone || '',
              sellerLocation: sellerProfile?.address || ''
            }
          });
          const id = await createListing(payload);
          draftMeta.set(id, {
            confidence: suggestion?.confidence || 'low',
            confirmedReview: false,
            file
          });
          return id;
        },
        onProgress: ({ index, total, phase }) => {
          const done = phase === 'done' ? total : index + (phase === 'working' ? 0 : 1);
          const percent = total ? Math.round((done / total) * 100) : 0;
          progressBar.style.width = `${percent}%`;
          progressBarWrap.setAttribute('aria-valuenow', String(percent));
          progressText.textContent = phase === 'done'
            ? t('خلصنا إنشاء المسودات.')
            : `${t('بنجهّز المسودات')} — ${Math.min(index + 1, total)} / ${total}`;
        }
      });
      const parts = [`اتعملت ${summary.created.length} مسودة`];
      if (summary.manualCount) parts.push(`${summary.manualCount} منهم يدوية من غير تحليل`);
      if (summary.failed.length) parts.push(`${summary.failed.length} صورة مقدرناش نعملها`);
      if (summary.cancelled) parts.push(`ولغيت الباقي (${summary.remaining} صورة متعملتش)`);
      setStatus(`${parts.join('، ')}. راجع المسودات تحت قبل النشر — السعر اختياري.${summary.quotaMessage ? ` ${summary.quotaMessage}` : ''}`);
      syncAllCards();
      await loadDrafts().catch(() => {});
    } catch (err) {
      setStatus(err?.message || 'حصلت مشكلة أثناء إنشاء المسودات. حاول تاني.');
    } finally {
      running = false;
      cancelBtn.disabled = true;
      progressWrap.classList.add('hidden');
      renderPending();
    }
  }

  dropzone.addEventListener('click', () => { if (!running) input.click(); });
  dropzone.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && !running) {
      event.preventDefault();
      input.click();
    }
  });
  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropzone.classList.add('border-secondary');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('border-secondary'));
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('border-secondary');
    if (event.dataTransfer.files.length) addPendingFiles([...event.dataTransfer.files]);
  });
  input.addEventListener('change', () => {
    if (input.files.length) addPendingFiles([...input.files]);
    input.value = '';
  });
  cancelBtn.addEventListener('click', () => {
    cancelRequested = true;
    cancelBtn.disabled = true;
    progressText.textContent = t('هنوقف بعد الصورة الحالية...');
  });

  guardSellerPage({
    auth,
    onAuthStateChanged,
    buyerRedirect: '/buyer_account',
    guestRedirect: '/login',
    onAuthorized: async (seller) => {
      sellerUid = seller.uid;
      try { sellerProfile = await getSellerProfile(seller.uid); } catch { sellerProfile = null; }
      try {
        await loadDrafts();
      } catch (err) {
        setStatus(err?.message || 'تعذر تحميل المسودات. حدّث الصفحة وحاول تاني.');
      }
    }
  });
