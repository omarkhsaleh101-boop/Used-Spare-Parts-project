    import { escapeHtml, sanitizeImageUrl } from '/src/shared/lib/html-utils.js';
    import { apiUrl } from '/src/shared/lib/api-client.js';
    import { openCameraCaptureModal, supportsLiveCamera } from '/src/shared/ui/camera-capture.js';
    import { blobToDataUrl, compressImage, imageExtensionForType } from '/src/shared/lib/image-compress.js';
    import { formatEngineCCLabel, normalizeEngineCC } from '/src/data/engineDisplacements.js';
    import {
      MIN_INSPECTION_PHOTOS,
      MAX_INSPECTION_PHOTOS,
      MAX_INSPECTION_PHOTO_DATA_URL_LENGTH,
      MAX_INSPECTION_VIDEO_BYTES,
      getVisualStatusMeta,
      normalizePackageSize,
      sanitizeInspectionMediaUrl
    } from '/src/features/orders/order-visual-proof.js';

    const urlParams = new URLSearchParams(window.location.search);
    const token = String(urlParams.get('token') || '').trim();

    const loadingEl = document.getElementById('capture-loading');
    const errorStateEl = document.getElementById('capture-error-state');
    const errorMessageEl = document.getElementById('capture-error-message');
    const workspaceEl = document.getElementById('capture-workspace');
    const stickyBarEl = document.getElementById('capture-sticky-bar');
    const headerOrderNumEl = document.getElementById('capture-header-order-num');
    const headerTitleEl = document.getElementById('capture-header-title');
    const headerSubtitleEl = document.getElementById('capture-header-subtitle');

    const photosPreviewGrid = document.getElementById('photos-preview-grid');
    const photosCounterBadge = document.getElementById('photos-counter-badge');
    const photoProgressEl = document.getElementById('photo-upload-progress');
    const photoProgressTextEl = document.getElementById('photo-upload-progress-text');

    const videoProgressEl = document.getElementById('video-upload-progress');
    const videoPreviewWrap = document.getElementById('video-preview-wrap');
    const videoPreviewPlayer = document.getElementById('video-preview-player');
    const videoStatusBadge = document.getElementById('video-status-badge');

    const priceSectionEl = document.getElementById('capture-price-section');
    const priceMissingNoteEl = document.getElementById('capture-price-missing-note');
    const priceExistingBoxEl = document.getElementById('capture-price-existing-box');
    const priceExistingValueEl = document.getElementById('capture-price-existing-value');
    const btnEditPriceEl = document.getElementById('btn-edit-price');
    const priceInputWrapEl = document.getElementById('capture-price-input-wrap');
    const priceInputEl = document.getElementById('capture-price-input');
    const btnCancelEditPriceEl = document.getElementById('btn-cancel-edit-price');

    const packageSectionEl = document.getElementById('capture-demo-package');
    const packageSizeSelectEl = document.getElementById('capture-package-size');
    const packageSizeButtons = Array.from(document.querySelectorAll('#package-size-buttons button[data-package-size]'));

    const photoCameraInput = document.getElementById('photo-camera-input');
    const photoGalleryInput = document.getElementById('photo-gallery-input');
    const videoCameraInput = document.getElementById('video-camera-input');
    const videoGalleryInput = document.getElementById('video-gallery-input');
    const workerNameInput = document.getElementById('worker-name-input');
    const workerNameLabel = document.getElementById('worker-name-label');
    const submitFeedbackEl = document.getElementById('capture-submit-feedback');
    const submitDesktopBtn = document.getElementById('btn-submit-desktop');
    const submitMobileBtn = document.getElementById('btn-submit-mobile');
    const submitDesktopLabelEl = document.getElementById('btn-submit-desktop-label');
    const submitMobileLabelEl = document.getElementById('btn-submit-mobile-label');

    const successTitleEl = document.getElementById('capture-success-title');
    const successBodyEl = document.getElementById('capture-success-body');
    const buyerProofActionsEl = document.getElementById('capture-buyer-proof-actions');
    const buyerProofLinkEl = document.getElementById('capture-buyer-proof-link');
    const btnCopyBuyerProofEl = document.getElementById('btn-copy-buyer-proof');
    const btnCopyBuyerProofLabelEl = document.getElementById('btn-copy-buyer-proof-label');

    const PACKAGE_SIZE_LABELS_AR = { small: 'صغير', medium: 'متوسط', large: 'كبير' };

    let mediaConfig = null;
    let capturedPhotos = [];
    let capturedVideoUrl = '';
    let isUploadingMedia = false;
    let isSubmitting = false;
    let isQuoteMode = false;
    let isPriceMissing = false;
    let isEditingPrice = false;
    let existingListingPrice = 0;
    let packageSectionRequired = false;
    let latestBuyerProofUrl = '';

    function getDefaultSubmitLabel() {
      return isQuoteMode ? 'حفظ السعر والصور وإرسال العرض' : 'حفظ وإرسال الصور للتاجر والمشتري';
    }

    function showFatalError(message) {
      loadingEl.classList.add('hidden');
      workspaceEl.classList.add('hidden');
      stickyBarEl.classList.add('hidden');
      errorMessageEl.textContent = message || 'رابط الطلب غير صالح أو منتهي الصلاحية.';
      errorStateEl.classList.remove('hidden');
    }

    function showFeedback(message, type = 'error') {
      submitFeedbackEl.textContent = message;
      submitFeedbackEl.className = type === 'success'
        ? 'rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900'
        : 'rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-800';
      submitFeedbackEl.classList.remove('hidden');
    }

    function hideFeedback() {
      submitFeedbackEl.classList.add('hidden');
      submitFeedbackEl.textContent = '';
    }

    function syncSubmitState() {
      const busy = isUploadingMedia || isSubmitting;
      if (submitDesktopBtn) submitDesktopBtn.disabled = busy;
      if (submitMobileBtn) submitMobileBtn.disabled = busy;
    }

    function selectPackageSize(sizeValue) {
      const normalized = normalizePackageSize(sizeValue);
      if (packageSizeSelectEl) {
        packageSizeSelectEl.value = normalized;
      }
      packageSizeButtons.forEach((btn) => {
        const isSelected = btn.getAttribute('data-package-size') === normalized;
        btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
        btn.className = isSelected
          ? 'min-h-[60px] rounded-xl border-2 border-zinc-900 bg-zinc-900 text-white px-2.5 py-2.5 text-center shadow-sm transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5'
          : 'min-h-[60px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 px-2.5 py-2.5 text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5';
      });
    }

    packageSizeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        hideFeedback();
        selectPackageSize(btn.getAttribute('data-package-size'));
      });
    });

    packageSizeSelectEl?.addEventListener('change', (e) => {
      selectPackageSize(e.target.value);
    });

    function syncPriceUi() {
      if (!priceSectionEl) return;
      if (!isQuoteMode) {
        priceSectionEl.classList.add('hidden');
        return;
      }
      priceSectionEl.classList.remove('hidden');

      if (isPriceMissing) {
        priceMissingNoteEl?.classList.remove('hidden');
        priceExistingBoxEl?.classList.add('hidden');
        priceInputWrapEl?.classList.remove('hidden');
        btnCancelEditPriceEl?.classList.add('hidden');
      } else if (isEditingPrice) {
        priceMissingNoteEl?.classList.add('hidden');
        priceExistingBoxEl?.classList.add('hidden');
        priceInputWrapEl?.classList.remove('hidden');
        btnCancelEditPriceEl?.classList.remove('hidden');
      } else {
        priceMissingNoteEl?.classList.add('hidden');
        priceExistingBoxEl?.classList.remove('hidden');
        priceInputWrapEl?.classList.add('hidden');
        if (priceExistingValueEl) {
          priceExistingValueEl.textContent = `${Number(existingListingPrice).toLocaleString('en-US')} ج.م`;
        }
      }
    }

    btnEditPriceEl?.addEventListener('click', () => {
      hideFeedback();
      isEditingPrice = true;
      if (priceInputEl && existingListingPrice > 0) {
        priceInputEl.value = String(existingListingPrice);
      }
      syncPriceUi();
      priceInputEl?.focus();
      priceInputEl?.select();
    });

    btnCancelEditPriceEl?.addEventListener('click', () => {
      hideFeedback();
      isEditingPrice = false;
      if (priceInputEl) {
        priceInputEl.value = existingListingPrice > 0 ? String(existingListingPrice) : '';
      }
      syncPriceUi();
    });

    function renderPhotosGrid() {
      photosCounterBadge.textContent = `${capturedPhotos.length} / ${MAX_INSPECTION_PHOTOS} (الحد الأدنى ${MIN_INSPECTION_PHOTOS})`;
      photosPreviewGrid.innerHTML = capturedPhotos.map((src, index) => {
        const safeSrc = sanitizeImageUrl(src);
        if (!safeSrc) return '';
        return `
          <div class="relative aspect-square rounded-xl border border-slate-200 bg-slate-100 overflow-hidden group">
            <img src="${escapeHtml(safeSrc)}" alt="صورة القطعة ${index + 1}" class="w-full h-full object-cover" loading="lazy"/>
            <button type="button" data-remove-photo="${index}" aria-label="حذف الصورة ${index + 1}" class="absolute top-1.5 left-1.5 inline-flex items-center justify-center w-9 h-9 rounded-full bg-black/75 text-white hover:bg-rose-600 shadow transition-colors cursor-pointer">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
            </button>
            <span class="absolute bottom-1.5 right-1.5 rounded-md bg-black/65 px-2 py-0.5 text-[10px] font-bold text-white tabular-nums">${index + 1}</span>
          </div>
        `;
      }).join('');
      syncSubmitState();
    }

    function renderVideoPreview() {
      const safeVideo = sanitizeInspectionMediaUrl(capturedVideoUrl, { allowVideoDataUrl: true });
      if (safeVideo) {
        videoPreviewPlayer.src = safeVideo;
        videoPreviewWrap.classList.remove('hidden');
        videoStatusBadge.textContent = 'مرفق';
        videoStatusBadge.className = 'text-xs font-bold text-emerald-700 shrink-0';
      } else {
        videoPreviewPlayer.removeAttribute('src');
        videoPreviewPlayer.load();
        videoPreviewWrap.classList.add('hidden');
        videoStatusBadge.textContent = 'اختياري';
        videoStatusBadge.className = 'text-xs font-bold text-slate-500 shrink-0';
      }
      syncSubmitState();
    }

    photosPreviewGrid.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-remove-photo]');
      if (!btn) return;
      const idx = Number(btn.getAttribute('data-remove-photo'));
      if (Number.isInteger(idx) && idx >= 0 && idx < capturedPhotos.length) {
        capturedPhotos.splice(idx, 1);
        renderPhotosGrid();
      }
    });

    document.getElementById('btn-remove-video')?.addEventListener('click', () => {
      capturedVideoUrl = '';
      renderVideoPreview();
    });

    btnCopyBuyerProofEl?.addEventListener('click', async () => {
      if (!latestBuyerProofUrl) return;
      try {
        await navigator.clipboard.writeText(latestBuyerProofUrl);
        if (btnCopyBuyerProofLabelEl) {
          btnCopyBuyerProofLabelEl.textContent = 'تم النسخ ✓';
          setTimeout(() => {
            btnCopyBuyerProofLabelEl.textContent = 'نسخ رابط المعاينة';
          }, 2200);
        }
      } catch {
        showFeedback('تعذر نسخ الرابط تلقائيًا. اضغط على فتح رابط المعاينة.', 'error');
      }
    });

    // Shared compression: max 1600px, WebP/JPEG q~0.8, target <400KB,
    // EXIF orientation baked in, already-small files untouched. On failure
    // the original is uploaded as-is (server presign validation still
    // applies), except undecodable HEIC/HEIF or oversized originals, which
    // keep the previous Arabic error instead of uploading an unusable file.
    async function prepareInspectionPhoto(file) {
      const result = await compressImage(file);
      if (!result.compressed && !result.skipped) {
        const type = String(file?.type || '').toLowerCase();
        const uploadableOriginal = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(type) &&
          file.size <= 5 * 1024 * 1024;
        if (!uploadableOriginal) {
          throw new Error('تعذر قراءة ملف الصورة. تأكد أنه بصيغة JPG أو PNG أو WebP.');
        }
      }
      return result;
    }

    async function requestWorkerPresignedUpload(contentType, sizeBytes) {
      const res = await fetch(apiUrl('/api/order-capture/presign'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, contentType, sizeBytes })
      });
      if (!res.ok) {
        const errPayload = await res.json().catch(() => ({}));
        const err = new Error(errPayload?.error || 'تعذر تجهيز رابط الرفع المباشر.');
        err.status = res.status;
        throw err;
      }
      return await res.json();
    }

    async function uploadInspectionImage(file) {
      const prepared = await prepareInspectionPhoto(file);
      const blob = prepared.blob || file;
      const contentType = prepared.contentType || String(file.type || 'image/jpeg').toLowerCase();

      try {
        const presign = await requestWorkerPresignedUpload(contentType, blob.size);
        if (presign?.uploadUrl && presign?.publicUrl) {
          const putRes = await fetch(presign.uploadUrl, {
            method: presign.method || 'PUT',
            headers: presign.headers || { 'Content-Type': contentType },
            body: blob
          });
          if (putRes.ok) {
            return presign.publicUrl;
          }
        }
      } catch (err) {
        if (err?.status && err.status !== 503) {
          throw err;
        }
      }

      if (mediaConfig?.provider === 'cloudinary' && mediaConfig?.cloudinary?.cloudName && mediaConfig?.cloudinary?.uploadPreset) {
        const formData = new FormData();
        formData.append('file', blob, `order-inspection.${imageExtensionForType(contentType)}`);
        formData.append('upload_preset', mediaConfig.cloudinary.uploadPreset);
        if (mediaConfig.cloudinary.folder) {
          formData.append('folder', mediaConfig.cloudinary.folder);
        }
        const cloudUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(mediaConfig.cloudinary.cloudName)}/image/upload`;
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
      throw new Error('حجم الصورة كبير جدًا. اختر صورة أصغر.');
    }

    async function handleSelectedPhotoFiles(fileList) {
      const files = Array.from(fileList || []).filter(Boolean);
      if (files.length === 0) return;
      hideFeedback();

      const remaining = MAX_INSPECTION_PHOTOS - capturedPhotos.length;
      if (remaining <= 0) {
        showFeedback(`الحد الأقصى ${MAX_INSPECTION_PHOTOS} صور للطلب.`);
        return;
      }

      const toProcess = files.slice(0, remaining);
      isUploadingMedia = true;
      syncSubmitState();
      photoProgressEl.classList.remove('hidden');

      try {
        for (let i = 0; i < toProcess.length; i += 1) {
          photoProgressTextEl.textContent = `جارٍ ضغط ورفع الصورة ${i + 1} من ${toProcess.length}...`;
          const uploadedUrl = await uploadInspectionImage(toProcess[i]);
          if (uploadedUrl && !capturedPhotos.includes(uploadedUrl)) {
            capturedPhotos.push(uploadedUrl);
            renderPhotosGrid();
          }
        }
      } catch (err) {
        showFeedback(err?.message || 'تعذر تجهيز إحدى الصور.');
      } finally {
        isUploadingMedia = false;
        photoProgressEl.classList.add('hidden');
        syncSubmitState();
      }
    }

    async function handleSelectedVideoFile(file) {
      if (!file) return;
      hideFeedback();
      if (file.size > MAX_INSPECTION_VIDEO_BYTES) {
        showFeedback('حجم الفيديو أكبر من 25 ميجابايت. سجّل فيديو أقصر (5–15 ثانية).');
        return;
      }
      const mimeType = String(file.type || 'video/mp4').trim().toLowerCase();

      isUploadingMedia = true;
      syncSubmitState();
      videoProgressEl.classList.remove('hidden');

      try {
        let uploadedVideo = '';
        try {
          const presign = await requestWorkerPresignedUpload(mimeType, file.size);
          if (presign?.uploadUrl && presign?.publicUrl) {
            const putRes = await fetch(presign.uploadUrl, {
              method: presign.method || 'PUT',
              headers: presign.headers || { 'Content-Type': mimeType },
              body: file
            });
            if (putRes.ok) {
              uploadedVideo = presign.publicUrl;
            }
          }
        } catch (err) {
          if (err?.status && err.status !== 503) {
            throw err;
          }
        }

        if (!uploadedVideo && mediaConfig?.provider === 'cloudinary' && mediaConfig?.cloudinary?.cloudName && mediaConfig?.cloudinary?.uploadPreset) {
          const formData = new FormData();
          formData.append('file', file);
          formData.append('upload_preset', mediaConfig.cloudinary.uploadPreset);
          if (mediaConfig.cloudinary.folder) {
            formData.append('folder', mediaConfig.cloudinary.folder);
          }
          const cloudUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(mediaConfig.cloudinary.cloudName)}/video/upload`;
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
          throw new Error('التخزين السحابي للفيديو غير مفعّل حاليًا — يمكنك الاكتفاء برفع صور واضحة للقطعة.');
        }

        capturedVideoUrl = uploadedVideo;
        renderVideoPreview();
      } catch (err) {
        showFeedback(err?.message || 'تعذر رفع الفيديو.');
      } finally {
        isUploadingMedia = false;
        videoProgressEl.classList.add('hidden');
        syncSubmitState();
      }
    }

    document.getElementById('btn-take-photo')?.addEventListener('click', () => {
      if (capturedPhotos.length >= MAX_INSPECTION_PHOTOS) {
        showFeedback(`الحد الأقصى ${MAX_INSPECTION_PHOTOS} صور للطلب.`);
        return;
      }
      if (supportsLiveCamera()) {
        openCameraCaptureModal({
          onCapture: (file) => handleSelectedPhotoFiles([file]),
          onFallback: () => photoCameraInput?.click(),
          onError: (msg) => showFeedback(msg)
        });
      } else {
        photoCameraInput?.click();
      }
    });

    document.getElementById('btn-pick-photos')?.addEventListener('click', () => {
      if (capturedPhotos.length >= MAX_INSPECTION_PHOTOS) {
        showFeedback(`الحد الأقصى ${MAX_INSPECTION_PHOTOS} صور للطلب.`);
        return;
      }
      photoGalleryInput?.click();
    });

    photoCameraInput?.addEventListener('change', (e) => {
      handleSelectedPhotoFiles(e.target.files);
      e.target.value = '';
    });
    photoGalleryInput?.addEventListener('change', (e) => {
      handleSelectedPhotoFiles(e.target.files);
      e.target.value = '';
    });

    document.getElementById('btn-record-video')?.addEventListener('click', () => videoCameraInput?.click());
    document.getElementById('btn-pick-video')?.addEventListener('click', () => videoGalleryInput?.click());
    videoCameraInput?.addEventListener('change', (e) => {
      handleSelectedVideoFile(e.target.files?.[0]);
      e.target.value = '';
    });
    videoGalleryInput?.addEventListener('change', (e) => {
      handleSelectedVideoFile(e.target.files?.[0]);
      e.target.value = '';
    });

    async function submitCapturedProof() {
      if (isSubmitting || isUploadingMedia) return;
      hideFeedback();

      let orderPriceToSend;
      if (isQuoteMode) {
        if (isPriceMissing || isEditingPrice) {
          const parsed = Number(priceInputEl?.value);
          if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100000000) {
            showFeedback('أدخل سعر القطعة بالجنيه المصري (أكبر من صفر) أولاً.');
            priceSectionEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            priceInputEl?.focus();
            return;
          }
          orderPriceToSend = parsed;
        }
      }

      if (!capturedVideoUrl && capturedPhotos.length < MIN_INSPECTION_PHOTOS) {
        showFeedback(`صوّر على الأقل ${MIN_INSPECTION_PHOTOS} صور للقطعة، أو ارفع فيديو قصير (أو الاتنين).`);
        photosPreviewGrid?.closest('section')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      const selectedPackageSize = normalizePackageSize(packageSizeSelectEl?.value || '');
      if (packageSectionRequired && !selectedPackageSize) {
        showFeedback('اختر حجم الطرد للشحن (صغير / متوسط / كبير) بضغطة واحدة.');
        packageSectionEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      isSubmitting = true;
      syncSubmitState();
      const defaultLabel = getDefaultSubmitLabel();
      const setBtnBusy = (busy) => {
        if (submitDesktopLabelEl) submitDesktopLabelEl.textContent = busy ? 'جارٍ الحفظ والإرسال...' : defaultLabel;
        if (submitMobileLabelEl) submitMobileLabelEl.textContent = busy ? 'جارٍ الحفظ والإرسال...' : defaultLabel;
      };
      setBtnBusy(true);

      try {
        const res = await fetch(apiUrl('/api/order-capture/submit'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token,
            photos: capturedPhotos,
            videoUrl: capturedVideoUrl,
            workerName: String(workerNameInput?.value || '').trim(),
            packageSize: selectedPackageSize,
            ...(orderPriceToSend !== undefined ? { orderPrice: orderPriceToSend } : {})
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || 'تعذر حفظ البيانات الآن.');
        }

        const updated = data?.order || {};
        const statusMeta = getVisualStatusMeta(updated.visualStatus || 'pending_buyer_approval');
        const badgeEl = document.getElementById('order-visual-status-badge');
        const textEl = document.getElementById('order-visual-status-text');
        if (badgeEl) badgeEl.className = `inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-bold ${statusMeta.badgeClass}`;
        if (textEl) textEl.textContent = statusMeta.shortAr;

        if (isQuoteMode) {
          const finalPrice = Number(updated.listingPrice ?? orderPriceToSend ?? existingListingPrice) || 0;
          if (finalPrice > 0) {
            existingListingPrice = finalPrice;
            isPriceMissing = false;
            isEditingPrice = false;
            syncPriceUi();
          }
          const finalSize = normalizePackageSize(data.packageSize || updated.packageSize || selectedPackageSize);
          const sizeLabel = PACKAGE_SIZE_LABELS_AR[finalSize] || 'محدد';
          if (successTitleEl) successTitleEl.textContent = 'تم حفظ السعر والصور وحجم الطرد بنجاح!';
          if (successBodyEl) {
            const priceText = finalPrice > 0 ? `السعر: ${finalPrice.toLocaleString('en-US')} ج.م · ` : '';
            successBodyEl.textContent = `${priceText}الحجم: ${sizeLabel} · تم إرسال العرض والمعاينة للمشتري فورًا.`;
          }
          const safeProofUrl = sanitizeInspectionMediaUrl(data?.buyerProofUrl || '');
          if (safeProofUrl && buyerProofActionsEl && buyerProofLinkEl) {
            latestBuyerProofUrl = safeProofUrl;
            buyerProofLinkEl.href = safeProofUrl;
            buyerProofActionsEl.classList.remove('hidden');
          }
        }

        document.getElementById('capture-reshoot-banner')?.classList.add('hidden');
        document.getElementById('capture-success-banner')?.classList.remove('hidden');
        document.getElementById('capture-success-banner')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } catch (err) {
        showFeedback(err?.message || 'تعذر حفظ صور المعاينة.');
      } finally {
        isSubmitting = false;
        setBtnBusy(false);
        syncSubmitState();
      }
    }

    submitDesktopBtn?.addEventListener('click', submitCapturedProof);
    submitMobileBtn?.addEventListener('click', submitCapturedProof);

    async function initCapturePage() {
      if (!token) {
        showFatalError('الرابط غير مكتمل. اطلب رابطًا صحيحًا للطلب عبر واتساب.');
        return;
      }

      try {
        const res = await fetch(apiUrl(`/api/order-capture?token=${encodeURIComponent(token)}`), {
          method: 'GET',
          headers: { Accept: 'application/json' }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.order) {
          showFatalError(data?.error || 'رابط الطلب غير صالح أو منتهي الصلاحية.');
          return;
        }

        mediaConfig = data.mediaConfig || null;
        const order = data.order;
        isQuoteMode = Boolean(data.quoteMode);
        existingListingPrice = Number(order.listingPrice || 0) || 0;
        isPriceMissing = isQuoteMode && (Boolean(data.priceMissing) || existingListingPrice <= 0);
        isEditingPrice = false;
        packageSectionRequired = Boolean(isQuoteMode || data?.demo?.enabled);

        if (isQuoteMode) {
          document.title = 'تسعير وتصوير الطلب الفوري | سوق الأصلي';
          if (headerTitleEl) headerTitleEl.textContent = 'تسعير وتصوير الطلب الفوري';
          if (headerSubtitleEl) headerSubtitleEl.textContent = 'رابط مباشر للتاجر — بدون تسجيل دخول';
          if (workerNameLabel) {
            workerNameLabel.innerHTML = 'اسم التاجر أو مسؤول المخزن <span class="text-xs font-normal text-slate-500">(اختياري)</span>';
          }
          if (submitDesktopLabelEl) submitDesktopLabelEl.textContent = getDefaultSubmitLabel();
          if (submitMobileLabelEl) submitMobileLabelEl.textContent = getDefaultSubmitLabel();
        }

        syncPriceUi();

        packageSectionEl?.classList.toggle('hidden', !packageSectionRequired);
        const initialSize = normalizePackageSize(data.packageSize || order.packageSize || data?.demo?.packageSize || '');
        selectPackageSize(initialSize);

        document.getElementById('order-number-value').textContent = order.orderNumber || '—';
        headerOrderNumEl.textContent = `#${order.orderNumber || '—'}`;
        headerOrderNumEl.classList.remove('hidden');

        document.getElementById('order-part-name').textContent = order.partName || 'قطعة غيار';
        document.getElementById('order-store-name').textContent = order.sellerName ? `المتجر: ${order.sellerName}` : '';

        const vehicleParts = [order.listingMake, order.listingModel, order.listingYear]
          .map((v) => String(v || '').trim())
          .filter(Boolean);
        document.getElementById('order-vehicle-value').textContent = vehicleParts.join(' ') || 'غير محدد';

        const cc = normalizeEngineCC(order.listingEngineCC);
        document.getElementById('order-cc-value').textContent = cc && cc !== 'all'
          ? formatEngineCCLabel(cc, 'ar', { compact: true })
          : 'كل المحركات';

        document.getElementById('order-position-value').textContent = order.listingPosition || 'غير محدد';
        document.getElementById('order-quantity-value').textContent = `${Math.max(1, Number(order.quantity || 1))} قطعة`;

        if (isQuoteMode && order.governorate) {
          const govRow = document.getElementById('order-governorate-row');
          const govVal = document.getElementById('order-governorate-value');
          if (govVal) govVal.textContent = order.governorate;
          govRow?.classList.remove('hidden');
        }

        const statusMeta = getVisualStatusMeta(order.visualStatus);
        const badgeEl = document.getElementById('order-visual-status-badge');
        const textEl = document.getElementById('order-visual-status-text');
        if (badgeEl) badgeEl.className = `inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-bold ${statusMeta.badgeClass}`;
        if (textEl) textEl.textContent = statusMeta.shortAr;

        if (order.visualStatus === 'buyer_approved') {
          document.getElementById('capture-already-approved-banner')?.classList.remove('hidden');
        } else if (order.visualStatus === 'reshoot_requested') {
          document.getElementById('capture-reshoot-banner')?.classList.remove('hidden');
        }

        capturedPhotos = Array.isArray(order.inspectionPhotos) ? [...order.inspectionPhotos] : [];
        capturedVideoUrl = String(order.inspectionVideoUrl || '').trim();
        if (order.workerName && workerNameInput) {
          workerNameInput.value = order.workerName;
        }

        renderPhotosGrid();
        renderVideoPreview();

        loadingEl.classList.add('hidden');
        workspaceEl.classList.remove('hidden');
        stickyBarEl.classList.remove('hidden');
      } catch (err) {
        showFatalError(err?.message || 'تعذر تحميل تفاصيل الطلب. تحقق من اتصال الإنترنت وأعد المحاولة.');
      }
    }

    initCapturePage();
