    import { escapeHtml, sanitizeImageUrl } from '/src/shared/lib/html-utils.js';
  import { apiUrl } from '/src/shared/lib/api-client.js';
    import { formatEngineCCLabel, normalizeEngineCC } from '/src/data/engineDisplacements.js';
    import { getVisualStatusMeta, sanitizeInspectionMediaUrl } from '/src/features/orders/order-visual-proof.js';

    let supabaseAuthPromise = null;
    function loadBuyerSessionHelpers() {
      if (!supabaseAuthPromise) {
        supabaseAuthPromise = import('/src/features/auth/auth-api.js');
      }
      return supabaseAuthPromise;
    }

    const params = new URLSearchParams(window.location.search);
    const token = String(params.get('token') || '').trim();
    const orderId = String(params.get('orderId') || '').trim();

    const loadingEl = document.getElementById('proof-loading');
    const errorStateEl = document.getElementById('proof-error-state');
    const errorMessageEl = document.getElementById('proof-error-message');
    const workspaceEl = document.getElementById('proof-workspace');
    const feedbackEl = document.getElementById('proof-action-feedback');
    const decisionDesktopEl = document.getElementById('proof-decision-desktop');
    const decisionMobileEl = document.getElementById('proof-decision-mobile');
    const lightboxDialog = document.getElementById('proof-lightbox-dialog');
    const lightboxImg = document.getElementById('proof-lightbox-img');

    let currentOrder = null;
    let currentDemo = null;
    let trackingTimer = null;
    let isSubmittingDecision = false;

    function showError(message) {
      loadingEl.classList.add('hidden');
      workspaceEl.classList.add('hidden');
      decisionMobileEl.classList.add('hidden');
      errorMessageEl.textContent = message || 'تعذر تحميل معاينة الطلب.';
      errorStateEl.classList.remove('hidden');
    }

    function showFeedback(message, isError = true) {
      feedbackEl.textContent = message;
      feedbackEl.className = isError
        ? 'rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-800'
        : 'rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900';
      feedbackEl.classList.remove('hidden');
    }

    function renderProofOrder(order, demo = null) {
      currentOrder = order;
      currentDemo = demo;
      document.getElementById('proof-demo-notice').classList.toggle('hidden', !demo?.enabled);
      const demoPanel = document.getElementById('proof-demo-checkout');
      const approved = order.visualStatus === 'buyer_approved';
      const eligible = demo?.enabled && approved && !['cancelled', 'declined'].includes(order.status);
      demoPanel.classList.toggle('hidden', !eligible);
      const money = value => `${(value / 100).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
      const packageSizeLabels = { small: 'صغير', medium: 'متوسط', large: 'كبير' };
      const hasProduct = Number.isSafeInteger(demo?.productPiasters) && demo.productPiasters > 0;
      const hasShipping = Number.isSafeInteger(demo?.shippingPiasters) && demo.shippingPiasters >= 0;
      const hasQuote = Boolean(demo?.enabled) && hasProduct && hasShipping;
      const total = hasQuote ? demo.productPiasters + demo.shippingPiasters : null;
      const quantity = Math.max(1, Number(demo?.quantity || order.quantity || 1));
      const sizeLabel = demo?.packageSize ? (packageSizeLabels[demo.packageSize] || demo.packageSize) : null;
      const cityLabel = demo?.governorateLabel || String(order.governorate || '').trim() || null;
      const breakdownEl = document.getElementById('proof-demo-breakdown');
      const quoteEl = document.getElementById('proof-demo-quote');
      const amountEl = document.getElementById('proof-demo-amount');
      if (breakdownEl) {
        if (hasQuote) {
          breakdownEl.innerHTML = `
            <div class="quote-row">
              <span>سعر القطعة${quantity > 1 ? ` × ${quantity}` : ''}${order.partName ? ` — ${escapeHtml(order.partName)}` : ''}</span>
              <strong>${money(demo.productPiasters)}</strong>
            </div>
            <div class="quote-row">
              <span>الشحن${cityLabel ? ` إلى ${escapeHtml(cityLabel)}` : ''}${sizeLabel ? ` — طرد ${escapeHtml(sizeLabel)}` : ''}</span>
              <strong>${money(demo.shippingPiasters)}</strong>
            </div>
            <div class="quote-row quote-total">
              <span>الإجمالي المطلوب دفعه</span>
              <strong>${money(total)}</strong>
            </div>`;
          breakdownEl.classList.remove('hidden');
        } else {
          breakdownEl.innerHTML = '';
          breakdownEl.classList.add('hidden');
        }
      }
      if (amountEl) amountEl.value = hasQuote ? money(total) : '—';
      if (quoteEl) {
        if (hasQuote) {
          quoteEl.textContent = 'الأسعار محسوبة من سعر التاجر + الشحن حسب المحافظة وحجم الطرد.';
          quoteEl.className = 'text-[11px] font-medium text-slate-500';
        } else {
          let reason;
          if (!demo?.enabled) {
            reason = 'الدفع غير متاح لهذا الطلب حاليًا.';
          } else if (!demo?.packageSize) {
            reason = 'التاجر لم يحدد حجم الطرد بعد — اطلب منه اختيار الحجم وحفظ صور المعاينة.';
          } else if (!hasProduct) {
            reason = 'التاجر لم يحدد سعر القطعة لهذا الطلب بعد.';
          } else if (!hasShipping) {
            reason = `لم تحدد إدارة المتجر سعر الشحن${cityLabel ? ` لمحافظة ${cityLabel}` : ''}${sizeLabel ? ` — حجم الطرد ${sizeLabel}` : ''}.`;
          } else {
            reason = 'تعذر حساب السعر حاليًا — حدّث الصفحة أو تواصل مع إدارة المتجر.';
          }
          quoteEl.textContent = reason;
          quoteEl.className = 'rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-800';
        }
      }
      document.getElementById('proof-demo-state').textContent = demo?.paidAt
        ? (demo.shipmentStartedAt ? `تم الشحن${demo.trackingNumber ? ` — رقم الشحنة: ${demo.trackingNumber}` : ''}` : 'تم تسجيل طلب الشراء والدفع بنجاح — بانتظار شحن التاجر.')
        : '';
      const payForm = document.getElementById('proof-demo-pay-form');
      payForm.classList.toggle('hidden', !eligible || Boolean(demo?.paidAt));
      payForm.querySelector('button').disabled = !hasQuote;
      document.querySelectorAll('[data-proof-decision="approve"] span:last-child').forEach(el => { el.textContent = demo?.enabled ? 'موافق — متابعة للدفع' : 'موافق — ابدأ الشحن'; });
      clearTimeout(trackingTimer);
      if (eligible && demo?.paidAt && !demo.shipmentStartedAt) trackingTimer = setTimeout(loadProofOrder, 15000);
      document.getElementById('proof-order-number').textContent = order.orderNumber || '—';
      document.getElementById('proof-part-name').textContent = order.partName || 'قطعة غيار';
      document.getElementById('proof-store-name').textContent = order.sellerName ? `البائع: ${order.sellerName}` : '';

      const vehicleParts = [order.listingMake, order.listingModel, order.listingYear]
        .map((v) => String(v || '').trim())
        .filter(Boolean);
      const cc = normalizeEngineCC(order.listingEngineCC);
      if (cc && cc !== 'all') {
        vehicleParts.push(formatEngineCCLabel(cc, 'ar', { compact: true }));
      }
      document.getElementById('proof-vehicle').textContent = vehicleParts.join(' · ') || 'غير محدد';
      document.getElementById('proof-position').textContent = order.listingPosition || 'غير محدد';
      document.getElementById('proof-quantity').textContent = `${Math.max(1, Number(order.quantity || 1))} قطعة`;

      const price = Number(order.listingPrice);
      document.getElementById('proof-price').textContent = Number.isFinite(price) && price > 0
        ? `${price.toLocaleString('ar-EG')} ج.م`
        : '—';

      const statusMeta = getVisualStatusMeta(order.visualStatus);
      const badgeEl = document.getElementById('proof-visual-badge');
      const statusTextEl = document.getElementById('proof-visual-status-text');
      const isDirectCheckout = Boolean(order.directCheckout);
      if (badgeEl) badgeEl.className = `inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${statusMeta.badgeClass}`;
      if (statusTextEl) {
        statusTextEl.textContent = (isDirectCheckout && order.visualStatus === 'buyer_approved')
          ? (demo?.paidAt ? 'مدفوع — جاهز للشحن' : 'جاهز للدفع المباشر')
          : statusMeta.ar;
      }

      const photos = Array.isArray(order.inspectionPhotos) ? order.inspectionPhotos : [];
      const safeVideoUrl = sanitizeInspectionMediaUrl(order.inspectionVideoUrl, { allowVideoDataUrl: true });
      const hasMedia = photos.length > 0 || Boolean(safeVideoUrl);

      const awaitingTitleEl = document.getElementById('proof-awaiting-title');
      const awaitingDescEl = document.getElementById('proof-awaiting-desc');
      if (awaitingTitleEl && awaitingDescEl) {
        if (isDirectCheckout) {
          awaitingTitleEl.textContent = 'طلب مباشر (قطعة جديدة / استهلاكية)';
          awaitingDescEl.textContent = 'لا يحتاج هذا الطلب لتأكيد التاجر. يمكنك إتمام الدفع مباشرة أدناه، وإذا طلبت صورًا من التاجر ستظهر هنا فور رفعها.';
        } else {
          awaitingTitleEl.textContent = 'التاجر يجهّز تصوير القطعة من المخزن الآن';
          awaitingDescEl.textContent = 'بمجرد التقاط الصور أو الفيديو للقطعة الفعلية المخصصة لطلبك ستظهر هنا للمعاينة قبل الشحن.';
        }
      }
      document.getElementById('proof-awaiting-capture').classList.toggle('hidden', hasMedia);
      document.getElementById('proof-media-section').classList.toggle('hidden', !hasMedia);

      const workerAttrEl = document.getElementById('proof-worker-attribution');
      if (workerAttrEl) {
        if (order.workerName) {
          workerAttrEl.textContent = `تم التصوير بواسطة: ${order.workerName}`;
          workerAttrEl.classList.remove('hidden');
        } else {
          workerAttrEl.classList.add('hidden');
        }
      }

      const photosGrid = document.getElementById('proof-photos-grid');
      photosGrid.innerHTML = photos.map((src, idx) => {
        const safeSrc = sanitizeImageUrl(src);
        if (!safeSrc) return '';
        return `
          <button type="button" data-zoom-src="${escapeHtml(safeSrc)}" class="group relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 cursor-zoom-in">
            <img src="${escapeHtml(safeSrc)}" alt="معاينة القطعة ${idx + 1}" class="w-full h-full object-cover group-hover:scale-[1.02] transition-transform" loading="lazy"/>
            <span class="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-lg bg-black/70 px-2.5 py-1 text-[11px] font-bold text-white">
              <span class="material-symbols-outlined text-[15px]" aria-hidden="true">zoom_in</span>
              <span>تكبير</span>
            </span>
          </button>
        `;
      }).join('');

      const videoWrap = document.getElementById('proof-video-wrap');
      const videoPlayer = document.getElementById('proof-video-player');
      if (safeVideoUrl) {
        videoPlayer.src = safeVideoUrl;
        videoWrap.classList.remove('hidden');
      } else {
        videoPlayer.removeAttribute('src');
        videoWrap.classList.add('hidden');
      }

      const isApproved = order.visualStatus === 'buyer_approved';
      const isReshoot = order.visualStatus === 'reshoot_requested';
      const isCancelledBySeller = order.visualStatus === 'cancelled_by_seller';
      const isClosed = order.status === 'cancelled' || order.status === 'declined' || isCancelledBySeller;

      document.getElementById('proof-approved-banner').classList.toggle('hidden', !isApproved || Boolean(demo?.enabled));
      document.getElementById('proof-reshoot-banner').classList.toggle('hidden', !isReshoot);

      const canDecide = hasMedia && !isApproved && !isClosed && !(demo?.enabled && isReshoot);
      decisionDesktopEl.classList.toggle('hidden', !canDecide);
      if (canDecide) {
        decisionDesktopEl.classList.add('sm:flex');
      } else {
        decisionDesktopEl.classList.remove('sm:flex');
      }
      decisionMobileEl.classList.toggle('hidden', !canDecide);

      loadingEl.classList.add('hidden');
      errorStateEl.classList.add('hidden');
      workspaceEl.classList.remove('hidden');
    }

    document.getElementById('proof-photos-grid')?.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-zoom-src]');
      if (!btn || !lightboxDialog || !lightboxImg) return;
      const src = sanitizeImageUrl(btn.getAttribute('data-zoom-src'));
      if (!src) return;
      lightboxImg.src = src;
      lightboxDialog.showModal();
    });

    document.getElementById('proof-lightbox-close')?.addEventListener('click', () => lightboxDialog?.close());
    lightboxDialog?.addEventListener('click', (event) => {
      if (event.target === lightboxDialog) lightboxDialog.close();
    });

    async function loadProofOrder() {
      if (!token && !orderId) {
        showError('رابط المعاينة غير مكتمل. افتح الرابط من رسالة الواتساب أو من صفحة طلباتي.');
        return;
      }

      const headers = { Accept: 'application/json' };
      let endpoint = '';
      if (token) {
        endpoint = `/api/order-proof?token=${encodeURIComponent(token)}`;
      } else {
        const { getSessionAccessToken, waitForInitialAuthSession } = await loadBuyerSessionHelpers();
        await waitForInitialAuthSession();
        const accessToken = await getSessionAccessToken();
        if (!accessToken) {
          showError('سجّل الدخول بحساب المشتري أولاً لعرض معاينة هذا الطلب.');
          return;
        }
        headers.Authorization = `Bearer ${accessToken}`;
        endpoint = `/api/order-proof?orderId=${encodeURIComponent(orderId)}`;
      }

      try {
        const res = await fetch(endpoint, { method: 'GET', headers });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.order) {
          showError(data?.error || 'تعذر تحميل معاينة الطلب.');
          return;
        }
        renderProofOrder(data.order, data.demo);
      } catch (err) {
        showError(err?.message || 'حدث خطأ أثناء تحميل المعاينة.');
      }
    }

    async function submitBuyerDecision(decision) {
      if (isSubmittingDecision) return;
      isSubmittingDecision = true;
      feedbackEl.classList.add('hidden');

      const decisionButtons = Array.from(document.querySelectorAll('[data-proof-decision]'));
      decisionButtons.forEach((btn) => { btn.disabled = true; });

      try {
        const headers = { 'Content-Type': 'application/json' };
        const body = { decision };
        if (token) {
          body.token = token;
        } else {
          const { getSessionAccessToken } = await loadBuyerSessionHelpers();
          const accessToken = await getSessionAccessToken();
          if (!accessToken) {
            throw new Error('سجّل الدخول بحساب المشتري لتأكيد قرارك.');
          }
          headers.Authorization = `Bearer ${accessToken}`;
          body.orderId = orderId;
        }

        const res = await fetch(apiUrl('/api/order-proof/decision'), {
          method: 'POST',
          headers,
          body: JSON.stringify(body)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.order) {
          throw new Error(data?.error || 'تعذر تسجيل قرار المعاينة.');
        }

        renderProofOrder(data.order, data.demo);
        showFeedback(data.message || 'تم تسجيل قرارك بنجاح.', false);
      } catch (err) {
        showFeedback(err?.message || 'تعذر إرسال قرار المعاينة.');
      } finally {
        isSubmittingDecision = false;
        decisionButtons.forEach((btn) => { btn.disabled = false; });
      }
    }

    document.querySelectorAll('[data-proof-decision]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const decision = btn.getAttribute('data-proof-decision');
        if (decision === 'approve' || decision === 'reshoot') {
          submitBuyerDecision(decision);
        }
      });
    });

    // Payment method selection (logo cards -> hidden input)
    const payMethodInput = document.getElementById('proof-demo-method');
    document.querySelectorAll('input[name="proof-pay-method"]').forEach(radio => {
      radio.addEventListener('change', () => {
        payMethodInput.value = radio.value;
        payMethodInput.setCustomValidity('');
      });
    });

    document.getElementById('proof-demo-pay-form').addEventListener('submit', async event => {
      event.preventDefault();
      const button = event.currentTarget.querySelector('button[type="submit"]');
      const method = payMethodInput.value;
      if (!method) {
        payMethodInput.setCustomValidity('اختر طريقة الدفع أولاً');
        showFeedback('اختر طريقة الدفع أولاً.');
        const first = document.querySelector('input[name="proof-pay-method"]');
        if (first) first.focus({ preventScroll: false });
        return;
      }
      button.disabled = true;
      try {
        const headers = { 'Content-Type': 'application/json' };
        const body = { method,
          productPiasters: currentDemo.productPiasters, shippingPiasters: currentDemo.shippingPiasters };
        if (token) body.token = token;
        else {
          const { getSessionAccessToken } = await loadBuyerSessionHelpers();
          const accessToken = await getSessionAccessToken();
          if (!accessToken) throw new Error('سجّل الدخول بحساب المشتري.');
          headers.Authorization = `Bearer ${accessToken}`;
          body.orderId = orderId;
        }
        const res = await fetch(apiUrl('/api/demo-checkout/pay'), { method: 'POST', headers, body: JSON.stringify(body) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'تعذر تسجيل الدفع.');
        renderProofOrder(currentOrder, data.demo);
        showFeedback('تم تسجيل طلب الشراء والدفع بنجاح. سيضيف التاجر رقم الشحنة فور تسليمها لشركة الشحن.', false);
      } catch (err) {
        showFeedback(err.message || 'تعذر تسجيل الدفع.');
      } finally { button.disabled = false; }
    });

    document.getElementById('btn-refresh-proof')?.addEventListener('click', () => {
      loadProofOrder();
    });
    document.getElementById('proof-demo-refresh')?.addEventListener('click', () => {
      loadProofOrder();
    });

    loadProofOrder();
