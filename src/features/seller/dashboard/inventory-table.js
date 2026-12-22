import { setSellerInventoryTracking, fetchTradePrices } from '/src/features/seller/seller-api.js';
import {
  updateListing,
  addListingPhotoIfUnchanged,
  uploadListingPhoto,
  bulkUpdateListings,
  deleteListing,
  bulkDeleteListings
} from '/src/features/listings/listings-api.js';
import { auth } from '/src/features/auth/auth-api.js';
import { parseOptionalPrice, confirmMissingPrice } from '/src/features/listings/optional-price.js';
import { escapeHtml } from '/src/shared/lib/html-utils.js';
import { exportListingsToCsv } from '/src/features/seller/csv-import.js';
import { DEFAULT_PAGE_SIZE_OPTIONS, renderPaginationControls, scrollSectionIntoView } from '/src/features/orders/order-pagination.js';
import { BULK_ACTIONS, getSelectionState, planBulkListingAction, applyBulkActionLocally } from '/src/features/seller/bulk-inventory-actions.js';
import { formatVehicleDisplay, matchesVehicleMake, normalizeVehicleSearchText } from '/src/features/listings/vehicle-catalog.js';
import { mountVehicleCombobox } from '/src/features/listings/vehicle-combobox.js';
import { getPartPlaceholderUrl, resolveProductThumbnail, hasUploadedProductPhoto, getRealProductPhotos } from '/src/shared/ui/part-placeholders.js';
import { formatWarrantyLabel, formatCompactWarrantyLabel } from '/src/features/listings/warranty-policy.js';
import {
  MANUFACTURER_COUNTRIES,
  PART_TYPES,
  formatPartConditionBadge,
  formatPartConditionForStorage,
  parsePartCondition,
  validatePartCondition
} from '/src/features/listings/part-condition.js';
import { findLowStockListings, normalizeLowStockThreshold } from '/src/features/seller/workshop-trade.js';
import { buildClonePrefill, WIZARD_CLONE_KEY } from '/src/features/seller/creation-wizard.js';
import {
  ENGINE_CC_SHOW_ALL_SENTINEL,
  formatEngineCCLabel,
  isEngineCCRecommendedCategory,
  normalizeEngineCC,
  populateEngineCCSelect
} from '/src/data/engineDisplacements.js';

export function createInventoryTableController({ state, isItemAvailable, applyInventoryTrackingMode, showToast, updateKPIs, loadInventory }) {

  function getFilteredListings() {
    const searchVal = (document.getElementById('inventory-search-input')?.value || '').toLowerCase().trim();
    const makeVal = (document.getElementById('inventory-make-select')?.value || '').toLowerCase().trim();

    return state.allListings.filter(item => {
      // Status tab filter
      const itemStatus = (item.status || 'pending').toLowerCase();
      const isAvailable = isItemAvailable(item);
      if (state.currentStatusFilter === 'pending' && itemStatus !== 'pending') return false;
      if (state.currentStatusFilter === 'approved' && (itemStatus !== 'approved' || !isAvailable)) return false;
      if (state.currentStatusFilter === 'draft' && itemStatus !== 'draft') return false;
      if (state.currentStatusFilter === 'unavailable' && (isAvailable || itemStatus === 'draft')) return false;
      if (state.currentStatusFilter === 'missing-photo' && hasUploadedProductPhoto(item)) return false;

      // Make filter (matches slug, English, Arabic, and legacy aliases)
      if (makeVal && !matchesVehicleMake(item.make, makeVal)) return false;

      // Text search (supports Arabic/English localized make & model names as well as raw values)
      if (searchVal) {
        const normSearch = normalizeVehicleSearchText(searchVal);
        const nameMatch = (item.partName || '').toLowerCase().includes(searchVal);
        const numMatch = false;
        const modelMatch = (item.model || '').toLowerCase().includes(searchVal);
        const fitmentMatch = (item.fitmentEvidence || '').toLowerCase().includes(searchVal);
        const localizedVehicle = normalizeVehicleSearchText(
          `${formatVehicleDisplay({ make: item.make, model: item.model, year: item.year, lang: 'ar' })} ${formatVehicleDisplay({ make: item.make, model: item.model, year: item.year, lang: 'en' })}`
        );
        const localizedMatch = Boolean(normSearch) && localizedVehicle.includes(normSearch);
        if (!nameMatch && !numMatch && !modelMatch && !fitmentMatch && !localizedMatch) return false;
      }

      return true;
    });
  }

  function renderTable() {
    const tbody = document.getElementById('inventory-table-body');
    if (!tbody) return;

    const filtered = getFilteredListings();
    const validIds = new Set(state.allListings.map(item => item.id));
    for (const id of [...state.selectedListingIds]) {
      if (!validIds.has(id)) state.selectedListingIds.delete(id);
    }

    if (filtered.length === 0) {
      document.getElementById('inventory-pagination')?.classList.add('hidden');
      const isEn = String(document.documentElement.lang || 'ar').toLowerCase().startsWith('en');
      if (state.allListings.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="8" class="p-6 sm:p-10 text-center text-on-surface-variant">
              <div id="seller-empty-inventory-onboarding" class="mx-auto max-w-3xl space-y-5">
                <div class="space-y-1.5">
                  <h3 class="text-base sm:text-lg font-extrabold text-zinc-900">
                    ${isEn ? 'Upload your first spare part to start receiving orders' : 'ابدأ برفع أول قطعة في مخزنك عشان تستقبل طلبات الشراء'}
                  </h3>
                  <p class="text-xs sm:text-sm text-zinc-600">
                    ${isEn ? 'Choose the fastest way for you to add your products:' : 'اختر الطريقة الأسهل لك لإضافة منتجاتك وعرضها للمشترين:'}
                  </p>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-right">
                  <a href="/seller_product_creation" class="group flex flex-col justify-between gap-3 rounded-xl border border-zinc-900 bg-zinc-900 p-4 text-white shadow-sm hover:bg-zinc-800 transition-colors">
                    <div class="flex items-start gap-3">
                      <span class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/15 text-white">
                        <span class="material-symbols-outlined text-[22px]" aria-hidden="true">add_box</span>
                      </span>
                      <div class="min-w-0">
                        <span class="block text-sm font-extrabold">${isEn ? 'Add Single Part' : 'إضافة قطعة فردية'}</span>
                        <span class="mt-0.5 block text-[11px] leading-relaxed text-zinc-300">${isEn ? 'Add one part with full details, price, and photos' : 'سجّل قطعة واحدة بالسعر والتفاصيل والصور'}</span>
                      </div>
                    </div>
                    <span class="inline-flex items-center gap-1 text-xs font-bold text-white/90 group-hover:underline">
                      <span>${isEn ? 'Start adding' : 'إضافة قطعة الآن'}</span>
                      <span class="material-symbols-outlined text-[16px] rtl-mirror" aria-hidden="true">arrow_forward</span>
                    </span>
                  </a>
                  <a href="/seller_product_import" class="group flex flex-col justify-between gap-3 rounded-xl border border-zinc-300 bg-white p-4 text-zinc-900 shadow-sm hover:border-zinc-900 hover:bg-zinc-50 transition-colors">
                    <div class="flex items-start gap-3">
                      <span class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-900">
                        <span class="material-symbols-outlined text-[22px]" aria-hidden="true">upload_file</span>
                      </span>
                      <div class="min-w-0">
                        <span class="block text-sm font-extrabold">${isEn ? 'Bulk Import (Excel / CSV)' : 'رفع شيت إكسل / قائمة أسعار'}</span>
                        <span class="mt-0.5 block text-[11px] leading-relaxed text-zinc-600">${isEn ? 'Upload dozens of parts at once from Excel or CSV' : 'ارفع كل قطعك وأسعارك مرة واحدة من ملف Excel'}</span>
                      </div>
                    </div>
                    <span class="inline-flex items-center gap-1 text-xs font-bold text-zinc-900 group-hover:underline">
                      <span>${isEn ? 'Upload file' : 'استيراد ملف جماعي'}</span>
                      <span class="material-symbols-outlined text-[16px] rtl-mirror" aria-hidden="true">arrow_forward</span>
                    </span>
                  </a>
                  <button type="button" data-open-handwritten-scanner="inventory" class="group w-full text-right flex flex-col justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50/80 p-4 text-emerald-950 shadow-sm hover:border-emerald-600 hover:bg-emerald-50 transition-colors cursor-pointer">
                    <div class="flex items-start gap-3">
                      <span class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-700 text-white">
                        <span class="material-symbols-outlined text-[22px]" aria-hidden="true">document_scanner</span>
                      </span>
                      <div class="min-w-0">
                        <span class="block text-sm font-extrabold">${isEn ? 'Inventory from a handwritten sheet' : 'جرد من ورقة مكتوبة'}</span>
                        <span class="mt-0.5 block text-[11px] leading-relaxed text-emerald-900/80">${isEn ? 'Scan a paper stock list to extract its parts' : 'امسح ورقة جرد مكتوبة لاستخراج بيانات قطعها'}</span>
                      </div>
                    </div>
                    <span class="inline-flex items-center gap-1 text-xs font-bold text-emerald-800 group-hover:underline">
                      <span>${isEn ? 'Open the sheet scanner' : 'افتح جرد الورقة'}</span>
                      <span class="material-symbols-outlined text-[16px] rtl-mirror" aria-hidden="true">arrow_forward</span>
                    </span>
                  </button>
                </div>
              </div>
            </td>
          </tr>
        `;
      } else {
        tbody.innerHTML = `
          <tr>
            <td colspan="8" class="p-10 text-center text-on-surface-variant">
              <div class="flex flex-col items-center justify-center gap-2">
                <span class="material-symbols-outlined text-4xl text-outline">inventory_2</span>
                <p class="font-bold text-on-surface">لا توجد قطع تطابق معايير البحث أو التصفية الحالية</p>
                <p class="text-xs">جرّب تغيير حالة الفلتر أو إضافة قطعة جديدة للمخزن</p>
              </div>
            </td>
          </tr>
        `;
      }
      syncSelectionUI(filtered);
      return;
    }

    const paginationEl = document.getElementById('inventory-pagination');
    const page = renderPaginationControls(paginationEl, {
      total: filtered.length,
      page: state.inventoryPage,
      pageSize: state.inventoryPageSize,
      pageSizeOptions: DEFAULT_PAGE_SIZE_OPTIONS,
      pageSizeSelectId: 'inventory-page-size',
      lang: document.documentElement.lang || 'ar',
      itemLabelAr: 'قطعة',
      itemLabelEn: 'parts',
      summaryId: 'inventory-page-summary',
      prevId: 'inventory-previous',
      nextId: 'inventory-next',
      onPageChange: nextPage => {
        state.inventoryPage = nextPage;
        renderTable();
        scrollSectionIntoView(document.getElementById('seller-inventory'));
      },
      onPageSizeChange: nextSize => {
        state.inventoryPageSize = nextSize;
        state.inventoryPage = 1;
        renderTable();
        scrollSectionIntoView(document.getElementById('seller-inventory'));
      }
    });
    state.inventoryPage = page.page;

    const visibleRows = filtered.slice(page.start, page.end);
    tbody.innerHTML = visibleRows.map(item => {
      const normalizedStatus = (item.status || 'pending').toLowerCase();
      const isPending = normalizedStatus === 'pending';
      const isRejected = normalizedStatus === 'rejected';
      const isDraft = normalizedStatus === 'draft';
      const isSelected = state.selectedListingIds.has(item.id);
      const quantity = Math.max(0, Number(item.quantity ?? 1));
      const isAvailable = isItemAvailable(item);
      const photo = resolveProductThumbnail(item);
      const fallbackPhoto = getPartPlaceholderUrl(item);

      const availableUnits = Math.max(0, quantity - Number(item.reservedQuantity || 0));
      const reservedUnits = Number(item.reservedQuantity || 0);
      const vehicleLabel = formatVehicleDisplay({ make: item.make, model: item.model, year: item.year });
      const normalizedItemCC = normalizeEngineCC(item.engineCC);
      const engineCCBadgeLabel = normalizedItemCC && normalizedItemCC !== 'all'
        ? formatEngineCCLabel(normalizedItemCC, 'ar', { compact: true })
        : '';

      return `
        <tr class="hover:bg-surface transition-colors duration-150 ${isSelected ? 'bg-primary/5' : (isRejected ? 'bg-red-50/40' : (isPending ? 'bg-amber-50/40' : ''))}" data-id="${escapeHtml(item.id)}">
          <td class="px-3 py-2 text-center align-middle">
            <input type="checkbox" class="listing-checkbox rounded border-outline-variant text-primary focus:ring-secondary w-4 h-4 cursor-pointer" data-id="${escapeHtml(item.id)}" ${isSelected ? 'checked' : ''} aria-label="تحديد ${escapeHtml(item.partName || 'القطعة')}" title="تحديد القطعة للإجراءات الجماعية أو التصدير">
          </td>
          <td class="px-3 py-2 align-middle">
            <div class="flex items-center gap-2.5 min-w-0">
              <img class="w-10 h-10 rounded-lg object-cover border border-outline-variant shrink-0 bg-surface-container-low" src="${escapeHtml(photo)}" alt="${escapeHtml(item.partName || '')}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${escapeHtml(fallbackPhoto)}';">
              <button type="button" data-action="capture-photo" data-id="${escapeHtml(item.id)}" class="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg bg-surface-container text-on-surface hover:bg-surface-container-high" aria-label="تصوير ${escapeHtml(item.partName || 'القطعة')}" title="تصوير القطعة">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">photo_camera</span>
              </button>
              <div class="min-w-0">
                <span data-preserve-language class="block font-bold text-on-surface text-sm leading-tight truncate max-w-[230px]" title="${escapeHtml(item.partName || 'قطع غيار مستوردة')}">${escapeHtml(item.partName || 'قطع غيار مستوردة')}</span>
                <div class="flex items-center gap-1.5 mt-0.5 text-[11px] text-on-surface-variant whitespace-nowrap">
                  ${(()=>{const v=(state.sellerViewStats?.perListing||[]).find(e=>e.listingId===item.id)?.views;return v?`<span class="inline-flex items-center gap-0.5 text-[11px] font-bold text-slate-600" title="مشاهدات صفحة القطعة"><span class="material-symbols-outlined text-[13px]">visibility</span>${Number(v).toLocaleString('en-US')}</span>`:'';})()}
                  ${vehicleLabel ? `<span class="text-outline-variant">·</span><span data-preserve-language class="truncate max-w-[150px]" title="${escapeHtml(vehicleLabel)}">${escapeHtml(vehicleLabel)}</span>` : ''}
                  ${engineCCBadgeLabel ? `<span dir="ltr" class="inline-flex items-center rounded bg-slate-100 border border-slate-200 px-1.5 py-0 text-[10px] font-bold text-slate-700 tabular-nums">${escapeHtml(engineCCBadgeLabel)}</span>` : ''}
                </div>
              </div>
            </div>
          </td>
          <td class="px-3 py-2 align-middle whitespace-nowrap">
            ${(() => {
              const lang = String(document.documentElement.lang || 'ar').toLowerCase().startsWith('en') ? 'en' : 'ar';
              const condBadge = formatPartConditionBadge(item, lang);
              const warrantyCompactText = formatCompactWarrantyLabel(item.warrantyDays, lang);
              const warrantyFullText = formatWarrantyLabel(item.warrantyDays, lang);
              return `
                <div class="flex items-center gap-1.5 whitespace-nowrap">
                  <span class="inline-flex items-center gap-0.5 border px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap ${condBadge.badgeClass}">
                    <span class="material-symbols-outlined text-[12px]">${escapeHtml(condBadge.icon)}</span>
                    <span>${escapeHtml(condBadge.shortLabel)}</span>
                  </span>
                  <span class="text-[11px] text-emerald-700 font-bold inline-flex items-center gap-0.5 whitespace-nowrap" title="${escapeHtml(warrantyFullText)}">
                    <span class="material-symbols-outlined text-[12px]">verified_user</span>
                    <span>${escapeHtml(warrantyCompactText)}</span>
                  </span>
                  <button type="button" data-action="edit-condition" data-id="${escapeHtml(item.id)}" class="h-7 px-1.5 rounded text-[11px] font-bold text-secondary hover:bg-surface-container inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer transition-colors" title="تعديل النوع والحالة">
                    <span class="material-symbols-outlined text-[14px]">tune</span>
                    <span>تعديل</span>
                  </button>
                </div>
              `;
            })()}
          </td>
          <td class="px-3 py-2 align-middle whitespace-nowrap inventory-inline-control-cell">
            <div class="flex items-center gap-1 whitespace-nowrap">
              <div class="relative w-24">
                <input id="price-input-${escapeHtml(item.id)}" dir="ltr" class="w-full py-1 px-1.5 pl-6 font-currency-display text-sm font-bold text-on-surface tabular-nums bg-transparent border border-transparent disabled:opacity-100 disabled:text-on-surface focus:border-secondary focus:bg-surface-container-lowest focus:ring-0 text-left rounded transition-colors" type="number" value="${item.price > 0 ? escapeHtml(item.price) : ''}" placeholder="عند التواصل" disabled>
                <span class="absolute left-1.5 top-1.5 text-[10px] font-bold text-on-surface-variant">ج.م</span>
              </div>
              <button data-action="edit-price" data-id="${escapeHtml(item.id)}" class="h-8 w-8 inline-flex items-center justify-center rounded bg-surface-container hover:bg-surface-container-high text-on-surface-variant transition-colors cursor-pointer shrink-0" title="تعديل السعر">
                <span class="material-symbols-outlined text-[16px]">edit</span>
              </button>
              <button data-action="save-price" data-id="${escapeHtml(item.id)}" class="hidden h-8 w-8 inline-flex items-center justify-center rounded bg-primary text-white hover:bg-surface-dark transition-colors cursor-pointer shrink-0" title="حفظ السعر الجديد">
                <span class="material-symbols-outlined text-[16px]">done</span>
              </button>
            </div>
          </td>
          <td class="px-3 py-2 align-middle whitespace-nowrap inventory-inline-control-cell ${state.sellerTrackInventory ? '' : 'hidden'}">
            <div class="flex items-center gap-1.5 whitespace-nowrap">
              <input id="quantity-input-${escapeHtml(item.id)}" dir="ltr" class="w-14 py-1 px-1.5 text-sm font-bold text-on-surface tabular-nums bg-transparent border border-transparent disabled:opacity-100 disabled:text-on-surface focus:border-secondary focus:bg-surface-container-lowest focus:ring-0 text-center rounded transition-colors" type="number" min="${reservedUnits}" step="1" value="${quantity}" aria-label="إجمالي كمية ${escapeHtml(item.partName || 'القطعة')} بالمخزون" disabled>
              <button data-action="edit-quantity" data-id="${escapeHtml(item.id)}" class="h-8 w-8 inline-flex items-center justify-center rounded bg-surface-container text-on-surface-variant hover:bg-surface-container-high transition-colors cursor-pointer shrink-0" title="تعديل الكمية">
                <span class="material-symbols-outlined text-[16px]">edit</span>
              </button>
              <button data-action="save-quantity" data-id="${escapeHtml(item.id)}" class="hidden h-8 w-8 inline-flex items-center justify-center rounded bg-emerald-700 text-white hover:bg-emerald-800 transition-colors cursor-pointer shrink-0" title="حفظ الكمية الجديدة">
                <span class="material-symbols-outlined text-[16px]">save</span>
              </button>
              <span class="text-[11px] text-on-surface-variant tabular-nums" title="المتاح: ${availableUnits} · محجوز: ${reservedUnits}">متاح ${availableUnits}${reservedUnits > 0 ? ` · محجوز ${reservedUnits}` : ''}</span>
            </div>
          </td>
          <td class="px-3 py-2 align-middle whitespace-nowrap">
            ${isDraft ? `
              <div class="flex items-center gap-1.5 whitespace-nowrap">
                <span class="inline-flex items-center gap-1 text-[11px] font-bold text-zinc-700 whitespace-nowrap">
                  <span class="material-symbols-outlined text-[14px]">drafts</span>
                  <span>مسودة — مش منشورة</span>
                </span>
                <a href="/seller_bulk_photo" class="px-2 py-1 bg-zinc-900 hover:bg-zinc-800 text-white rounded text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shadow-sm transition-transform active:scale-95 cursor-pointer" title="مراجعة المسودة ونشرها">
                  <span>راجع وانشر</span>
                </a>
              </div>
            ` : isRejected ? `
              <div class="flex items-center gap-1.5 whitespace-nowrap" title="${escapeHtml(item.rejectionReason || 'يرجى مراجعة بيانات القطعة أو التواصل مع الإدارة.')}">
                <span class="inline-flex items-center gap-1 text-[11px] font-bold text-red-700 whitespace-nowrap">
                  <span class="material-symbols-outlined text-[14px]">cancel</span>
                  <span>مرفوض</span>
                </span>
                ${item.rejectionReason ? `<span data-preserve-language class="text-[11px] text-red-800 truncate max-w-[130px]">${escapeHtml(item.rejectionReason)}</span>` : ''}
              </div>
            ` : isPending ? `
              <div class="flex items-center gap-1.5 whitespace-nowrap">
                <span class="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 whitespace-nowrap">
                  <span class="material-symbols-outlined text-[14px] text-amber-600">hourglass_top</span>
                  <span>قيد المراجعة</span>
                </span>
                <button data-action="approve" data-id="${escapeHtml(item.id)}" class="px-2 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shadow-sm transition-transform active:scale-95 cursor-pointer" title="اعتماد ونشر في سوق الزبائن">
                  <span class="material-symbols-outlined text-[13px]">task_alt</span>
                  <span>اعتماد</span>
                </button>
              </div>
            ` : `
              <div class="flex items-center gap-1.5 whitespace-nowrap">
                <span class="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 whitespace-nowrap">
                  <span class="material-symbols-outlined text-[14px]">verified</span>
                  <span>معتمد</span>
                </span>
                <button data-action="unconfirm" data-id="${escapeHtml(item.id)}" class="px-2 py-1 bg-surface-container hover:bg-amber-50 text-on-surface-variant hover:text-amber-900 border border-outline-variant rounded text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer" title="إلغاء الاعتماد وإرجاع القطعة للمراجعة">
                  <span class="material-symbols-outlined text-[13px]">unpublished</span>
                  <span>إلغاء</span>
                </button>
              </div>
            `}
          </td>
          <td class="px-3 py-2 align-middle whitespace-nowrap">
            <select data-action="toggle-availability" data-id="${escapeHtml(item.id)}" class="text-xs py-1 px-2 border border-outline-variant rounded bg-surface-container-lowest text-on-surface font-medium focus:ring-0 whitespace-nowrap cursor-pointer">
              <option value="true" ${isAvailable ? 'selected' : ''} ${state.sellerTrackInventory && quantity === 0 ? 'disabled' : ''}>معروض للبيع</option>
              <option value="false" ${!isAvailable ? 'selected' : ''}>غير متوفر / محجوز</option>
            </select>
          </td>
          <td class="px-3 py-2 text-center align-middle whitespace-nowrap">
            <div class="flex items-center justify-center gap-1 whitespace-nowrap">
              <a href="/product_info_page?id=${encodeURIComponent(item.id)}" class="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-surface-container text-on-surface-variant hover:text-on-surface transition-colors" title="معاينة في صفحة القطعة">
                <span class="material-symbols-outlined text-[17px]">visibility</span>
              </a>
              <button data-action="full-edit" data-id="${escapeHtml(item.id)}" class="h-8 px-1.5 inline-flex items-center justify-center gap-0.5 rounded bg-black text-white hover:bg-neutral-800 transition-colors cursor-pointer whitespace-nowrap text-[11px] font-bold" title="تعديل كل بيانات القطعة"><span class="material-symbols-outlined text-[16px]">edit_note</span><span>${isRejected ? 'عدّل وابعت للمراجعة' : 'تعديل كامل'}</span></button>
              <button data-action="clone-listing" data-id="${escapeHtml(item.id)}" class="h-8 px-1.5 inline-flex items-center justify-center gap-0.5 rounded hover:bg-surface-container text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer whitespace-nowrap text-[11px] font-bold" title="كرر الإعلان كإعلان جديد">
                <span class="material-symbols-outlined text-[16px]">content_copy</span>
                <span>كرر الإعلان</span>
              </button>
              <button data-action="delete" data-id="${escapeHtml(item.id)}" class="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-red-50 text-red-600 transition-colors cursor-pointer" title="حذف القطعة من المخزن">
                <span class="material-symbols-outlined text-[17px]">delete</span>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
    syncSelectionUI(filtered);
  }

  function closeBulkActionsMenu() {
    const menu = document.getElementById('bulk-actions-menu');
    const btn = document.getElementById('bulk-actions-btn');
    if (menu) menu.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function syncSelectionUI(filteredListings = getFilteredListings()) {
    const visibleIds = filteredListings.map(item => item.id);
    const selectionState = getSelectionState(visibleIds, state.selectedListingIds);
    const selectAllBox = document.getElementById('select-all-listings');
    if (selectAllBox) {
      selectAllBox.checked = selectionState.allVisibleSelected;
      selectAllBox.indeterminate = selectionState.someVisibleSelected;
    }

    const bulkBtn = document.getElementById('bulk-actions-btn');
    const badge = document.getElementById('bulk-selected-count');
    const menuLabel = document.getElementById('bulk-menu-selection-label');
    const toggleSelectAllBtn = document.getElementById('bulk-menu-toggle-select-all');
    const hasSelection = selectionState.totalSelectedCount > 0;

    if (badge) {
      badge.textContent = String(selectionState.totalSelectedCount);
      badge.classList.toggle('hidden', !hasSelection);
    }
    if (bulkBtn) {
      bulkBtn.classList.toggle('bg-primary', hasSelection);
      bulkBtn.classList.toggle('text-white', hasSelection);
      bulkBtn.classList.toggle('border-primary', hasSelection);
      bulkBtn.classList.toggle('hover:bg-surface-dark', hasSelection);
      bulkBtn.classList.toggle('bg-surface-container-lowest', !hasSelection);
      bulkBtn.classList.toggle('text-on-surface', !hasSelection);
      bulkBtn.classList.toggle('border-border-strong', !hasSelection);
      bulkBtn.classList.toggle('hover:bg-surface-container', !hasSelection);
    }
    if (menuLabel) {
      menuLabel.textContent = hasSelection
        ? `تم تحديد ${selectionState.totalSelectedCount} قطعة`
        : 'لم يتم تحديد أي قطعة';
    }
    if (toggleSelectAllBtn) {
      toggleSelectAllBtn.classList.toggle('hidden', selectionState.totalVisibleCount === 0);
      toggleSelectAllBtn.textContent = selectionState.allVisibleSelected
        ? 'إلغاء التحديد'
        : `تحديد الكل (${selectionState.totalVisibleCount})`;
    }

    document.querySelectorAll('#bulk-actions-menu [data-bulk-action]').forEach(actionBtn => {
      actionBtn.disabled = !hasSelection || state.isBulkActionRunning;
    });
  }

  const bulkConfirmDialog = document.getElementById('seller-bulk-confirmation');
  const bulkConfirmForm = bulkConfirmDialog?.querySelector('form');
  const bulkConfirmTitle = document.getElementById('seller-bulk-confirmation-title');
  const bulkConfirmMessage = document.getElementById('seller-bulk-confirmation-message');
  const bulkConfirmSubmitBtn = document.getElementById('seller-bulk-confirm');
  const bulkConfirmCancelBtn = document.getElementById('seller-bulk-cancel');
  let pendingDeleteIds = null;

  function openDeleteConfirmationModal(ids = []) {
    if (!ids.length || !bulkConfirmDialog) return;
    pendingDeleteIds = [...ids];
    const count = ids.length;
    if (bulkConfirmTitle) {
      bulkConfirmTitle.textContent = count === 1 ? 'تأكيد حذف القطعة' : `تأكيد حذف ${count} قطعة`;
    }
    if (bulkConfirmMessage) {
      bulkConfirmMessage.textContent = count === 1
        ? 'هل أنت متأكد من حذف هذه القطعة نهائياً من مخزنك؟ لا يمكن التراجع عن هذا الإجراء.'
        : `هل أنت متأكد من حذف ${count} قطعة محددة نهائياً من مخزنك؟ لا يمكن التراجع عن هذا الإجراء.`;
    }
    if (bulkConfirmSubmitBtn) {
      bulkConfirmSubmitBtn.disabled = false;
      bulkConfirmSubmitBtn.textContent = count === 1 ? 'نعم، احذف القطعة' : `نعم، احذف (${count})`;
    }
    if (!bulkConfirmDialog.open) bulkConfirmDialog.showModal();
  }

  async function executeBulkAction(action) {
    if (state.isBulkActionRunning) return;
    const plan = planBulkListingAction({
      action,
      listings: state.allListings,
      selectedIds: state.selectedListingIds,
      trackInventory: state.sellerTrackInventory
    });

    if (plan.selectedCount === 0) {
      showToast('حدد قطعة واحدة على الأقل أولاً لتنفيذ الإجراء الجماعي.', 'error');
      return;
    }

    closeBulkActionsMenu();

    if (action === BULK_ACTIONS.DELETE) {
      openDeleteConfirmationModal(plan.targetIds);
      return;
    }

    if (action === BULK_ACTIONS.MAKE_AVAILABLE && plan.batches.length === 0) {
      showToast('القطع المحددة كميتها صفر بالمخزون. أضف كمية أولاً قبل تفعيل التوفر.', 'error');
      return;
    }

    const bulkBtn = document.getElementById('bulk-actions-btn');
    state.isBulkActionRunning = true;
    if (bulkBtn) bulkBtn.disabled = true;
    syncSelectionUI();

    try {
      for (const batch of plan.batches) {
        await bulkUpdateListings(batch.ids, batch.updates);
      }
      state.allListings = applyBulkActionLocally(state.allListings, plan);
      state.selectedListingIds.clear();
      updateKPIs();
      renderTable();

      if (action === BULK_ACTIONS.CONFIRM) {
        showToast(`تم اعتماد ونشر ${plan.selectedCount} قطعة بنجاح.`);
      } else if (action === BULK_ACTIONS.UNCONFIRM) {
        showToast(`تم إلغاء اعتماد ${plan.selectedCount} قطعة وإرجاعها للمراجعة.`);
      } else if (action === BULK_ACTIONS.MAKE_AVAILABLE) {
        const updatedCount = plan.targetIds.length;
        const skippedCount = plan.skippedIds.length;
        showToast(
          skippedCount > 0
            ? `تم إتاحة ${updatedCount} قطعة للبيع، وتخطي ${skippedCount} قطعة لعدم توفر كمية بالمخزون.`
            : `تم إتاحة ${updatedCount} قطعة للبيع في السوق بنجاح.`
        );
      } else if (action === BULK_ACTIONS.MAKE_UNAVAILABLE) {
        showToast(`تم تغيير حالة ${plan.selectedCount} قطعة إلى غير متوفر / محجوز.`);
      }
    } catch (err) {
      console.error('Bulk inventory action failed:', err);
      showToast('تعذر تنفيذ الإجراء الجماعي: ' + (err.message || ''), 'error');
      renderTable();
    } finally {
      state.isBulkActionRunning = false;
      if (bulkBtn) bulkBtn.disabled = false;
      syncSelectionUI();
    }
  }

  bulkConfirmCancelBtn?.addEventListener('click', () => {
    pendingDeleteIds = null;
    bulkConfirmDialog?.close();
  });
  bulkConfirmDialog?.addEventListener('click', event => {
    if (event.target === bulkConfirmDialog) {
      pendingDeleteIds = null;
      bulkConfirmDialog.close();
    }
  });
  bulkConfirmForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!pendingDeleteIds || pendingDeleteIds.length === 0 || state.isBulkActionRunning) return;
    const idsToDelete = [...pendingDeleteIds];
    state.isBulkActionRunning = true;
    if (bulkConfirmSubmitBtn) {
      bulkConfirmSubmitBtn.disabled = true;
      bulkConfirmSubmitBtn.textContent = 'جارٍ الحذف...';
    }
    try {
      const result = idsToDelete.length === 1
        ? (await deleteListing(idsToDelete[0]), { deletedIds: idsToDelete, deletedCount: 1, failedIds: [], hasOrderLinkedFailures: false })
        : await bulkDeleteListings(idsToDelete);

      const deletedSet = new Set(result.deletedIds);
      state.allListings = state.allListings.filter(item => !deletedSet.has(item.id));
      for (const id of deletedSet) state.selectedListingIds.delete(id);
      pendingDeleteIds = null;
      bulkConfirmDialog?.close();
      updateKPIs();
      renderTable();

      if (result.failedIds.length > 0 && result.hasOrderLinkedFailures) {
        showToast(
          result.deletedCount > 0
            ? `تم حذف ${result.deletedCount} قطعة، وتعذر حذف ${result.failedIds.length} قطعة لارتباطها بطلبات شراء قائمة.`
            : 'تعذر حذف القطع المحددة لارتباطها بطلبات شراء قائمة. يمكنك جعلها غير متوفرة بدلاً من الحذف.',
          result.deletedCount > 0 ? 'success' : 'error'
        );
      } else {
        showToast(
          result.deletedCount === 1
            ? 'تم حذف القطعة من المخزن بنجاح.'
            : `تم حذف ${result.deletedCount} قطعة من المخزن بنجاح.`
        );
      }
    } catch (err) {
      console.error('Delete listings failed:', err);
      const isOrderLinked = err?.code === '23503';
      showToast(
        isOrderLinked
          ? 'لا يمكن حذف هذه القطعة لارتباطها بطلب شراء قائم. يمكنك جعلها غير متوفرة بدلاً من الحذف.'
          : 'فشل حذف القطع: ' + (err.message || ''),
        'error'
      );
      bulkConfirmDialog?.close();
    } finally {
      state.isBulkActionRunning = false;
      pendingDeleteIds = null;
      if (bulkConfirmSubmitBtn) bulkConfirmSubmitBtn.disabled = false;
      syncSelectionUI();
    }
  });

  const inventoryPhotoCamera = document.getElementById('inventory-photo-camera');
  const inventoryPhotoBulkInput = document.getElementById('inventory-photo-bulk-input');
  const inventoryPhotoDropzone = document.getElementById('inventory-photo-dropzone');
  const inventoryPhotoAssignments = document.getElementById('inventory-photo-assignments');
  const inventoryPhotoSave = document.getElementById('inventory-photo-save');
  const inventoryPhotoFeedback = document.getElementById('inventory-photo-feedback');
  let inventoryPhotoTargetId = '';
  let inventoryPhotoBusy = false;
  let inventoryPhotoDrafts = [];

  function renderInventoryPhotoDrafts() {
    inventoryPhotoAssignments.innerHTML = inventoryPhotoDrafts.map((draft, index) => `
      <div class="flex flex-wrap items-center gap-2 rounded-lg bg-surface-container-low p-2">
        <img src="${escapeHtml(draft.preview)}" alt="" class="w-12 h-12 rounded-lg object-cover">
        <select data-photo-assignment="${index}" aria-label="اختر القطعة للصورة ${index + 1}" ${inventoryPhotoBusy ? 'disabled' : ''} class="min-h-[44px] flex-1 min-w-[180px] rounded-lg border border-outline-variant text-sm">
          <option value="">اختر القطعة</option>
          ${state.allListings.map(item => `<option value="${escapeHtml(item.id)}" ${draft.listingId === item.id ? 'selected' : ''}>${escapeHtml(item.partName || 'قطعة غيار')} — ${escapeHtml(formatVehicleDisplay({ make: item.make, model: item.model, year: item.year }) || item.id)}</option>`).join('')}
        </select>
        <button type="button" data-remove-photo-draft="${index}" class="min-h-[44px] min-w-[44px] rounded-lg text-error" aria-label="حذف الصورة">✕</button>
        ${draft.error ? `<p class="w-full text-xs font-bold text-error">${escapeHtml(draft.error)}</p>` : ''}
      </div>`).join('');
    inventoryPhotoSave.classList.toggle('hidden', inventoryPhotoDrafts.length === 0);
    inventoryPhotoSave.disabled = inventoryPhotoBusy;
  }

  function addInventoryPhotoDrafts(files) {
    const incoming = Array.from(files || []);
    const available = 20 - inventoryPhotoDrafts.length;
    if (incoming.length > available) {
      inventoryPhotoFeedback.textContent = 'يمكن اختيار 20 صورة كحد أقصى في المرة الواحدة.';
      return;
    }
    for (const file of incoming) {
      inventoryPhotoDrafts.push({ file, preview: URL.createObjectURL(file), listingId: '' });
    }
    inventoryPhotoFeedback.textContent = '';
    renderInventoryPhotoDrafts();
  }

  async function saveInventoryPhoto(listingId, file) {
    const item = state.allListings.find(listing => listing.id === listingId);
    if (!item) throw new Error('القطعة غير موجودة في المخزن.');
    const photos = getRealProductPhotos(item);
    if (photos.length >= 5) throw new Error('الحد الأقصى 5 صور للقطعة.');
    const url = await uploadListingPhoto(file);
    const updated = await addListingPhotoIfUnchanged(listingId, url);
    item.photoUrls = updated.photoUrls;
    item.updatedAt = updated.updatedAt;
    updateKPIs();
    renderTable();
  }

  inventoryPhotoCamera.addEventListener('change', async event => {
    const file = event.target.files?.[0];
    const id = inventoryPhotoTargetId;
    inventoryPhotoTargetId = '';
    event.target.value = '';
    if (!file || !id) return;
    inventoryPhotoBusy = true;
    try {
      showToast('جارٍ رفع صورة القطعة...', 'success');
      await saveInventoryPhoto(id, file);
      showToast('تم حفظ صورة القطعة.', 'success');
    } catch (err) {
      console.error('Could not save inventory photo:', err);
      showToast(err?.message || 'تعذر حفظ صورة القطعة.', 'error');
    } finally {
      inventoryPhotoBusy = false;
    }
  });
  inventoryPhotoBulkInput.addEventListener('change', event => {
    addInventoryPhotoDrafts(event.target.files);
    event.target.value = '';
  });
  inventoryPhotoDropzone.addEventListener('dragover', event => event.preventDefault());
  inventoryPhotoDropzone.addEventListener('drop', event => {
    event.preventDefault();
    if (!inventoryPhotoBusy) addInventoryPhotoDrafts(event.dataTransfer.files);
  });
  inventoryPhotoAssignments.addEventListener('change', event => {
    const index = Number(event.target.dataset.photoAssignment);
    if (Number.isInteger(index) && inventoryPhotoDrafts[index]) inventoryPhotoDrafts[index].listingId = event.target.value;
  });
  inventoryPhotoAssignments.addEventListener('click', event => {
    const button = event.target.closest('button[data-remove-photo-draft]');
    if (!button || inventoryPhotoBusy) return;
    const index = Number(button.dataset.removePhotoDraft);
    const [removed] = inventoryPhotoDrafts.splice(index, 1);
    if (removed) URL.revokeObjectURL(removed.preview);
    renderInventoryPhotoDrafts();
  });
  inventoryPhotoSave.addEventListener('click', async () => {
    if (inventoryPhotoBusy) return;
    if (inventoryPhotoDrafts.some(draft => !draft.listingId)) {
      inventoryPhotoFeedback.textContent = 'اختر قطعة لكل صورة قبل الحفظ.';
      return;
    }
    inventoryPhotoBusy = true;
    inventoryPhotoSave.disabled = true;
    inventoryPhotoBulkInput.disabled = true;
    inventoryPhotoFeedback.textContent = 'جارٍ حفظ الصور...';
    renderInventoryPhotoDrafts();
    const failed = [];
    for (const draft of inventoryPhotoDrafts) {
      try {
        await saveInventoryPhoto(draft.listingId, draft.file);
        URL.revokeObjectURL(draft.preview);
      } catch (err) {
        console.error('Could not save inventory photo:', err);
        draft.error = err?.message || 'تعذر حفظ الصورة.';
        failed.push(draft);
      }
    }
    inventoryPhotoDrafts = failed;
    inventoryPhotoBusy = false;
    inventoryPhotoBulkInput.disabled = false;
    inventoryPhotoFeedback.textContent = failed.length ? `تعذر حفظ ${failed.length} صورة. راجع الأخطاء ثم أعد المحاولة.` : 'تم حفظ كل الصور.';
    renderInventoryPhotoDrafts();
  });


  function renderTopViewed(){
    const el=document.getElementById('seller-top-viewed'); if(!el) return;
    const rows=(state.sellerViewStats?.perListing||[]).slice(0,5);
    el.innerHTML=rows.length?`<p class="font-black mb-1">أكتر قطع اتشافت</p>`+rows.map(({listingId,views})=>{const item=state.allListings.find(l=>l.id===listingId);return `<div class="flex justify-between border-b border-outline-variant py-1"><span>${escapeHtml(item?.partName||'قطعة')}</span><b dir="ltr">${Number(views).toLocaleString('en-US')} مشاهدة</b></div>`;}).join(''):'';
  }
  function renderLowStockAlerts(){
    // Alerts only exist while inventory management is on; with it off the
    // whole strip (badge + settings link) hides, threshold stays saved.
    const section=document.getElementById('seller-low-stock');
    if(section) section.classList.toggle('hidden',!state.sellerTrackInventory);
    const badge=document.getElementById('low-stock-badge');
    if(!state.sellerTrackInventory){ if(badge) badge.classList.add('hidden'); return; }
    const threshold=normalizeLowStockThreshold(state.currentSellerProfile?.lowStockThreshold);
    const low=findLowStockListings(state.allListings,threshold);
    if(badge){badge.textContent=String(low.length);badge.classList.toggle('hidden',!low.length);}
  }
  let fullEditId=null; let fullEditPhotos=[];
  const fe=id=>document.getElementById(id);
  function renderFullEditPhotos(){
    const wrap=fe('fe-photos'); if(!wrap) return;
    wrap.innerHTML=fullEditPhotos.map((url,i)=>`<span class="relative inline-block"><img src="${escapeHtml(url)}" alt="" class="w-20 h-20 rounded-xl object-cover border"><span class="absolute bottom-1 right-1 flex gap-1"><button type="button" data-fe-photo="up" data-i="${i}" class="bg-black/70 text-white rounded px-1 text-[11px]">↑</button><button type="button" data-fe-photo="down" data-i="${i}" class="bg-black/70 text-white rounded px-1 text-[11px]">↓</button><button type="button" data-fe-photo="remove" data-i="${i}" class="bg-red-700 text-white rounded px-1 text-[11px]">حذف</button></span></span>`).join('')||'<span class="text-xs text-on-surface-variant">مفيش صور</span>';
    wrap.querySelectorAll('[data-fe-photo]').forEach(b=>b.addEventListener('click',()=>{
      const i=Number(b.dataset.i);
      if(b.dataset.fePhoto==='remove') fullEditPhotos.splice(i,1);
      if(b.dataset.fePhoto==='up'&&i>0)[fullEditPhotos[i-1],fullEditPhotos[i]]=[fullEditPhotos[i],fullEditPhotos[i-1]];
      if(b.dataset.fePhoto==='down'&&i<fullEditPhotos.length-1)[fullEditPhotos[i+1],fullEditPhotos[i]]=[fullEditPhotos[i],fullEditPhotos[i+1]];
      renderFullEditPhotos();
    }));
  }
  async function openFullEdit(id){
    const item=state.allListings.find(l=>l.id===id); if(!item) return;
    fullEditId=id; fullEditPhotos=[...(getRealProductPhotos(item)||[])].slice(0,5);
    const set=(k,v)=>{const el=fe('fe-'+k); if(el) el.value=v??'';};
    ['partName','make','model','year','engineCC','category','subcategory','position','conditionGrade','manufacturerCountry','source','fitmentEvidence','deliveryTerms','returnTerms'].forEach(k=>set(k,item[k]));
    set('partType',item.partType||'used'); set('price',item.price>0?item.price:''); set('tradePrice','');
    set('quantity',item.quantity??1); set('warrantyDays',item.warrantyDays??'');
    fe('fe-trackInventory').checked=item.trackInventory!==false;
    fe('fe-isAvailable').checked=isItemAvailable(item);
    const rej=fe('full-edit-rejection');
    if(String(item.status).toLowerCase()==='rejected'){rej.textContent='سبب الرفض: '+(item.rejectionReason||'راجع بيانات القطعة');rej.classList.remove('hidden');fe('full-edit-submit').textContent='عدّل وابعت للمراجعة تاني';}
    else{rej.classList.add('hidden');fe('full-edit-submit').textContent='احفظ التعديلات';}
    fe('full-edit-error').classList.add('hidden'); renderFullEditPhotos();
    fe('full-edit-dialog').showModal();
    try{const prices=await fetchTradePrices([id]); if(prices[id]) set('tradePrice',prices[id]);}catch{}
  }
  fe('full-edit-close')?.addEventListener('click',()=>fe('full-edit-dialog').close());
  fe('fe-photo-input')?.addEventListener('change',async e=>{
    const file=e.target.files?.[0]; e.target.value=''; if(!file) return;
    if(fullEditPhotos.length>=5){showToast('الحد الأقصى ٥ صور.','error');return;}
    try{const url=await uploadListingPhoto(file,state.currentSellerId); fullEditPhotos.push(url); renderFullEditPhotos();}
    catch(err){showToast('تعذر رفع الصورة: '+(err?.message||''),'error');}
  });
  fe('full-edit-form')?.addEventListener('submit',async e=>{
    e.preventDefault(); if(!fullEditId) return;
    const val=k=>fe('fe-'+k).value.trim();
    const parsed=parseOptionalPrice(val('price'));
    if(!parsed.ok){showToast(parsed.error,'error');return;}
    const tradeRaw=val('tradePrice'); const tradePrice=tradeRaw===''?null:Number(tradeRaw);
    if(tradePrice!==null&&(!Number.isFinite(tradePrice)||tradePrice<=0)){showToast('سعر الورشة لازم يكون رقم أكبر من صفر أو سيبه فاضي.','error');return;}
    const quantity=Number(val('quantity'));
    if(!Number.isInteger(quantity)||quantity<0){showToast('أدخل كمية صحيحة.','error');return;}
    const btn=fe('full-edit-submit'); btn.disabled=true;
    try{
      const result=await updateListing(fullEditId,{
        partName:val('partName'),make:val('make'),model:val('model'),year:val('year'),engineCC:val('engineCC'),
        category:val('category'),subcategory:val('subcategory'),position:val('position'),partType:val('partType'),
        conditionGrade:val('conditionGrade'),manufacturerCountry:val('manufacturerCountry'),
        price:parsed.price,tradePrice,quantity,trackInventory:fe('fe-trackInventory').checked,
        isAvailable:fe('fe-isAvailable').checked,
        warrantyDays:val('warrantyDays')===''?null:Number(val('warrantyDays')),
        source:val('source'),fitmentEvidence:val('fitmentEvidence'),
        deliveryTerms:val('deliveryTerms'),returnTerms:val('returnTerms'),photoUrls:fullEditPhotos
      });
      fe('full-edit-dialog').close();
      showToast(result?.resubmitted?'اتبعتت للمراجعة تاني — هنعرفك أول ما تتقبل.':result?.sentToModeration?'اتحفظ التعديل والقطعة رجعت للمراجعة عشان البيانات الأساسية اتغيرت.':'اتحفظت التعديلات والقطعة لسه معروضة.');
      if(result?.tradePricePendingMigration) showToast('سعر الورشة هيتفعّل بعد تحديث قاعدة البيانات.','error');
      await loadInventory(state.currentSellerProfile);
    }catch(err){
      const el=fe('full-edit-error'); el.textContent='تعذر الحفظ: '+(err?.message||''); el.classList.remove('hidden');
    }finally{btn.disabled=false;}
  });

  // Event Delegation on Table
  const tbody = document.getElementById('inventory-table-body');
  if (tbody) {
    tbody.addEventListener('click', async (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      if (!id) return;

      if (action === 'full-edit') { openFullEdit(id); return; }
      if (action === 'clone-listing') {
        const item = state.allListings.find(listing => listing.id === id);
        if (!item) return;
        try {
          sessionStorage.setItem(WIZARD_CLONE_KEY, JSON.stringify(buildClonePrefill(item)));
        } catch { /* storage unavailable: open blank form */ }
        window.location.href = '/seller_product_creation?clone=1';
        return;
      }

      if (action === 'capture-photo') {
        if (inventoryPhotoBusy) return;
        const item = state.allListings.find(listing => listing.id === id);
        if (!item || getRealProductPhotos(item).length >= 5) {
          showToast('الحد الأقصى 5 صور للقطعة.', 'error');
          return;
        }
        inventoryPhotoTargetId = id;
        inventoryPhotoCamera.click();
        return;
      }

      // 1. Confirm Pending Listing (Seller or Admin)
      if (action === 'approve') {
        btn.disabled = true;
        btn.innerHTML = `<span class="material-symbols-outlined text-[14px] animate-spin">refresh</span> جاري النشر...`;
        try {
          const item = state.allListings.find(i => i.id === id);
          const hasStock = !state.sellerTrackInventory || (Number(item?.quantity ?? 1) - Number(item?.reservedQuantity || 0) > 0);
          await updateListing(id, { status: 'approved', isAvailable: hasStock });
          if (item) {
            item.status = 'approved';
            item.isAvailable = hasStock;
          }
          updateKPIs();
          renderTable();
          showToast('تم اعتماد القطعة بنجاح! تظهر الآن لجميع الزبائن في سوق الأصلي.');
        } catch (err) {
          console.error(err);
          showToast('حدث خطأ أثناء الاعتماد: ' + err.message, 'error');
          renderTable();
        }
      }

      // 1b. Unconfirm Approved Listing (return to pending)
      if (action === 'unconfirm') {
        btn.disabled = true;
        btn.innerHTML = `<span class="material-symbols-outlined text-[14px] animate-spin">refresh</span> جارٍ التحديث...`;
        try {
          const item = state.allListings.find(i => i.id === id);
          await updateListing(id, { status: 'pending' });
          if (item) {
            item.status = 'pending';
          }
          updateKPIs();
          renderTable();
          showToast('تم إلغاء اعتماد القطعة وإرجاعها لقائمة المراجعة.');
        } catch (err) {
          console.error(err);
          showToast('حدث خطأ أثناء إلغاء الاعتماد: ' + err.message, 'error');
          renderTable();
        }
      }

      if (action === 'edit-price') {
        const container = btn.parentElement;
        const input = container.querySelector('input[type="number"]');
        if (input) {
          input.disabled = false;
          input.classList.remove('bg-transparent', 'border-transparent');
          input.classList.add('bg-surface-container-lowest', 'border-outline-variant');
          input.focus();
          btn.classList.add('hidden');
          const saveBtn = container.querySelector(`button[data-action="save-price"]`);
          if (saveBtn) saveBtn.classList.remove('hidden');
        }
      }

      if (action === 'edit-quantity') {
        const container = btn.parentElement;
        const input = container.querySelector('input[type="number"]');
        if (input) {
          input.disabled = false;
          input.classList.remove('bg-transparent', 'border-transparent');
          input.classList.add('bg-surface-container-lowest', 'border-outline-variant');
          input.focus();
          btn.classList.add('hidden');
          const saveBtn = container.querySelector(`button[data-action="save-quantity"]`);
          if (saveBtn) saveBtn.classList.remove('hidden');
        }
      }

      // 2. Save Quick Price
      if (action === 'save-price') {
        const container = btn.parentElement;
        const input = container.querySelector('input[type="number"]');
        if (!input) return;
        const parsedPrice = parseOptionalPrice(input.value);
        if (!parsedPrice.ok) {
          showToast(parsedPrice.error, 'error');
          return;
        }
        const newPrice = parsedPrice.price;
        if (newPrice === null) {
          const item = state.allListings.find(i => i.id === id);
          if (!confirmMissingPrice([{ partName: item?.partName || '', price: null }], { lang: document.documentElement.lang === 'en' ? 'en' : 'ar' })) return;
        }
        btn.disabled = true;
        try {
          await updateListing(id, { price: newPrice });
          const item = state.allListings.find(i => i.id === id);
          if (item) item.price = newPrice;
          showToast(newPrice === null ? 'اتشال السعر — المشتري هيشوف «السعر عند التواصل».' : `تم تحديث سعر القطعة إلى ${newPrice.toLocaleString()} ج.م`);
          btn.disabled = false;

          if (input) {
            input.disabled = true;
            input.classList.add('bg-transparent', 'border-transparent');
            input.classList.remove('bg-surface-container-lowest', 'border-outline-variant');
          }
          btn.classList.add('hidden');
          const editBtn = container.querySelector(`button[data-action="edit-price"]`);
          if (editBtn) editBtn.classList.remove('hidden');
        } catch (err) {
          console.error(err);
          showToast('فشل حفظ السعر: ' + err.message, 'error');
          btn.disabled = false;
        }
      }

      if (action === 'save-quantity') {
        const container = btn.parentElement;
        const input = container.querySelector('input[type="number"]');
        const newQuantity = Number(input?.value);
        if (!Number.isInteger(newQuantity) || newQuantity < 0) {
          showToast('أدخل كمية صحيحة (صفر أو أكثر)', 'error');
          return;
        }
        btn.disabled = true;
        const originalButtonContent = btn.innerHTML;
        btn.innerHTML = '<span class="material-symbols-outlined text-[16px] animate-spin">refresh</span><span>جارٍ الحفظ...</span>';
        try {
          const item = state.allListings.find(listing => listing.id === id);
          const reservedQuantity = Number(item?.reservedQuantity || 0);
          if (newQuantity < reservedQuantity) {
            throw new Error(`لا يمكن خفض المخزون عن ${reservedQuantity} قطعة محجوزة لطلبات مقبولة.`);
          }
          const isAvailable = newQuantity - reservedQuantity > 0;
          await updateListing(id, { quantity: newQuantity, isAvailable });
          if (item) {
            item.quantity = newQuantity;
            item.isAvailable = isAvailable;
          }
          updateKPIs();
          renderTable();
          showToast(`تم تحديث المخزون إلى ${newQuantity} قطعة`);
        } catch (err) {
          console.error(err);
          showToast('فشل حفظ كمية المخزون: ' + err.message, 'error');
          btn.disabled = false;
          btn.innerHTML = originalButtonContent;
        }
      }

      // 3. Edit Part Type (New vs Imported Used) & Condition Grade
      if (action === 'edit-condition') {
        openEditConditionModal(id);
      }

      // 4. Delete Listing (via accessible in-app confirmation modal)
      if (action === 'delete') {
        openDeleteConfirmationModal([id]);
      }
    });

    // Edit Part Type & Condition Modal Wiring
    const editConditionDialog = document.getElementById('edit-condition-dialog');
    const editConditionForm = document.getElementById('edit-condition-form');
    const editConditionPartName = document.getElementById('edit-condition-part-name');
    const editPartTypeUsed = document.getElementById('edit-part-type-used');
    const editPartTypeNew = document.getElementById('edit-part-type-new');
    const editPartTypeUsedCard = document.getElementById('edit-part-type-used-card');
    const editPartTypeNewCard = document.getElementById('edit-part-type-new-card');
    const editConditionGradeWrap = document.getElementById('edit-condition-grade-wrap');
    const editCountryWrap = document.getElementById('edit-manufacturer-country-wrap');
    const editCountrySelect = document.getElementById('edit-manufacturer-country');
    const editCountryCustom = document.getElementById('edit-manufacturer-country-custom');
    const editEngineCCSelect = document.getElementById('edit-engine-cc');
    const editEngineCCHint = document.getElementById('edit-engine-cc-hint');
    const editConditionError = document.getElementById('edit-condition-error');
    const editConditionSubmit = document.getElementById('edit-condition-submit');
    let editingConditionListingId = null;
    let editEngineCCShowAll = false;

    if (editCountrySelect && editCountrySelect.options.length <= 1) {
      MANUFACTURER_COUNTRIES.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.value;
        opt.textContent = `${c.ar} (${c.en})`;
        editCountrySelect.appendChild(opt);
      });
      const otherOpt = document.createElement('option');
      otherOpt.value = '__other__';
      otherOpt.textContent = 'دولة أخرى (اكتبها يدوياً)...';
      editCountrySelect.appendChild(otherOpt);
    }

    function syncEditConditionUI() {
      const isNew = Boolean(editPartTypeNew?.checked);
      if (editPartTypeUsedCard) {
        editPartTypeUsedCard.className = isNew
          ? 'flex items-start gap-2.5 p-3 rounded-xl border border-outline-variant bg-surface-container-lowest cursor-pointer'
          : 'flex items-start gap-2.5 p-3 rounded-xl border-2 border-primary bg-primary/5 cursor-pointer';
      }
      if (editPartTypeNewCard) {
        editPartTypeNewCard.className = isNew
          ? 'flex items-start gap-2.5 p-3 rounded-xl border-2 border-blue-600 bg-blue-50/50 cursor-pointer'
          : 'flex items-start gap-2.5 p-3 rounded-xl border border-outline-variant bg-surface-container-lowest cursor-pointer';
      }
      editConditionGradeWrap?.classList.toggle('hidden', isNew);
      editCountryWrap?.classList.toggle('hidden', !isNew);
      const isCustom = isNew && editCountrySelect?.value === '__other__';
      editCountryCustom?.classList.toggle('hidden', !isCustom);
    }

    function refreshEditEngineCCOptions(item, selectedValue = null) {
      if (!editEngineCCSelect || !item) return;
      const lang = String(document.documentElement.lang || 'ar').toLowerCase().startsWith('en') ? 'en' : 'ar';
      const currentVal = selectedValue !== null
        ? (normalizeEngineCC(selectedValue) || 'all')
        : (normalizeEngineCC(item.engineCC) || 'all');
      populateEngineCCSelect(editEngineCCSelect, {
        make: item.make || '',
        model: item.model || '',
        value: currentVal,
        lang,
        includeAllOption: true,
        showAllCatalog: editEngineCCShowAll,
        includeShowAllOption: !editEngineCCShowAll
      });
      const isRecommended = isEngineCCRecommendedCategory(item.category);
      editEngineCCHint?.classList.toggle('hidden', !(isRecommended && (editEngineCCSelect.value === 'all' || !editEngineCCSelect.value)));
    }

    function openEditConditionModal(listingId) {
      const item = state.allListings.find(l => l.id === listingId);
      if (!item || !editConditionDialog) return;
      editingConditionListingId = listingId;
      editEngineCCShowAll = false;
      if (editConditionPartName) editConditionPartName.textContent = item.partName || '';
      if (editConditionError) {
        editConditionError.textContent = '';
        editConditionError.classList.add('hidden');
      }

      const parsed = parsePartCondition(item);
      if (parsed.partType === PART_TYPES.NEW) {
        if (editPartTypeNew) editPartTypeNew.checked = true;
        if (editPartTypeUsed) editPartTypeUsed.checked = false;
      } else {
        if (editPartTypeUsed) editPartTypeUsed.checked = true;
        if (editPartTypeNew) editPartTypeNew.checked = false;
      }

      const gradeToSelect = parsed.conditionGrade || 'good';
      document.querySelectorAll('input[name="edit-condition-grade"]').forEach(el => {
        el.checked = el.value === gradeToSelect;
      });

      const currentCountry = String(parsed.manufacturerCountry || '').trim();
      const matchedOpt = Array.from(editCountrySelect?.options || []).find(o => o.value === currentCountry);
      if (matchedOpt && editCountrySelect) {
        editCountrySelect.value = currentCountry;
        if (editCountryCustom) editCountryCustom.value = '';
      } else if (currentCountry && editCountrySelect) {
        editCountrySelect.value = '__other__';
        if (editCountryCustom) editCountryCustom.value = currentCountry;
      } else if (editCountrySelect) {
        editCountrySelect.value = '';
        if (editCountryCustom) editCountryCustom.value = '';
      }

      refreshEditEngineCCOptions(item);
      syncEditConditionUI();
      if (!editConditionDialog.open) editConditionDialog.showModal();
    }

    editPartTypeUsed?.addEventListener('change', syncEditConditionUI);
    editPartTypeNew?.addEventListener('change', syncEditConditionUI);
    editCountrySelect?.addEventListener('change', () => {
      syncEditConditionUI();
      if (editCountrySelect.value === '__other__') editCountryCustom?.focus();
    });
    editEngineCCSelect?.addEventListener('change', () => {
      const item = state.allListings.find(l => l.id === editingConditionListingId);
      if (editEngineCCSelect.value === ENGINE_CC_SHOW_ALL_SENTINEL) {
        editEngineCCShowAll = true;
        refreshEditEngineCCOptions(item, 'all');
        editEngineCCSelect.focus();
        return;
      }
      if (item && editEngineCCHint) {
        const isRecommended = isEngineCCRecommendedCategory(item.category);
        editEngineCCHint.classList.toggle('hidden', !(isRecommended && (editEngineCCSelect.value === 'all' || !editEngineCCSelect.value)));
      }
    });
    document.getElementById('edit-condition-close')?.addEventListener('click', () => editConditionDialog?.close());
    document.getElementById('edit-condition-cancel')?.addEventListener('click', () => editConditionDialog?.close());
    editConditionDialog?.addEventListener('click', e => {
      if (e.target === editConditionDialog) editConditionDialog.close();
    });

    editConditionForm?.addEventListener('submit', async e => {
      e.preventDefault();
      if (!editingConditionListingId) return;
      const partType = editPartTypeNew?.checked ? PART_TYPES.NEW : PART_TYPES.USED;
      const checkedGrade = document.querySelector('input[name="edit-condition-grade"]:checked');
      const conditionGrade = partType === PART_TYPES.USED ? (checkedGrade?.value || 'good') : null;
      const rawCountry = editCountrySelect?.value === '__other__'
        ? String(editCountryCustom?.value || '').trim()
        : String(editCountrySelect?.value || '').trim();
      const manufacturerCountry = partType === PART_TYPES.NEW ? rawCountry : '';
      const engineCC = normalizeEngineCC(editEngineCCSelect?.value) || 'all';

      const check = validatePartCondition({
        partType,
        conditionGrade,
        manufacturerCountry,
        requireGradeForUsed: true
      });
      if (!check.ok) {
        if (editConditionError) {
          editConditionError.textContent = check.error;
          editConditionError.classList.remove('hidden');
        }
        return;
      }

      if (editConditionError) editConditionError.classList.add('hidden');
      if (editConditionSubmit) {
        editConditionSubmit.disabled = true;
        editConditionSubmit.textContent = 'جارٍ الحفظ...';
      }
      try {
        await updateListing(editingConditionListingId, {
          partType: check.partType,
          conditionGrade: check.conditionGrade,
          manufacturerCountry: check.manufacturerCountry,
          engineCC
        });
        const item = state.allListings.find(l => l.id === editingConditionListingId);
        if (item) {
          item.partType = check.partType;
          item.conditionGrade = check.conditionGrade;
          item.manufacturerCountry = check.manufacturerCountry;
          item.engineCC = engineCC;
          item.condition = formatPartConditionForStorage(check);
        }
        renderTable();
        editConditionDialog?.close();
        showToast('تم تحديث بيانات وحالة القطعة بنجاح.');
      } catch (err) {
        if (editConditionError) {
          editConditionError.textContent = err?.message || 'تعذر تحديث نوع وحالة القطعة.';
          editConditionError.classList.remove('hidden');
        }
      } finally {
        if (editConditionSubmit) {
          editConditionSubmit.disabled = false;
          editConditionSubmit.textContent = 'حفظ التغييرات';
        }
      }
    });

    // Handle Master Checkbox Change
    const selectAllBox = document.getElementById('select-all-listings');
    if (selectAllBox) {
      selectAllBox.addEventListener('change', (e) => {
        const checked = e.target.checked;
        const filtered = getFilteredListings();
        filtered.forEach(item => {
          if (checked) state.selectedListingIds.add(item.id);
          else state.selectedListingIds.delete(item.id);
        });
        document.querySelectorAll('.listing-checkbox').forEach(cb => {
          cb.checked = checked;
          const row = cb.closest('tr');
          if (row) row.classList.toggle('bg-primary/5', checked);
        });
        syncSelectionUI(filtered);
      });
    }

    // Centralized Bulk Actions Dropdown Wiring
    const bulkActionsBtn = document.getElementById('bulk-actions-btn');
    const bulkActionsMenu = document.getElementById('bulk-actions-menu');
    const bulkToggleSelectAllBtn = document.getElementById('bulk-menu-toggle-select-all');
    if (bulkActionsBtn && bulkActionsMenu) {
      bulkActionsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpening = bulkActionsMenu.classList.contains('hidden');
        bulkActionsMenu.classList.toggle('hidden', !isOpening);
        bulkActionsBtn.setAttribute('aria-expanded', isOpening ? 'true' : 'false');
        if (isOpening) syncSelectionUI();
      });

      bulkActionsMenu.addEventListener('click', (e) => {
        const actionBtn = e.target.closest('button[data-bulk-action]');
        if (!actionBtn || actionBtn.disabled) return;
        executeBulkAction(actionBtn.dataset.bulkAction);
      });
    }
    if (bulkToggleSelectAllBtn) {
      bulkToggleSelectAllBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const filtered = getFilteredListings();
        const selectionState = getSelectionState(filtered.map(i => i.id), state.selectedListingIds);
        const shouldSelectAll = !selectionState.allVisibleSelected;
        filtered.forEach(item => {
          if (shouldSelectAll) state.selectedListingIds.add(item.id);
          else state.selectedListingIds.delete(item.id);
        });
        document.querySelectorAll('.listing-checkbox').forEach(cb => {
          cb.checked = shouldSelectAll;
          const row = cb.closest('tr');
          if (row) row.classList.toggle('bg-primary/5', shouldSelectAll);
        });
        syncSelectionUI(filtered);
      });
    }

    // Export Marked Products Button Handler
    const exportBtn = document.getElementById('export-csv-btn');
    if (exportBtn) {
      exportBtn.addEventListener('click', () => {
        let selectedListings = [];
        if (state.selectedListingIds.size > 0) {
          selectedListings = state.allListings.filter(item => state.selectedListingIds.has(item.id));
        } else {
          // If no products are marked, export all filtered listings
          selectedListings = getFilteredListings();
        }

        if (selectedListings.length === 0) {
          showToast('لا توجد قطع لتصديرها.', 'error');
          return;
        }

        const csvContent = exportListingsToCsv(selectedListings);
        const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `inventory_export_${new Date().toISOString().split('T')[0]}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        showToast(`تم تصدير ${selectedListings.length} قطعة بنجاح إلى ملف CSV`);
      });
    }

    // Handle Row Checkbox & Availability Select Changes
    tbody.addEventListener('change', async (e) => {
      const checkbox = e.target.closest('input.listing-checkbox');
      if (checkbox) {
        const id = checkbox.dataset.id;
        if (id) {
          if (checkbox.checked) state.selectedListingIds.add(id);
          else state.selectedListingIds.delete(id);
          const row = checkbox.closest('tr');
          if (row) row.classList.toggle('bg-primary/5', checkbox.checked);
          syncSelectionUI();
        }
        return;
      }

      const select = e.target.closest('select[data-action="toggle-availability"]');
      if (!select) return;
      const id = select.dataset.id;
      const isAvailable = select.value === 'true';
      const listing = state.allListings.find(item => item.id === id);
      if (state.sellerTrackInventory && isAvailable && Number(listing?.quantity ?? 1) - Number(listing?.reservedQuantity || 0) <= 0) {
        showToast('أضف كمية للمخزون قبل تفعيل التوفر', 'error');
        renderTable();
        return;
      }
      select.disabled = true;
      try {
        await updateListing(id, { isAvailable });
        const item = state.allListings.find(i => i.id === id);
        if (item) item.isAvailable = isAvailable;
        updateKPIs();
        renderTable();
        showToast(isAvailable ? 'تم تفعيل توفر القطعة للبيع في السوق' : 'تم تغيير حالة القطعة إلى غير متوفر / محجوز');
      } catch (err) {
        console.error(err);
        showToast('فشل تحديث حالة التوفر: ' + err.message, 'error');
        renderTable();
      }
    });
  }

  document.getElementById('seller-track-inventory-toggle')?.addEventListener('change', async event => {
    const toggle = event.currentTarget;
    const enabled = Boolean(toggle.checked);
    toggle.disabled = true;
    try {
      await setSellerInventoryTracking(enabled, auth.currentUser?.uid);
      state.allListings.forEach(item => {
        item.trackInventory = enabled;
        if (enabled && item.isAvailable !== false && Number(item.quantity ?? 0) <= 0) {
          item.quantity = 1;
        }
      });
      applyInventoryTrackingMode(enabled);
      updateKPIs();
      renderTable();
      showToast(enabled
        ? 'تم تفعيل إدارة الكميات والمخزون لكل قطعة.'
        : 'تم إيقاف إدارة الكميات. يمكنك الآن تحديد حالة القطعة (معروض للبيع / غير متوفر) مباشرة.');
    } catch (err) {
      console.error('Failed to toggle inventory tracking:', err);
      toggle.checked = !enabled;
      showToast('تعذر تحديث إعداد المخزون: ' + (err.message || ''), 'error');
    } finally {
      toggle.disabled = false;
    }
  });


  // Filter Event Listeners (debounced search prevents per-keystroke table DOM rebuilds)
  let inventorySearchTimer = null;
  document.getElementById('inventory-search-input')?.addEventListener('input', () => {
    if (inventorySearchTimer !== null) clearTimeout(inventorySearchTimer);
    inventorySearchTimer = setTimeout(() => {
      inventorySearchTimer = null;
      state.inventoryPage = 1;
      renderTable();
    }, 150);
  });
  const inventoryMakeEl = document.getElementById('inventory-make-select');
  if (inventoryMakeEl) {
    mountVehicleCombobox(inventoryMakeEl, {
      type: 'make',
      allowAll: true,
      variant: 'compact',
      onSelect: () => {
        state.inventoryPage = 1;
        renderTable();
      }
    });
  }
  document.getElementById('inventory-make-select')?.addEventListener('change', () => {
    state.inventoryPage = 1;
    renderTable();
  });

  // Status Filter Tabs
  document.querySelectorAll('.status-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.status-tab-btn').forEach(b => {
        b.classList.remove('bg-primary', 'text-white');
        b.classList.add('bg-surface-container', 'text-on-surface');
      });
      btn.classList.remove('bg-surface-container', 'text-on-surface');
      btn.classList.add('bg-primary', 'text-white');

      state.currentStatusFilter = btn.dataset.statusFilter;
      state.inventoryPage = 1;
      renderTable();
    });
  });


  return {
    getFilteredListings,
    renderTable,
    closeBulkActionsMenu,
    syncSelectionUI,
    renderTopViewed,
    renderLowStockAlerts,
    openFullEdit,
    renderFullEditPhotos
  };

}
