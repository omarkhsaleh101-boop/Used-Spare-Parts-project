  import { parseImportRows, validateImportRow, createStockMatchIndex, findMatchingStockListing, parseYearField, formatCompactYearField } from '/src/features/seller/csv-import.js';
  import { closeSelectDropdown, escapeHtml, openSelectDropdown, sanitizeImageUrl } from '/src/shared/lib/html-utils.js';
  import { validateSpreadsheetFile } from '/src/shared/lib/limits-and-guards.js';
  import { fetchWithTimeout, DEFAULT_TIMEOUTS } from '/src/shared/lib/network-guards.js';
  import { buildQuickImportPresetParts } from '/src/features/seller/quick-import-presets.js';
  import { buildCsvImportTemplate } from '/src/features/seller/seller-first-steps.js';
  import {
    POSITION_TYPES,
    PRODUCT_CATEGORIES,
    getCategories,
    getCategoryRecord,
    getPartPositionType,
    getPartRecord,
    getPositionLabel,
    getPositionOptions,
    getSubcategories
  } from '/src/shared/lib/product-categories.js';
  import { supabase, auth, onAuthStateChanged, ensureSellerAuth } from '/src/features/auth/auth-api.js';
  import { batchImportListings, uploadListingPhoto, fetchSellerListings } from '/src/features/listings/listings-api.js';
  import { getSellerProfile, fetchSellerWarrantySettings } from '/src/features/seller/seller-api.js';
  import { confirmMissingPrice } from '/src/features/listings/optional-price.js';
  import { openHandwrittenSheetScannerModal } from '/src/features/seller/handwritten-sheet-ui.js';
  import { guardSellerPage } from '/seller-auth-guard.js';
  import { DEFAULT_PAGE_SIZE_OPTIONS, renderPaginationControls, scrollSectionIntoView } from '/src/features/orders/order-pagination.js';
  import { supportsLiveCamera, openCameraCaptureModal } from '/src/shared/ui/camera-capture.js';
  import { getAllMakes, getModelsForMake, getMakeLabel, getModelLabel, getActiveLanguage, resolveCanonicalMake, resolveCanonicalModel, VEHICLE_YEAR_MAX, VEHICLE_YEAR_MIN } from '/src/features/listings/vehicle-catalog.js';
  import { createVehicleComboboxPair } from '/src/features/listings/vehicle-combobox.js';
  import { getPartPlaceholderUrl, resolveProductThumbnail } from '/src/shared/ui/part-placeholders.js';
  import {
    ENGINE_CC_OPTIONS,
    formatEngineCCLabel,
    getEngineCCOptionsForModel,
    normalizeEngineCC
  } from '/src/data/engineDisplacements.js';
  import {
    CONDITION_GRADE_META,
    MANUFACTURER_COUNTRIES,
    PART_TYPES,
    formatPartConditionBadge,
    formatPartConditionForStorage,
    parsePartCondition
  } from '/src/features/listings/part-condition.js';
  import {
    DEFAULT_INSURED_DELIVERY_TERMS,
    formatWarrantyLabel,
    normalizeSellerWarrantyPolicy,
    normalizeWarrantyDays,
    resolveSellerWarrantyDaysForCategory
  } from '/src/features/listings/warranty-policy.js';

  const STAGING_PAGE_SIZE = 25;
  let parsedRows = [];
  let currentFilter = 'all';
  let stagingPage = 1;
  let stagingPageSize = STAGING_PAGE_SIZE;
  let pendingFocus = null;
  let sellerStockListings = [];
  let sellerStockLoaded = false;
  let sellerStockPromise = null;
  let sellerWarrantyPolicy = normalizeSellerWarrantyPolicy({});

  async function loadSellerStock(verifiedSeller = null) {
    if (sellerStockLoaded) return sellerStockListings;
    if (sellerStockPromise) return sellerStockPromise;
    sellerStockPromise = (async () => {
      try {
        const seller = verifiedSeller || await ensureSellerAuth();
        if (seller?.uid) {
          sellerStockListings = await fetchSellerListings(seller.uid, false);
          sellerStockLoaded = true;
        }
      } catch (err) {
        if (err?.isBuyer) {
          window.location.replace('/buyer_account');
          return [];
        }
        if (err?.code === 'auth/seller-required') {
          const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
          window.location.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
          return [];
        }
        console.warn('Could not load seller stock for price matching:', err);
      } finally {
        sellerStockPromise = null;
      }
      return sellerStockListings;
    })();
    return sellerStockPromise;
  }

  // Enforce seller-only access before revealing UI or preloading stock
  guardSellerPage({
    auth,
    onAuthStateChanged,
    buyerRedirect: '/buyer_account',
    guestRedirect: '/login',
    onAuthorized: async (seller) => {
      loadSellerStock(seller);
      try {
        sellerWarrantyPolicy = await fetchSellerWarrantySettings();
      } catch {
        // Optional fallback to default policy
      }
    }
  });

  function modelsForMake(make) {
    return getModelsForMake(make).map(m => m.slug);
  }

  const quickVehiclePair = createVehicleComboboxPair({
    makeEl: document.getElementById('quick-import-make'),
    modelEl: document.getElementById('quick-import-model'),
    allowAll: false,
    required: false,
    variant: 'light',
    autoAdvance: false
  });
  const quickImportMake = quickVehiclePair.make.hiddenInput;
  const quickImportModel = quickVehiclePair.model.hiddenInput;
  const quickImportYear = document.getElementById('quick-import-year');
  const quickImportYearContainer = document.getElementById('quick-import-year-container');
  const quickImportYearMenu = document.getElementById('quick-import-year-menu');
  const quickImportYearOptions = document.getElementById('quick-import-year-options');
  const quickImportYearPlaceholder = document.getElementById('quick-import-year-placeholder');
  const quickImportYearValueEl = document.getElementById('quick-import-year-value');
  const quickImportYearClearBtn = document.getElementById('quick-import-year-clear');
  const quickImportYearDoneBtn = document.getElementById('quick-import-year-done');
  const quickImportType = document.getElementById('quick-import-type');
  const quickImportGenerateBtn = document.getElementById('quick-import-generate-btn');

  // Populate Multi-Select Year Dropdown Options (descending from 2027 down to 1980)
  const selectedQuickYears = new Set();
  let hoveredQuickYear = null;
  let quickYearOpenedAt = 0;
  const maxQuickYear = Math.max(new Date().getFullYear(), VEHICLE_YEAR_MAX);
  for (let yr = maxQuickYear; yr >= VEHICLE_YEAR_MIN; yr--) {
    const yearStr = String(yr);
    const label = document.createElement('label');
    label.className = 'quick-year-option flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-transparent hover:bg-surface-container cursor-pointer select-none transition text-xs font-mono font-bold text-on-surface';
    label.dataset.year = yearStr;
    label.innerHTML = `
      <input type="checkbox" value="${yearStr}" class="quick-year-checkbox w-3.5 h-3.5 rounded text-primary border-outline-variant focus:ring-primary cursor-pointer shrink-0">
      <span>${yearStr}</span>
    `;
    quickImportYearOptions.appendChild(label);
  }

  function getFormattedQuickYears() {
    return formatCompactYearField(Array.from(selectedQuickYears));
  }

  function updateQuickYearHoverPreview() {
    const singleSelected = selectedQuickYears.size === 1 ? Number(Array.from(selectedQuickYears)[0]) : null;
    const hoverNum = Number(hoveredQuickYear);
    const showPreview = singleSelected !== null && Number.isFinite(hoverNum) && hoverNum !== singleSelected;
    const minPreview = showPreview ? Math.min(singleSelected, hoverNum) : null;
    const maxPreview = showPreview ? Math.max(singleSelected, hoverNum) : null;

    quickImportYearOptions.querySelectorAll('.quick-year-option').forEach(label => {
      const yrNum = Number(label.dataset.year);
      const checked = selectedQuickYears.has(label.dataset.year);
      const inPreview = showPreview && !checked && yrNum >= minPreview && yrNum <= maxPreview;
      label.classList.toggle('bg-primary/5', inPreview);
      label.classList.toggle('border-primary/20', inPreview);
    });
  }

  function syncQuickYearUI() {
    const formatted = getFormattedQuickYears();
    const hasSelection = selectedQuickYears.size > 0;
    quickImportYearPlaceholder.classList.toggle('hidden', hasSelection);
    quickImportYearValueEl.classList.toggle('hidden', !hasSelection);
    quickImportYearValueEl.textContent = formatted;
    quickImportYearClearBtn.classList.toggle('hidden', !hasSelection);

    quickImportYearOptions.querySelectorAll('.quick-year-option').forEach(label => {
      const yr = label.dataset.year;
      const checked = selectedQuickYears.has(yr);
      const cb = label.querySelector('.quick-year-checkbox');
      if (cb) cb.checked = checked;
      label.classList.toggle('bg-primary/10', checked);
      label.classList.toggle('border-primary/30', checked);
    });
    updateQuickYearHoverPreview();
  }

  Object.defineProperty(quickImportYear, 'value', {
    get() {
      return getFormattedQuickYears();
    },
    set(val) {
      selectedQuickYears.clear();
      const raw = String(val ?? '').trim();
      if (raw) {
        const parsed = parseYearField(raw);
        if (parsed.isValid) {
          parsed.years.forEach(y => selectedQuickYears.add(String(y)));
        }
      }
      syncQuickYearUI();
    }
  });

  function openQuickYearDropdown() {
    quickYearOpenedAt = Date.now();
    quickImportYearMenu.classList.remove('hidden');
    quickImportYear.setAttribute('aria-expanded', 'true');
  }

  function closeQuickYearDropdown(advanceToNext = false) {
    if (quickImportYearMenu.classList.contains('hidden')) return;
    quickImportYearMenu.classList.add('hidden');
    quickImportYear.setAttribute('aria-expanded', 'false');
    if (advanceToNext && selectedQuickYears.size > 0) {
      quickImportYear.dispatchEvent(new Event('change'));
    }
  }

  quickImportYear.showPicker = openQuickYearDropdown;

  quickImportYear.addEventListener('click', () => {
    if (Date.now() - quickYearOpenedAt < 80) return;
    if (quickImportYearMenu.classList.contains('hidden')) {
      openQuickYearDropdown();
    } else {
      closeQuickYearDropdown(true);
    }
  });

  quickImportYearOptions.addEventListener('change', (e) => {
    const cb = e.target.closest('.quick-year-checkbox');
    if (!cb) return;
    if (cb.checked) {
      if (selectedQuickYears.size > 0) {
        const existingNums = Array.from(selectedQuickYears).map(Number).filter(Number.isFinite);
        const clickedNum = Number(cb.value);
        const startYear = Math.min(...existingNums, clickedNum);
        const endYear = Math.max(...existingNums, clickedNum);
        for (let yr = startYear; yr <= endYear; yr++) {
          selectedQuickYears.add(String(yr));
        }
      } else {
        selectedQuickYears.add(cb.value);
      }
    } else {
      selectedQuickYears.delete(cb.value);
    }
    syncQuickYearUI();
  });

  quickImportYearOptions.addEventListener('mouseover', (e) => {
    const option = e.target.closest('.quick-year-option');
    const yr = option ? option.dataset.year : null;
    if (hoveredQuickYear !== yr) {
      hoveredQuickYear = yr;
      updateQuickYearHoverPreview();
    }
  });

  quickImportYearOptions.addEventListener('mouseleave', () => {
    if (hoveredQuickYear !== null) {
      hoveredQuickYear = null;
      updateQuickYearHoverPreview();
    }
  });

  quickImportYearClearBtn.addEventListener('click', () => {
    selectedQuickYears.clear();
    syncQuickYearUI();
  });

  quickImportYearDoneBtn.addEventListener('click', () => {
    closeQuickYearDropdown(true);
  });

  quickImportYearContainer.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !quickImportYearMenu.classList.contains('hidden')) {
      e.stopPropagation();
      closeQuickYearDropdown(false);
    } else if (e.key === 'Enter' && !quickImportYearMenu.classList.contains('hidden')) {
      e.preventDefault();
      closeQuickYearDropdown(true);
    }
  });

  document.addEventListener('click', (e) => {
    if (quickImportYearMenu.classList.contains('hidden')) return;
    if (Date.now() - quickYearOpenedAt < 80) return;
    if (quickImportYearContainer.contains(e.target)) return;
    const clickedOtherField = quickVehiclePair.make.root.contains(e.target) || quickVehiclePair.model.root.contains(e.target) || quickImportType.contains(e.target);
    closeQuickYearDropdown(!clickedOtherField);
  });

  quickImportMake.addEventListener('change', () => {
    closeQuickYearDropdown(false);
    if (quickImportMake.value && !quickImportModel.value) {
      openSelectDropdown(quickImportModel);
    }
  });

  quickImportModel.addEventListener('change', () => {
    if (quickImportModel.value) {
      openSelectDropdown(quickImportYear);
    }
  });

  quickImportYear.addEventListener('change', () => {
    if (quickImportYear.value.trim()) {
      openSelectDropdown(quickImportType);
    }
  });

  let pendingQuickImportParams = null;

  const quickImportModalEl = document.getElementById('quick-import-modal');
  const quickImportModalContent = document.getElementById('quick-import-modal-content');
  const quickImportSelectionSummary = document.getElementById('quick-import-selection-summary');
  const quickImportToggleAllBtn = document.getElementById('quick-import-toggle-all-btn');
  const quickImportExpandAllBtn = document.getElementById('quick-import-expand-all-btn');
  const quickImportModalConfirmBtn = document.getElementById('quick-import-modal-confirm');

  function syncQuickImportModalState() {
    if (!pendingQuickImportParams || !quickImportModalContent) return;
    const isEn = getActiveLanguage() === 'en';
    const categoryGroups = quickImportModalContent.querySelectorAll('[data-category-group]');
    let totalCount = 0;
    let totalSelected = 0;
    let expandedCount = 0;

    categoryGroups.forEach((groupEl) => {
      const partCheckboxes = Array.from(groupEl.querySelectorAll('.part-checkbox'));
      const catTotal = partCheckboxes.length;
      const catSelected = partCheckboxes.filter(cb => cb.checked).length;
      totalCount += catTotal;
      totalSelected += catSelected;

      const masterCb = groupEl.querySelector('.category-master-checkbox');
      if (masterCb) {
        masterCb.checked = catSelected === catTotal && catTotal > 0;
        masterCb.indeterminate = catSelected > 0 && catSelected < catTotal;
      }

      const countBadge = groupEl.querySelector('.category-selection-count');
      if (countBadge) {
        countBadge.textContent = `${catSelected} / ${catTotal}`;
        countBadge.className = `category-selection-count px-2 py-0.5 rounded-md text-[11px] font-bold tabular-nums shrink-0 ${
          catSelected === 0
            ? 'bg-surface-container text-on-surface-variant'
            : 'bg-primary/10 text-primary'
        }`;
      }

      const panel = groupEl.querySelector('.category-accordion-panel');
      if (panel && !panel.classList.contains('hidden')) {
        expandedCount += 1;
      }
    });

    if (quickImportSelectionSummary) {
      quickImportSelectionSummary.textContent = isEn
        ? `Selected ${totalSelected} of ${totalCount} parts`
        : `تم تحديد ${totalSelected} من ${totalCount} قطعة`;
    }

    if (quickImportToggleAllBtn) {
      const allSelected = totalCount > 0 && totalSelected === totalCount;
      quickImportToggleAllBtn.textContent = allSelected
        ? (isEn ? 'Deselect All' : 'إلغاء الكل')
        : (isEn ? 'Select All' : 'تحديد الكل');
      quickImportToggleAllBtn.dataset.mode = allSelected ? 'deselect' : 'select';
    }

    if (quickImportExpandAllBtn) {
      const allExpanded = categoryGroups.length > 0 && expandedCount === categoryGroups.length;
      quickImportExpandAllBtn.textContent = allExpanded
        ? (isEn ? 'Collapse All' : 'طي الكل')
        : (isEn ? 'Expand All' : 'فتح الكل');
      quickImportExpandAllBtn.dataset.mode = allExpanded ? 'collapse' : 'expand';
    }

    if (quickImportModalConfirmBtn) {
      quickImportModalConfirmBtn.disabled = totalSelected === 0;
      quickImportModalConfirmBtn.textContent = isEn
        ? `Confirm & Add (${totalSelected})`
        : `تأكيد وإضافة (${totalSelected})`;
    }
  }

  function setCategoryExpanded(groupEl, expanded) {
    if (!groupEl) return;
    const panel = groupEl.querySelector('.category-accordion-panel');
    const toggleBtn = groupEl.querySelector('.category-accordion-toggle');
    const chevron = groupEl.querySelector('.category-chevron');
    if (panel) panel.classList.toggle('hidden', !expanded);
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if (chevron) chevron.style.transform = expanded ? 'rotate(180deg)' : '';
  }

  quickImportModalContent.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('.category-accordion-toggle');
    if (!toggleBtn) return;
    const groupEl = toggleBtn.closest('[data-category-group]');
    const panel = groupEl?.querySelector('.category-accordion-panel');
    if (!groupEl || !panel) return;
    setCategoryExpanded(groupEl, panel.classList.contains('hidden'));
    syncQuickImportModalState();
  });

  quickImportModalContent.addEventListener('change', (e) => {
    const masterCb = e.target.closest('.category-master-checkbox');
    if (masterCb) {
      const groupEl = masterCb.closest('[data-category-group]');
      const checked = masterCb.checked;
      groupEl?.querySelectorAll('.part-checkbox').forEach((cb) => {
        cb.checked = checked;
      });
      syncQuickImportModalState();
      return;
    }

    if (e.target.closest('.part-checkbox')) {
      syncQuickImportModalState();
    }
  });

  quickImportToggleAllBtn?.addEventListener('click', () => {
    const shouldSelect = quickImportToggleAllBtn.dataset.mode !== 'deselect';
    quickImportModalContent.querySelectorAll('.part-checkbox').forEach((cb) => {
      cb.checked = shouldSelect;
    });
    syncQuickImportModalState();
  });

  quickImportExpandAllBtn?.addEventListener('click', () => {
    const shouldExpand = quickImportExpandAllBtn.dataset.mode !== 'collapse';
    quickImportModalContent.querySelectorAll('[data-category-group]').forEach((groupEl) => {
      setCategoryExpanded(groupEl, shouldExpand);
    });
    syncQuickImportModalState();
  });

  quickImportGenerateBtn.addEventListener('click', async () => {
    closeQuickYearDropdown(false);
    closeSelectDropdown();

    const make = quickImportMake.value;
    const model = quickImportModel.value;
    const year = quickImportYear.value.trim();
    const type = quickImportType.value;

    if (!make || !model || !year || !type) {
      showToast('يرجى تعبئة الماركة، الموديل، سنة الصنع، ونوع الإضافة لتوليد القطع', true);
      return;
    }

    quickImportGenerateBtn.disabled = true;
    try {
      if (!sellerStockLoaded) {
        await loadSellerStock();
      }

      const rawParts = buildQuickImportPresetParts(type);

      // Combine existing Supabase stock and any rows already staged in the table
      const stockPool = [...sellerStockListings, ...parsedRows.map(r => r.data)];
      const stockIndex = createStockMatchIndex(stockPool);

      const partsToGenerate = rawParts.map((part, i) => {
        const matched = findMatchingStockListing(stockIndex, {
          partName: part.partName,
          category: part.category,
          subcategory: part.subcategory,
          make,
          model,
          year
        });
        const numPrice = Number(matched?.price);
        const matchedPrice = Number.isFinite(numPrice) && numPrice > 0 ? numPrice : null;
        return {
          ...part,
          _index: i,
          matchedPrice,
          hasStockMatch: matchedPrice !== null
        };
      });

      pendingQuickImportParams = { make, model, year, parts: partsToGenerate };

      // Preserve canonical category order while grouping parts
      const groupedCategories = [];
      const groupMap = new Map();
      partsToGenerate.forEach((part) => {
        if (!groupMap.has(part.category)) {
          const entry = {
            category: part.category,
            categoryEn: part.categoryEn || part.category,
            parts: []
          };
          groupMap.set(part.category, entry);
          groupedCategories.push(entry);
        }
        groupMap.get(part.category).parts.push(part);
      });

      const isEn = getActiveLanguage() === 'en';
      const priceLabel = isEn ? 'Price (EGP)' : 'السعر (ج.م)';
      const pricePlaceholder = isEn ? 'Price (optional)' : 'السعر (اختياري)';
      const currencyUnit = isEn ? 'EGP' : 'ج.م';
      const matchedBadgeText = isEn ? 'In Stock' : 'مطابق بالمخزن';
      const matchedTitle = isEn
        ? 'Prefilled from a matching item in your inventory; you can edit it'
        : 'تم ملء البيانات تلقائياً من منتج مطابق في مخزونك ويمكنك تعديلها';

      quickImportModalContent.dir = isEn ? 'ltr' : 'rtl';
      quickImportModalContent.innerHTML = groupedCategories.map((group, catIdx) => {
        const displayCat = isEn ? group.categoryEn : group.category;
        const matchedInCat = group.parts.filter(p => p.hasStockMatch).length;
        const catPanelId = `quick-cat-panel-${catIdx}`;
        const catCheckboxId = `quick-cat-checkbox-${catIdx}`;
        return `
          <div data-category-group="${catIdx}" class="rounded-xl border border-outline-variant bg-surface-container-lowest overflow-hidden">
            <div class="flex items-center gap-2.5 px-3.5 py-2.5 bg-surface-container-low/80 hover:bg-surface-container/80 transition">
              <input
                type="checkbox"
                id="${catCheckboxId}"
                data-category-index="${catIdx}"
                aria-label="${escapeHtml(displayCat)}"
                class="category-master-checkbox w-4 h-4 text-primary rounded border-outline-variant focus:ring-primary cursor-pointer shrink-0"
                checked
              >
              <button
                type="button"
                class="category-accordion-toggle flex-1 min-w-0 flex items-center justify-between gap-2 py-1 text-start cursor-pointer"
                aria-expanded="false"
                aria-controls="${catPanelId}"
              >
                <div class="flex items-center flex-wrap gap-2 min-w-0">
                  <span class="font-bold text-sm text-on-surface font-cairo truncate">${escapeHtml(displayCat)}</span>
                  ${matchedInCat > 0 ? `
                    <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-bold shrink-0">
                      <span class="material-symbols-outlined text-[12px]">inventory_2</span>
                      <span>${matchedInCat}</span>
                    </span>
                  ` : ''}
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <span class="category-selection-count px-2 py-0.5 rounded-md text-[11px] font-bold tabular-nums bg-primary/10 text-primary">${group.parts.length} / ${group.parts.length}</span>
                  <span class="material-symbols-outlined category-chevron text-[20px] text-on-surface-variant transition-transform duration-200">expand_more</span>
                </div>
              </button>
            </div>
            <div id="${catPanelId}" class="category-accordion-panel hidden border-t border-outline-variant p-3 space-y-2 bg-surface-container-lowest">
              ${group.parts.map((p) => {
                const displayPartName = isEn ? (p.partNameEn || p.partName) : p.partName;
                return `
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl border ${p.hasStockMatch ? 'border-emerald-300 bg-emerald-50/20' : 'border-outline-variant bg-surface-container-lowest'} hover:border-primary/40 transition">
                    <div class="flex items-center gap-2.5 min-w-0">
                      <input type="checkbox" id="part-checkbox-${p._index}" data-category-index="${catIdx}" class="part-checkbox w-4 h-4 text-primary rounded border-outline-variant focus:ring-primary cursor-pointer shrink-0" value="${p._index}" checked>
                      <label for="part-checkbox-${p._index}" class="text-sm font-bold text-on-surface cursor-pointer select-none leading-snug">${escapeHtml(displayPartName)}</label>
                      ${p.hasStockMatch ? `
                        <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-bold shrink-0" title="${escapeHtml(matchedTitle)}">
                          <span class="material-symbols-outlined text-[12px]">inventory_2</span>
                          <span>${escapeHtml(matchedBadgeText)}</span>
                        </span>
                      ` : ''}
                    </div>
                    <div class="grid grid-cols-1 sm:flex sm:items-center gap-2 sm:gap-2.5 shrink-0">
                      <div class="sm:w-36">
                        <label class="block text-[10px] font-bold text-on-surface-variant mb-0.5">${escapeHtml(priceLabel)}</label>
                        <div class="relative">
                          <input
                            type="number"
                            min="1"
                            step="any"
                            inputmode="decimal"
                            dir="ltr"
                            data-part-index="${p._index}"
                            value="${p.matchedPrice !== null ? escapeHtml(String(p.matchedPrice)) : ''}"
                            placeholder="${escapeHtml(pricePlaceholder)}"
                            aria-label="${escapeHtml(priceLabel)} - ${escapeHtml(displayPartName)}"
                            class="part-price-input w-full min-h-[40px] rounded-lg border ${p.matchedPrice !== null ? 'border-emerald-500 bg-emerald-50/40' : 'border-outline-variant bg-surface-container-lowest'} py-1.5 pl-9 pr-2.5 text-xs font-bold tabular-nums text-on-surface focus:border-primary focus:ring-1 focus:ring-primary/30"
                          >
                          <span class="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-on-surface-variant pointer-events-none">${escapeHtml(currencyUnit)}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }).join('');

      syncQuickImportModalState();
      quickImportModalEl.classList.remove('hidden');
      quickImportModalContent.scrollTop = 0;
    } catch (err) {
      console.error('Could not generate quick import parts:', err);
      showToast('تعذر توليد قائمة قطع الغيار. يرجى المحاولة مرة أخرى.', true);
    } finally {
      quickImportGenerateBtn.disabled = false;
    }
  });

  document.getElementById('quick-import-modal-close').addEventListener('click', () => {
    quickImportModalEl.classList.add('hidden');
  });

  document.getElementById('quick-import-modal-cancel').addEventListener('click', () => {
    quickImportModalEl.classList.add('hidden');
  });

  quickImportModalConfirmBtn.addEventListener('click', () => {
    if (!pendingQuickImportParams) return;
    try {
      const checkboxes = quickImportModalContent.querySelectorAll('.part-checkbox:checked');
      const selectedIndexes = new Set(Array.from(checkboxes).map(cb => parseInt(cb.value, 10)));

      const { make, model, year, parts } = pendingQuickImportParams;
      const selectedParts = parts.filter(p => selectedIndexes.has(p._index));

      if (selectedParts.length === 0) {
        showToast('يرجى اختيار قطعة واحدة على الأقل', true);
        return;
      }

      for (const part of selectedParts) {
        const priceInput = quickImportModalContent.querySelector(`.part-price-input[data-part-index="${part._index}"]`);
        const rawPrice = priceInput ? priceInput.value.trim() : '';
        if (rawPrice !== '') {
          const numPrice = Number(rawPrice);
          if (!Number.isFinite(numPrice) || numPrice <= 0) {
            const parentGroup = priceInput?.closest('[data-category-group]');
            if (parentGroup) {
              setCategoryExpanded(parentGroup, true);
              syncQuickImportModalState();
            }
            showToast(`السعر لازم يكون أكبر من صفر أو سيبه فاضي للقطعة: ${part.partName}`, true);
            priceInput?.focus();
            return;
          }
        }
      }

      const firstAddedRowNumber = parsedRows.length + 1;
      selectedParts.forEach((part) => {
        const priceInput = quickImportModalContent.querySelector(`.part-price-input[data-part-index="${part._index}"]`);
        const rawPrice = priceInput ? priceInput.value.trim() : '';

        const index = parsedRows.length + 1;
        const rowData = {
          partName: part.partName,
          make: make,
          model: model,
          year: year,
          engineCC: '',
          category: part.category,
          subcategory: part.subcategory,
          position: part.position || '',
          partType: PART_TYPES.USED,
          conditionGrade: 'good',
          manufacturerCountry: '',
          price: rawPrice,
          warrantyDays: '',
          quantity: '1',
          source: '',
          photoUrl: ''
        };

        const newRow = {
          id: 'row_' + Date.now() + '_' + index,
          index: index,
          data: rowData,
          editing: new Set(),
          validation: validateImportRow(rowData)
        };

        parsedRows.push(newRow);
      });

      currentFilter = 'all';
      setActiveFilterBtn(filterAllBtn);
      stagingPage = Math.max(1, Math.ceil(firstAddedRowNumber / stagingPageSize));
      renderTable();
      showToast('تم توليد قطع الغيار بنجاح وإضافتها لجدول المعاينة');

      quickImportType.value = '';
      quickImportYear.value = '';
      quickImportModalEl.classList.add('hidden');
      focusStagingPreviewSection();
    } catch (err) {
      console.error('Could not confirm quick import parts:', err);
      showToast('حدث خطأ أثناء إضافة القطع لجدول المعاينة. يرجى المحاولة مرة أخرى.', true);
    }
  });

  const dropZone = document.getElementById('drop-zone');
  const fileInput = document.getElementById('csv-file-input');
  const rowPhotoInput = document.getElementById('row-photo-input');
  let photoTargetRowId = null;
  const fileNameBadge = document.getElementById('file-name-badge');
  const uploadLoadingIndicator = document.getElementById('upload-loading-indicator');
  const tableBody = document.getElementById('staging-table-body');
  const kpiTotal = document.getElementById('kpi-total');
  const kpiValid = document.getElementById('kpi-valid');
  const kpiInvalid = document.getElementById('kpi-invalid');
  const btnCountAll = document.getElementById('btn-count-all');
  const btnCountValid = document.getElementById('btn-count-valid');
  const btnCountInvalid = document.getElementById('btn-count-invalid');
  const bottomStatusText = document.getElementById('bottom-status-text');
  const confirmBtn = document.getElementById('confirm-import-btn');
  const loadSampleBtn = document.getElementById('load-sample-btn');
  document.getElementById('download-csv-template-btn')?.addEventListener('click', () => {
    const blob = new Blob([buildCsvImportTemplate()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'souq-al-asli-parts-template.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  });
  const addManualRowBtn = document.getElementById('add-manual-row-btn');
  const clearStagingBtn = document.getElementById('clear-staging-btn');
  const filterAllBtn = document.getElementById('filter-all-btn');
  const filterValidBtn = document.getElementById('filter-valid-btn');
  const filterInvalidBtn = document.getElementById('filter-invalid-btn');
  let fileLoadSequence = 0;
  let toastTimer = null;
  let previewHighlightTimer = null;

  function focusStagingPreviewSection() {
    const previewSection = document.getElementById('staging-preview-section') || tableBody?.closest('section');
    const scrollTarget = document.getElementById('staging-summary-cards') || previewSection;
    if (!previewSection) return;
    requestAnimationFrame(() => {
      scrollSectionIntoView(scrollTarget, 84);
      previewSection.classList.add('ring-2', 'ring-primary/40', 'border-primary');
      clearTimeout(previewHighlightTimer);
      previewHighlightTimer = setTimeout(() => {
        previewSection.classList.remove('ring-2', 'ring-primary/40', 'border-primary');
      }, 1600);
    });
  }

  function resetRows() {
    parsedRows = [];
    stagingPage = 1;
  }

  function setUploadLoading(isLoading) {
    uploadLoadingIndicator?.classList.toggle('hidden', !isLoading);
    dropZone.classList.toggle('opacity-70', isLoading);
    dropZone.classList.toggle('pointer-events-none', isLoading);
  }

  function setActiveFilterBtn(targetBtn) {
    [filterAllBtn, filterValidBtn, filterInvalidBtn].forEach(b => {
      if (!b) return;
      const isInvalidBtn = b.id === 'filter-invalid-btn';
      b.className = `min-h-[36px] px-3 py-1.5 rounded-md font-bold transition whitespace-nowrap ${
        isInvalidBtn
          ? 'text-red-700 hover:bg-red-50'
          : 'text-on-surface hover:bg-surface-container-lowest'
      }`;
    });
    if (targetBtn) {
      const isInvalidActive = targetBtn.id === 'filter-invalid-btn';
      targetBtn.className = `min-h-[36px] px-3 py-1.5 rounded-md font-bold transition whitespace-nowrap shadow-sm ${
        isInvalidActive
          ? 'bg-red-700 text-white'
          : 'bg-primary text-white'
      }`;
    }
  }

  function loadNormalizedRows(rows, sourceLabel) {
    parsedRows = rows.map((row, index) => {
      const parsedCond = parsePartCondition(row);
      const normalizedData = {
        quantity: row.quantity || '1',
        ...row,
        partType: parsedCond.partType,
        conditionGrade: parsedCond.partType === PART_TYPES.NEW ? '' : (parsedCond.conditionGrade || 'good'),
        manufacturerCountry: parsedCond.partType === PART_TYPES.NEW ? (parsedCond.manufacturerCountry || '') : ''
      };
      return {
        id: 'row_' + Date.now() + '_' + (index + 1),
        index: index + 1,
        data: normalizedData,
        editing: new Set(),
        validation: validateImportRow(normalizedData)
      };
    });
    currentFilter = 'all';
    stagingPage = 1;
    setActiveFilterBtn(filterAllBtn);
    if (sourceLabel) {
      fileNameBadge.textContent = sourceLabel;
      fileNameBadge.classList.remove('hidden');
    }
    renderTable();
  }

  // Trigger file select
  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  // Drag & drop handlers
  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('border-primary', 'bg-surface-container');
  });
  dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('border-primary', 'bg-surface-container');
  });
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('border-primary', 'bg-surface-container');
    if (e.dataTransfer.files.length > 0) {
      handleFile(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) {
      handleFile(e.target.files[0]);
      e.target.value = '';
    }
  });

  // Sample data loader
  loadSampleBtn.addEventListener('click', async () => {
    const sequence = ++fileLoadSequence;
    resetRows();
    renderTable();
    fileNameBadge.classList.add('hidden');
    setUploadLoading(true);
    try {
      const res = await fetchWithTimeout('/sample_spare_parts_import.csv', { timeoutMs: DEFAULT_TIMEOUTS.fetchMs });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (sequence !== fileLoadSequence) return;
      processCSVContent(text, 'sample_spare_parts_import.csv (بيانات تجريبية)');
      showToast('تم تحميل العينة التجريبية بنجاح. يمكنك تعديل أي صف أو حذف الصف الناقص.');
      focusStagingPreviewSection();
    } catch (err) {
      if (sequence === fileLoadSequence) showToast('تعذر تحميل ملف العينة: ' + err.message, true);
    } finally {
      if (sequence === fileLoadSequence) setUploadLoading(false);
    }
  });

  const PENDING_HANDWRITTEN_INVENTORY_KEY = 'souq_pending_handwritten_inventory_v1';

  function applyHandwrittenInventoryRows({ items = [], sheet_meta = {} } = {}) {
    if (!Array.isArray(items) || items.length === 0) return;
    const startIdx = parsedRows.length;
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      const catRec = it.category_id ? getCategoryRecord(it.category_id) : null;
      const partRec = it.part_id ? getPartRecord(it.part_id) : null;
      const rowData = {
        partName: it.part_name_ar || partRec?.name_ar || it.raw_text || '',
        make: '',
        model: '',
        year: '',
        engineCC: normalizeEngineCC(it.engine_cc || sheet_meta?.engine_cc) || '',
        category: catRec?.name_ar || '',
        subcategory: partRec?.name_ar || '',
        position: it.position || '',
        partType: PART_TYPES.USED,
        conditionGrade: 'good',
        manufacturerCountry: '',
        price: it.unit_price != null ? String(it.unit_price) : '',
        warrantyDays: '',
        quantity: String(Math.max(1, Number(it.quantity) || 1)),
        source: it.notes || sheet_meta?.vehicle_info || '',
        photoUrl: ''
      };
      const rowNum = startIdx + i + 1;
      parsedRows.push({
        id: 'scan_' + Date.now() + '_' + rowNum,
        index: rowNum,
        data: rowData,
        editing: new Set(['make', 'model', 'year']),
        validation: validateImportRow(rowData)
      });
    }
    currentFilter = 'all';
    setActiveFilterBtn(filterAllBtn);
    stagingPage = Math.max(1, Math.ceil(parsedRows.length / stagingPageSize));
    renderTable();
    scrollSectionIntoView(tableBody.closest('section'));
    showToast(`تم نقل ${items.length} قطعة من الورقة إلى جدول المراجعة.`);
  }

  function openInventoryScanner() {
    document.getElementById('add-part-dropdown-menu')?.classList.add('hidden');
    openHandwrittenSheetScannerModal({
      defaultMode: 'inventory',
      lockedMode: true,
      getAccessToken: async () => {
        const sessionRes = await supabase?.auth?.getSession?.();
        return sessionRes?.data?.session?.access_token || null;
      },
      onApplyInventoryRows: applyHandwrittenInventoryRows,
      onToast: (msg, isError) => showToast(msg, Boolean(isError))
    });
  }

  // Dedicated handwritten inventory scanner triggers (hero button + Add Part menu)
  document.getElementById('scan-handwritten-sheet-btn')?.addEventListener('click', openInventoryScanner);
  document.querySelectorAll('[data-open-inventory-scanner]').forEach((btn) => {
    btn.addEventListener('click', openInventoryScanner);
  });

  // Load any scanned inventory rows handed off from the seller dashboard menu
  try {
    const rawPending = sessionStorage.getItem(PENDING_HANDWRITTEN_INVENTORY_KEY);
    if (rawPending) {
      sessionStorage.removeItem(PENDING_HANDWRITTEN_INVENTORY_KEY);
      const parsedPending = JSON.parse(rawPending);
      if (parsedPending && Array.isArray(parsedPending.items) && parsedPending.items.length > 0) {
        applyHandwrittenInventoryRows(parsedPending);
      }
    }
  } catch {}

  if (new URLSearchParams(window.location.search).get('scan') === 'inventory') {
    setTimeout(openInventoryScanner, 250);
  }

  // Add manual blank row
  addManualRowBtn?.addEventListener('click', () => {
    const nextIndex = parsedRows.length + 1;
    const rowData = {
      partName: '',
      make: '',
      model: '',
      year: '',
      engineCC: '',
      category: '',
      subcategory: '',
      position: '',
      partType: PART_TYPES.USED,
      conditionGrade: 'good',
      manufacturerCountry: '',
      price: '',
      warrantyDays: '',
      quantity: '1',
      source: '',
      photoUrl: ''
    };
    parsedRows.push({
      id: 'row_' + Date.now() + '_' + nextIndex,
      index: nextIndex,
      data: rowData,
      editing: new Set(['partName', 'make', 'model', 'year']),
      validation: validateImportRow(rowData)
    });
    currentFilter = 'all';
    setActiveFilterBtn(filterAllBtn);
    stagingPage = Math.max(1, Math.ceil(parsedRows.length / stagingPageSize));
    renderTable();
    scrollSectionIntoView(tableBody.closest('section'));
  });

  // Clear all rows
  clearStagingBtn?.addEventListener('click', () => {
    resetRows();
    fileNameBadge.classList.add('hidden');
    renderTable();
  });

  async function handleFile(file) {
    const sequence = ++fileLoadSequence;
    resetRows();
    renderTable();
    fileNameBadge.classList.add('hidden');

    let validated;
    try {
      validated = validateSpreadsheetFile(file);
    } catch (validationErr) {
      showToast(window.sellerTranslate?.(validationErr.message) || validationErr.message, true);
      return;
    }

    if (validated.format === 'xlsx') {
      setUploadLoading(true);
      try {
        const sessionRes = await supabase?.auth?.getSession?.();
        const accessToken = sessionRes?.data?.session?.access_token || null;
        if (!accessToken) throw new Error('يرجى تسجيل الدخول بحساب التاجر أولاً ثم إعادة المحاولة.');
        const res = await fetchWithTimeout('/api/import/parse-xlsx', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            Authorization: `Bearer ${accessToken}`
          },
          body: file,
          timeoutMs: DEFAULT_TIMEOUTS.fetchMs
        });
        const payload = await res.json().catch(() => ({}));
        if (sequence !== fileLoadSequence) return;
        if (!res.ok) {
          throw new Error(payload?.error || 'تعذر قراءة ملف Excel (.xlsx).');
        }
        const rows = Array.isArray(payload?.rows) ? payload.rows : [];
        loadNormalizedRows(rows, `${file.name} (Excel)`);
        showToast(`تمت قراءة ${rows.length} صف من ملف Excel بنجاح.`);
      } catch (err) {
        if (sequence === fileLoadSequence) {
          showToast(err?.message || 'تعذر قراءة ملف Excel (.xlsx).', true);
          renderTable();
        }
      } finally {
        if (sequence === fileLoadSequence) setUploadLoading(false);
      }
      return;
    }

    setUploadLoading(true);
    const reader = new FileReader();
    reader.onload = (e) => {
      if (sequence !== fileLoadSequence) return;
      setUploadLoading(false);
      processCSVContent(e.target.result, `${file.name} (CSV)`);
    };
    reader.onerror = () => {
      if (sequence !== fileLoadSequence) return;
      setUploadLoading(false);
      showToast('تعذر قراءة ملف CSV.', true);
    };
    reader.readAsText(file, 'utf-8');
  }

  // Parse CSV text into array of objects
  function processCSVContent(csvText, sourceLabel = '') {
    parsedRows = [];
    stagingPage = 1;
    try {
      const rows = parseImportRows(csvText);
      loadNormalizedRows(rows, sourceLabel);
    } catch (error) {
      console.error('Could not parse CSV:', error);
      showToast(error.message, true);
      renderTable();
    }
  }

  function applyControlCommit(control, { rerender = true } = {}) {
    if (!control) return;
    const row = parsedRows.find(r => r.id === control.getAttribute('data-id'));
    if (!row) return;
    const field = control.getAttribute('data-field');
    if (!field) return;

    row.data[field] = String(control.value ?? '').trim();
    let nextFieldToOpen = null;

    if (field === 'make') {
      const models = modelsForMake(row.data.make);
      if (row.data.model && !models.includes(String(row.data.model).toLowerCase())) {
        row.data.model = '';
      }
      row.editing.add('model');
      if (row.data.make) nextFieldToOpen = 'model';
    } else if (field === 'category') {
      const subs = getSubcategories(row.data.category);
      if (row.data.subcategory && !subs.includes(row.data.subcategory)) {
        row.data.subcategory = '';
      }
      row.data.position = '';
      row.editing.add('subcategory');
      if (row.data.category) nextFieldToOpen = 'subcategory';
    } else if (field === 'subcategory') {
      const posType = getPartPositionType(row.data.subcategory, row.data.category);
      row.data.position = '';
      if (posType !== POSITION_TYPES.NONE) {
        row.editing.add('position');
        nextFieldToOpen = 'position';
      } else {
        row.editing.delete('position');
      }
    } else if (field === 'engineCC') {
      const rawCC = String(control.value ?? '').trim();
      row.data.engineCC = rawCC ? (normalizeEngineCC(rawCC) || rawCC) : '';
    } else if (field === 'partType') {
      if (row.data.partType === PART_TYPES.NEW) {
        row.data.conditionGrade = '';
        row.editing.add('manufacturerCountry');
        nextFieldToOpen = 'manufacturerCountry';
      } else {
        row.data.manufacturerCountry = '';
        if (!row.data.conditionGrade) row.data.conditionGrade = 'good';
        row.editing.add('conditionGrade');
        nextFieldToOpen = 'conditionGrade';
      }
    }

    row.editing.delete(field);
    row.validation = validateImportRow(row.data);

    if (rerender) {
      renderTable();
      if (nextFieldToOpen) {
        const nextSelect = tableBody.querySelector(`.row-edit-control[data-id="${row.id}"][data-field="${nextFieldToOpen}"]`);
        if (nextSelect) openSelectDropdown(nextSelect);
      }
    }
  }

  function flushActiveEditControl() {
    const active = document.activeElement;
    if (active && active.classList?.contains('row-edit-control')) {
      applyControlCommit(active, { rerender: false });
    }
  }

  // Render Table
  function renderTable() {
    tableBody.innerHTML = '';

    const validRows = parsedRows.filter(r => r.validation.isValid);
    const invalidRows = parsedRows.filter(r => !r.validation.isValid);

    kpiTotal.textContent = parsedRows.length;
    kpiValid.textContent = validRows.length;
    kpiInvalid.textContent = invalidRows.length;

    btnCountAll.textContent = parsedRows.length;
    btnCountValid.textContent = validRows.length;
    btnCountInvalid.textContent = invalidRows.length;

    clearStagingBtn?.classList.toggle('hidden', parsedRows.length === 0);

    bottomStatusText.textContent = `جاهز للإضافة: ${validRows.length} قطعة صالحة (${invalidRows.length} غير صالحة)`;
    confirmBtn.disabled = validRows.length === 0;

    let filtered = parsedRows;
    if (currentFilter === 'valid') filtered = validRows;
    if (currentFilter === 'invalid') filtered = invalidRows;

    const stagingPaginationEl = document.getElementById('staging-pagination');
    if (filtered.length === 0) {
      if (stagingPaginationEl) {
        stagingPaginationEl.classList.add('hidden');
        stagingPaginationEl.innerHTML = '';
      }
      const emptyMsg = parsedRows.length === 0
        ? 'لم يتم رفع أي ملف Excel أو CSV بعد'
        : 'لا توجد صفوف تطابق هذا التصنيف';
      const emptySub = parsedRows.length === 0
        ? 'حمّل قالب إكسل المزوّد بالقوائم المنسدلة بالأعلى، أو اضغط "تجربة تحميل عينة فوري" لمعاينة الجدول فوراً.'
        : 'اختر "الكل" لعرض جميع الصفوف.';
      tableBody.innerHTML = `
        <tr>
          <td colspan="16" class="p-10 text-center text-on-surface-variant">
            <span class="material-symbols-outlined text-4xl text-outline mb-2">table_view</span>
            <p class="font-bold text-sm text-on-surface">${emptyMsg}</p>
            <p class="text-xs text-on-surface-variant mt-1">${emptySub}</p>
          </td>
        </tr>`;
      return;
    }

    const pageInfo = renderPaginationControls(stagingPaginationEl, {
      total: filtered.length,
      page: stagingPage,
      pageSize: stagingPageSize,
      pageSizeOptions: DEFAULT_PAGE_SIZE_OPTIONS,
      pageSizeSelectId: 'staging-page-size',
      lang: document.documentElement.lang || 'ar',
      itemLabelAr: 'صف',
      itemLabelEn: 'rows',
      summaryId: 'staging-page-summary',
      prevId: 'staging-previous',
      nextId: 'staging-next',
      onPageChange: nextPage => {
        stagingPage = nextPage;
        renderTable();
        scrollSectionIntoView(tableBody.closest('section'));
      },
      onPageSizeChange: nextSize => {
        stagingPageSize = nextSize;
        stagingPage = 1;
        renderTable();
        scrollSectionIntoView(tableBody.closest('section'));
      }
    });
    stagingPage = pageInfo.page;
    const visibleRows = filtered.slice(pageInfo.start, pageInfo.end);

    const inputClass = (invalid) => `row-edit-control w-full min-h-[36px] rounded-lg border px-2.5 py-1.5 text-xs focus:border-primary focus:ring-1 focus:ring-primary/30 ${invalid ? 'border-red-400 ring-1 ring-red-300 bg-red-50' : 'border-outline-variant bg-surface-container-lowest'}`;

    const editIcon = (item, field) => `
      <button type="button" data-id="${escapeHtml(item.id)}" data-field="${escapeHtml(field)}" class="edit-field-btn p-1 rounded text-outline hover:text-primary hover:bg-surface-container transition shrink-0" title="تعديل">
        <span class="material-symbols-outlined text-[15px]">edit</span>
      </button>`;

    const mandatoryFields = ['partName', 'make', 'model', 'year'];
    const cell = (item, field, control, viewHtml) => {
      const hasValue = String(item.data[field] || '').trim() !== '';
      const fieldInvalid = item.validation.errors.some(err => err.includes(`(${field})`));
      if (fieldInvalid || item.editing.has(field) || (!hasValue && mandatoryFields.includes(field))) return control;
      return `<div class="flex items-center justify-between gap-1.5">${viewHtml}${editIcon(item, field)}</div>`;
    };

    const textControl = (item, field, placeholder, extra = '') => {
      const value = item.data[field] || '';
      const invalid = (mandatoryFields.includes(field) && !String(value).trim()) || item.validation.errors.some(err => err.includes(`(${field})`));
      return `<input data-id="${escapeHtml(item.id)}" data-field="${escapeHtml(field)}" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}" ${extra} class="${inputClass(invalid)}">`;
    };

    const activeLang = getActiveLanguage();
    const allMakeSlugs = getAllMakes().map(m => m.slug);

    const selectControl = (item, field, options, placeholder) => {
      const rawValue = String(item.data[field] || '');
      const canonicalVal = field === 'make'
        ? (resolveCanonicalMake(rawValue)?.slug || rawValue.toLowerCase())
        : (resolveCanonicalModel(item.data.make, rawValue)?.model?.slug || rawValue.toLowerCase());
      const value = canonicalVal.toLowerCase();
      const list = [...options];
      if (value && !list.map(o => o.toLowerCase()).includes(value)) list.unshift(rawValue);
      const invalid = !value.trim();
      const labelFor = (opt) => field === 'make'
        ? getMakeLabel(opt, activeLang)
        : getModelLabel(item.data.make, opt, activeLang);
      return `<select data-id="${escapeHtml(item.id)}" data-field="${escapeHtml(field)}" class="${inputClass(invalid)}">
        <option value="" disabled ${value ? '' : 'selected'}>${escapeHtml(placeholder)}</option>
        ${list.map(opt => `<option value="${escapeHtml(opt)}" ${opt.toLowerCase() === value ? 'selected' : ''}>${escapeHtml(labelFor(opt))}</option>`).join('')}
      </select>`;
    };

    const categorySelectControl = (item, field, options, placeholder) => {
      const value = String(item.data[field] || '');
      const list = [...options];
      if (value && !list.includes(value)) list.unshift(value);
      const fieldInvalid = item.validation.errors.some(err => err.includes(`(${field})`));
      const labelFor = (opt) => {
        if (activeLang !== 'en') return opt;
        if (field === 'category') return getCategoryRecord(opt)?.name_en || opt;
        if (field === 'subcategory') return getPartRecord(opt, item.data.category)?.name_en || opt;
        return opt;
      };
      return `<select data-id="${escapeHtml(item.id)}" data-field="${escapeHtml(field)}" class="${inputClass(fieldInvalid)}">
        <option value="" ${value ? '' : 'selected'}>${escapeHtml(placeholder)}</option>
        ${list.map(opt => `<option value="${escapeHtml(opt)}" ${opt === value ? 'selected' : ''}>${escapeHtml(labelFor(opt))}</option>`).join('')}
      </select>`;
    };

    const renderConditionCell = (item) => {
      const d = item.data;
      const parsedCond = parsePartCondition(d);
      const badge = formatPartConditionBadge(parsedCond, activeLang);
      const isEditingType = item.editing.has('partType');
      const isEditingDetail =
        item.editing.has('conditionGrade') ||
        item.editing.has('manufacturerCountry') ||
        item.validation.errors.some(err => err.includes('(conditionGrade)') || err.includes('(manufacturerCountry)'));

      if (!isEditingType && !isEditingDetail) {
        return `
          <div class="flex items-center justify-between gap-1.5">
            <div class="min-w-0">
              <span class="font-bold text-on-surface block truncate">${escapeHtml(badge.shortLabel)}</span>
            </div>
            ${editIcon(item, 'partType')}
          </div>`;
      }

      const typeSelect = `
        <select data-id="${escapeHtml(item.id)}" data-field="partType" class="${inputClass(false)}">
          <option value="${PART_TYPES.USED}" ${parsedCond.partType === PART_TYPES.USED ? 'selected' : ''}>${activeLang === 'en' ? 'Imported Used (Original)' : 'استيراد (مستعمل أصلي)'}</option>
          <option value="${PART_TYPES.NEW}" ${parsedCond.partType === PART_TYPES.NEW ? 'selected' : ''}>${activeLang === 'en' ? 'New' : 'جديد'}</option>
        </select>`;

      const detailControl = parsedCond.partType === PART_TYPES.NEW
        ? `<select data-id="${escapeHtml(item.id)}" data-field="manufacturerCountry" class="${inputClass(item.validation.errors.some(err => err.includes('(manufacturerCountry)')))}">
            <option value="" ${parsedCond.manufacturerCountry ? '' : 'selected'}>${activeLang === 'en' ? 'Select country of manufacture' : 'اختر بلد التصنيع'}</option>
            ${MANUFACTURER_COUNTRIES.map(c => `<option value="${escapeHtml(c.ar)}" ${c.ar === parsedCond.manufacturerCountry ? 'selected' : ''}>${escapeHtml(activeLang === 'en' ? c.en : c.ar)}</option>`).join('')}
          </select>`
        : `<select data-id="${escapeHtml(item.id)}" data-field="conditionGrade" class="${inputClass(item.validation.errors.some(err => err.includes('(conditionGrade)')))}">
            ${Object.values(CONDITION_GRADE_META).map(meta => `<option value="${escapeHtml(meta.value)}" ${(parsedCond.conditionGrade || 'good') === meta.value ? 'selected' : ''}>${escapeHtml(activeLang === 'en' ? meta.enLabel : meta.arLabel)}</option>`).join('')}
          </select>`;

      return `<div class="space-y-1.5">${typeSelect}${detailControl}</div>`;
    };

    visibleRows.forEach(item => {
      const d = item.data;
      const v = item.validation;
      const tr = document.createElement('tr');
      tr.className = `align-middle hover:bg-surface-container-low/80 transition ${!v.isValid ? 'bg-red-50/60' : ''}`;

      const thumbMeta = {
        imageDataUrl: item.imageDataUrl,
        photoUrl: d.photoUrl,
        partName: d.partName,
        category: d.category,
        subcategory: d.subcategory
      };
      const photoSrc = resolveProductThumbnail(thumbMeta);
      const fallbackPhoto = getPartPlaceholderUrl(thumbMeta);

      const yearModels = modelsForMake(d.make);
      const subcategories = getSubcategories(d.category);
      const errorStrip = !v.isValid
        ? `<div class="mt-1.5 text-[11px] font-bold text-red-700 leading-snug">${escapeHtml(v.errors.join(' · '))}</div>`
        : '';

      tr.innerHTML = `
        <td class="px-3 py-3 text-center font-mono tabular-nums font-bold ${v.isValid ? 'text-on-surface' : 'text-red-700'}">
          <span>${item.index}</span>
          ${v.isValid
            ? '<span class="material-symbols-outlined text-[15px] text-emerald-600 block mx-auto mt-0.5" title="صف سليم">check_circle</span>'
            : '<span class="material-symbols-outlined text-[15px] text-red-600 block mx-auto mt-0.5" title="يحتوي نواقص">error</span>'}
        </td>
        <td class="px-3 py-3">
          <div class="relative w-14">
            <img src="${escapeHtml(photoSrc)}" data-full-src="${escapeHtml(photoSrc)}" onerror="this.onerror=null;this.src='${escapeHtml(fallbackPhoto)}';" class="row-photo-view w-14 h-11 object-cover rounded-lg border ${item.imageDataUrl ? 'border-emerald-500 ring-1 ring-emerald-300' : 'border-outline-variant'} bg-surface-container-low cursor-zoom-in" alt="معاينة" title="اضغط لتكبير الصورة">
            <button type="button" data-id="${escapeHtml(item.id)}" class="row-photo-btn absolute -bottom-2 -left-2 w-8 h-8 rounded-full bg-primary text-white flex items-center justify-center shadow hover:bg-secondary transition" title="التقط صورة أو اخترها من الجهاز" aria-label="التقط صورة أو اخترها من الجهاز">
              <span class="material-symbols-outlined text-[16px]">photo_camera</span>
            </button>
          </div>
          ${item.imageDataUrl ? '<span class="text-[10px] text-emerald-700 font-bold block mt-2">صورة مرفوعة</span>' : ''}
        </td>
        <td class="px-3 py-3 min-w-[210px]" data-preserve-language>
          ${cell(item, 'partName',
            textControl(item, 'partName', 'اسم القطعة (مطلوب)'),
            `<span class="font-bold text-on-surface leading-snug">${escapeHtml(d.partName)}</span>`)}
          ${errorStrip}
        </td>
        <td class="px-3 py-3 min-w-[165px]" data-preserve-language>
          ${cell(item, 'category',
            categorySelectControl(item, 'category', getCategories(), activeLang === 'en' ? 'Select category' : 'اختر التصنيف'),
            `<span class="font-bold text-on-surface">${escapeHtml(d.category ? (activeLang === 'en' ? (getCategoryRecord(d.category)?.name_en || d.category) : d.category) : '—')}</span>`)}
        </td>
        <td class="px-3 py-3 min-w-[180px]" data-preserve-language>
          ${cell(item, 'subcategory',
            String(d.category || '').trim()
              ? categorySelectControl(item, 'subcategory', subcategories, activeLang === 'en' ? 'Select part type' : 'اختر نوع القطعة')
              : `<span class="text-[11px] text-outline">${activeLang === 'en' ? 'Select category first' : 'اختر التصنيف أولاً'}</span>`,
            `<span class="font-bold text-on-surface">${escapeHtml(d.subcategory ? (activeLang === 'en' ? (getPartRecord(d.subcategory, d.category)?.name_en || d.subcategory) : d.subcategory) : '—')}</span>`)}
        </td>
        <td class="px-3 py-3 min-w-[155px]" data-preserve-language>
          ${(() => {
            const posType = d.subcategory ? getPartPositionType(d.subcategory, d.category) : POSITION_TYPES.NONE;
            if (posType === POSITION_TYPES.NONE) {
              return `<span class="text-[11px] text-outline">—</span>`;
            }
            const posOptions = getPositionOptions(posType);
            const posInvalid = item.validation.errors.some(err => err.includes('(position)'));
            const posVal = String(d.position || '').trim();
            const posSelect = `<select data-id="${escapeHtml(item.id)}" data-field="position" class="${inputClass(posInvalid)}">
              <option value="" ${posVal ? '' : 'selected'}>${activeLang === 'en' ? 'Select position / side' : 'اختر الجهة / الموضع'}</option>
              ${posOptions.map(opt => `<option value="${escapeHtml(opt.id)}" ${opt.id === posVal ? 'selected' : ''}>${escapeHtml(activeLang === 'en' ? opt.en : opt.ar)}</option>`).join('')}
            </select>`;
            if (posInvalid || item.editing.has('position') || !posVal) {
              return posSelect;
            }
            const posLabel = getPositionLabel(posVal, activeLang) || posVal;
            return `<div class="flex items-center justify-between gap-1.5"><span class="font-bold text-on-surface">${escapeHtml(posLabel)}</span>${editIcon(item, 'position')}</div>`;
          })()}
        </td>
        <td class="px-3 py-3 min-w-[160px]" data-preserve-language>
          ${cell(item, 'make',
            selectControl(item, 'make', allMakeSlugs, activeLang === 'en' ? 'Select make' : 'اختر الماركة'),
            `<span class="font-bold text-on-surface">${escapeHtml(getMakeLabel(d.make, activeLang))}</span>`)}
        </td>
        <td class="px-3 py-3 min-w-[190px]" data-preserve-language>
          ${cell(item, 'model',
            String(d.make || '').trim()
              ? selectControl(item, 'model', yearModels, activeLang === 'en' ? 'Select model' : 'اختر الموديل')
              : `<span class="text-[11px] text-outline">${activeLang === 'en' ? 'Select make first' : 'اختر الماركة أولاً'}</span>`,
            `<span class="font-bold text-on-surface">${escapeHtml(getModelLabel(d.make, d.model, activeLang))}</span>`)}
        </td>
        <td class="px-3 py-3 min-w-[130px]" data-preserve-language>
          ${cell(item, 'year',
            textControl(item, 'year', activeLang === 'en' ? '2014-2019 or 2016' : '2014-2019 أو 2016', 'dir="ltr"'),
            `<span class="text-on-surface font-mono tabular-nums font-bold" dir="ltr">${escapeHtml(d.year)}</span>`)}
        </td>
        <td class="px-3 py-3 min-w-[140px]" data-preserve-language>
          ${(() => {
            const ccVal = normalizeEngineCC(d.engineCC) || '';
            const rawCC = String(d.engineCC || '').trim();
            const ccInvalid = item.validation.errors.some(err => err.includes('(engineCC)'));
            const modelCCOpts = (d.make && d.model)
              ? getEngineCCOptionsForModel(d.make, d.model, { includeAllOption: true })
              : ENGINE_CC_OPTIONS;
            const hasCurInModel = !ccVal || modelCCOpts.some(o => o.code === ccVal);
            const optsList = hasCurInModel ? modelCCOpts : ENGINE_CC_OPTIONS;
            const ccSelect = `<select data-id="${escapeHtml(item.id)}" data-field="engineCC" class="${inputClass(ccInvalid)}">
              <option value="" ${!ccVal && !rawCC ? 'selected' : ''}>${activeLang === 'en' ? 'All Engines (optional)' : 'جميع المحركات (اختياري)'}</option>
              ${optsList.filter(o => o.code !== 'all').map(o => `<option value="${escapeHtml(o.code)}" ${o.code === ccVal ? 'selected' : ''}>${escapeHtml(activeLang === 'en' ? o.en : o.ar)}</option>`).join('')}
            </select>`;
            if (ccInvalid || item.editing.has('engineCC')) {
              return ccSelect;
            }
            const label = ccVal && ccVal !== 'all'
              ? formatEngineCCLabel(ccVal, activeLang, { compact: true })
              : (activeLang === 'en' ? 'All Engines' : 'جميع المحركات');
            const badgeClass = ccVal && ccVal !== 'all'
              ? 'font-mono font-bold text-primary bg-primary/5 border border-primary/20 px-1.5 py-0.5 rounded'
              : 'text-on-surface-variant font-medium';
            return `<div class="flex items-center justify-between gap-1.5"><span class="${badgeClass}" dir="ltr">${escapeHtml(label)}</span>${editIcon(item, 'engineCC')}</div>`;
          })()}
        </td>
        <td class="px-3 py-3 min-w-[200px]" data-preserve-language>
          ${renderConditionCell(item)}
        </td>
        <td class="px-3 py-3 min-w-[135px]">
          ${cell(item, 'price',
            `${textControl(item, 'price', 'بدون سعر', 'dir="ltr" inputmode="decimal"')}
             <span class="text-[10px] text-amber-700 font-bold block mt-1">فارغ = السعر عند التواصل</span>`,
            d.price?.trim()
              ? `<span class="font-bold font-cairo tabular-nums text-sm text-primary whitespace-nowrap">${parseFloat(d.price).toLocaleString()} ج.م</span>`
              : `<span class="text-[11px] text-amber-700 font-bold leading-tight">بدون سعر</span>`)}
        </td>
        <td class="px-3 py-3 min-w-[135px]">
          ${cell(item, 'tradePrice',
            `${textControl(item, 'tradePrice', 'بدون سعر ورشة', 'dir="ltr" inputmode="decimal"')}
             <span class="text-[10px] text-emerald-700 font-bold block mt-1">بيظهر للورش والتجار بس</span>`,
            d.tradePrice?.trim()
              ? `<span class="font-bold tabular-nums text-sm text-emerald-700 whitespace-nowrap">${parseFloat(d.tradePrice).toLocaleString()} ج.م</span>`
              : `<span class="text-[11px] text-on-surface-variant font-bold leading-tight">—</span>`)}
        </td>
        <td class="px-3 py-3 min-w-[90px]">
          ${cell(item, 'quantity',
            textControl(item, 'quantity', '1', 'dir="ltr" inputmode="numeric" maxlength="4"'),
            `<span class="font-mono tabular-nums font-bold text-on-surface">${escapeHtml(d.quantity || '1')}</span>`)}
        </td>
        <td class="px-3 py-3 min-w-[125px]">
          ${cell(item, 'warrantyDays',
            textControl(item, 'warrantyDays', String(resolveSellerWarrantyDaysForCategory(sellerWarrantyPolicy, d.category)), 'dir="ltr" inputmode="numeric" maxlength="3"'),
            `<span class="text-[11px] text-emerald-700 font-bold whitespace-nowrap">${escapeHtml(formatWarrantyLabel(d.warrantyDays?.trim() ? Number(d.warrantyDays) : resolveSellerWarrantyDaysForCategory(sellerWarrantyPolicy, d.category), 'ar'))}</span>`)}
        </td>
        <td class="px-3 py-3 text-center">
          <button type="button" data-id="${escapeHtml(item.id)}" class="delete-row-btn min-w-[36px] min-h-[36px] inline-flex items-center justify-center p-1.5 rounded-lg text-outline hover:text-red-600 hover:bg-red-50 transition" title="حذف هذا الصف" aria-label="حذف هذا الصف">
            <span class="material-symbols-outlined text-base">delete</span>
          </button>
        </td>
      `;
      tableBody.appendChild(tr);
    });

    // Pencil icon: switch a saved value back to an editable control
    document.querySelectorAll('.edit-field-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = parsedRows.find(r => r.id === btn.getAttribute('data-id'));
        if (!row) return;
        const field = btn.getAttribute('data-field');
        row.editing.add(field);
        pendingFocus = { id: row.id, field };
        renderTable();
      });
    });

    // Inline editing: update the row data and re-validate when a field changes or Enter is pressed
    document.querySelectorAll('.row-edit-control').forEach(control => {
      control.addEventListener('change', () => {
        applyControlCommit(control, { rerender: true });
      });
      if (control.tagName === 'INPUT') {
        control.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            applyControlCommit(control, { rerender: true });
          }
        });
      }
    });

    // Restore focus to the control the seller just activated
    if (pendingFocus) {
      const target = tableBody.querySelector(`.row-edit-control[data-id="${pendingFocus.id}"][data-field="${pendingFocus.field}"]`);
      pendingFocus = null;
      if (target) {
        if (target.tagName === 'SELECT') openSelectDropdown(target);
        else {
          target.focus();
          target.select?.();
        }
      }
    }

    // Thumbnails: click to view the photo enlarged
    document.querySelectorAll('.row-photo-view').forEach(img => {
      img.addEventListener('click', () => openLightbox(img.getAttribute('data-full-src')));
    });

    // Camera buttons: ask for camera permission on click (video only), with device picker fallback
    document.querySelectorAll('.row-photo-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetRowId = btn.getAttribute('data-id');
        photoTargetRowId = targetRowId;
        if (supportsLiveCamera()) {
          openCameraCaptureModal({
            onCapture: file => attachPhotoToRow(targetRowId, file),
            onFallback: () => {
              photoTargetRowId = targetRowId;
              rowPhotoInput.click();
            },
            onError: msg => showToast(msg, true)
          });
          return;
        }
        rowPhotoInput.click();
      });
    });

    // Delete buttons
    document.querySelectorAll('.delete-row-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const rowId = btn.getAttribute('data-id');
        parsedRows = parsedRows.filter(r => r.id !== rowId);
        renderTable();
      });
    });
  }

  // Image lightbox controls
  const lightbox = document.getElementById('image-lightbox');
  const lightboxImg = document.getElementById('image-lightbox-img');

  function openLightbox(src) {
    if (!src) return;
    lightboxImg.src = src;
    lightbox.classList.remove('hidden');
  }

  function closeLightbox() {
    lightbox.classList.add('hidden');
    lightboxImg.src = '';
  }

  lightbox.addEventListener('click', closeLightbox);
  document.getElementById('image-lightbox-close').addEventListener('click', closeLightbox);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !lightbox.classList.contains('hidden')) closeLightbox();
  });

  // Compress and attach the chosen or captured photo to the row that requested it
  async function attachPhotoToRow(rowId, file) {
    const row = parsedRows.find(r => r.id === rowId);
    if (!file || !row) return;
    try {
      row.imageDataUrl = await uploadListingPhoto(file);
      renderTable();
    } catch (err) {
      console.error('Could not process the photo:', err);
      showToast(err.message, true);
    }
  }

  rowPhotoInput.addEventListener('change', async () => {
    const file = rowPhotoInput.files?.[0];
    rowPhotoInput.value = '';
    const targetRowId = photoTargetRowId;
    photoTargetRowId = null;
    await attachPhotoToRow(targetRowId, file);
  });

  // Filter Buttons (always use currentTarget so clicking inner count spans never breaks layout)
  filterAllBtn.addEventListener('click', (e) => {
    currentFilter = 'all';
    stagingPage = 1;
    setActiveFilterBtn(e.currentTarget);
    renderTable();
  });
  filterValidBtn.addEventListener('click', (e) => {
    currentFilter = 'valid';
    stagingPage = 1;
    setActiveFilterBtn(e.currentTarget);
    renderTable();
  });
  filterInvalidBtn.addEventListener('click', (e) => {
    currentFilter = 'invalid';
    stagingPage = 1;
    setActiveFilterBtn(e.currentTarget);
    renderTable();
  });

  window.addEventListener('seller-language-changed', () => {
    if (parsedRows.length > 0) renderTable();
  });

  // Confirm Import Action
  confirmBtn.addEventListener('click', async () => {
    flushActiveEditControl();
    const validRows = parsedRows.filter(r => r.validation.isValid);
    if (validRows.length === 0) {
      showToast(window.sellerTranslate?.('لا توجد صفوف صالحة للإضافة.') || 'لا توجد صفوف صالحة للإضافة.', true);
      return;
    }

    if (!confirmMissingPrice(validRows.map(r => ({ partName: r.data.partName, price: r.data.price })), { lang: document.documentElement.lang === 'en' ? 'en' : 'ar' })) {
      return;
    }

    confirmBtn.disabled = true;
    confirmBtn.innerHTML = `
      <span class="material-symbols-outlined animate-spin text-base">progress_activity</span>
      <span>جاري حفظ ${validRows.length} قطعة...</span>
    `;

    try {
      const seller = await ensureSellerAuth();
      const sellerId = seller.uid;
      const sellerName = seller.displayName || localStorage.getItem('boop_merchant_name') || 'تاجر قطع غيار';
      let sellerProfile = null;
      try { sellerProfile = await getSellerProfile(sellerId); } catch { /* profile is optional here */ }
      try { sellerWarrantyPolicy = await fetchSellerWarrantySettings(); } catch { /* optional fallback */ }

      const rowByListing = new Map();
      const listingsToImport = validRows.map(item => {
        const d = item.data;
        const fallbackDays = resolveSellerWarrantyDaysForCategory(sellerWarrantyPolicy, d.category);
        const warrantyDays = d.warrantyDays?.trim()
          ? normalizeWarrantyDays(Number(d.warrantyDays), fallbackDays)
          : fallbackDays;
        const parsedCond = parsePartCondition(d);
        const conditionStr = formatPartConditionForStorage(parsedCond);
        const safePhotoUrl = d.photoUrl ? sanitizeImageUrl(d.photoUrl, '') : '';
        const listing = {
          ...(d.id?.trim() ? { id: d.id.trim() } : {}),
          partName: d.partName,
          make: d.make.toLowerCase(),
          model: d.model.toLowerCase(),
          year: formatCompactYearField(d.year || ''),
          engineCC: normalizeEngineCC(d.engineCC) || 'all',
          category: d.category?.trim() || '',
          subcategory: d.subcategory?.trim() || '',
          position: d.position?.trim() || null,
          partType: parsedCond.partType,
          conditionGrade: parsedCond.conditionGrade,
          manufacturerCountry: parsedCond.manufacturerCountry,
          condition: conditionStr,
          // Empty price means the buyer should contact the seller for a quote
          price: d.price?.trim() ? Number(d.price) : null,
          tradePrice: d.tradePrice?.trim() ? Number(d.tradePrice) : null,
          warrantyDays: warrantyDays,
          quantity: d.quantity ? Number(d.quantity) : 1,
          photoUrls: item.imageDataUrl ? [item.imageDataUrl] : (safePhotoUrl ? [safePhotoUrl] : []),
          deliveryTerms: DEFAULT_INSURED_DELIVERY_TERMS,
          returnTerms: formatWarrantyLabel(warrantyDays, 'ar'),
          sellerId: sellerId,
          sellerName: sellerName,
          sellerContact: sellerProfile?.phone || localStorage.getItem('boop_merchant_phone') || '',
          sellerLocation: sellerProfile?.address || '',
          status: 'pending',
          isAvailable: true,
          lastVerifiedDate: new Date().toISOString().split('T')[0]
        };
        if (d.source?.trim()) listing.source = d.source.trim();
        rowByListing.set(listing, item);
        return listing;
      });

      const importResult = await batchImportListings(listingsToImport);
      const imported = Array.isArray(importResult?.imported) ? importResult.imported : [];
      const errors = Array.isArray(importResult?.errors)
        ? importResult.errors
        : (Array.isArray(importResult?.failedRows) ? importResult.failedRows : []);
      const importedCount = imported.length || Number(importResult?.successCount || 0);

      if (imported.length > 0) {
        sellerStockListings = [...imported, ...sellerStockListings];
      }

      if (errors.length > 0) {
        console.warn('Some listings could not be imported:', errors);
        const failedRows = new Set(errors.map(({ item }) => rowByListing.get(item)).filter(Boolean));
        parsedRows = parsedRows.filter(row => !validRows.includes(row) || failedRows.has(row));
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = `
          <span>تأكيد وإضافة القطع إلى المخزن</span>
          <span class="material-symbols-outlined text-base ltr-mirror">arrow_back</span>
        `;
        renderTable();
        const firstError = errors[0]?.error || 'خطأ غير معروف';
        showToast(`تم إضافة ${importedCount} وتعذر إضافة ${errors.length}. ${firstError}`, true);
      } else {
        showToast(`تم إضافة ${importedCount} قطعة بنجاح! جاري التحويل للمخزن...`);
        setTimeout(() => {
          // Redirect to seller dashboard products listing view to verify and approve
          window.location.href = '/seller_dashboard?view=products';
        }, 1500);
      }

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
      console.error('Bulk import failed:', err);
      showToast('خطأ أثناء الإضافة: ' + err.message, true);
      confirmBtn.disabled = false;
      confirmBtn.innerHTML = `
        <span>تأكيد وإضافة القطع إلى المخزن</span>
        <span class="material-symbols-outlined text-base ltr-mirror">arrow_back</span>
      `;
    }
  });

  function showToast(msg, isError = false) {
    const toast = document.getElementById('toast');
    const toastMsg = document.getElementById('toast-message');
    if (toastTimer) clearTimeout(toastTimer);
    toastMsg.textContent = msg;
    toast.className = `fixed top-5 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md ${isError ? 'bg-red-700' : 'bg-primary'} text-white px-5 py-3 rounded-xl shadow-xl flex items-center gap-3 text-sm font-bold transition-all`;
    toast.classList.remove('hidden');
    toastTimer = setTimeout(() => {
      toast.classList.add('hidden');
      toastTimer = null;
    }, 3800);
  }
