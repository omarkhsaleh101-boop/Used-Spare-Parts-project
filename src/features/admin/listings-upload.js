import { invalidateApprovedListingsCache, uploadListingPhoto } from '/src/features/listings/listings-api.js';
import { supabase } from '/src/features/auth/auth-api.js';
import { escapeHtml, sanitizeImageUrl } from '/src/shared/lib/html-utils.js';
import { getAllMakes, getModelsForMake } from '/src/features/listings/vehicle-catalog.js';
import {
  ADMIN_CATEGORY_OPTIONS,
  ADMIN_MAX_LISTING_PHOTOS,
  buildAdminBulkTemplateCsv,
  formatEgpAmount,
  parseAdminBulkCsv,
  sanitizeListingPhotoUrls,
  validateAdminListingDraft
} from '/src/features/admin/admin-helpers.js';
import {
  POSITION_TYPES,
  formatPartWithPosition,
  getCategoryParts,
  getPartPositionType,
  getPositionOptions
} from '/src/shared/lib/product-categories.js';
import {
  ENGINE_CC_SHOW_ALL_SENTINEL,
  normalizeEngineCC
} from '/src/data/engineDisplacements.js';

export function createListingsUploadModule({
  state,
  adminApiFetch,
  showToast,
  logAuditAction,
  loadAuditLogs,
  renderOverview,
  renderAuditLogTable,
  renderListingsTable,
  populateSellerSelectors,
  renderSellersDirectory,
  refreshSupplyModeration,
  openDialog,
  closeDialog,
  populateAdminEngineCCDropdown
}) {
  let adminAutoPartTitle = '';

  function updateAdminSinglePositionOptions(selectedPosition = '') {
    const catVal = document.getElementById('admin-single-category')?.value || '';
    const subVal = document.getElementById('admin-single-subcategory')?.value || '';
    const posWrap = document.getElementById('admin-single-position-wrap');
    const posSelect = document.getElementById('admin-single-position');
    if (!posWrap || !posSelect) return;

    const posType = subVal ? getPartPositionType(subVal, catVal) : POSITION_TYPES.NONE;
    if (!posType || posType === POSITION_TYPES.NONE) {
      posSelect.innerHTML = '<option value="">Not applicable</option>';
      posSelect.value = '';
      posSelect.disabled = true;
      posSelect.required = false;
      posWrap.classList.add('hidden');
      return;
    }

    const options = getPositionOptions(posType);
    posSelect.innerHTML = [
      '<option value="">Select position / side...</option>',
      ...options.map((opt) => `<option value="${escapeHtml(opt.id)}">${escapeHtml(`${opt.en} (${opt.ar})`)}</option>`)
    ].join('');
    posSelect.disabled = false;
    posSelect.required = true;
    posSelect.value = selectedPosition && options.some((o) => o.id === selectedPosition) ? selectedPosition : '';
    posWrap.classList.remove('hidden');
  }

  function updateAdminSingleSubcategoryOptions(selectedSub = '', selectedPosition = '') {
    const catVal = document.getElementById('admin-single-category')?.value || '';
    const subSelect = document.getElementById('admin-single-subcategory');
    if (!subSelect) return;
    const parts = catVal ? getCategoryParts(catVal) : [];
    if (!parts.length) {
      subSelect.innerHTML = '<option value="">Select category first...</option>';
      subSelect.value = '';
      subSelect.disabled = true;
      updateAdminSinglePositionOptions('');
      return;
    }
    subSelect.innerHTML = [
      '<option value="">Select part...</option>',
      ...parts.map((part) => `<option value="${escapeHtml(part.name_ar)}">${escapeHtml(`${part.name_en} (${part.name_ar})`)}</option>`)
    ].join('');
    subSelect.disabled = false;
    subSelect.value = selectedSub && parts.some((p) => p.name_ar === selectedSub) ? selectedSub : '';
    updateAdminSinglePositionOptions(selectedPosition);
  }

  function syncAdminAutoPartName() {
    const partNameInput = document.getElementById('admin-single-part-name');
    const subVal = document.getElementById('admin-single-subcategory')?.value || '';
    const posVal = document.getElementById('admin-single-position')?.value || '';
    if (!partNameInput || !subVal) return;
    const current = partNameInput.value.trim();
    if (!current || current === adminAutoPartTitle) {
      const nextTitle = formatPartWithPosition(subVal, posVal, 'ar');
      partNameInput.value = nextTitle;
      adminAutoPartTitle = nextTitle;
    }
  }

  function initAdminUploadCatalogOptions() {
    const categorySelect = document.getElementById('admin-single-category');
    if (categorySelect) {
      categorySelect.innerHTML = [
        '<option value="">Select category...</option>',
        ...ADMIN_CATEGORY_OPTIONS.map(opt => `<option value="${escapeHtml(opt.value)}">${escapeHtml(`${opt.label} (${opt.value})`)}</option>`)
      ].join('');
    }
    updateAdminSingleSubcategoryOptions('', '');

    const makesList = document.getElementById('admin-upload-makes-list');
    if (makesList) {
      try {
        const makes = getAllMakes() || [];
        makesList.innerHTML = makes
          .map(m => `<option value="${escapeHtml(m.en || m.name_en || m.name || m.slug || '')}"></option>`)
          .join('');
      } catch {
        // Non-fatal if vehicle catalog fails to hydrate
      }
    }
  }

  function updateAdminUploadModelsList(makeQuery) {
    const modelsList = document.getElementById('admin-upload-models-list');
    if (!modelsList) return;
    try {
      const models = getModelsForMake(makeQuery) || [];
      modelsList.innerHTML = models
        .map(m => `<option value="${escapeHtml(m.en || m.name_en || m.name || m.slug || '')}"></option>`)
        .join('');
    } catch {
      modelsList.innerHTML = '';
    }
  }

  function syncUploadSellerWarning() {
    const select = document.getElementById('admin-upload-seller-select');
    const warning = document.getElementById('admin-upload-seller-warning');
    if (!select || !warning) return;
    const seller = state.sellers.find(s => s.id === select.value);
    warning.classList.toggle('hidden', !seller?.isSuspended);
  }

  function setAdminUploadMode(mode = 'single') {
    const next = mode === 'bulk' ? 'bulk' : 'single';
    state.uploadMode = next;
    const isBulk = next === 'bulk';
    const singleTab = document.getElementById('admin-upload-mode-single');
    const bulkTab = document.getElementById('admin-upload-mode-bulk');
    const singleForm = document.getElementById('admin-single-upload-form');
    const bulkForm = document.getElementById('admin-bulk-upload-form');

    singleForm?.classList.toggle('hidden', isBulk);
    bulkForm?.classList.toggle('hidden', !isBulk);

    if (singleTab) {
      singleTab.setAttribute('aria-selected', String(!isBulk));
      singleTab.classList.toggle('bg-white', !isBulk);
      singleTab.classList.toggle('text-neutral-900', !isBulk);
      singleTab.classList.toggle('font-semibold', !isBulk);
      singleTab.classList.toggle('shadow-sm', !isBulk);
      singleTab.classList.toggle('text-neutral-600', isBulk);
      singleTab.classList.toggle('font-medium', isBulk);
    }
    if (bulkTab) {
      bulkTab.setAttribute('aria-selected', String(isBulk));
      bulkTab.classList.toggle('bg-white', isBulk);
      bulkTab.classList.toggle('text-neutral-900', isBulk);
      bulkTab.classList.toggle('font-semibold', isBulk);
      bulkTab.classList.toggle('shadow-sm', isBulk);
      bulkTab.classList.toggle('text-neutral-600', !isBulk);
      bulkTab.classList.toggle('font-medium', !isBulk);
    }
  }

  function renderUploadPhotoPreviews() {
    const container = document.getElementById('admin-upload-photo-previews');
    if (!container) return;
    if (state.uploadPhotoUrls.length === 0) {
      container.innerHTML = '';
      container.classList.add('hidden');
      container.classList.remove('flex');
      return;
    }
    container.classList.remove('hidden');
    container.classList.add('flex');
    container.innerHTML = state.uploadPhotoUrls.map((url, idx) => `
      <div class="relative w-16 h-16 rounded-lg overflow-hidden border border-neutral-200 bg-neutral-100">
        <img src="${escapeHtml(sanitizeImageUrl(url, '/seller-app-icon.svg'))}" alt="Uploaded part photo ${idx + 1}" class="w-full h-full object-cover">
        <button type="button" data-remove-upload-photo="${idx}" aria-label="Remove photo ${idx + 1}" class="absolute top-0.5 right-0.5 h-5 w-5 rounded bg-black/75 text-white flex items-center justify-center hover:bg-red-700 cursor-pointer">
          <span class="material-symbols-outlined text-[13px]" aria-hidden="true">close</span>
        </button>
      </div>
    `).join('');
  }

  function openAdminUploadModal({ sellerId = '', mode = 'single', make = '', model = '', year = '' } = {}) {
    if (state.adminRole !== 'super_admin') {
      showToast('Only the super administrator can upload products on behalf of sellers.', 'error');
      return;
    }
    populateSellerSelectors();

    const singleForm = document.getElementById('admin-single-upload-form');
    singleForm?.reset();
    adminAutoPartTitle = '';
    updateAdminSingleSubcategoryOptions('', '');
    const bulkForm = document.getElementById('admin-bulk-upload-form');
    bulkForm?.reset();

    if (make) {
      const makeInput = document.getElementById('admin-single-make');
      if (makeInput) makeInput.value = make;
      updateAdminUploadModelsList(make);
    }
    if (model) {
      const modelInput = document.getElementById('admin-single-model');
      if (modelInput) modelInput.value = model;
    }
    if (year) {
      const yearInput = document.getElementById('admin-single-year');
      if (yearInput) yearInput.value = year;
    }
    const singleCCEl = document.getElementById('admin-single-engine-cc');
    if (singleCCEl) {
      singleCCEl.dataset.showAllCatalog = 'false';
      populateAdminEngineCCDropdown(singleCCEl, {
        make: make || '',
        model: model || '',
        value: 'all',
        showAllCatalog: false
      });
    }

    state.uploadPhotoUrls = [];
    renderUploadPhotoPreviews();
    const photoStatus = document.getElementById('admin-upload-photo-status');
    if (photoStatus) photoStatus.textContent = 'Upload image files or paste image URLs below';

    state.bulkParsed = { validItems: [], errors: [], totalRows: 0 };
    renderBulkPreview();

    const sellerSelect = document.getElementById('admin-upload-seller-select');
    if (sellerSelect) {
      if (sellerId && state.sellers.some(s => s.id === sellerId)) {
        sellerSelect.value = sellerId;
      } else if (!sellerSelect.value && state.listingSellerFilter !== 'all') {
        sellerSelect.value = state.listingSellerFilter;
      }
      syncUploadSellerWarning();
    }

    const statusSelect = document.getElementById('admin-upload-status');
    if (statusSelect) statusSelect.value = 'approved';

    setAdminUploadMode(mode);
    openDialog('admin-upload-dialog');
  }

  function renderBulkPreview() {
    const summaryBox = document.getElementById('admin-bulk-summary');
    const summaryText = document.getElementById('admin-bulk-summary-text');
    const errorsBox = document.getElementById('admin-bulk-errors-box');
    const errorsList = document.getElementById('admin-bulk-errors-list');
    const previewWrap = document.getElementById('admin-bulk-preview-wrap');
    const previewTbody = document.getElementById('admin-bulk-preview-tbody');
    const submitBtn = document.getElementById('admin-bulk-submit-btn');
    const submitLabel = document.getElementById('admin-bulk-submit-label');

    const { validItems, errors, totalRows } = state.bulkParsed;
    const hasInput = totalRows > 0 || errors.length > 0;

    if (summaryBox) {
      summaryBox.classList.toggle('hidden', !hasInput);
      summaryBox.classList.toggle('flex', hasInput);
    }
    if (summaryText) {
      summaryText.textContent = `${validItems.length} valid product(s) ready · ${errors.length} error(s) · ${totalRows} row(s) scanned`;
    }

    if (errorsBox && errorsList) {
      errorsBox.classList.toggle('hidden', errors.length === 0);
      if (errors.length > 0) {
        const shown = errors.slice(0, 15).map(e => `<li>Row ${escapeHtml(String(e.rowNumber))}: ${escapeHtml(e.error)}</li>`);
        if (errors.length > 15) {
          shown.push(`<li class="font-semibold">...and ${errors.length - 15} more validation error(s).</li>`);
        }
        errorsList.innerHTML = shown.join('');
      } else {
        errorsList.innerHTML = '';
      }
    }

    if (previewWrap && previewTbody) {
      previewWrap.classList.toggle('hidden', validItems.length === 0);
      if (validItems.length > 0) {
        previewTbody.innerHTML = validItems.slice(0, 15).map(entry => {
          const d = entry.draft;
          const vehicle = [d.make, d.model, d.year].filter(Boolean).join(' · ');
          return `
            <tr>
              <td class="px-3 py-1.5 font-mono text-neutral-500 tabular-nums">${escapeHtml(String(entry.rowNumber))}</td>
              <td class="px-3 py-1.5 font-semibold text-neutral-900">${escapeHtml(d.partName)}</td>
              <td class="px-3 py-1.5 text-neutral-600">${escapeHtml(vehicle)}</td>
              <td class="px-3 py-1.5 font-semibold text-neutral-900 tabular-nums">${escapeHtml(formatEgpAmount(d.price))}</td>
              <td class="px-3 py-1.5 text-neutral-600 tabular-nums">${escapeHtml(String(d.quantity))}</td>
            </tr>
          `;
        }).join('');
        if (validItems.length > 15) {
          previewTbody.innerHTML += `
            <tr class="bg-neutral-50">
              <td colspan="5" class="px-3 py-2 text-center text-[11px] font-medium text-neutral-500">
                Showing first 15 of ${validItems.length} valid products...
              </td>
            </tr>
          `;
        }
      } else {
        previewTbody.innerHTML = '';
      }
    }

    if (submitBtn) submitBtn.disabled = validItems.length === 0;
    if (submitLabel) {
      submitLabel.textContent = validItems.length > 0
        ? `Import ${validItems.length} Product${validItems.length === 1 ? '' : 's'} for Seller`
        : 'Import Valid Products';
    }
  }

  function updateBulkCsvPreview() {
    const rawText = document.getElementById('admin-bulk-csv-text')?.value || '';
    const defaultStatus = document.getElementById('admin-upload-status')?.value || 'approved';
    state.bulkParsed = parseAdminBulkCsv(rawText, { defaultStatus });
    renderBulkPreview();
  }

  function buildClientFallbackSellerRow(validatedListing, seller) {
    const location = [seller.governorate, seller.area].filter(Boolean).join(' - ') || seller.address || '';
    const nowIso = new Date().toISOString();
    return {
      ...validatedListing,
      seller_id: seller.id,
      seller_profile_id: seller.id,
      seller_name: String(seller.storeName || seller.sellerName || 'Seller').trim().slice(0, 200),
      seller_contact: String(seller.phone || '').trim().slice(0, 60),
      seller_location: String(location).trim().slice(0, 200),
      track_inventory: Boolean(seller.trackInventory),
      reserved_quantity: 0,
      rejection_reason: null,
      created_at: nowIso,
      updated_at: nowIso
    };
  }

  function bumpSellerListingCounts(sellerId, insertedListings) {
    const seller = state.sellers.find(s => s.id === sellerId);
    if (!seller || !Array.isArray(insertedListings)) return;
    for (const item of insertedListings) {
      seller.listingCount = Number(seller.listingCount || 0) + 1;
      const st = String(item.status || 'pending').toLowerCase();
      if (st === 'approved') {
        seller.approvedListings = Number(seller.approvedListings || 0) + 1;
        if (item.is_available !== false) {
          seller.activeListings = Number(seller.activeListings || 0) + 1;
        }
      } else if (st === 'rejected') {
        seller.rejectedListings = Number(seller.rejectedListings || 0) + 1;
      } else {
        seller.pendingListings = Number(seller.pendingListings || 0) + 1;
      }
      if (item.updated_at || item.created_at) {
        seller.lastActivityAt = item.updated_at || item.created_at;
      }
    }
  }

  async function submitAdminSingleUpload() {
    if (state.adminRole !== 'super_admin') {
      showToast('Super administrator privileges are required.', 'error');
      return;
    }
    const sellerId = document.getElementById('admin-upload-seller-select')?.value || '';
    const seller = state.sellers.find(s => s.id === sellerId);
    if (!seller) {
      showToast('Please select a target seller account first.', 'error');
      document.getElementById('admin-upload-seller-select')?.focus();
      return;
    }

    const status = document.getElementById('admin-upload-status')?.value === 'pending' ? 'pending' : 'approved';
    const pastedUrls = sanitizeListingPhotoUrls(document.getElementById('admin-upload-photo-urls')?.value || '');
    const mergedPhotos = sanitizeListingPhotoUrls([...state.uploadPhotoUrls, ...pastedUrls]);

    const draftPayload = {
      sellerId,
      status,
      partName: document.getElementById('admin-single-part-name')?.value || '',
      partNumber: document.getElementById('admin-single-part-number')?.value || '',
      make: document.getElementById('admin-single-make')?.value || '',
      model: document.getElementById('admin-single-model')?.value || '',
      year: document.getElementById('admin-single-year')?.value || '',
      engineCC: normalizeEngineCC(document.getElementById('admin-single-engine-cc')?.value) || 'all',
      category: document.getElementById('admin-single-category')?.value || '',
      subcategory: document.getElementById('admin-single-subcategory')?.value || '',
      position: document.getElementById('admin-single-position')?.disabled
        ? null
        : (document.getElementById('admin-single-position')?.value || null),
      source: document.getElementById('admin-single-source')?.value || '',
      price: document.getElementById('admin-single-price')?.value || '0',
      quantity: document.getElementById('admin-single-quantity')?.value || '1',
      warrantyDays: document.getElementById('admin-single-warranty')?.value || '14',
      deliveryTerms: document.getElementById('admin-single-delivery')?.value || '',
      photoUrls: mergedPhotos
    };

    const validated = validateAdminListingDraft(draftPayload, { defaultStatus: status });
    if (!validated.ok) {
      showToast(validated.error, 'error');
      return;
    }

    const submitBtn = document.getElementById('admin-single-submit-btn');
    if (submitBtn) submitBtn.disabled = true;

    try {
      let createdListing = null;
      try {
        const res = await adminApiFetch('/api/admin/listings', {
          method: 'POST',
          body: draftPayload
        });
        createdListing = res?.listing || null;
        await loadAuditLogs();
        renderAuditLogTable();
      } catch (apiErr) {
        if (apiErr?.status !== 503) throw apiErr;
        const fallbackRow = buildClientFallbackSellerRow(validated.listing, seller);
        const { data: inserted, error: rlsErr } = await supabase
          .from('listings')
          .insert(fallbackRow)
          .select('*')
          .single();
        if (rlsErr) throw new Error(rlsErr.message || 'Could not insert listing.');
        createdListing = inserted || fallbackRow;
        await logAuditAction('listing.admin_create', 'listing', createdListing.id || sellerId, {
          sellerId,
          storeName: seller.storeName || seller.sellerName || '',
          partName: createdListing.part_name,
          status: createdListing.status
        });
      }

      if (createdListing) {
        state.listings.unshift(createdListing);
        bumpSellerListingCounts(sellerId, [createdListing]);
      }
      state.listingsPage = 1;
      invalidateApprovedListingsCache();
      closeDialog('admin-upload-dialog');
      renderOverview();
      renderListingsTable();
      renderSellersDirectory();
      refreshSupplyModeration();
      showToast(`Published "${validated.listing.part_name}" for ${seller.storeName || seller.sellerName || 'seller'}.`, 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to upload product.', 'error');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  async function submitAdminBulkUpload() {
    if (state.adminRole !== 'super_admin') {
      showToast('Super administrator privileges are required.', 'error');
      return;
    }
    const sellerId = document.getElementById('admin-upload-seller-select')?.value || '';
    const seller = state.sellers.find(s => s.id === sellerId);
    if (!seller) {
      showToast('Please select a target seller account first.', 'error');
      document.getElementById('admin-upload-seller-select')?.focus();
      return;
    }

    updateBulkCsvPreview();
    const { validItems } = state.bulkParsed;
    if (validItems.length === 0) {
      showToast('Add at least one valid CSV row before importing.', 'error');
      return;
    }

    const status = document.getElementById('admin-upload-status')?.value === 'pending' ? 'pending' : 'approved';
    const itemsPayload = validItems.map(entry => ({ ...entry.draft, status }));

    const submitBtn = document.getElementById('admin-bulk-submit-btn');
    const submitLabel = document.getElementById('admin-bulk-submit-label');
    if (submitBtn) submitBtn.disabled = true;
    if (submitLabel) submitLabel.textContent = `Importing ${itemsPayload.length} products...`;

    try {
      let insertedListings = [];
      try {
        const res = await adminApiFetch('/api/admin/listings/bulk', {
          method: 'POST',
          body: { sellerId, status, items: itemsPayload }
        });
        insertedListings = Array.isArray(res?.listings) ? res.listings : [];
        await loadAuditLogs();
        renderAuditLogTable();
      } catch (apiErr) {
        if (apiErr?.status !== 503) throw apiErr;
        const rows = itemsPayload.map(draft => {
          const checked = validateAdminListingDraft(draft, { defaultStatus: status });
          return buildClientFallbackSellerRow(checked.listing, seller);
        });
        for (let offset = 0; offset < rows.length; offset += 100) {
          const chunk = rows.slice(offset, offset + 100);
          const { data: chunkData, error: chunkErr } = await supabase
            .from('listings')
            .insert(chunk)
            .select('*');
          if (chunkErr) throw new Error(chunkErr.message || 'Bulk insert failed.');
          insertedListings.push(...(Array.isArray(chunkData) ? chunkData : chunk));
        }
        await logAuditAction('listing.admin_bulk_import', 'seller', sellerId, {
          sellerId,
          storeName: seller.storeName || seller.sellerName || '',
          importedCount: insertedListings.length,
          status
        });
      }

      if (insertedListings.length > 0) {
        state.listings = [...insertedListings, ...state.listings];
        bumpSellerListingCounts(sellerId, insertedListings);
      }
      state.listingsPage = 1;
      invalidateApprovedListingsCache();
      closeDialog('admin-upload-dialog');
      renderOverview();
      renderListingsTable();
      renderSellersDirectory();
      refreshSupplyModeration();
      showToast(
        `Imported ${insertedListings.length} product(s) for ${seller.storeName || seller.sellerName || 'seller'}.`,
        'success'
      );
    } catch (err) {
      showToast(err?.message || 'Bulk product import failed.', 'error');
    } finally {
      if (submitBtn) submitBtn.disabled = state.bulkParsed.validItems.length === 0;
      renderBulkPreview();
    }
  }

  function downloadAdminBulkTemplate() {
    const csv = buildAdminBulkTemplateCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'souq-al-asli-bulk-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // ---------------------------------------------------------------------------
  // Event Wiring
  // ---------------------------------------------------------------------------


  function wireEvents() {
    // Super Admin Upload Modal Triggers, Mode Switch, Photo Upload, Single & Bulk Forms
    initAdminUploadCatalogOptions();

    document.getElementById('open-admin-upload-btn')?.addEventListener('click', () => {
      openAdminUploadModal({ mode: 'single' });
    });
    document.getElementById('sellers-open-upload-btn')?.addEventListener('click', () => {
      openAdminUploadModal({ mode: 'single' });
    });
    document.getElementById('admin-upload-seller-select')?.addEventListener('change', syncUploadSellerWarning);
    document.getElementById('admin-upload-status')?.addEventListener('change', () => {
      if (state.uploadMode === 'bulk') updateBulkCsvPreview();
    });
    document.getElementById('admin-upload-mode-single')?.addEventListener('click', () => setAdminUploadMode('single'));
    document.getElementById('admin-upload-mode-bulk')?.addEventListener('click', () => {
      setAdminUploadMode('bulk');
      updateBulkCsvPreview();
    });
    const refreshAdminSingleEngineCC = () => {
      const ccEl = document.getElementById('admin-single-engine-cc');
      if (!ccEl) return;
      populateAdminEngineCCDropdown(ccEl, {
        make: document.getElementById('admin-single-make')?.value || '',
        model: document.getElementById('admin-single-model')?.value || '',
        value: ccEl.value === ENGINE_CC_SHOW_ALL_SENTINEL ? 'all' : (ccEl.value || 'all'),
        showAllCatalog: ccEl.dataset.showAllCatalog === 'true'
      });
    };
    document.getElementById('admin-single-make')?.addEventListener('input', e => {
      updateAdminUploadModelsList(e.target.value);
      const ccEl = document.getElementById('admin-single-engine-cc');
      if (ccEl) ccEl.dataset.showAllCatalog = 'false';
      refreshAdminSingleEngineCC();
    });
    document.getElementById('admin-single-model')?.addEventListener('input', () => {
      const ccEl = document.getElementById('admin-single-engine-cc');
      if (ccEl) ccEl.dataset.showAllCatalog = 'false';
      refreshAdminSingleEngineCC();
    });
    document.getElementById('admin-single-engine-cc')?.addEventListener('change', e => {
      const ccEl = e.target;
      if (ccEl.value === ENGINE_CC_SHOW_ALL_SENTINEL) {
        ccEl.dataset.showAllCatalog = 'true';
        refreshAdminSingleEngineCC();
        ccEl.focus();
      }
    });
    document.getElementById('admin-single-category')?.addEventListener('change', () => {
      updateAdminSingleSubcategoryOptions('', '');
    });
    document.getElementById('admin-single-subcategory')?.addEventListener('change', () => {
      updateAdminSinglePositionOptions('');
      syncAdminAutoPartName();
    });
    document.getElementById('admin-single-position')?.addEventListener('change', () => {
      syncAdminAutoPartName();
    });

    document.getElementById('admin-upload-photo-files')?.addEventListener('change', async e => {
      const files = Array.from(e.target.files || []);
      if (files.length === 0) return;
      const remaining = Math.max(0, ADMIN_MAX_LISTING_PHOTOS - state.uploadPhotoUrls.length);
      if (remaining === 0) {
        showToast(`Maximum of ${ADMIN_MAX_LISTING_PHOTOS} photos allowed per listing.`, 'error');
        e.target.value = '';
        return;
      }
      const batch = files.slice(0, remaining);
      const statusEl = document.getElementById('admin-upload-photo-status');
      if (statusEl) statusEl.textContent = `Uploading ${batch.length} photo(s)...`;
      try {
        const results = await Promise.allSettled(batch.map(file => uploadListingPhoto(file)));
        let added = 0;
        for (const res of results) {
          if (res.status === 'fulfilled' && typeof res.value === 'string' && res.value) {
            state.uploadPhotoUrls.push(res.value);
            added += 1;
          }
        }
        renderUploadPhotoPreviews();
        if (statusEl) {
          statusEl.textContent = added > 0
            ? `${state.uploadPhotoUrls.length}/${ADMIN_MAX_LISTING_PHOTOS} photo(s) attached`
            : 'Could not upload selected image(s). You can paste https:// URLs below.';
        }
      } catch {
        if (statusEl) statusEl.textContent = 'Photo upload failed. You can paste https:// URLs below.';
      } finally {
        e.target.value = '';
      }
    });

    document.getElementById('admin-upload-photo-previews')?.addEventListener('click', e => {
      const removeBtn = e.target.closest('[data-remove-upload-photo]');
      if (!removeBtn) return;
      const idx = Number(removeBtn.dataset.removeUploadPhoto);
      if (!Number.isInteger(idx)) return;
      state.uploadPhotoUrls = state.uploadPhotoUrls.filter((_, i) => i !== idx);
      renderUploadPhotoPreviews();
    });

    document.getElementById('admin-single-upload-form')?.addEventListener('submit', e => {
      e.preventDefault();
      submitAdminSingleUpload();
    });

    document.getElementById('admin-download-csv-template-btn')?.addEventListener('click', downloadAdminBulkTemplate);

    document.getElementById('admin-bulk-csv-file')?.addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const textarea = document.getElementById('admin-bulk-csv-text');
        if (textarea) textarea.value = text;
        updateBulkCsvPreview();
      } catch {
        showToast('Could not read the selected CSV file.', 'error');
      } finally {
        e.target.value = '';
      }
    });

    document.getElementById('admin-bulk-csv-text')?.addEventListener('input', updateBulkCsvPreview);

    document.getElementById('admin-bulk-clear-btn')?.addEventListener('click', () => {
      const textarea = document.getElementById('admin-bulk-csv-text');
      if (textarea) textarea.value = '';
      updateBulkCsvPreview();
    });

    document.getElementById('admin-bulk-upload-form')?.addEventListener('submit', e => {
      e.preventDefault();
      submitAdminBulkUpload();
    });

  }

  return {
    initAdminUploadCatalogOptions,
    updateAdminUploadModelsList,
    syncUploadSellerWarning,
    setAdminUploadMode,
    renderUploadPhotoPreviews,
    openAdminUploadModal,
    renderBulkPreview,
    updateBulkCsvPreview,
    submitAdminSingleUpload,
    submitAdminBulkUpload,
    downloadAdminBulkTemplate,
    wireEvents
  };
}
