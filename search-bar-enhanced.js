import {
  MAX_SEARCH_QUERY_LENGTH,
  buildSearchSuggestions,
  cleanVoiceTranscript,
  clearRecentSearches,
  getRecentSearchKey,
  loadLastVehicle,
  loadRecentSearches,
  normalizeSearchValue,
  removeRecentSearch,
  sanitizeQueryInput,
  saveLastVehicle,
  saveRecentSearch
} from '/parts-search.js?v=20261207-cc2';
import { escapeHtml, lockPageScroll, unlockPageScroll } from '/html-utils.js';
import { formatVehicleDisplay, getMakeLabel, getModelLabel } from '/src/lib/vehicle-catalog.js';
import { formatEngineCCLabel } from '/src/data/engineDisplacements.js';
import { getPartPlaceholderUrl, resolveProductThumbnail } from '/src/lib/part-placeholders.js';

export { cleanVoiceTranscript };

function isEnglishMode() {
  return typeof document !== 'undefined' && document.documentElement?.lang === 'en';
}

function getSpeechRecognitionCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

// Safely highlight matching query substring using escaped HTML (no raw untrusted HTML)
function highlightMatchedText(text, query) {
  const safeText = String(text ?? '');
  const trimmedQuery = sanitizeQueryInput(query, 60);
  if (!trimmedQuery) return escapeHtml(safeText);
  const normText = normalizeSearchValue(safeText);
  const normQuery = normalizeSearchValue(trimmedQuery);
  const idx = normText.indexOf(normQuery);
  if (idx === -1 || normQuery.length === 0) return escapeHtml(safeText);

  // Map match span safely onto original string length
  const end = Math.min(safeText.length, idx + trimmedQuery.length);
  return (
    escapeHtml(safeText.slice(0, idx))
    + `<mark class="bg-amber-100 text-on-surface font-extrabold rounded px-0.5">${escapeHtml(safeText.slice(idx, end))}</mark>`
    + escapeHtml(safeText.slice(end))
  );
}

function buildListingUrl(filters = {}) {
  const params = new URLSearchParams();
  if (filters.queryText) params.set('q', sanitizeQueryInput(filters.queryText));
  if (filters.make) params.set('make', filters.make);
  if (filters.model) params.set('model', filters.model);
  if (filters.year) params.set('year', filters.year);
  const ccVal = String(filters.engineCC || filters.engine_cc || '').trim();
  if (ccVal && ccVal !== 'all') params.set('engine_cc', ccVal);
  if (filters.category) params.set('category', filters.category);
  if (filters.part) params.set('part', filters.part);
  const qs = params.toString();
  return qs ? `/listing_page?${qs}` : '/listing_page';
}

function formatRecentEntryLabel(entry, en) {
  const lang = en ? 'en' : 'ar';
  const makeLabel = entry.make ? getMakeLabel(entry.make, lang) : '';
  const modelLabel = entry.model ? getModelLabel(entry.make, entry.model, lang) : '';
  const ccLabel = entry.engineCC && entry.engineCC !== 'all'
    ? formatEngineCCLabel(entry.engineCC, lang, { compact: true })
    : '';
  if (entry.query) {
    const context = [makeLabel, modelLabel, entry.year, ccLabel, entry.part || entry.category].filter(Boolean).join(' · ');
    return context ? `${entry.query} (${context})` : entry.query;
  }
  const parts = [makeLabel, modelLabel, entry.year, ccLabel, entry.part || entry.category].filter(Boolean);
  return parts.join(' · ') || (en ? 'All parts' : 'كل القطع');
}

function renderDropdownContent(dropdownEl, {
  query,
  suggestions,
  recentSearches,
  lastVehicle,
  isLoading,
  activeIndex,
  listboxId
}) {
  const en = isEnglishMode();
  const hasQuery = Boolean(sanitizeQueryInput(query));
  const items = [];
  let html = '';

  if (isLoading) {
    html += `
      <div class="h-0.5 w-full overflow-hidden bg-surface-container">
        <div class="h-full w-1/2 bg-secondary animate-pulse"></div>
      </div>
    `;
  }

  if (!hasQuery) {
    // 1. Last active vehicle shortcut
    if (lastVehicle && lastVehicle.make) {
      const idx = items.length;
      const baseVehicleText = formatVehicleDisplay(lastVehicle, en ? 'en' : 'ar');
      const ccLabel = lastVehicle.engineCC && lastVehicle.engineCC !== 'all'
        ? formatEngineCCLabel(lastVehicle.engineCC, en ? 'en' : 'ar', { compact: true })
        : '';
      const vehicleText = ccLabel ? `${baseVehicleText} • ${ccLabel}` : baseVehicleText;
      items.push({ type: 'vehicle', payload: lastVehicle });
      const activeCls = idx === activeIndex ? 'bg-surface-container' : 'hover:bg-surface-container-low';
      html += `
        <div class="p-2 border-b border-outline-variant/60">
          <div class="px-2 pb-1 text-[11px] font-bold text-on-surface-variant flex items-center gap-1">
            <span class="material-symbols-outlined text-[14px] text-secondary" aria-hidden="true">directions_car</span>
            <span>${en ? 'Continue for your vehicle' : 'أكمل البحث لسيارتك'}</span>
          </div>
          <button type="button" role="option" id="${listboxId}-opt-${idx}" aria-selected="${idx === activeIndex}" data-suggestion-index="${idx}" class="w-full min-h-[44px] px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-start text-xs font-bold text-on-surface transition-colors cursor-pointer ${activeCls}">
            <span class="truncate" data-preserve-language>${escapeHtml(vehicleText)}</span>
            <span class="text-[11px] font-semibold text-secondary shrink-0">${en ? 'Filter' : 'تصفية'}</span>
          </button>
        </div>
      `;
    }

    // 2. Recent searches with individual remove & Clear all
    if (recentSearches.length > 0) {
      html += `
        <div class="p-2 border-b border-outline-variant/60">
          <div class="px-2 pb-1 flex items-center justify-between gap-2">
            <span class="text-[11px] font-bold text-on-surface-variant flex items-center gap-1">
              <span class="material-symbols-outlined text-[14px]" aria-hidden="true">history</span>
              <span>${en ? 'Recent searches' : 'عمليات البحث الأخيرة'}</span>
            </span>
            <button type="button" data-clear-recent class="text-[11px] font-bold text-secondary hover:underline px-1.5 py-0.5 rounded cursor-pointer">
              ${en ? 'Clear all' : 'مسح السجل'}
            </button>
          </div>
          <div class="space-y-0.5">
      `;
      for (const entry of recentSearches) {
        const idx = items.length;
        const key = getRecentSearchKey(entry);
        const label = formatRecentEntryLabel(entry, en);
        items.push({ type: 'recent', payload: entry });
        const activeCls = idx === activeIndex ? 'bg-surface-container' : 'hover:bg-surface-container-low';
        html += `
          <div class="flex items-center gap-1 rounded-lg transition-colors ${activeCls}">
            <button type="button" role="option" id="${listboxId}-opt-${idx}" aria-selected="${idx === activeIndex}" data-suggestion-index="${idx}" class="flex-1 min-w-0 min-h-[44px] px-2.5 py-2 flex items-center gap-2 text-start text-xs font-medium text-on-surface cursor-pointer">
              <span class="material-symbols-outlined text-[16px] text-outline shrink-0" aria-hidden="true">schedule</span>
              <span class="truncate">${escapeHtml(label)}</span>
            </button>
            <button type="button" data-remove-recent="${escapeHtml(key)}" aria-label="${en ? 'Remove from history' : 'حذف من السجل'}" class="inline-flex items-center justify-center min-h-[40px] min-w-[40px] text-outline hover:text-error rounded-lg transition-colors shrink-0 cursor-pointer">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
            </button>
          </div>
        `;
      }
      html += `</div></div>`;
    }

    // 3. Popular / trending shortcuts
    const popularList = suggestions.popular && suggestions.popular.length > 0
      ? suggestions.popular
      : [
          { label: 'فانوس أمامي', count: 0 },
          { label: 'كمبروسر تكييف', count: 0 },
          { label: 'اسكترا دركسيون', count: 0 },
          { label: 'تيل فرامل', count: 0 },
          { label: 'مساعدين أمامي', count: 0 }
        ];
    html += `
      <div class="p-2.5">
        <div class="px-1 pb-2 text-[11px] font-bold text-on-surface-variant flex items-center gap-1">
          <span class="material-symbols-outlined text-[14px] text-secondary" aria-hidden="true">trending_up</span>
          <span>${en ? 'Popular spare parts' : 'القطع الأكثر بحثاً'}</span>
        </div>
        <div class="flex flex-wrap gap-1.5">
    `;
    for (const pop of popularList) {
      const idx = items.length;
      items.push({ type: 'query', payload: { queryText: pop.label } });
      const activeCls = idx === activeIndex
        ? 'border-primary bg-primary text-white'
        : 'border-outline-variant bg-surface-container-low text-on-surface hover:border-secondary hover:bg-surface-container';
      html += `
        <button type="button" role="option" id="${listboxId}-opt-${idx}" aria-selected="${idx === activeIndex}" data-suggestion-index="${idx}" class="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${activeCls}">
          <span>${escapeHtml(pop.label)}</span>
          ${pop.count > 0 ? `<span class="text-[10px] opacity-75 tabular-nums">(${pop.count})</span>` : ''}
        </button>
      `;
    }
    html += `</div></div>`;

    dropdownEl.innerHTML = html;
    return items;
  }

  // Typed query state
  // 1. Structured auto-intent banner if detected
  if (suggestions.intent) {
    const idx = items.length;
    const intent = suggestions.intent;
    const lang = en ? 'en' : 'ar';
    const intentSummary = [
      intent.make ? getMakeLabel(intent.make, lang) : '',
      intent.model ? getModelLabel(intent.make, intent.model, lang) : '',
      intent.year,
      intent.engineCC && intent.engineCC !== 'all' ? formatEngineCCLabel(intent.engineCC, lang, { compact: true }) : '',
      intent.part || intent.category
    ].filter(Boolean).join(' · ');
    items.push({ type: 'intent', payload: intent });
    const activeCls = idx === activeIndex ? 'bg-amber-100/80' : 'bg-amber-50/70 hover:bg-amber-100/60';
    html += `
      <div class="p-2 border-b border-outline-variant/60">
        <button type="button" role="option" id="${listboxId}-opt-${idx}" aria-selected="${idx === activeIndex}" data-suggestion-index="${idx}" class="w-full min-h-[44px] px-3 py-2 rounded-lg border border-amber-200 flex items-center justify-between gap-2 text-start text-xs transition-colors cursor-pointer ${activeCls}">
          <span class="flex items-center gap-2 min-w-0">
            <span class="material-symbols-outlined text-[16px] text-amber-700 shrink-0" aria-hidden="true">auto_awesome</span>
            <span class="truncate font-bold text-on-surface">${en ? 'Filter as:' : 'تصفية ذكية:'} <span class="text-primary">${escapeHtml(intentSummary)}</span></span>
          </span>
          <span class="text-[11px] font-bold text-amber-800 shrink-0">${en ? 'Apply' : 'تطبيق'}</span>
        </button>
      </div>
    `;
  }

  // 2. Categories & Part Types
  if (suggestions.categories.length > 0) {
    html += `
      <div class="p-2 border-b border-outline-variant/60">
        <div class="px-2 pb-1 text-[11px] font-bold text-on-surface-variant">${en ? 'Categories & part types' : 'التصنيفات وأنواع القطع'}</div>
        <div class="space-y-0.5">
    `;
    for (const cat of suggestions.categories) {
      const idx = items.length;
      items.push({ type: 'category', payload: cat });
      const activeCls = idx === activeIndex ? 'bg-surface-container' : 'hover:bg-surface-container-low';
      html += `
        <button type="button" role="option" id="${listboxId}-opt-${idx}" aria-selected="${idx === activeIndex}" data-suggestion-index="${idx}" class="w-full min-h-[44px] px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-start text-xs transition-colors cursor-pointer ${activeCls}">
          <span class="flex items-center gap-2 min-w-0">
            <span class="material-symbols-outlined text-[16px] text-outline shrink-0" aria-hidden="true">category</span>
            <span class="truncate font-bold text-on-surface">${highlightMatchedText(cat.label, query)}${cat.parentLabel ? ` <span class="font-normal text-on-surface-variant">· ${escapeHtml(cat.parentLabel)}</span>` : ''}</span>
          </span>
          ${cat.count > 0 ? `<span class="text-[11px] font-bold text-on-surface-variant tabular-nums shrink-0">${cat.count}</span>` : ''}
        </button>
      `;
    }
    html += `</div></div>`;
  }

  // 3. Vehicle shortcuts
  if (suggestions.vehicles.length > 0) {
    html += `
      <div class="p-2 border-b border-outline-variant/60">
        <div class="px-2 pb-1 text-[11px] font-bold text-on-surface-variant">${en ? 'Matching vehicles' : 'السيارات المتوفرة'}</div>
        <div class="space-y-0.5">
    `;
    for (const v of suggestions.vehicles) {
      const idx = items.length;
      items.push({ type: 'vehicle', payload: { make: v.make, model: v.model, year: '' } });
      const activeCls = idx === activeIndex ? 'bg-surface-container' : 'hover:bg-surface-container-low';
      html += `
        <button type="button" role="option" id="${listboxId}-opt-${idx}" aria-selected="${idx === activeIndex}" data-suggestion-index="${idx}" class="w-full min-h-[44px] px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-start text-xs transition-colors cursor-pointer ${activeCls}">
          <span class="flex items-center gap-2 min-w-0">
            <span class="material-symbols-outlined text-[16px] text-secondary shrink-0" aria-hidden="true">directions_car</span>
            <span class="truncate font-bold text-on-surface" data-preserve-language>${highlightMatchedText(v.label, query)}</span>
          </span>
          <span class="text-[11px] font-bold text-on-surface-variant tabular-nums shrink-0">${v.count} ${en ? 'parts' : 'قطعة'}</span>
        </button>
      `;
    }
    html += `</div></div>`;
  }

  // 4. Direct Product Previews
  if (suggestions.products.length > 0) {
    html += `
      <div class="p-2">
        <div class="px-2 pb-1 text-[11px] font-bold text-on-surface-variant">${en ? 'Direct part matches' : 'قطع متوفرة مطابقة'}</div>
        <div class="space-y-1">
    `;
    for (const prod of suggestions.products) {
      const idx = items.length;
      items.push({ type: 'product', payload: prod });
      const activeCls = idx === activeIndex ? 'bg-surface-container' : 'hover:bg-surface-container-low';
      const thumb = resolveProductThumbnail(prod);
      const fallbackThumb = getPartPlaceholderUrl(prod);
      const carLine = formatVehicleDisplay({ make: prod.make, model: prod.model, year: prod.year }, en ? 'en' : 'ar');
      html += `
        <button type="button" role="option" id="${listboxId}-opt-${idx}" aria-selected="${idx === activeIndex}" data-suggestion-index="${idx}" class="w-full min-h-[56px] p-2 rounded-lg flex items-center gap-3 text-start transition-colors cursor-pointer ${activeCls}">
          <img src="${escapeHtml(thumb)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${escapeHtml(fallbackThumb)}';" class="w-11 h-11 rounded-md object-cover border border-outline-variant bg-surface-container-low shrink-0">
          <div class="min-w-0 flex-1">
            <div class="text-xs font-bold text-on-surface truncate" data-preserve-language>${highlightMatchedText(prod.partName, query)}</div>
            <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-on-surface-variant mt-0.5">
              ${carLine ? `<span class="truncate" data-preserve-language>${escapeHtml(carLine)}</span>` : ''}
              ${prod.partNumber ? `<bdi dir="ltr" class="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-surface-container text-on-surface tabular-nums">${highlightMatchedText(prod.partNumber, query)}</bdi>` : ''}
              ${prod.matchedBy === 'oem' ? `<span class="text-[10px] font-bold text-emerald-700">${en ? 'OEM match' : 'تطابق OEM'}</span>` : ''}
            </div>
          </div>
          ${prod.price > 0 ? `<span dir="ltr" class="text-xs font-extrabold text-primary font-mono tabular-nums shrink-0">${prod.price.toLocaleString()} <span class="font-sans text-[10px] font-bold text-secondary">${en ? 'EGP' : 'ج.م'}</span></span>` : ''}
        </button>
      `;
    }
    html += `</div></div>`;
  }

  // Fallback footer row to submit full search
  if (items.length === 0) {
    const idx = items.length;
    items.push({ type: 'query', payload: { queryText: query } });
    html += `
      <div class="p-3">
        <button type="button" role="option" id="${listboxId}-opt-${idx}" aria-selected="${idx === activeIndex}" data-suggestion-index="${idx}" class="w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface-container-low hover:bg-surface-container flex items-center justify-between gap-2 text-xs font-bold text-on-surface cursor-pointer">
          <span class="truncate">${en ? 'Search all parts for' : 'البحث في كل القطع عن'}: «${escapeHtml(query)}»</span>
          <span class="material-symbols-outlined text-[18px] text-secondary shrink-0" aria-hidden="true">search</span>
        </button>
      </div>
    `;
  }

  dropdownEl.innerHTML = html;
  return items;
}

let activeMicDialogCleanup = null;

function isEmbeddedFrame() {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

async function requestMicrophoneOnly() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    return { granted: true, unsupported: true };
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  stream.getTracks().forEach(track => {
    try {
      track.stop();
    } catch {
      // Ignore track stop errors
    }
  });
  return { granted: true, unsupported: false };
}

/**
 * Dedicated Microphone-only permission dialog (never requests camera).
 * Re-opens whenever the user clicks the mic button while microphone access is not yet granted.
 */
function openMicPermissionDialog({ onGranted, onDismiss } = {}) {
  const en = isEnglishMode();
  if (typeof activeMicDialogCleanup === 'function') {
    activeMicDialogCleanup();
  }

  const inFrame = isEmbeddedFrame();
  const modal = document.createElement('div');
  modal.id = 'mic-permission-dialog';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', en ? 'Microphone access required' : 'طلب صلاحية الميكروفون');
  modal.className = 'fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="w-full max-w-md rounded-2xl bg-surface-container-lowest border border-outline-variant shadow-2xl overflow-hidden">
      <div class="px-5 py-4 border-b border-outline-variant flex items-center justify-between gap-3 bg-surface-container-low">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-primary text-on-primary shrink-0">
            <span class="material-symbols-outlined text-lg" aria-hidden="true">mic</span>
          </span>
          <h3 class="text-sm font-bold text-on-surface truncate">${en ? 'Microphone Access' : 'صلاحية الميكروفون'}</h3>
        </div>
        <button type="button" data-mic-close aria-label="${en ? 'Close' : 'إغلاق'}" class="inline-flex items-center justify-center w-9 h-9 rounded-lg text-on-surface-variant hover:bg-surface-container transition-colors cursor-pointer">
          <span class="material-symbols-outlined text-xl" aria-hidden="true">close</span>
        </button>
      </div>
      <div class="p-5 space-y-3">
        <p class="text-sm text-on-surface leading-relaxed">
          ${en
            ? 'Voice search needs access to your microphone only. Click "Enable Microphone" to allow access.'
            : 'يحتاج البحث الصوتي إلى صلاحية الميكروفون فقط. اضغط "تفعيل الميكروفون" للسماح بالوصول.'}
        </p>
        <p data-mic-dialog-feedback role="status" aria-live="polite" class="hidden rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-error leading-relaxed"></p>
      </div>
      <div class="px-5 py-3.5 bg-surface-container-low border-t border-outline-variant flex flex-wrap items-center justify-end gap-2">
        <button type="button" data-mic-cancel class="min-h-[42px] px-4 py-2 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container text-on-surface text-xs font-bold transition-colors cursor-pointer">
          ${en ? 'Cancel' : 'إلغاء'}
        </button>
        <button type="button" data-mic-enable class="min-h-[42px] px-5 py-2 rounded-lg bg-primary hover:bg-inverse-surface disabled:opacity-60 text-on-primary text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer">
          <span class="material-symbols-outlined text-base" aria-hidden="true">mic</span>
          <span>${en ? 'Enable Microphone' : 'تفعيل الميكروفون'}</span>
        </button>
      </div>
    </div>
  `;

  const closeBtn = modal.querySelector('[data-mic-close]');
  const cancelBtn = modal.querySelector('[data-mic-cancel]');
  const enableBtn = modal.querySelector('[data-mic-enable]');
  const feedbackEl = modal.querySelector('[data-mic-dialog-feedback]');

  let closed = false;

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      cleanup(true);
    }
  };

  function cleanup(notifyDismiss = false) {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeyDown);
    unlockPageScroll('mic-permission-dialog');
    modal.remove();
    if (activeMicDialogCleanup === cleanup) {
      activeMicDialogCleanup = null;
    }
    if (notifyDismiss) {
      onDismiss?.();
    }
  }

  activeMicDialogCleanup = () => cleanup(false);

  closeBtn.addEventListener('click', () => cleanup(true));
  cancelBtn.addEventListener('click', () => cleanup(true));
  modal.addEventListener('click', (event) => {
    if (event.target === modal) cleanup(true);
  });

  enableBtn.addEventListener('click', async () => {
    enableBtn.disabled = true;
    feedbackEl.classList.add('hidden');
    try {
      await requestMicrophoneOnly();
      cleanup(false);
      onGranted?.();
    } catch (err) {
      enableBtn.disabled = false;
      const name = err?.name || '';
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        feedbackEl.textContent = en
          ? 'No microphone was detected on this device.'
          : 'لم يتم العثور على ميكروفون على هذا الجهاز.';
      } else if (inFrame) {
        feedbackEl.textContent = en
          ? 'Your browser or preview frame blocked automatic re-prompting. Enable Microphone in the browser address bar or preview permissions menu, then click "Enable Microphone" again.'
          : 'قام المتصفح أو إطار المعاينة بحظر إعادة إظهار النافذة تلقائياً. فعّل إذن الميكروفون من شريط العنوان أو قائمة أذونات المعاينة ثم اضغط "تفعيل الميكروفون" مرة أخرى.';
      } else {
        feedbackEl.textContent = en
          ? 'Microphone permission is blocked in your browser. Click the site settings icon in the address bar to allow Microphone, then click "Enable Microphone" again.'
          : 'إذن الميكروفون محظور في المتصفح. اضغط أيقونة إعدادات الموقع في شريط العنوان للسماح بالميكروفون ثم اضغط "تفعيل الميكروفون" مرة أخرى.';
      }
      feedbackEl.classList.remove('hidden');
    }
  });

  document.body.appendChild(modal);
  lockPageScroll('mic-permission-dialog');
  document.addEventListener('keydown', onKeyDown);
}

// Create reusable voice controller attached to any mic button + input pair
function bindVoiceButton(voiceBtn, input, statusEl, onTranscript) {
  if (!voiceBtn || !input) return null;
  const SpeechCtor = getSpeechRecognitionCtor();
  if (!SpeechCtor) {
    voiceBtn.classList.add('hidden');
    return null;
  }

  voiceBtn.classList.remove('hidden');
  let recognition = null;
  let isListening = false;
  let silenceTimer = null;

  const setStatus = (msg, isError = false) => {
    if (!statusEl) return;
    if (!msg) {
      statusEl.textContent = '';
      statusEl.classList.add('hidden');
      return;
    }
    statusEl.textContent = msg;
    statusEl.className = isError
      ? 'absolute top-full inset-x-0 mt-1 z-[55] rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-bold text-error shadow-sm'
      : 'absolute top-full inset-x-0 mt-1 z-[55] rounded-lg border border-outline-variant bg-surface-container-lowest px-2.5 py-1 text-[11px] font-bold text-secondary shadow-sm';
    statusEl.classList.remove('hidden');
  };

  const stopListening = () => {
    if (silenceTimer) {
      clearTimeout(silenceTimer);
      silenceTimer = null;
    }
    isListening = false;
    voiceBtn.setAttribute('aria-pressed', 'false');
    voiceBtn.classList.remove('text-error', 'bg-red-50', 'animate-pulse');
    try {
      recognition?.stop();
    } catch {
      // Ignore already-stopped recognition
    }
  };

  const startRecognitionSession = () => {
    const en = isEnglishMode();
    try {
      recognition = new SpeechCtor();
      recognition.lang = en ? 'en-US' : 'ar-EG';
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognition.continuous = false;

      isListening = true;
      voiceBtn.setAttribute('aria-pressed', 'true');
      voiceBtn.classList.add('text-error', 'bg-red-50', 'animate-pulse');
      setStatus(en ? 'Listening… speak part name or model' : 'تحدث الآن… اذكر اسم القطعة أو الموديل');

      silenceTimer = setTimeout(() => {
        if (isListening) {
          stopListening();
          setStatus(en ? 'No voice detected. Tap the mic to try again.' : 'لم يتم التقاط صوت. اضغط الميكروفون للمحاولة مرة أخرى.');
        }
      }, 8000);

      let latestFinal = '';
      recognition.onresult = event => {
        if (silenceTimer) {
          clearTimeout(silenceTimer);
          silenceTimer = setTimeout(() => stopListening(), 3500);
        }
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const transcript = event.results[i]?.[0]?.transcript || '';
          if (event.results[i].isFinal) {
            latestFinal += ` ${transcript}`;
          } else {
            interim += transcript;
          }
        }
        const liveText = cleanVoiceTranscript(latestFinal || interim);
        if (liveText) {
          input.value = liveText;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      };

      recognition.onerror = event => {
        stopListening();
        const code = event?.error || '';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setStatus('');
          openMicPermissionDialog({
            onGranted: () => startRecognitionSession(),
            onDismiss: () => setStatus(en ? 'Microphone access is required for voice search.' : 'يجب تفعيل صلاحية الميكروفون لاستخدام البحث الصوتي.', true)
          });
        } else if (code === 'audio-capture') {
          setStatus(en ? 'No microphone detected on this device.' : 'لم يتم العثور على ميكروفون على هذا الجهاز.', true);
        } else if (code === 'no-speech') {
          setStatus(en ? 'No speech detected. Try again.' : 'لم نسمع صوتاً، حاول مرة أخرى.');
        } else {
          setStatus(en ? 'Voice search paused. You can type your search.' : 'توقف البحث الصوتي. يمكنك الكتابة مباشرة.');
        }
      };

      recognition.onend = () => {
        const finalClean = cleanVoiceTranscript(latestFinal || input.value);
        stopListening();
        if (finalClean) {
          setStatus('');
          onTranscript?.(finalClean);
        }
      };

      recognition.start();
    } catch {
      stopListening();
      setStatus(en ? 'Voice input is unavailable on this device.' : 'البحث الصوتي غير متاح على هذا المتصفح.', true);
    }
  };

  let isRequestingPermission = false;

  voiceBtn.addEventListener('click', async () => {
    const en = isEnglishMode();
    if (isListening) {
      stopListening();
      setStatus('');
      return;
    }
    if (isRequestingPermission) return;

    // Actively trigger the browser's native microphone-only permission popup on every click
    if (typeof navigator !== 'undefined' && navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
      isRequestingPermission = true;
      setStatus(en ? 'Requesting microphone access…' : 'جارٍ طلب صلاحية الميكروفون…');
      let permissionGranted = false;
      let permissionError = null;
      try {
        await requestMicrophoneOnly();
        permissionGranted = true;
      } catch (err) {
        permissionError = err;
      } finally {
        isRequestingPermission = false;
      }

      if (!permissionGranted) {
        const name = permissionError?.name || '';
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setStatus(en ? 'No microphone detected on this device.' : 'لم يتم العثور على ميكروفون على هذا الجهاز.', true);
        } else if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
          setStatus('');
          openMicPermissionDialog({
            onGranted: () => startRecognitionSession(),
            onDismiss: () => setStatus(en ? 'Microphone access is required for voice search.' : 'يجب تفعيل صلاحية الميكروفون لاستخدام البحث الصوتي.', true)
          });
        } else {
          setStatus(en ? 'Could not activate microphone. You can type your search.' : 'تعذر تشغيل الميكروفون. يمكنك الكتابة مباشرة.', true);
        }
        return;
      }
    }

    startRecognitionSession();
  });

  return { stopListening };
}

/**
 * Attach enhanced combobox autocomplete, recent searches, voice search,
 * clear button, and optional full-screen mobile overlay to a search form.
 */
export function attachEnhancedSearchBar({
  form,
  input,
  clearBtn = null,
  voiceBtn = null,
  statusEl = null,
  getListings = () => [],
  isLoadingListings = () => false,
  onSelectQuery = null,
  onSelectFilters = null,
  onSelectProduct = null,
  enableMobileOverlay = false
} = {}) {
  if (!form || !input) return null;

  const listboxId = `${input.id || 'search'}-suggestions-${Math.random().toString(36).slice(2, 7)}`;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', listboxId);
  input.setAttribute('enterkeyhint', 'search');
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('spellcheck', 'false');
  input.setAttribute('maxlength', String(MAX_SEARCH_QUERY_LENGTH));

  // Create accessible dropdown container anchored strictly below the search form
  const dropdown = document.createElement('div');
  dropdown.id = listboxId;
  dropdown.setAttribute('role', 'listbox');
  dropdown.className = 'search-suggestions-dropdown hidden absolute top-full inset-x-0 mt-2 z-[60] max-h-[70vh] overflow-y-auto rounded-xl border border-outline-variant bg-surface-container-lowest shadow-xl text-on-surface';
  form.appendChild(dropdown);

  let isOpen = false;
  let activeIndex = -1;
  let renderedItems = [];
  let renderDebounceTimer = null;
  let renderSeq = 0;

  // Optional Full-Screen Mobile Search Overlay (< 768px)
  let mobileOverlay = null;
  let mobileOverlayInput = null;
  let mobileOverlayClear = null;
  let mobileOverlayVoice = null;
  let mobileOverlayStatus = null;
  let mobileOverlayList = null;

  function syncClearVisibility() {
    const hasVal = input.value.length > 0;
    if (clearBtn) clearBtn.classList.toggle('hidden', !hasVal);
    if (mobileOverlayClear && mobileOverlayInput) {
      mobileOverlayClear.classList.toggle('hidden', mobileOverlayInput.value.length === 0);
    }
  }

  function closeDropdown() {
    isOpen = false;
    activeIndex = -1;
    dropdown.classList.add('hidden');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  let overlayHistoryPushed = false;

  function closeMobileOverlay({ fromPopState = false } = {}) {
    if (!mobileOverlay || mobileOverlay.classList.contains('hidden')) return;
    mobileOverlay.classList.add('hidden');
    unlockPageScroll('mobile-search-overlay');
    mobileOverlayInput?.blur();
    if (overlayHistoryPushed) {
      overlayHistoryPushed = false;
      if (!fromPopState && window.history?.state?.souqMobileSearch === listboxId) {
        try {
          window.history.back();
        } catch {
          /* ignore history errors */
        }
      }
    }
  }

  function applySuggestion(item) {
    if (!item) return;
    closeDropdown();
    closeMobileOverlay();
    input.blur();

    if (item.type === 'product' && item.payload?.id) {
      saveRecentSearch({ query: item.payload.partName || input.value });
      if (typeof onSelectProduct === 'function') {
        onSelectProduct(item.payload);
      } else {
        window.location.href = `/product_info_page?id=${encodeURIComponent(item.payload.id)}`;
      }
      return;
    }

    if (item.type === 'category' && item.payload) {
      const next = { category: item.payload.category, part: item.payload.part || '', queryText: '' };
      saveRecentSearch(next);
      if (typeof onSelectFilters === 'function') {
        onSelectFilters(next);
      } else {
        window.location.href = buildListingUrl(next);
      }
      return;
    }

    if (item.type === 'vehicle' && item.payload) {
      const next = {
        make: item.payload.make || '',
        model: item.payload.model || '',
        year: item.payload.year || '',
        engineCC: item.payload.engineCC || item.payload.engine_cc || '',
        queryText: ''
      };
      saveLastVehicle(next);
      saveRecentSearch(next);
      if (typeof onSelectFilters === 'function') {
        onSelectFilters(next);
      } else {
        window.location.href = buildListingUrl(next);
      }
      return;
    }

    if (item.type === 'intent' && item.payload) {
      const next = {
        make: item.payload.make || '',
        model: item.payload.model || '',
        year: item.payload.year || '',
        engineCC: item.payload.engineCC || item.payload.engine_cc || '',
        category: item.payload.category || '',
        part: item.payload.part || '',
        queryText: ''
      };
      if (next.make) saveLastVehicle(next);
      saveRecentSearch(next);
      if (typeof onSelectFilters === 'function') {
        onSelectFilters(next);
      } else {
        window.location.href = buildListingUrl(next);
      }
      return;
    }

    if (item.type === 'recent' && item.payload) {
      const next = {
        queryText: item.payload.query || '',
        make: item.payload.make || '',
        model: item.payload.model || '',
        year: item.payload.year || '',
        engineCC: item.payload.engineCC || item.payload.engine_cc || '',
        category: item.payload.category || '',
        part: item.payload.part || ''
      };
      if (next.make) saveLastVehicle(next);
      saveRecentSearch({ ...next, query: next.queryText });
      if (typeof onSelectFilters === 'function') {
        onSelectFilters(next);
      } else {
        window.location.href = buildListingUrl(next);
      }
      return;
    }

    const q = sanitizeQueryInput(item.payload?.queryText || input.value);
    input.value = q;
    syncClearVisibility();
    if (q) saveRecentSearch({ query: q });
    if (typeof onSelectQuery === 'function') {
      onSelectQuery(q);
    } else {
      window.location.href = buildListingUrl({ queryText: q });
    }
  }

  function renderInto(targetContainer, queryText) {
    const seq = ++renderSeq;
    const listings = getListings() || [];
    const suggestions = buildSearchSuggestions(listings, queryText);
    const recentSearches = loadRecentSearches();
    const lastVehicle = loadLastVehicle();
    if (seq !== renderSeq) return;

    renderedItems = renderDropdownContent(targetContainer, {
      query: queryText,
      suggestions,
      recentSearches,
      lastVehicle,
      isLoading: Boolean(isLoadingListings()),
      activeIndex,
      listboxId
    });
    if (activeIndex >= renderedItems.length) activeIndex = -1;
    if (activeIndex >= 0) {
      input.setAttribute('aria-activedescendant', `${listboxId}-opt-${activeIndex}`);
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function openDropdown() {
    isOpen = true;
    activeIndex = -1;
    dropdown.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
    renderInto(dropdown, input.value);
  }

  function scheduleRender(targetEl, queryText) {
    if (renderDebounceTimer) clearTimeout(renderDebounceTimer);
    renderDebounceTimer = setTimeout(() => {
      renderDebounceTimer = null;
      renderInto(targetEl, queryText);
    }, 80);
  }

  function handleContainerClick(event, targetEl, sourceInput) {
    const clearRecentBtn = event.target?.closest?.('[data-clear-recent]');
    if (clearRecentBtn) {
      event.preventDefault();
      event.stopPropagation();
      clearRecentSearches();
      renderInto(targetEl, sourceInput.value);
      return;
    }

    const removeBtn = event.target?.closest?.('[data-remove-recent]');
    if (removeBtn) {
      event.preventDefault();
      event.stopPropagation();
      removeRecentSearch(removeBtn.getAttribute('data-remove-recent'));
      renderInto(targetEl, sourceInput.value);
      return;
    }

    const optionBtn = event.target?.closest?.('[data-suggestion-index]');
    if (optionBtn) {
      event.preventDefault();
      const idx = Number.parseInt(optionBtn.getAttribute('data-suggestion-index') || '-1', 10);
      if (idx >= 0 && renderedItems[idx]) {
        applySuggestion(renderedItems[idx]);
      }
    }
  }

  dropdown.addEventListener('mousedown', e => e.preventDefault());
  dropdown.addEventListener('click', e => handleContainerClick(e, dropdown, input));

  function syncMobileOverlayLabels() {
    if (!mobileOverlay) return;
    const en = isEnglishMode();
    mobileOverlay.dir = en ? 'ltr' : 'rtl';
    mobileOverlay.setAttribute('aria-label', en ? 'Search spare parts' : 'البحث عن قطع الغيار');
    const closeBtn = mobileOverlay.querySelector('[data-mobile-overlay-close]');
    if (closeBtn) closeBtn.setAttribute('aria-label', en ? 'Back' : 'رجوع');
    const submitBtn = mobileOverlay.querySelector('[data-mobile-overlay-submit]');
    if (submitBtn) submitBtn.textContent = en ? 'Search' : 'بحث';
    if (mobileOverlayInput) {
      mobileOverlayInput.placeholder = en
        ? 'Search by part name or model...'
        : 'ابحث باسم القطعة أو الموديل...';
    }
    if (mobileOverlayClear) mobileOverlayClear.setAttribute('aria-label', en ? 'Clear search' : 'مسح البحث');
    if (mobileOverlayVoice) mobileOverlayVoice.setAttribute('aria-label', en ? 'Voice search' : 'البحث بالصوت');
  }

  function ensureMobileOverlay() {
    if (mobileOverlay) {
      syncMobileOverlayLabels();
      return;
    }
    const en = isEnglishMode();
    mobileOverlay = document.createElement('div');
    mobileOverlay.id = `${listboxId}-mobile-overlay`;
    mobileOverlay.setAttribute('role', 'dialog');
    mobileOverlay.setAttribute('aria-modal', 'true');
    mobileOverlay.setAttribute('data-preserve-language', '');
    mobileOverlay.setAttribute('aria-label', en ? 'Search spare parts' : 'البحث عن قطع الغيار');
    mobileOverlay.className = 'hidden fixed inset-0 z-[70] h-[100dvh] bg-surface flex flex-col overscroll-contain safe-bottom';
    mobileOverlay.innerHTML = `
      <div class="sticky top-0 bg-surface-container-lowest border-b border-outline-variant p-3 shadow-sm">
        <form data-mobile-overlay-form class="flex items-center gap-2">
          <button type="button" data-mobile-overlay-close aria-label="${en ? 'Back' : 'رجوع'}" class="inline-flex items-center justify-center min-h-[48px] min-w-[48px] rounded-xl text-on-surface hover:bg-surface-container transition-colors shrink-0 cursor-pointer">
            <span class="material-symbols-outlined text-xl rtl-mirror" aria-hidden="true">arrow_forward</span>
          </button>
          <div class="flex-1 min-w-0 flex items-center gap-1 min-h-[48px] px-2.5 bg-surface-container-low rounded-xl border border-outline-variant focus-within:border-secondary focus-within:bg-surface-container-lowest transition-colors">
            <span class="material-symbols-outlined text-outline text-[18px] shrink-0 pointer-events-none" aria-hidden="true">search</span>
            <input data-mobile-overlay-input type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" maxlength="${MAX_SEARCH_QUERY_LENGTH}" placeholder="${escapeHtml(input.placeholder || (en ? 'Search by part name or model...' : 'ابحث باسم القطعة أو الموديل...'))}" class="flex-1 min-w-0 bg-transparent border-0 p-0 text-on-surface text-base placeholder:text-outline focus:ring-0 focus:outline-none">
            <button type="button" data-mobile-overlay-clear aria-label="${en ? 'Clear search' : 'مسح البحث'}" class="hidden inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-lg text-outline hover:text-primary shrink-0 cursor-pointer">
              <span class="material-symbols-outlined text-lg" aria-hidden="true">close</span>
            </button>
            <button type="button" data-mobile-overlay-voice aria-label="${en ? 'Voice search' : 'البحث بالصوت'}" aria-pressed="false" class="hidden inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-lg text-outline hover:text-secondary shrink-0 cursor-pointer">
              <span class="material-symbols-outlined text-lg" aria-hidden="true">mic</span>
            </button>
          </div>
          <button type="submit" data-mobile-overlay-submit class="min-h-[48px] px-4 rounded-xl bg-primary text-white text-sm font-bold shrink-0 cursor-pointer">
            ${en ? 'Search' : 'بحث'}
          </button>
        </form>
        <p data-mobile-overlay-status role="status" aria-live="polite" class="hidden"></p>
      </div>
      <div data-mobile-overlay-list class="flex-1 overflow-y-auto overscroll-contain divide-y divide-outline-variant/50 pb-8"></div>
    `;
    document.body.appendChild(mobileOverlay);

    const overlayForm = mobileOverlay.querySelector('[data-mobile-overlay-form]');
    const closeBtn = mobileOverlay.querySelector('[data-mobile-overlay-close]');
    mobileOverlayInput = mobileOverlay.querySelector('[data-mobile-overlay-input]');
    mobileOverlayClear = mobileOverlay.querySelector('[data-mobile-overlay-clear]');
    mobileOverlayVoice = mobileOverlay.querySelector('[data-mobile-overlay-voice]');
    mobileOverlayStatus = mobileOverlay.querySelector('[data-mobile-overlay-status]');
    mobileOverlayList = mobileOverlay.querySelector('[data-mobile-overlay-list]');

    closeBtn.addEventListener('click', () => closeMobileOverlay());
    mobileOverlayClear.addEventListener('click', () => {
      mobileOverlayInput.value = '';
      input.value = '';
      syncClearVisibility();
      renderInto(mobileOverlayList, '');
      mobileOverlayInput.focus();
    });
    mobileOverlayInput.addEventListener('input', () => {
      input.value = mobileOverlayInput.value;
      syncClearVisibility();
      scheduleRender(mobileOverlayList, mobileOverlayInput.value);
    });
    mobileOverlayList.addEventListener('click', e => handleContainerClick(e, mobileOverlayList, mobileOverlayInput));
    overlayForm.addEventListener('submit', e => {
      e.preventDefault();
      const q = sanitizeQueryInput(mobileOverlayInput.value);
      input.value = q;
      syncClearVisibility();
      closeMobileOverlay();
      if (q) saveRecentSearch({ query: q });
      if (typeof onSelectQuery === 'function') {
        onSelectQuery(q);
      } else {
        window.location.href = buildListingUrl({ queryText: q });
      }
    });
    bindVoiceButton(mobileOverlayVoice, mobileOverlayInput, mobileOverlayStatus, transcript => {
      input.value = transcript;
      syncClearVisibility();
      closeMobileOverlay();
      saveRecentSearch({ query: transcript });
      if (typeof onSelectQuery === 'function') {
        onSelectQuery(transcript);
      } else {
        window.location.href = buildListingUrl({ queryText: transcript });
      }
    });
    window.addEventListener('popstate', () => {
      if (mobileOverlay && !mobileOverlay.classList.contains('hidden')) {
        closeMobileOverlay({ fromPopState: true });
      }
    });
    window.addEventListener('seller-language-changed', () => {
      syncMobileOverlayLabels();
      if (mobileOverlay && !mobileOverlay.classList.contains('hidden')) {
        renderInto(mobileOverlayList, mobileOverlayInput.value);
      }
    });
    syncMobileOverlayLabels();
  }

  function openMobileOverlay() {
    ensureMobileOverlay();
    const wasHidden = mobileOverlay.classList.contains('hidden');
    mobileOverlayInput.value = input.value;
    syncClearVisibility();
    mobileOverlay.classList.remove('hidden');
    lockPageScroll('mobile-search-overlay');
    // Focus synchronously inside the tap gesture so iOS Safari keeps the keyboard open
    try {
      mobileOverlayInput.focus({ preventScroll: true });
    } catch {
      mobileOverlayInput.focus();
    }
    renderInto(mobileOverlayList, mobileOverlayInput.value);
    if (wasHidden && window.history?.pushState) {
      try {
        window.history.pushState({ souqMobileSearch: listboxId }, '');
        overlayHistoryPushed = true;
      } catch {
        overlayHistoryPushed = false;
      }
    }
  }

  window.addEventListener('seller-language-changed', () => {
    if (isOpen) renderInto(dropdown, input.value);
  });

  input.addEventListener('focus', () => {
    if (enableMobileOverlay && window.innerWidth < 768) {
      openMobileOverlay();
      return;
    }
    openDropdown();
  });

  input.addEventListener('input', () => {
    syncClearVisibility();
    if (!isOpen && !(enableMobileOverlay && window.innerWidth < 768)) {
      openDropdown();
      return;
    }
    if (isOpen) {
      activeIndex = -1;
      scheduleRender(dropdown, input.value);
    }
  });

  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeDropdown();
      closeMobileOverlay();
      return;
    }
    if (!isOpen) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (renderedItems.length === 0) return;
      activeIndex = (activeIndex + 1) % renderedItems.length;
      renderInto(dropdown, input.value);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (renderedItems.length === 0) return;
      activeIndex = activeIndex <= 0 ? renderedItems.length - 1 : activeIndex - 1;
      renderInto(dropdown, input.value);
    } else if (event.key === 'Enter' && activeIndex >= 0 && renderedItems[activeIndex]) {
      event.preventDefault();
      applySuggestion(renderedItems[activeIndex]);
    }
  });

  document.addEventListener('click', event => {
    if (!isOpen) return;
    if (!form.contains(event.target)) {
      closeDropdown();
    }
  });

  clearBtn?.addEventListener('click', () => {
    input.value = '';
    syncClearVisibility();
    if (isOpen) renderInto(dropdown, '');
  });

  bindVoiceButton(voiceBtn, input, statusEl, transcript => {
    input.value = transcript;
    syncClearVisibility();
    closeDropdown();
    saveRecentSearch({ query: transcript });
    if (typeof onSelectQuery === 'function') {
      onSelectQuery(transcript);
    } else {
      window.location.href = buildListingUrl({ queryText: transcript });
    }
  });

  syncClearVisibility();

  return {
    refresh() {
      if (isOpen) renderInto(dropdown, input.value);
      if (mobileOverlay && !mobileOverlay.classList.contains('hidden')) {
        renderInto(mobileOverlayList, mobileOverlayInput.value);
      }
    },
    close() {
      closeDropdown();
      closeMobileOverlay();
    },
    openMobileOverlay,
    syncClearVisibility
  };
}
