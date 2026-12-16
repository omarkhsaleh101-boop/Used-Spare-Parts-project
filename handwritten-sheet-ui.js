// Interactive "Scan Handwritten Sheet" Modal UI (Sales Order & Stock Sheet Modes)
// Safely renders and reconciles AI-extracted handwritten sales orders with full
// Arabic-Indic numeral support, unit vs. total disambiguation, bracketed bundles,
// financial reconciliation, and preserved line-item & order-level notes.

import { escapeHtml, lockPageScroll, unlockPageScroll } from '/html-utils.js';
import { apiUrl } from '/api-client.js';
import {
  CATALOG_CATEGORIES,
  POSITION_TYPES,
  getCategoryRecord,
  getPartRecord,
  getPositionOptions
} from '/product-categories.js';
import {
  ALLOWED_SCAN_MIME_TYPES,
  MAX_SCAN_IMAGE_BYTES,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS_AR,
  SCAN_MODES,
  VERIFY_UNIT_OR_TOTAL_REASON,
  buildSalesOrderSummaryText,
  computeSalesOrderFinancials,
  normalizeEgyptianNumericInput
} from '/src/lib/handwritten-sheet-scanner.js';
import { ENGINE_CC_OPTIONS, normalizeEngineCC } from '/src/data/engineDisplacements.js';

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function formatEgp(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  return `${Number(val).toLocaleString('en-US', { maximumFractionDigits: 2 })} ج.م`;
}

function parseOptionalNumberInput(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  return normalizeEgyptianNumericInput(s);
}

const DIRECT_UPLOAD_MAX_BYTES = 300 * 1024; // Only skip downscaling for already-small (<300KB) standard images
const UPLOAD_MAX_DIMENSION_PX = 1536;
const UPLOAD_PRIMARY_QUALITY = 0.8;
const UPLOAD_SECONDARY_QUALITY = 0.68;
const UPLOAD_SOFT_TARGET_BYTES = 900 * 1024;
const CLIENT_SCAN_TIMEOUT_MS = 58_000;

/**
 * Downscales and compresses phone camera photos (e.g., 12MP 3.6MB iPhone JPEGs) to a crisp
 * ~1536px JPEG (~200-350KB) for fast mobile upload and fast Gemini Vision OCR.
 */
async function prepareImageForUpload(file) {
  if (!file) throw new Error('يرجى اختيار صورة أولاً.');
  const rawMime = String(file.type || 'image/jpeg').toLowerCase();
  const isAllowed = ALLOWED_SCAN_MIME_TYPES.includes(rawMime);
  if (!isAllowed && !rawMime.startsWith('image/')) {
    throw new Error('نوع الملف غير مدعوم. يرجى اختيار صورة (JPG أو PNG أو WebP).');
  }

  // Only skip canvas compression for genuinely small standard images (<= 300 KB)
  if (isAllowed && file.size <= DIRECT_UPLOAD_MAX_BYTES && rawMime !== 'image/heic' && rawMime !== 'image/heif') {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
      reader.readAsDataURL(file);
    });
    const idx = dataUrl.indexOf(',');
    if (idx < 0) throw new Error('بيانات الصورة غير صالحة.');
    return { base64: dataUrl.slice(idx + 1), mimeType: rawMime };
  }

  // Downscale via canvas to max 1536px JPEG for fast mobile upload and sharp handwriting OCR
  const objectUrl = URL.createObjectURL(file);
  let canvas = null;
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      const decodeTimer = setTimeout(() => {
        reject(new Error('استغرق فتح الصورة وقتاً طويلاً. جرّب صيغة JPG أو PNG.'));
      }, 12_000);
      el.onload = () => {
        clearTimeout(decodeTimer);
        resolve(el);
      };
      el.onerror = () => {
        clearTimeout(decodeTimer);
        reject(new Error('تعذر معالجة الصورة المختارة. جرّب صيغة JPG أو PNG.'));
      };
      el.src = objectUrl;
    });
    const naturalW = img.naturalWidth || 1;
    const naturalH = img.naturalHeight || 1;
    const scale = Math.min(1, UPLOAD_MAX_DIMENSION_PX / Math.max(naturalW, naturalH));
    const width = Math.max(1, Math.round(naturalW * scale));
    const height = Math.max(1, Math.round(naturalH * scale));

    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذر تجهيز الصورة للرفع.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    let dataUrl = canvas.toDataURL('image/jpeg', UPLOAD_PRIMARY_QUALITY);
    let idx = dataUrl.indexOf(',');
    let base64 = idx >= 0 ? dataUrl.slice(idx + 1) : '';
    let estBytes = Math.floor((base64.length * 3) / 4);

    if (estBytes > UPLOAD_SOFT_TARGET_BYTES) {
      dataUrl = canvas.toDataURL('image/jpeg', UPLOAD_SECONDARY_QUALITY);
      idx = dataUrl.indexOf(',');
      base64 = idx >= 0 ? dataUrl.slice(idx + 1) : '';
      estBytes = Math.floor((base64.length * 3) / 4);
    }

    if (estBytes > MAX_SCAN_IMAGE_BYTES) {
      throw new Error('حجم الصورة كبير جداً حتى بعد الضغط. يرجى اختيار صورة أصغر من 8 ميجابايت.');
    }
    return { base64, mimeType: 'image/jpeg' };
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    URL.revokeObjectURL(objectUrl);
  }
}

function buildCategoryOptionsHtml(selectedCategoryId) {
  let html = `<option value="">— اختر التصنيف —</option>`;
  for (const cat of CATALOG_CATEGORIES) {
    const sel = cat.id === selectedCategoryId ? ' selected' : '';
    html += `<option value="${escapeHtml(cat.id)}"${sel}>${escapeHtml(cat.name_ar)}</option>`;
  }
  return html;
}

function buildPartOptionsHtml(categoryId, selectedPartId) {
  const cat = categoryId ? getCategoryRecord(categoryId) : null;
  let html = `<option value="">— اختر القطعة —</option>`;
  if (!cat) return html;
  for (const p of cat.parts) {
    const sel = p.id === selectedPartId ? ' selected' : '';
    html += `<option value="${escapeHtml(p.id)}"${sel}>${escapeHtml(p.name_ar)}</option>`;
  }
  return html;
}

function buildPositionOptionsHtml(partId, selectedPos) {
  const partRec = partId ? getPartRecord(partId) : null;
  const posType = partRec ? partRec.position_type : POSITION_TYPES.NONE;
  if (!posType || posType === POSITION_TYPES.NONE) {
    return { disabled: true, html: `<option value="">— بدون موضع —</option>` };
  }
  const opts = getPositionOptions(posType);
  let html = `<option value="">— اختر الجهة / الموضع —</option>`;
  for (const o of opts) {
    const sel = o.id === selectedPos ? ' selected' : '';
    html += `<option value="${escapeHtml(o.id)}"${sel}>${escapeHtml(o.ar)}</option>`;
  }
  return { disabled: false, html };
}

function buildPaymentOptionsHtml(selectedMethod) {
  let html = `<option value="">— غير محدد —</option>`;
  for (const method of PAYMENT_METHODS) {
    const sel = method === selectedMethod ? ' selected' : '';
    html += `<option value="${escapeHtml(method)}"${sel}>${escapeHtml(PAYMENT_METHOD_LABELS_AR[method] || method)}</option>`;
  }
  return html;
}

function buildEngineCCOptionsHtml(selectedCC) {
  const norm = normalizeEngineCC(selectedCC) || '';
  let html = `<option value="">— غير محدد —</option>`;
  for (const opt of ENGINE_CC_OPTIONS) {
    const sel = opt.code === norm ? ' selected' : '';
    html += `<option value="${escapeHtml(opt.code)}"${sel}>${escapeHtml(opt.ar)}</option>`;
  }
  return html;
}

function buildBundleSelectOptionsHtml(bundles, selectedBundleId) {
  let html = `<option value="">بند منفرد</option>`;
  for (const b of bundles) {
    const sel = b.bundle_id === selectedBundleId ? ' selected' : '';
    html += `<option value="${escapeHtml(b.bundle_id)}"${sel}>باقة: ${escapeHtml(b.label)}</option>`;
  }
  return html;
}

let activeModalCleanup = null;

/**
 * Opens the interactive "Scan Handwritten Sheet" modal.
 * @param {object} options
 * @param {'sales_order' | 'inventory'} [options.defaultMode='sales_order']
 * @param {() => Promise<string | null>} options.getAccessToken
 * @param {(payload: { items: Array, sheet_meta: object }) => void} [options.onApplyInventoryRows]
 * @param {(payload: { order_meta: object, bundles: Array, items: Array, computed_financials: object }) => Promise<void> | void} [options.onApplySalesOrder]
 * @param {(message: string, isError?: boolean) => void} [options.onToast]
 * @param {() => void} [options.onOpenBatchCapture]
 */
export function openHandwrittenSheetScannerModal({
  defaultMode = SCAN_MODES.SALES_ORDER,
  lockedMode = true,
  applyButtonLabel = '',
  getAccessToken,
  onApplyInventoryRows = null,
  onApplySalesOrder = null,
  onToast = null,
  onOpenBatchCapture = null
} = {}) {
  if (typeof document === 'undefined') return;
  if (typeof activeModalCleanup === 'function') {
    activeModalCleanup();
  }

  const state = {
    mode: defaultMode === SCAN_MODES.INVENTORY ? SCAN_MODES.INVENTORY : SCAN_MODES.SALES_ORDER,
    lockedMode: Boolean(lockedMode),
    file: null,
    previewUrl: '',
    vehicleContext: '',
    isScanning: false,
    scanStage: '',
    error: '',
    isSavingSalesOrder: false,
    salesSaveError: '',
    scanData: null
  };
  let activeScanController = null;
  let isClosed = false;

  const getHeaderMeta = () => (
    state.mode === SCAN_MODES.INVENTORY
      ? {
          icon: 'inventory_2',
          title: typeof onOpenBatchCapture === 'function' ? 'جرد وإضافة مخزون بالتصوير' : 'جرد وإضافة مخزون من ورقة بخط اليد',
          subtitle: typeof onOpenBatchCapture === 'function'
            ? 'اختر تصوير القطع مباشرة أو استخراج بياناتها من ورقة جرد'
            : 'استخراج القطع والكميات والأسعار والملاحظات تلقائياً لإضافتها إلى مخزون المتجر'
        }
      : {
          icon: 'receipt_long',
          title: 'استيراد طلبات وفواتير المبيعات من الورق',
          subtitle: 'استخراج الأصناف، الأسعار، الباقات المجمعة، الخصومات، العربون، المتبقي، وشروط الضمان بالذكاء الاصطناعي'
        }
  );

  const initialMeta = getHeaderMeta();

  const overlay = document.createElement('div');
  overlay.id = 'handwritten-sheet-scanner-modal';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'handwritten-scanner-title');
  overlay.dataset.scanMode = state.mode;
  overlay.className = 'fixed inset-0 z-[120] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4 overflow-y-auto';
  overlay.style.zIndex = '9999';

  overlay.innerHTML = `
    <div class="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden text-right" dir="rtl">
      <!-- Header -->
      <div class="px-4 sm:px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
            <span data-hws-header-icon class="material-symbols-outlined text-[22px]" aria-hidden="true">${escapeHtml(initialMeta.icon)}</span>
          </div>
          <div class="min-w-0">
            <h2 id="handwritten-scanner-title" class="font-cairo text-base sm:text-lg font-extrabold text-slate-900 truncate">${escapeHtml(initialMeta.title)}</h2>
            <p data-hws-header-subtitle class="text-xs text-slate-500 truncate">${escapeHtml(initialMeta.subtitle)}</p>
          </div>
        </div>
        <button type="button" data-hws-close aria-label="إغلاق" class="min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer">
          <span class="material-symbols-outlined text-[20px]" aria-hidden="true">close</span>
        </button>
      </div>

      ${state.lockedMode ? '' : `
      <!-- Mode Switcher Bar -->
      <div class="px-4 sm:px-6 py-3 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div class="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200" role="tablist" aria-label="وضع المسح">
          <button type="button" role="tab" data-hws-mode="sales_order" class="min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">receipt_long</span>
            <span>فاتورة مبيعات (Sales Order)</span>
          </button>
          <button type="button" role="tab" data-hws-mode="inventory" class="min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">inventory_2</span>
            <span>جرد وإضافة مخزون</span>
          </button>
        </div>
        <span data-hws-mode-hint class="text-xs text-slate-500"></span>
      </div>
      `}

      ${typeof onOpenBatchCapture === 'function' ? `
      <div data-hws-batch-section class="px-4 sm:px-6 py-3 border-b border-slate-200 bg-sky-50 shrink-0">
        <p class="mb-2 text-xs text-slate-700">صوّر القطع مباشرة أو اختر عدة صور، ثم راجع بيانات كل قطعة وأضف سعرها قبل النشر.</p>
        <button type="button" data-hws-batch-capture class="min-h-[44px] px-4 py-2 rounded-lg bg-neutral-800 hover:bg-zinc-900 text-white text-sm font-bold inline-flex items-center gap-2">
          <span class="material-symbols-outlined text-[20px]" aria-hidden="true">photo_camera</span>
          <span>تصوير سريع للمخزون</span>
        </button>
      </div>
      ` : ''}

      <!-- Body -->
      <div data-hws-body class="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-white"></div>

      <!-- Footer -->
      <div data-hws-footer class="px-4 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0"></div>
    </div>
  `;

  document.body.appendChild(overlay);
  lockPageScroll();

  const bodyEl = overlay.querySelector('[data-hws-body]');
  const footerEl = overlay.querySelector('[data-hws-footer]');
  const modeHintEl = overlay.querySelector('[data-hws-mode-hint]');
  const headerIconEl = overlay.querySelector('[data-hws-header-icon]');
  const headerTitleEl = overlay.querySelector('#handwritten-scanner-title');
  const headerSubtitleEl = overlay.querySelector('[data-hws-header-subtitle]');

  const notify = (msg, isError = false) => {
    if (typeof onToast === 'function') {
      onToast(msg, isError);
    }
  };

  function closeModal() {
    isClosed = true;
    if (activeScanController) {
      activeScanController.abort();
      activeScanController = null;
    }
    if (state.previewUrl) {
      URL.revokeObjectURL(state.previewUrl);
      state.previewUrl = '';
    }
    overlay.remove();
    unlockPageScroll();
    document.removeEventListener('keydown', handleKeyDown);
    if (activeModalCleanup === closeModal) {
      activeModalCleanup = null;
    }
  }
  activeModalCleanup = closeModal;

  function handleKeyDown(e) {
    if (e.key === 'Escape') closeModal();
  }
  document.addEventListener('keydown', handleKeyDown);

  overlay.addEventListener('click', (e) => {
    if (e.target.closest('[data-hws-batch-capture]')) {
      if ((state.file || state.scanData || state.vehicleContext) && !window.confirm('سيتم فقد بيانات الورقة غير المحفوظة. هل تريد المتابعة؟')) return;
      closeModal();
      onOpenBatchCapture();
    } else if (e.target === overlay || e.target.closest('[data-hws-close]')) {
      closeModal();
    }
  });

  function updateModeTabs() {
    overlay.dataset.scanMode = state.mode;
    const meta = getHeaderMeta();
    if (headerIconEl) headerIconEl.textContent = meta.icon;
    if (headerTitleEl) headerTitleEl.textContent = meta.title;
    if (headerSubtitleEl) headerSubtitleEl.textContent = meta.subtitle;
    const batchSection = overlay.querySelector('[data-hws-batch-section]');
    if (batchSection) batchSection.hidden = state.mode !== SCAN_MODES.INVENTORY;

    overlay.querySelectorAll('[data-hws-mode]').forEach((btn) => {
      const m = btn.getAttribute('data-hws-mode');
      const active = m === state.mode;
      btn.setAttribute('aria-selected', String(active));
      btn.className = active
        ? 'min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 bg-slate-900 text-white shadow-sm'
        : 'min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 text-slate-600 hover:text-slate-900';
    });
    if (modeHintEl) {
      modeHintEl.textContent = state.mode === SCAN_MODES.SALES_ORDER
        ? 'يستخرج الأسعار، الباقات المجمعة، الخصم، العربون، المتبقي، وشروط الضمان.'
        : 'يستخرج القطع والكميات والأسعار لتجهيزها وإضافتها لمخزون المتجر.';
    }
  }

  overlay.querySelectorAll('[data-hws-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.isScanning) return;
      const nextMode = btn.getAttribute('data-hws-mode');
      if (nextMode === state.mode) return;
      state.mode = nextMode;
      state.scanData = null;
      state.error = '';
      state.salesSaveError = '';
      render();
    });
  });

  async function runScan() {
    if (!state.file || state.isScanning) return;
    state.isScanning = true;
    state.scanStage = 'compressing';
    state.error = '';
    render();

    const controller = new AbortController();
    activeScanController = controller;
    let didClientTimeout = false;
    const timeoutId = setTimeout(() => {
      didClientTimeout = true;
      controller.abort();
    }, CLIENT_SCAN_TIMEOUT_MS);

    try {
      const accessToken = typeof getAccessToken === 'function' ? await getAccessToken() : null;
      if (!accessToken) {
        throw new Error('يرجى تسجيل الدخول بحساب التاجر أولاً ثم إعادة المحاولة.');
      }
      const { base64, mimeType } = await prepareImageForUpload(state.file);
      if (isClosed || controller.signal.aborted) return;

      state.scanStage = 'analyzing';
      render();

      const res = await fetch(apiUrl('/api/scan-handwritten-sheet'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`
        },
        signal: controller.signal,
        body: JSON.stringify({
          mode: state.mode,
          imageBase64: base64,
          mimeType,
          vehicleContext: state.vehicleContext
        })
      });
      const rawText = await res.text();
      let payload = null;
      if (rawText) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          payload = null;
        }
      }
      if (!res.ok) {
        throw new Error(payload?.error || `تعذر قراءة الورقة (رمز ${res.status}).`);
      }
      if (!payload || typeof payload !== 'object' || !Array.isArray(payload.items)) {
        if (rawText && rawText.trim().startsWith('<')) {
          throw new Error('انقطع الاتصال بالخادم أثناء تحليل الورقة (قد يكون الخادم يعيد التشغيل أو انتهت المهلة). يرجى المحاولة مرة أخرى بعد ثوانٍ.');
        }
        throw new Error(payload?.error || 'لم يرجع الخادم بيانات صالحة من تحليل الورقة. يرجى المحاولة مرة أخرى.');
      }
      state.scanData = state.mode === SCAN_MODES.SALES_ORDER
        ? {
            ...payload,
            mode: SCAN_MODES.SALES_ORDER,
            order_meta: (payload.order_meta && typeof payload.order_meta === 'object') ? payload.order_meta : {},
            bundles: Array.isArray(payload.bundles) ? payload.bundles : [],
            items: Array.isArray(payload.items) ? payload.items : [],
            ignored_headers: Array.isArray(payload.ignored_headers) ? payload.ignored_headers : []
          }
        : {
            ...payload,
            mode: SCAN_MODES.INVENTORY,
            sheet_meta: (payload.sheet_meta && typeof payload.sheet_meta === 'object') ? payload.sheet_meta : {},
            items: Array.isArray(payload.items) ? payload.items : [],
            ignored_headers: Array.isArray(payload.ignored_headers) ? payload.ignored_headers : []
          };
      notify('تم استخراج بيانات الورقة بنجاح. راجع الحقول المؤشرة قبل الاعتماد.');
    } catch (err) {
      if (isClosed) return;
      if (didClientTimeout || err?.name === 'AbortError') {
        state.error = 'استغرق تحليل الورقة وقتاً أطول من المتوقع. يرجى التأكد من سرعة الإنترنت ووضوح الصورة والمحاولة مرة أخرى.';
      } else {
        state.error = err?.message || 'تعذر تحليل الصورة حالياً.';
      }
    } finally {
      clearTimeout(timeoutId);
      if (activeScanController === controller) {
        activeScanController = null;
      }
      state.isScanning = false;
      state.scanStage = '';
      if (!isClosed) render();
    }
  }

  function renderUploadView() {
    const isInventory = state.mode === SCAN_MODES.INVENTORY;
    const uploadTitle = isInventory
      ? `${typeof onOpenBatchCapture === 'function' ? 'أو ' : ''}صوّر ورقة الجرد أو قائمة القطع بوضوح`
      : 'صوّر فاتورة المبيعات أو ورقة الطلب بوضوح';
    const uploadDescription = isInventory
      ? 'يدعم الأرقام العربية (٠١٢٣)، اختصارات الأسعار (مثل 1.5 ألف / ٣٥٠٠ج)، أسماء القطع الدارجة، وملاحظات الحالة وموديل السيارة.'
      : 'يدعم الأرقام العربية (٠١٢٣)، اختصارات الأسعار (مثل 1.5 ألف / ٣٥٠٠ج)، الأقواس المجمعة لأكثر من قطعة، الخصومات والعربون والملاحظات.';

    bodyEl.innerHTML = `
      ${state.error ? `
        <div role="alert" class="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold flex flex-wrap items-center justify-between gap-2.5">
          <div class="flex items-start gap-2 min-w-0 flex-1">
            <span class="material-symbols-outlined text-[18px] shrink-0 mt-0.5" aria-hidden="true">error</span>
            <span>${escapeHtml(state.error)}</span>
          </div>
          ${state.file && !state.isScanning ? `
            <button type="button" data-hws-retry-scan class="min-h-[34px] px-3 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">refresh</span>
              <span>إعادة المحاولة</span>
            </button>
          ` : ''}
        </div>
      ` : ''}

      <div class="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
        <div class="border-2 border-dashed border-slate-300 rounded-2xl p-6 bg-slate-50 flex flex-col items-center justify-center text-center gap-4 min-h-[260px]">
          <div class="w-14 h-14 rounded-2xl bg-white border border-slate-200 shadow-sm flex items-center justify-center text-slate-900">
            <span class="material-symbols-outlined text-[30px]" aria-hidden="true">photo_camera</span>
          </div>
          <div class="space-y-1 max-w-sm">
            <h3 class="font-cairo font-bold text-sm text-slate-900">${escapeHtml(uploadTitle)}</h3>
            <p class="text-xs text-slate-500 leading-relaxed">
              ${escapeHtml(uploadDescription)}
            </p>
          </div>
          <div class="flex flex-wrap items-center justify-center gap-2.5 w-full">
            <label class="min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">photo_camera</span>
              <span>التقاط بالكاميرا</span>
              <input type="file" data-hws-file="camera" accept="image/*" capture="environment" class="hidden" ${state.isScanning ? 'disabled' : ''}>
            </label>
            <label class="min-h-[42px] px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition">
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">upload_file</span>
              <span>اختيار صورة من الجهاز</span>
              <input type="file" data-hws-file="gallery" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" class="hidden" ${state.isScanning ? 'disabled' : ''}>
            </label>
          </div>
          <div class="w-full pt-2 border-t border-slate-200 text-right">
            <label class="block text-[11px] font-bold text-slate-600 mb-1">بيانات السيارة (اختياري — يُستخدم كتلميح إذا لم تُكتب على الورقة)</label>
            <input type="text" data-hws-vehicle-ctx value="${escapeHtml(state.vehicleContext)}" placeholder="مثال: تويوتا كورولا 2018" class="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900" ${state.isScanning ? 'disabled' : ''}>
          </div>
        </div>

        <div class="border border-slate-200 rounded-2xl bg-slate-50 p-4 min-h-[260px] flex flex-col items-center justify-center gap-3">
          ${state.previewUrl ? `
            <img src="${escapeHtml(state.previewUrl)}" alt="معاينة الورقة المكتوبة" class="max-h-[320px] w-auto rounded-xl border border-slate-200 object-contain bg-white shadow-sm">
            <div class="flex items-center justify-between w-full text-xs text-slate-600">
              <span class="truncate font-medium">${escapeHtml(state.file?.name || 'صورة الورقة')}</span>
              <button type="button" data-hws-clear-file class="text-red-600 hover:underline font-bold shrink-0 cursor-pointer" ${state.isScanning ? 'disabled' : ''}>تغيير الصورة</button>
            </div>
          ` : `
            <span class="material-symbols-outlined text-[44px] text-slate-300" aria-hidden="true">image</span>
            <p class="text-xs text-slate-500">ستظهر معاينة الورقة هنا قبل التحليل</p>
          `}
        </div>
      </div>

      ${state.isScanning ? `
        <div role="status" aria-live="polite" class="p-4 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex items-center gap-3">
          <span class="h-5 w-5 rounded-full border-2 border-blue-300 border-t-blue-700 animate-spin shrink-0" aria-hidden="true"></span>
          <div class="text-xs font-bold">${escapeHtml(
            state.scanStage === 'compressing'
              ? 'جارٍ تجهيز وضغط الصورة لسرعة التحليل...'
              : 'جارٍ قراءة خط اليد واستخراج الأصناف والمواضع بالذكاء الاصطناعي...'
          )}</div>
        </div>
      ` : ''}
    `;

    footerEl.innerHTML = `
      <span class="text-xs text-slate-500">الحد الأقصى لحجم الصورة 8 ميجابايت (JPG / PNG / WebP)</span>
      <div class="flex items-center gap-2">
        <button type="button" data-hws-close class="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-900 cursor-pointer">إلغاء</button>
        <button type="button" data-hws-run-scan ${!state.file || state.isScanning ? 'disabled' : ''} class="min-h-[40px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">auto_awesome</span>
          <span>${state.isScanning ? 'جارٍ التحليل...' : 'تحليل الورقة الآن'}</span>
        </button>
      </div>
    `;

    bodyEl.querySelectorAll('[data-hws-file]').forEach((input) => {
      input.addEventListener('change', (e) => {
        const picked = e.target.files?.[0];
        if (!picked) return;
        if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
        state.file = picked;
        state.previewUrl = URL.createObjectURL(picked);
        state.error = '';
        render();
      });
    });

    bodyEl.querySelector('[data-hws-vehicle-ctx]')?.addEventListener('input', (e) => {
      state.vehicleContext = e.target.value;
    });

    bodyEl.querySelector('[data-hws-clear-file]')?.addEventListener('click', () => {
      if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
      state.file = null;
      state.previewUrl = '';
      render();
    });

    bodyEl.querySelector('[data-hws-retry-scan]')?.addEventListener('click', runScan);
    footerEl.querySelector('[data-hws-run-scan]')?.addEventListener('click', runScan);
  }

  function renderSalesOrderReviewView() {
    const data = (state.scanData && typeof state.scanData === 'object') ? state.scanData : (state.scanData = {});
    const meta = (data.order_meta && typeof data.order_meta === 'object') ? data.order_meta : (data.order_meta = {});
    const bundles = Array.isArray(data.bundles) ? data.bundles : (data.bundles = []);
    const items = Array.isArray(data.items) ? data.items : (data.items = []);
    const fin = computeSalesOrderFinancials({ order_meta: meta, bundles, items });
    data.computed_financials = fin;

    const reviewCount = items.filter((it) => Boolean(it?.needs_review)).length;
    const hasAlerts = reviewCount > 0 || fin.total_mismatch || fin.remaining_mismatch;

    const bundlesHtml = bundles.length > 0
      ? bundles.map((b, bIdx) => {
          const members = items.filter((it) => it.bundle_id === b.bundle_id);
          return `
            <div class="p-3 rounded-xl bg-slate-50 border border-slate-300 flex flex-col sm:flex-row sm:items-center gap-3" data-hws-bundle-row="${bIdx}">
              <div class="flex-1 min-w-0 space-y-1.5">
                <div class="flex items-center gap-2">
                  <span class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-[11px] font-bold">باقة مجمعة</span>
                  <input type="text" data-hws-bundle-field="label" data-hws-bundle-idx="${bIdx}" value="${escapeHtml(b.label)}" class="flex-1 min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-900">
                </div>
                <p class="text-[11px] text-slate-500">
                  القطع المشمولة (${members.length}): ${members.length > 0 ? members.map((m) => escapeHtml(m.part_name_ar)).join(' + ') : 'اختر الباقة من بنود الفاتورة بالأسفل'}
                </p>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <label class="text-[11px] font-bold text-slate-600">سعر الباقة:</label>
                <input type="text" inputmode="decimal" dir="ltr" data-hws-bundle-field="bundle_price" data-hws-bundle-idx="${bIdx}" value="${escapeHtml(b.bundle_price ?? '')}" class="w-28 min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-900 tabular-nums text-left">
                <span class="text-[11px] text-slate-500">ج.م</span>
                <button type="button" data-hws-remove-bundle="${bIdx}" title="فك الباقة" class="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 bg-white hover:bg-red-50 hover:text-red-600 text-slate-500 flex items-center justify-center cursor-pointer">
                  <span class="material-symbols-outlined text-[16px]" aria-hidden="true">link_off</span>
                </button>
              </div>
            </div>
          `;
        }).join('')
      : `<p class="text-xs text-slate-500">لا توجد باقات مجمعة (أقواس سعر موحّد) في هذه الفاتورة.</p>`;

    const itemsHtml = items.length > 0
      ? items.map((it, idx) => {
          const isBundled = Boolean(it.bundle_id && bundles.some((b) => b.bundle_id === it.bundle_id));
          const posData = buildPositionOptionsHtml(it.part_id, it.position);
          const showUnitVsTotalActions = !isBundled && it.quantity > 1 && (it.needs_review || it.review_reason === VERIFY_UNIT_OR_TOTAL_REASON);
          const borderClass = it.needs_review ? 'border-amber-300 bg-amber-50/30' : 'border-slate-200 bg-white';

          return `
            <div class="rounded-xl border ${borderClass} p-3.5 space-y-3" data-hws-item-row="${idx}">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div class="min-w-0 space-y-0.5">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-[11px] font-bold text-slate-500">بند #${idx + 1}</span>
                    ${it.confidence === 'low' ? `<span class="px-2 py-0.5 rounded bg-red-50 text-red-700 text-[11px] font-bold">دقة قراءة منخفضة</span>` : ''}
                    ${it.needs_review ? `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-bold">يحتاج مراجعة</span>` : ''}
                    ${isBundled ? `<span class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-[11px] font-bold">ضمن باقة مجمعة</span>` : ''}
                  </div>
                  <p class="text-[11px] text-slate-500"><span>النص المكتوب:</span> <span data-preserve-language>«${escapeHtml(it.raw_text || '')}»</span></p>
                </div>
                <button type="button" data-hws-delete-item="${idx}" title="حذف البند" class="min-h-[32px] min-w-[32px] rounded-lg border border-slate-200 bg-white hover:bg-red-50 hover:text-red-600 text-slate-500 flex items-center justify-center cursor-pointer">
                  <span class="material-symbols-outlined text-[16px]" aria-hidden="true">delete</span>
                </button>
              </div>

              ${it.needs_review && it.review_reason ? `
                <div class="p-2.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                  <span class="font-bold flex items-center gap-1.5">
                    <span class="material-symbols-outlined text-[16px]" aria-hidden="true">warning</span>
                    <span>${escapeHtml(it.review_reason === VERIFY_UNIT_OR_TOTAL_REASON ? 'تأكّد هل السعر المكتوب للقطعة الواحدة أم إجمالي الكمية' : it.review_reason)}</span>
                  </span>
                  <div class="flex flex-wrap items-center gap-1.5">
                    ${showUnitVsTotalActions ? `
                      <button type="button" data-hws-resolve-price="total" data-hws-item-idx="${idx}" class="px-2.5 py-1 rounded-md bg-white border border-amber-300 hover:bg-amber-100 text-[11px] font-bold cursor-pointer">السعر المكتوب إجمالي</button>
                      <button type="button" data-hws-resolve-price="unit" data-hws-item-idx="${idx}" class="px-2.5 py-1 rounded-md bg-slate-900 text-white hover:bg-slate-800 text-[11px] font-bold cursor-pointer">السعر المكتوب للقطعة</button>
                    ` : `
                      <button type="button" data-hws-clear-review="${idx}" class="px-2.5 py-1 rounded-md bg-white border border-amber-300 hover:bg-amber-100 text-[11px] font-bold cursor-pointer">تمت المراجعة</button>
                    `}
                  </div>
                </div>
              ` : ''}

              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">اسم القطعة</label>
                  <input type="text" data-hws-item-field="part_name_ar" data-hws-item-idx="${idx}" value="${escapeHtml(it.part_name_ar || '')}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900">
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">التصنيف الرئيسي</label>
                  <select data-hws-item-field="category_id" data-hws-item-idx="${idx}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900">
                    ${buildCategoryOptionsHtml(it.category_id)}
                  </select>
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">القطعة القياسية</label>
                  <select data-hws-item-field="part_id" data-hws-item-idx="${idx}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900">
                    ${buildPartOptionsHtml(it.category_id, it.part_id)}
                  </select>
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">الجهة / الموضع</label>
                  <select data-hws-item-field="position" data-hws-item-idx="${idx}" ${posData.disabled ? 'disabled' : ''} class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 px-2 text-xs text-slate-900">
                    ${posData.html}
                  </select>
                </div>
              </div>

              <div class="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">سعة المحرك (CC)</label>
                  <select data-hws-item-field="engine_cc" data-hws-item-idx="${idx}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900">
                    ${buildEngineCCOptionsHtml(it.engine_cc)}
                  </select>
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">الكمية</label>
                  <input type="text" inputmode="numeric" dir="ltr" data-hws-item-field="quantity" data-hws-item-idx="${idx}" value="${escapeHtml(it.quantity)}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold tabular-nums text-left text-slate-900">
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">سعر القطعة</label>
                  <input type="text" inputmode="decimal" dir="ltr" data-hws-item-field="unit_price" data-hws-item-idx="${idx}" value="${isBundled ? '' : escapeHtml(it.unit_price ?? '')}" placeholder="${isBundled ? 'ضمن الباقة' : '0'}" ${isBundled ? 'disabled' : ''} class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 px-2.5 text-xs font-bold tabular-nums text-left text-slate-900">
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">إجمالي البند</label>
                  <input type="text" inputmode="decimal" dir="ltr" data-hws-item-field="line_total" data-hws-item-idx="${idx}" value="${isBundled ? '' : escapeHtml(it.line_total ?? '')}" placeholder="${isBundled ? 'ضمن الباقة' : '0'}" ${isBundled ? 'disabled' : ''} class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 px-2.5 text-xs font-bold tabular-nums text-left text-slate-900">
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">الباقة المجمعة</label>
                  <select data-hws-item-field="bundle_id" data-hws-item-idx="${idx}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900">
                    ${buildBundleSelectOptionsHtml(bundles, it.bundle_id)}
                  </select>
                </div>
                <div class="col-span-2 sm:col-span-1">
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">ملاحظات البند</label>
                  <input type="text" data-hws-item-field="notes" data-hws-item-idx="${idx}" value="${escapeHtml(it.notes || '')}" placeholder="حالة / عيب / موديل" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
                </div>
              </div>
            </div>
          `;
        }).join('')
      : `<div class="p-6 rounded-xl border border-dashed border-slate-300 text-center text-xs text-slate-500">لم يتم استخراج بنود بعد. يمكنك إضافة بند يدوياً.</div>`;

    bodyEl.innerHTML = `
      ${state.salesSaveError ? `
        <div role="alert" class="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold flex items-start gap-2">
          <span class="material-symbols-outlined text-[18px] shrink-0 mt-0.5" aria-hidden="true">error</span>
          <span>${escapeHtml(state.salesSaveError)}</span>
        </div>
      ` : ''}

      ${hasAlerts ? `
        <div class="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center gap-2">
          <span class="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">fact_check</span>
          <span class="font-bold">تنبيهات للمراجعة السريعة:</span>
          ${reviewCount > 0 ? `<span>• ${reviewCount} بند يحتاج تأكيد</span>` : ''}
          ${fin.total_mismatch ? `<span>• فرق بين الإجمالي المكتوب (${formatEgp(fin.written_total)}) والمحسوب (${formatEgp(fin.computed_total)})</span>` : ''}
          ${fin.remaining_mismatch ? `<span>• فرق في المتبقي المكتوب (${formatEgp(fin.written_remaining)}) مقابل المحسوب (${formatEgp(fin.computed_remaining)})</span>` : ''}
        </div>
      ` : ''}

      <!-- Order Metadata & Notes -->
      <section class="rounded-2xl border border-slate-200 p-4 bg-slate-50 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="font-cairo font-bold text-sm text-slate-900">بيانات الفاتورة والملاحظات العامة</h3>
          ${state.previewUrl ? `<a href="${escapeHtml(state.previewUrl)}" target="_blank" rel="noopener noreferrer" class="text-xs font-bold text-blue-700 hover:underline">عرض صورة الورقة</a>` : ''}
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">رقم الفاتورة</label>
            <input type="text" data-hws-meta="receipt_number" value="${escapeHtml(meta.receipt_number || '')}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">تاريخ الفاتورة</label>
            <input type="text" data-hws-meta="order_date" value="${escapeHtml(meta.order_date || '')}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">طريقة الدفع</label>
            <select data-hws-meta="payment_method" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
              ${buildPaymentOptionsHtml(meta.payment_method)}
            </select>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">اسم العميل</label>
            <input type="text" data-hws-meta="customer_name" value="${escapeHtml(meta.customer_name || '')}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">هاتف العميل</label>
            <input type="text" dir="ltr" data-hws-meta="customer_phone" value="${escapeHtml(meta.customer_phone || '')}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-left tabular-nums text-slate-900">
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">السيارة (للفاتورة كلها)</label>
            <input type="text" data-hws-meta="vehicle_info" value="${escapeHtml(meta.vehicle_info || '')}" placeholder="مثال: كيا سيراتو 2016" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">سعة المحرك (CC)</label>
            <select data-hws-meta="engine_cc" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
              ${buildEngineCCOptionsHtml(meta.engine_cc)}
            </select>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">شروط الضمان والتجربة</label>
            <input type="text" data-hws-meta="warranty_terms" value="${escapeHtml(meta.warranty_terms || '')}" placeholder="مثال: ضمان تجربة 3 أيام" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">ملاحظات الفاتورة (كافة الملاحظات المكتوبة)</label>
            <textarea rows="2" data-hws-meta="order_notes" placeholder="أي ملاحظات مكتوبة على الورقة..." class="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900">${escapeHtml(meta.order_notes || '')}</textarea>
          </div>
        </div>
      </section>

      <!-- Grouped Bundles -->
      <section class="space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <h3 class="font-cairo font-bold text-sm text-slate-900">الباقات والأسعار المجمعة (أقواس)</h3>
          <button type="button" data-hws-add-bundle class="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 bg-slate-100 hover:bg-slate-900 hover:text-white text-xs font-bold text-slate-900 transition cursor-pointer">+ إضافة باقة</button>
        </div>
        <div class="space-y-2">${bundlesHtml}</div>
      </section>

      <!-- Items -->
      <section class="space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <h3 class="font-cairo font-bold text-sm text-slate-900">بنود الفاتورة (${items.length})</h3>
          <button type="button" data-hws-add-item class="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 bg-slate-100 hover:bg-slate-900 hover:text-white text-xs font-bold text-slate-900 transition cursor-pointer">+ إضافة بند</button>
        </div>
        <div class="space-y-2.5">${itemsHtml}</div>
      </section>

      <!-- Financial Summary & Reconciliation -->
      <section class="rounded-2xl border border-slate-300 bg-slate-50 p-4 space-y-3">
        <h3 class="font-cairo font-bold text-sm text-slate-900">ملخص الحساب والمطابقة المالية</h3>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div class="p-3 rounded-xl bg-white border border-slate-200">
            <span class="block text-[11px] text-slate-500">مجموع البنود المنفردة</span>
            <strong dir="ltr" class="inline-block mt-1 font-cairo text-sm font-bold text-slate-900 tabular-nums">${escapeHtml(formatEgp(fin.items_subtotal))}</strong>
          </div>
          <div class="p-3 rounded-xl bg-white border border-slate-200">
            <span class="block text-[11px] text-slate-500">مجموع الباقات المجمعة</span>
            <strong dir="ltr" class="inline-block mt-1 font-cairo text-sm font-bold text-slate-900 tabular-nums">${escapeHtml(formatEgp(fin.bundles_subtotal))}</strong>
          </div>
          <div class="p-3 rounded-xl bg-white border border-slate-200">
            <span class="block text-[11px] text-slate-500">المجموع الفرعي</span>
            <strong dir="ltr" class="inline-block mt-1 font-cairo text-sm font-bold text-slate-900 tabular-nums">${escapeHtml(formatEgp(fin.subtotal))}</strong>
          </div>
          <div class="p-3 rounded-xl bg-slate-900 text-white">
            <span class="block text-[11px] text-slate-300">الإجمالي المحسوب (بعد الخصم)</span>
            <strong dir="ltr" class="inline-block mt-1 font-cairo text-base font-extrabold tabular-nums">${escapeHtml(formatEgp(fin.computed_total))}</strong>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">الإجمالي المكتوب بالورقة</label>
            <div class="flex items-center gap-1.5">
              <input type="text" inputmode="decimal" dir="ltr" data-hws-meta-num="written_total" value="${escapeHtml(meta.written_total ?? '')}" placeholder="${escapeHtml(fin.computed_total)}" class="w-full min-h-[36px] rounded-lg border ${fin.total_mismatch ? 'border-amber-400 bg-amber-50/40' : 'border-slate-300 bg-white'} px-2.5 text-xs font-bold tabular-nums text-left text-slate-900">
              ${fin.total_mismatch ? `<button type="button" data-hws-sync-total class="px-2 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-[11px] font-bold shrink-0 cursor-pointer">مطابقة</button>` : ''}
            </div>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">الخصم (خصم)</label>
            <input type="text" inputmode="decimal" dir="ltr" data-hws-meta-num="discount" value="${escapeHtml(meta.discount ?? '')}" placeholder="0" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold tabular-nums text-left text-slate-900">
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">المدفوع / العربون</label>
            <input type="text" inputmode="decimal" dir="ltr" data-hws-meta-num="paid_amount" value="${escapeHtml(meta.paid_amount ?? '')}" placeholder="0" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold tabular-nums text-left text-slate-900">
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">المتبقي / الآجل ${fin.computed_remaining !== null ? `(المحسوب: ${escapeHtml(formatEgp(fin.computed_remaining))})` : ''}</label>
            <input type="text" inputmode="decimal" dir="ltr" data-hws-meta-num="remaining_balance" value="${escapeHtml(meta.remaining_balance ?? '')}" placeholder="${fin.computed_remaining !== null ? escapeHtml(fin.computed_remaining) : '0'}" class="w-full min-h-[36px] rounded-lg border ${fin.remaining_mismatch ? 'border-amber-400 bg-amber-50/40' : 'border-slate-300 bg-white'} px-2.5 text-xs font-bold tabular-nums text-left text-slate-900">
          </div>
        </div>
      </section>

      ${Array.isArray(data.ignored_headers) && data.ignored_headers.length > 0 ? `
        <details class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
          <summary class="font-bold text-slate-600 cursor-pointer">ترويسات تم تجاهلها (${data.ignored_headers.length})</summary>
          <div class="flex flex-wrap gap-1.5 mt-2">
            ${data.ignored_headers.map((h) => `<span class="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-500">${escapeHtml(h)}</span>`).join('')}
          </div>
        </details>
      ` : ''}
    `;

    footerEl.innerHTML = `
      <button type="button" data-hws-reset ${state.isSavingSalesOrder ? 'disabled' : ''} class="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-45 text-xs font-bold text-slate-900 cursor-pointer">مسح ورقة أخرى</button>
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" data-hws-copy-summary class="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-slate-100 hover:bg-slate-900 hover:text-white text-xs font-bold text-slate-900 inline-flex items-center gap-1.5 transition cursor-pointer">
          <span class="material-symbols-outlined text-[16px]" aria-hidden="true">content_copy</span>
          <span>نسخ ملخص الفاتورة</span>
        </button>
        <button type="button" data-hws-download-json class="min-h-[40px] px-4 py-2 rounded-lg ${typeof onApplySalesOrder === 'function' ? 'border border-slate-300 bg-white hover:bg-slate-100 text-slate-900' : 'bg-slate-900 hover:bg-slate-800 text-white'} text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
          <span class="material-symbols-outlined text-[16px]" aria-hidden="true">download</span>
          <span>تصدير بيانات الفاتورة (JSON)</span>
        </button>
        ${typeof onApplySalesOrder === 'function' ? `
          <button type="button" data-hws-save-sales-order ${items.length === 0 || state.isSavingSalesOrder ? 'disabled' : ''} class="min-h-[40px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">add_shopping_cart</span>
            <span>${escapeHtml(state.isSavingSalesOrder ? 'جارٍ إضافة الطلب...' : (applyButtonLabel || 'إضافة إلى طلبات الشراء'))}</span>
          </button>
        ` : ''}
      </div>
    `;

    wireSalesOrderEvents();
  }

  function wireSalesOrderEvents() {
    const data = state.scanData;
    const meta = data.order_meta;

    // Text metadata bindings
    bodyEl.querySelectorAll('[data-hws-meta]').forEach((el) => {
      const key = el.getAttribute('data-hws-meta');
      const evt = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        const val = String(el.value || '').trim();
        meta[key] = val || null;
      });
    });

    // Numeric metadata bindings (supports Arabic-Indic numerals & shorthand on blur/change)
    bodyEl.querySelectorAll('[data-hws-meta-num]').forEach((el) => {
      const key = el.getAttribute('data-hws-meta-num');
      el.addEventListener('change', () => {
        meta[key] = parseOptionalNumberInput(el.value);
        render();
      });
    });

    bodyEl.querySelector('[data-hws-sync-total]')?.addEventListener('click', () => {
      const fin = computeSalesOrderFinancials(data);
      meta.written_total = fin.computed_total;
      render();
    });

    // Bundle editing
    bodyEl.querySelector('[data-hws-add-bundle]')?.addEventListener('click', () => {
      const nextId = `bundle_${Date.now().toString(36)}`;
      data.bundles.push({
        bundle_id: nextId,
        label: `باقة قطع ${data.bundles.length + 1}`,
        bundle_price: 0
      });
      render();
    });

    bodyEl.querySelectorAll('[data-hws-bundle-field]').forEach((el) => {
      const idx = Number(el.getAttribute('data-hws-bundle-idx'));
      const field = el.getAttribute('data-hws-bundle-field');
      el.addEventListener('change', () => {
        const bundle = data.bundles[idx];
        if (!bundle) return;
        if (field === 'bundle_price') {
          bundle.bundle_price = Math.max(0, parseOptionalNumberInput(el.value) ?? 0);
          render();
        } else {
          bundle.label = String(el.value || '').trim() || `باقة قطع ${idx + 1}`;
          render();
        }
      });
    });

    bodyEl.querySelectorAll('[data-hws-remove-bundle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-hws-remove-bundle'));
        const removed = data.bundles.splice(idx, 1)[0];
        if (removed) {
          for (const it of data.items) {
            if (it.bundle_id === removed.bundle_id) {
              it.bundle_id = null;
            }
          }
        }
        render();
      });
    });

    // Add / delete items
    bodyEl.querySelector('[data-hws-add-item]')?.addEventListener('click', () => {
      data.items.push({
        raw_text: '',
        category_id: null,
        part_id: null,
        part_name_ar: '',
        position: null,
        engine_cc: null,
        quantity: 1,
        unit_price: null,
        line_total: null,
        bundle_id: null,
        notes: null,
        confidence: 'high',
        needs_review: false,
        review_reason: null
      });
      render();
    });

    bodyEl.querySelectorAll('[data-hws-delete-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-hws-delete-item'));
        data.items.splice(idx, 1);
        render();
      });
    });

    // Quick unit vs. total resolution buttons
    bodyEl.querySelectorAll('[data-hws-resolve-price]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-hws-item-idx'));
        const mode = btn.getAttribute('data-hws-resolve-price');
        const it = data.items[idx];
        if (!it) return;
        const qty = Math.max(1, Number(it.quantity) || 1);
        const written = it.line_total ?? it.unit_price ?? 0;
        if (mode === 'unit') {
          it.unit_price = round2(written);
          it.line_total = round2(written * qty);
        } else {
          it.line_total = round2(written);
          it.unit_price = round2(written / qty);
        }
        it.needs_review = false;
        it.review_reason = null;
        render();
      });
    });

    bodyEl.querySelectorAll('[data-hws-clear-review]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-hws-clear-review'));
        if (data.items[idx]) {
          data.items[idx].needs_review = false;
          data.items[idx].review_reason = null;
          render();
        }
      });
    });

    // Item field changes
    bodyEl.querySelectorAll('[data-hws-item-field]').forEach((el) => {
      const idx = Number(el.getAttribute('data-hws-item-idx'));
      const field = el.getAttribute('data-hws-item-field');
      el.addEventListener('change', () => {
        const it = data.items[idx];
        if (!it) return;

        if (field === 'category_id') {
          it.category_id = el.value || null;
          it.part_id = null;
          it.position = null;
          render();
        } else if (field === 'part_id') {
          it.part_id = el.value || null;
          const partRec = it.part_id ? getPartRecord(it.part_id) : null;
          if (partRec) {
            it.category_id = partRec.category_id;
            if (!it.part_name_ar) it.part_name_ar = partRec.name_ar;
            if (partRec.position_type === POSITION_TYPES.NONE) it.position = null;
          }
          render();
        } else if (field === 'position') {
          it.position = el.value || null;
        } else if (field === 'engine_cc') {
          it.engine_cc = normalizeEngineCC(el.value) || null;
        } else if (field === 'part_name_ar') {
          it.part_name_ar = String(el.value || '').trim();
        } else if (field === 'notes') {
          it.notes = String(el.value || '').trim() || null;
        } else if (field === 'bundle_id') {
          it.bundle_id = el.value || null;
          if (it.bundle_id) {
            it.unit_price = null;
            it.line_total = null;
          }
          render();
        } else if (field === 'quantity') {
          const parsed = parseOptionalNumberInput(el.value);
          it.quantity = parsed !== null && parsed > 0 ? Math.max(1, Math.round(parsed)) : 1;
          if (!it.bundle_id && it.unit_price !== null) {
            it.line_total = round2(it.unit_price * it.quantity);
          }
          render();
        } else if (field === 'unit_price') {
          it.unit_price = parseOptionalNumberInput(el.value);
          if (it.unit_price !== null) {
            it.line_total = round2(it.unit_price * Math.max(1, it.quantity || 1));
          }
          it.needs_review = false;
          it.review_reason = null;
          render();
        } else if (field === 'line_total') {
          it.line_total = parseOptionalNumberInput(el.value);
          if (it.line_total !== null) {
            it.unit_price = round2(it.line_total / Math.max(1, it.quantity || 1));
          }
          it.needs_review = false;
          it.review_reason = null;
          render();
        }
      });
    });

    // Footer actions
    footerEl.querySelector('[data-hws-reset]')?.addEventListener('click', () => {
      if (state.isSavingSalesOrder) return;
      state.scanData = null;
      state.error = '';
      state.salesSaveError = '';
      render();
    });

    footerEl.querySelector('[data-hws-save-sales-order]')?.addEventListener('click', async () => {
      if (typeof onApplySalesOrder !== 'function' || state.isSavingSalesOrder) return;
      if (!Array.isArray(data.items) || data.items.length === 0) {
        state.salesSaveError = 'أضف بنداً واحداً على الأقل قبل حفظ الطلب.';
        render();
        return;
      }
      const fin = computeSalesOrderFinancials(data);
      data.computed_financials = fin;
      state.isSavingSalesOrder = true;
      state.salesSaveError = '';
      render();
      try {
        await onApplySalesOrder({
          order_meta: data.order_meta,
          bundles: data.bundles,
          items: data.items,
          computed_financials: fin
        });
        closeModal();
      } catch (err) {
        if (!isClosed) {
          state.isSavingSalesOrder = false;
          state.salesSaveError = err?.message || 'تعذر حفظ الطلب. يرجى المراجعة والمحاولة مرة أخرى.';
          render();
        }
      }
    });

    footerEl.querySelector('[data-hws-copy-summary]')?.addEventListener('click', async () => {
      const summary = buildSalesOrderSummaryText(data);
      try {
        await navigator.clipboard.writeText(summary);
        notify('تم نسخ ملخص الفاتورة بنجاح.');
      } catch {
        notify('تعذر النسخ التلقائي — يمكنك تحميل ملف JSON بدلاً من ذلك.', true);
      }
    });

    footerEl.querySelector('[data-hws-download-json]')?.addEventListener('click', () => {
      const payload = {
        order_meta: data.order_meta,
        ignored_headers: data.ignored_headers,
        bundles: data.bundles,
        items: data.items,
        computed_financials: computeSalesOrderFinancials(data)
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const safeNum = String(data.order_meta?.receipt_number || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '');
      link.download = `sales-order-${safeNum || 'scan'}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify('تم تصدير بيانات الفاتورة.');
    });
  }

  function renderInventoryReviewView() {
    const data = (state.scanData && typeof state.scanData === 'object') ? state.scanData : (state.scanData = {});
    const meta = (data.sheet_meta && typeof data.sheet_meta === 'object') ? data.sheet_meta : (data.sheet_meta = {});
    const items = Array.isArray(data.items) ? data.items : (data.items = []);

    bodyEl.innerHTML = `
      <section class="rounded-2xl border border-slate-200 p-4 bg-slate-50 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label class="block text-[11px] font-bold text-slate-600 mb-1">بيانات السيارة المستخرجة</label>
          <input type="text" data-hws-inv-meta="vehicle_info" value="${escapeHtml(meta.vehicle_info || '')}" placeholder="مثال: تويوتا كورولا 2018" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
        </div>
        <div>
          <label class="block text-[11px] font-bold text-slate-600 mb-1">سعة المحرك (CC) للورقة</label>
          <select data-hws-inv-meta="engine_cc" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
            ${buildEngineCCOptionsHtml(meta.engine_cc)}
          </select>
        </div>
        <div>
          <label class="block text-[11px] font-bold text-slate-600 mb-1">ملاحظات الورقة</label>
          <input type="text" data-hws-inv-meta="sheet_notes" value="${escapeHtml(meta.sheet_notes || '')}" placeholder="أي ملاحظات عامة على ورقة الجرد" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
        </div>
      </section>

      <section class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="font-cairo font-bold text-sm text-slate-900">القطع المستخرجة للمخزون (${items.length})</h3>
          <button type="button" data-hws-inv-add class="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-900 inline-flex items-center gap-1 cursor-pointer">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
            <span>إضافة قطعة</span>
          </button>
        </div>

        ${items.length === 0 ? `
          <div class="p-6 rounded-xl border border-dashed border-slate-300 text-center text-xs text-slate-500">
            لم يتم العثور على قطع في الورقة. يمكنك إضافة قطعة يدوياً أو تصوير الورقة مرة أخرى.
          </div>
        ` : items.map((it, idx) => {
          const posOpts = buildPositionOptionsHtml(it.part_id, it.position);
          return `
            <div class="rounded-xl border ${it.needs_review ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200 bg-white'} p-3.5 space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2 min-w-0">
                  <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px] font-bold tabular-nums">#${idx + 1}</span>
                  ${it.raw_text && it.raw_text !== it.part_name_ar ? `<span class="text-[11px] text-slate-500 truncate max-w-[260px]" title="${escapeHtml(it.raw_text)}">النص بالورقة: "${escapeHtml(it.raw_text)}"</span>` : ''}
                  ${it.needs_review ? `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-bold">${escapeHtml(it.review_reason || 'يرجى المراجعة')}</span>` : ''}
                </div>
                <button type="button" data-hws-inv-delete="${idx}" aria-label="حذف القطعة" class="min-h-[30px] min-w-[30px] rounded-lg border border-slate-200 bg-white hover:bg-red-50 hover:text-red-600 text-slate-500 flex items-center justify-center cursor-pointer">
                  <span class="material-symbols-outlined text-[16px]" aria-hidden="true">delete</span>
                </button>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">اسم القطعة</label>
                  <input type="text" data-hws-inv-field="part_name_ar" data-hws-inv-idx="${idx}" value="${escapeHtml(it.part_name_ar || '')}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900">
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">التصنيف الرئيسي</label>
                  <select data-hws-inv-field="category_id" data-hws-inv-idx="${idx}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900">${buildCategoryOptionsHtml(it.category_id)}</select>
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">القطعة القياسية</label>
                  <select data-hws-inv-field="part_id" data-hws-inv-idx="${idx}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900">${buildPartOptionsHtml(it.category_id, it.part_id)}</select>
                </div>
              </div>

              <div class="grid grid-cols-2 sm:grid-cols-5 gap-2.5 items-end">
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">الجهة / الموضع</label>
                  <select data-hws-inv-field="position" data-hws-inv-idx="${idx}" ${posOpts.disabled ? 'disabled' : ''} class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white disabled:bg-slate-100 disabled:text-slate-400 px-2 text-xs text-slate-900">${posOpts.html}</select>
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">سعة المحرك (CC)</label>
                  <select data-hws-inv-field="engine_cc" data-hws-inv-idx="${idx}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900">${buildEngineCCOptionsHtml(it.engine_cc)}</select>
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">الكمية</label>
                  <input type="text" inputmode="numeric" dir="ltr" data-hws-inv-field="quantity" data-hws-inv-idx="${idx}" value="${escapeHtml(it.quantity)}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-left tabular-nums text-slate-900">
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">السعر (اختياري)</label>
                  <input type="text" inputmode="decimal" dir="ltr" data-hws-inv-field="unit_price" data-hws-inv-idx="${idx}" value="${escapeHtml(it.unit_price ?? '')}" placeholder="—" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-left tabular-nums text-slate-900">
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">ملاحظات</label>
                  <input type="text" data-hws-inv-field="notes" data-hws-inv-idx="${idx}" value="${escapeHtml(it.notes || '')}" class="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900">
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </section>

      ${Array.isArray(data.ignored_headers) && data.ignored_headers.length > 0 ? `
        <details class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
          <summary class="font-bold text-slate-600 cursor-pointer">عناوين وأقسام تم تجاهلها (${data.ignored_headers.length})</summary>
          <div class="flex flex-wrap gap-1.5 mt-2">
            ${data.ignored_headers.map((h) => `<span class="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-500">${escapeHtml(h)}</span>`).join('')}
          </div>
        </details>
      ` : ''}
    `;

    footerEl.innerHTML = `
      <button type="button" data-hws-reset class="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-900 cursor-pointer">مسح ورقة أخرى</button>
      <div class="flex items-center gap-2">
        ${typeof onApplyInventoryRows === 'function' ? `
          <button type="button" data-hws-apply-inv ${items.length === 0 ? 'disabled' : ''} class="min-h-[40px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">playlist_add_check</span>
            <span>${escapeHtml(applyButtonLabel || `نقل إلى جدول الاستيراد (${items.length})`)}</span>
          </button>
        ` : `
          <button type="button" data-hws-download-inv-json class="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer">تصدير JSON</button>
        `}
      </div>
    `;

    bodyEl.querySelectorAll('[data-hws-inv-meta]').forEach((el) => {
      const evt = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        const key = el.getAttribute('data-hws-inv-meta');
        const val = String(el.value || '').trim();
        data.sheet_meta[key] = key === 'engine_cc' ? (normalizeEngineCC(val) || null) : (val || null);
      });
    });

    bodyEl.querySelector('[data-hws-inv-add]')?.addEventListener('click', () => {
      data.items.push({
        raw_text: '',
        category_id: null,
        part_id: null,
        part_name_ar: '',
        position: null,
        engine_cc: null,
        quantity: 1,
        unit_price: null,
        notes: null,
        confidence: 'high',
        needs_review: false,
        review_reason: null
      });
      render();
    });

    bodyEl.querySelectorAll('[data-hws-inv-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-hws-inv-delete'));
        data.items.splice(idx, 1);
        render();
      });
    });

    bodyEl.querySelectorAll('[data-hws-inv-field]').forEach((el) => {
      const idx = Number(el.getAttribute('data-hws-inv-idx'));
      const field = el.getAttribute('data-hws-inv-field');
      el.addEventListener('change', () => {
        const it = data.items[idx];
        if (!it) return;
        if (field === 'category_id') {
          it.category_id = el.value || null;
          it.part_id = null;
          it.position = null;
          render();
        } else if (field === 'part_id') {
          it.part_id = el.value || null;
          const partRec = it.part_id ? getPartRecord(it.part_id) : null;
          if (partRec) {
            it.category_id = partRec.category_id;
            if (!it.part_name_ar) it.part_name_ar = partRec.name_ar;
            if (partRec.position_type === POSITION_TYPES.NONE) it.position = null;
          }
          render();
        } else if (field === 'position') {
          it.position = el.value || null;
        } else if (field === 'engine_cc') {
          it.engine_cc = normalizeEngineCC(el.value) || null;
        } else if (field === 'quantity') {
          const parsed = parseOptionalNumberInput(el.value);
          it.quantity = parsed !== null && parsed > 0 ? Math.max(1, Math.round(parsed)) : 1;
        } else if (field === 'unit_price') {
          it.unit_price = parseOptionalNumberInput(el.value);
        } else {
          it[field] = String(el.value || '').trim() || null;
        }
      });
    });

    footerEl.querySelector('[data-hws-reset]')?.addEventListener('click', () => {
      state.scanData = null;
      state.error = '';
      render();
    });

    footerEl.querySelector('[data-hws-apply-inv]')?.addEventListener('click', () => {
      if (typeof onApplyInventoryRows === 'function') {
        onApplyInventoryRows({ items: data.items, sheet_meta: data.sheet_meta });
      }
      closeModal();
    });

    footerEl.querySelector('[data-hws-download-inv-json]')?.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `inventory-scan-${Date.now()}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  function render() {
    updateModeTabs();
    if (!state.scanData) {
      renderUploadView();
    } else if (state.mode === SCAN_MODES.SALES_ORDER) {
      renderSalesOrderReviewView();
    } else {
      renderInventoryReviewView();
    }
  }

  render();
  return { close: closeModal };
}
