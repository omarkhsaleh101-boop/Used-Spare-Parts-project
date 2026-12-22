import { escapeHtml } from '/src/shared/lib/html-utils.js';
import { paginateItems } from '/src/features/admin/admin-helpers.js';
import {
  buildMarketplaceSupplyIndex,
  buildSupplyModerationCsv,
  filterAndSortSupplyRows
} from '/src/features/admin/supply-moderation.js';

export function createSupplyModerationModule({
  state,
  showToast,
  renderPaginationBar,
  renderListingsTable,
  setActiveTab,
  openDialog,
  closeDialog,
  openAdminUploadModal
}) {
  function getSupplyIndex() {
    if (!state.supplyIndex) {
      state.supplyIndex = buildMarketplaceSupplyIndex({
        listings: state.listings,
        sellers: state.sellers,
        customRequests: state.customRequests
      });
    }
    return state.supplyIndex;
  }

  function populateSupplyMakeSelect(makeSummaries = []) {
    const select = document.getElementById('supply-make-filter');
    if (!select) return;
    const current = state.supplyMakeFilter || 'all';
    const filteredMakes = state.supplyScope === 'popular'
      ? makeSummaries.filter(m => m.isPopularMake)
      : makeSummaries;

    const options = ['<option value="all">All Makes</option>'];
    for (const m of filteredMakes) {
      const gapLabel = m.gapModels > 0 ? `${m.gapModels} gaps` : 'full';
      options.push(
        `<option value="${escapeHtml(m.makeSlug)}">${escapeHtml(m.makeName)} (${escapeHtml(gapLabel)} · ${m.coveredModels}/${m.totalModels})</option>`
      );
    }
    select.innerHTML = options.join('');
    if (current !== 'all' && filteredMakes.some(m => m.makeSlug === current)) {
      select.value = current;
    } else {
      state.supplyMakeFilter = 'all';
      select.value = 'all';
    }
  }

  function renderSupplyKpis(index) {
    const s = index.summary;
    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };

    setText('nav-badge-supply-gaps', s.gapModels);
    setText('supply-kpi-coverage-pct', `${s.coveragePercent.toFixed(1)}%`);
    setText(
      'supply-kpi-covered-fraction',
      `${s.coveredModels.toLocaleString('en-US')} / ${s.totalCatalogModels.toLocaleString('en-US')}`
    );
    setText('supply-kpi-gap-models', s.gapModels.toLocaleString('en-US'));
    setText(
      'supply-kpi-popular-gaps',
      `${s.popularGapModels.toLocaleString('en-US')} / ${s.popularTotalModels.toLocaleString('en-US')}`
    );
    setText('supply-kpi-low-models', s.lowSupplyModels.toLocaleString('en-US'));
    setText('supply-kpi-active-parts', s.totalActiveParts.toLocaleString('en-US'));
    setText('supply-kpi-active-sellers', s.activeSellersWithInventory.toLocaleString('en-US'));
    setText('supply-kpi-pending-parts', s.totalPendingParts.toLocaleString('en-US'));
  }

  function getSupplyBaseScopedRows(index) {
    return filterAndSortSupplyRows(index.rows, {
      status: 'all',
      makeSlug: state.supplyMakeFilter,
      scope: state.supplyScope,
      missingYear: state.supplyMissingYear,
      search: state.supplySearch,
      sort: state.supplySort
    });
  }

  function getFilteredSupplyRows() {
    const index = getSupplyIndex();
    return filterAndSortSupplyRows(index.rows, {
      status: state.supplyFilter,
      makeSlug: state.supplyMakeFilter,
      scope: state.supplyScope,
      missingYear: state.supplyMissingYear,
      search: state.supplySearch,
      sort: state.supplySort
    });
  }

  function syncSupplyResetButton() {
    const btn = document.getElementById('reset-supply-filters-btn');
    if (!btn) return;
    const isDirty =
      state.supplyFilter !== 'all' ||
      state.supplyScope !== 'all' ||
      state.supplyMakeFilter !== 'all' ||
      state.supplyMissingYear !== 'all' ||
      Boolean(state.supplySearch.trim()) ||
      state.supplySort !== 'gaps_first';
    btn.classList.toggle('hidden', !isDirty);
  }

  function renderSupplyModerationTable() {
    const index = getSupplyIndex();
    renderSupplyKpis(index);

    const scopedRows = getSupplyBaseScopedRows(index);
    const statusCounts = {
      all: scopedRows.length,
      gap: scopedRows.filter(r => r.supplyStatus === 'gap').length,
      low: scopedRows.filter(r => r.supplyStatus === 'low').length,
      covered: scopedRows.filter(r => r.supplyStatus === 'covered').length,
      has_pending: scopedRows.filter(r => r.pendingPartsCount > 0).length,
      has_demand: scopedRows.filter(r => r.demandRequestsCount > 0).length
    };
    for (const [key, count] of Object.entries(statusCounts)) {
      const el = document.querySelector(`[data-count-supply="${key}"]`);
      if (el) el.textContent = count.toLocaleString('en-US');
    }

    syncSupplyResetButton();

    const filtered = getFilteredSupplyRows();
    const tableCountEl = document.getElementById('supply-table-count');
    if (tableCountEl) tableCountEl.textContent = filtered.length.toLocaleString('en-US');

    const pagination = paginateItems(filtered, state.supplyPage, state.supplyPageSize);
    state.supplyPage = pagination.currentPage;

    const tbody = document.getElementById('admin-supply-tbody');
    if (!tbody) return;

    const isSuperAdmin = state.adminRole === 'super_admin';

    if (pagination.items.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="px-5 py-10 text-center text-xs text-neutral-500">
            No car models match the selected supply filters. Try resetting filters or switching market scope.
          </td>
        </tr>
      `;
    } else {
      tbody.innerHTML = pagination.items.map(row => {
        const statusText = row.supplyStatus === 'gap'
          ? '<span class="text-xs font-semibold text-red-700">No Sellers</span>'
          : row.supplyStatus === 'low'
            ? '<span class="text-xs font-semibold text-amber-700">Low Supply</span>'
            : '<span class="text-xs font-semibold text-emerald-700">Covered</span>';

        const statusSub = row.supplyStatus === 'gap'
          ? (row.pendingPartsCount > 0 ? `${row.pendingPartsCount} pending review` : 'Zero live listings')
          : row.supplyStatus === 'low'
            ? (row.activeSellerCount === 1 ? 'Single-seller risk' : 'Under 3 active parts')
            : 'Multi-seller depth';

        const metaParts = [];
        if (row.isPopularMake) metaParts.push('Top 12 Egypt');
        if (!row.inCatalog) metaParts.push('Uncatalogued');
        const metaSubLine = metaParts.length > 0
          ? `<p class="text-[11px] text-neutral-500 mt-0.5">${escapeHtml(metaParts.join(' · '))}</p>`
          : '';

        const coveredSummary = row.coveredYearsLabel
          ? `<p class="text-xs font-mono text-neutral-800 tabular-nums">${escapeHtml(row.coveredYearsLabel)}</p>`
          : row.unspecifiedYearActiveParts > 0
            ? '<p class="text-xs text-neutral-600">Year unspecified</p>'
            : '<p class="text-xs font-medium text-red-700">No years covered</p>';

        const missingSummary = row.missingTargetYears.length === 0
          ? '<p class="text-[11px] text-emerald-700 mt-0.5">All 2015-2026 covered</p>'
          : row.coveredTargetYears.length === 0
            ? '<p class="text-[11px] text-neutral-500 mt-0.5">Missing all 2015-2026</p>'
            : `<p class="text-[11px] text-neutral-500 mt-0.5 truncate max-w-[240px]" title="Missing: ${escapeHtml(row.missingTargetYearsLabel)}">Missing: ${escapeHtml(row.missingTargetYearsLabel)}</p>`;

        const sellersSub = row.activeSellerCount > 0
          ? `<p class="text-[11px] text-neutral-500 tabular-nums">${row.verifiedSellerCount} verified</p>`
          : row.totalSellerCount > 0
            ? `<p class="text-[11px] text-amber-700 tabular-nums">${row.totalSellerCount} pending/inactive</p>`
            : '<p class="text-[11px] text-neutral-400">—</p>';

        const partsSub = row.pendingPartsCount > 0
          ? `<p class="text-[11px] text-amber-700 tabular-nums">+${row.pendingPartsCount} pending</p>`
          : row.activeStockUnits > 0
            ? `<p class="text-[11px] text-neutral-500 tabular-nums">${row.activeStockUnits.toLocaleString('en-US')} in stock</p>`
            : '<p class="text-[11px] text-neutral-400">—</p>';

        const demandHtml = row.demandRequestsCount > 0
          ? `<span class="text-xs font-semibold tabular-nums ${row.supplyStatus === 'gap' ? 'text-red-700' : 'text-neutral-900'}">${row.demandRequestsCount}</span>${row.openDemandRequestsCount > 0 ? `<p class="text-[11px] text-amber-700 tabular-nums">${row.openDemandRequestsCount} open</p>` : ''}`
          : '<span class="text-xs text-neutral-400 tabular-nums">—</span>';

        const suggestedYear = row.missingTargetYears.length > 0
          ? String(row.missingTargetYears[row.missingTargetYears.length - 1])
          : '';

        return `
          <tr class="hover:bg-neutral-50/80 transition-colors">
            <td class="px-4 py-3 align-top">
              <p class="text-sm font-semibold text-neutral-900 leading-snug">${escapeHtml(row.makeName)} <span class="font-medium text-neutral-700">${escapeHtml(row.modelName)}</span></p>
              ${metaSubLine}
            </td>
            <td class="px-4 py-3 align-top whitespace-nowrap">
              ${statusText}
              <p class="text-[11px] text-neutral-500 mt-0.5">${escapeHtml(statusSub)}</p>
            </td>
            <td class="px-4 py-3 align-top text-right whitespace-nowrap">
              <span class="text-sm font-bold tabular-nums ${row.activeSellerCount === 0 ? 'text-red-700' : 'text-neutral-900'}">${row.activeSellerCount.toLocaleString('en-US')}</span>
              ${sellersSub}
            </td>
            <td class="px-4 py-3 align-top text-right whitespace-nowrap">
              <span class="text-sm font-bold tabular-nums ${row.activePartsCount === 0 ? 'text-neutral-400' : 'text-neutral-900'}">${row.activePartsCount.toLocaleString('en-US')}</span>
              ${partsSub}
            </td>
            <td class="px-4 py-3 align-top">
              ${coveredSummary}
              ${missingSummary}
            </td>
            <td class="px-4 py-3 align-top text-right whitespace-nowrap">
              ${demandHtml}
            </td>
            <td class="px-4 py-3 align-top text-right whitespace-nowrap">
              <div class="inline-flex items-center justify-end gap-1.5">
                <button type="button" data-supply-action="inspect" data-supply-key="${escapeHtml(row.key)}" class="min-h-[32px] px-2.5 py-1 rounded-md border border-neutral-200 bg-white text-xs font-semibold text-neutral-800 hover:bg-neutral-100 cursor-pointer whitespace-nowrap">
                  Inspect
                </button>
                ${isSuperAdmin ? `
                  <button type="button" data-supply-action="upload" data-supply-key="${escapeHtml(row.key)}" data-supply-year="${escapeHtml(suggestedYear)}" class="min-h-[32px] px-2.5 py-1 rounded-md bg-neutral-900 text-white text-xs font-semibold hover:bg-neutral-800 cursor-pointer whitespace-nowrap">
                    Add Part
                  </button>
                ` : `
                  <button type="button" data-supply-action="listings" data-supply-key="${escapeHtml(row.key)}" class="min-h-[32px] px-2.5 py-1 rounded-md border border-neutral-200 bg-white text-xs font-semibold text-neutral-700 hover:bg-neutral-100 cursor-pointer whitespace-nowrap">
                    Listings
                  </button>
                `}
              </div>
            </td>
          </tr>
        `;
      }).join('');
    }

    renderPaginationBar('admin-supply-pagination', pagination, {
      target: 'supply',
      itemLabel: 'car models',
      pageSizeOptions: [15, 25, 50, 100]
    });
  }

  function refreshSupplyModeration() {
    state.supplyIndex = buildMarketplaceSupplyIndex({
      listings: state.listings,
      sellers: state.sellers,
      customRequests: state.customRequests
    });
    populateSupplyMakeSelect(state.supplyIndex.makeSummaries);
    renderSupplyModerationTable();
    const detailDialog = document.getElementById('supply-detail-dialog');
    if (detailDialog?.open && state.activeSupplyDetailKey) {
      openSupplyDetailModal(state.activeSupplyDetailKey, { keepOpen: true });
    }
  }

  function openSupplyDetailModal(rowKey, { keepOpen = false } = {}) {
    const index = getSupplyIndex();
    const row = index.rows.find(r => r.key === rowKey);
    if (!row) return;
    state.activeSupplyDetailKey = rowKey;

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };

    const statusLabel = row.supplyStatus === 'gap'
      ? 'No Sellers (Supply Gap)'
      : row.supplyStatus === 'low'
        ? 'Low Supply'
        : 'Covered';

    const tierLabel = row.isPopularMake
      ? 'Top 12 Egypt Make'
      : (row.inCatalog ? 'Standard Catalog' : 'Uncatalogued Model');

    setText('supply-detail-title', `${row.makeName} ${row.modelName}`);
    setText('supply-detail-subtitle', `${tierLabel} · ${statusLabel}`);
    setText('supply-detail-sellers-count', row.activeSellerCount.toLocaleString('en-US'));
    setText('supply-detail-parts-count', row.activePartsCount.toLocaleString('en-US'));
    setText('supply-detail-pending-count', row.pendingPartsCount.toLocaleString('en-US'));
    setText('supply-detail-demand-count', row.demandRequestsCount.toLocaleString('en-US'));
    setText('supply-detail-action-text', row.recommendedAction || 'Review coverage');

    const coveredCount = row.coveredTargetYears.length;
    const totalTarget = row.yearCoverage.length;
    setText('supply-detail-missing-summary', `${coveredCount}/${totalTarget} years covered`);

    const isSuperAdmin = state.adminRole === 'super_admin';
    const yearsGrid = document.getElementById('supply-detail-years-grid');
    if (yearsGrid) {
      yearsGrid.innerHTML = row.yearCoverage.map(yc => {
        const hasSupply = yc.activeParts > 0;
        const cellClass = hasSupply
          ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
          : 'border-red-200 bg-red-50/50 text-red-800';
        const subText = hasSupply
          ? `${yc.activeParts}p · ${yc.sellerCount}s`
          : 'No supply';
        if (!hasSupply && isSuperAdmin) {
          return `
            <button type="button" data-supply-detail-add-year="${yc.year}" title="Upload part for ${escapeHtml(row.makeName)} ${escapeHtml(row.modelName)} ${yc.year}" class="rounded-lg border px-2.5 py-2 text-left transition-colors hover:border-neutral-900 cursor-pointer ${cellClass}">
              <p class="font-mono text-xs font-bold tabular-nums">${yc.year}</p>
              <p class="text-[11px] font-medium mt-0.5 tabular-nums">${escapeHtml(subText)}</p>
            </button>
          `;
        }
        return `
          <div class="rounded-lg border px-2.5 py-2 ${cellClass}">
            <p class="font-mono text-xs font-bold tabular-nums">${yc.year}</p>
            <p class="text-[11px] font-medium mt-0.5 tabular-nums">${escapeHtml(subText)}</p>
          </div>
        `;
      }).join('');
    }

    const sellersBox = document.getElementById('supply-detail-sellers-container');
    if (sellersBox) {
      if (row.sellers.length === 0) {
        sellersBox.innerHTML = `
          <div class="px-4 py-6 text-center text-xs text-neutral-500 bg-neutral-50/60">
            No sellers currently list parts for <strong>${escapeHtml(row.makeName)} ${escapeHtml(row.modelName)}</strong>. Use Export CSV to assign this gap to sales outreach or upload initial inventory on behalf of a seller.
          </div>
        `;
      } else {
        sellersBox.innerHTML = `
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse text-xs">
              <thead>
                <tr class="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                  <th class="px-3 py-2">Seller</th>
                  <th class="px-3 py-2">Contact &amp; Area</th>
                  <th class="px-3 py-2 text-right">Active</th>
                  <th class="px-3 py-2 text-right">Pending</th>
                  <th class="px-3 py-2">Years</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-neutral-200">
                ${row.sellers.map(s => {
                  const loc = [s.governorate, s.area].filter(Boolean).join(', ');
                  const flags = [];
                  if (s.isVerified) flags.push('<span class="text-emerald-700 font-semibold">Verified</span>');
                  if (s.isSuspended) flags.push('<span class="text-red-700 font-semibold">Suspended</span>');
                  return `
                    <tr class="hover:bg-neutral-50">
                      <td class="px-3 py-2">
                        <p class="font-semibold text-neutral-900">${escapeHtml(s.storeName)}</p>
                        ${flags.length > 0 ? `<p class="text-[11px] mt-0.5">${flags.join(' · ')}</p>` : ''}
                      </td>
                      <td class="px-3 py-2 text-neutral-600">
                        <p class="font-mono tabular-nums">${escapeHtml(s.phone || '—')}</p>
                        ${loc ? `<p class="text-[11px] text-neutral-500">${escapeHtml(loc)}</p>` : ''}
                      </td>
                      <td class="px-3 py-2 text-right font-bold tabular-nums text-neutral-900">${s.activeParts}</td>
                      <td class="px-3 py-2 text-right font-semibold tabular-nums ${s.pendingParts > 0 ? 'text-amber-700' : 'text-neutral-400'}">${s.pendingParts}</td>
                      <td class="px-3 py-2 font-mono text-neutral-700 tabular-nums">${escapeHtml(s.coveredYearsLabel || '—')}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }

    const catEl = document.getElementById('supply-detail-categories');
    if (catEl) {
      catEl.textContent = row.categories.length > 0
        ? row.categories.map(c => `${c.label} (${c.count})`).join(' · ')
        : 'No active part categories listed yet for this model.';
    }

    const uploadBtn = document.getElementById('supply-detail-upload-btn');
    if (uploadBtn) {
      uploadBtn.classList.toggle('hidden', !isSuperAdmin);
      uploadBtn.classList.toggle('inline-flex', isSuperAdmin);
    }

    if (!keepOpen) {
      openDialog('supply-detail-dialog');
    }
  }

  function jumpFromSupplyToListings(row) {
    if (!row) return;
    closeDialog('supply-detail-dialog');
    state.listingFilter = 'all';
    state.listingSellerFilter = 'all';
    state.listingSearch = `${row.makeName} ${row.modelName}`.trim();
    state.listingsPage = 1;

    const searchInput = document.getElementById('listings-search-input');
    if (searchInput) searchInput.value = state.listingSearch;

    document.querySelectorAll('.listing-filter-btn').forEach(btn => {
      const active = btn.dataset.listingFilter === 'all';
      btn.classList.toggle('bg-neutral-900', active);
      btn.classList.toggle('text-white', active);
      btn.classList.toggle('font-semibold', active);
      btn.classList.toggle('text-neutral-600', !active);
      btn.classList.toggle('hover:bg-neutral-100', !active);
    });

    setActiveTab('listings');
    renderListingsTable();
  }

  function exportSupplyModerationCsv() {
    const index = getSupplyIndex();
    const filtered = getFilteredSupplyRows();
    if (filtered.length === 0) {
      showToast('There are no vehicle models in the current view to export.', 'error');
      return;
    }
    const csv = buildSupplyModerationCsv(filtered, {
      targetYearStart: index.targetYearStart,
      targetYearEnd: index.targetYearEnd
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    const statusTag = state.supplyFilter === 'all' ? 'all' : state.supplyFilter;
    a.href = url;
    a.download = `souq-al-asli-supply-${statusTag}-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Exported ${filtered.length.toLocaleString('en-US')} vehicle supply row(s) to CSV.`, 'success');
  }


    function setSupplyFilter(filter) {
      state.supplyFilter = filter || 'all';
      state.supplyPage = 1;
      document.querySelectorAll('.supply-filter-btn').forEach(btn => {
        const active = btn.dataset.supplyFilter === state.supplyFilter;
        btn.classList.toggle('bg-neutral-900', active);
        btn.classList.toggle('text-white', active);
        btn.classList.toggle('font-semibold', active);
        btn.classList.toggle('text-neutral-600', !active);
        btn.classList.toggle('hover:bg-neutral-100', !active);
      });
      renderSupplyModerationTable();
    }

  function wireEvents() {
    document.querySelectorAll('.supply-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => setSupplyFilter(btn.dataset.supplyFilter));
    });

    document.querySelectorAll('[data-supply-quick-filter]').forEach(btn => {
      btn.addEventListener('click', () => setSupplyFilter(btn.dataset.supplyQuickFilter));
    });

    document.getElementById('supply-search-input')?.addEventListener('input', e => {
      state.supplySearch = e.target.value || '';
      state.supplyPage = 1;
      renderSupplyModerationTable();
    });

    document.getElementById('supply-scope-filter')?.addEventListener('change', e => {
      state.supplyScope = e.target.value || 'all';
      state.supplyPage = 1;
      populateSupplyMakeSelect(getSupplyIndex().makeSummaries);
      renderSupplyModerationTable();
    });

    document.getElementById('supply-make-filter')?.addEventListener('change', e => {
      state.supplyMakeFilter = e.target.value || 'all';
      state.supplyPage = 1;
      renderSupplyModerationTable();
    });

    document.getElementById('supply-missing-year-filter')?.addEventListener('change', e => {
      state.supplyMissingYear = e.target.value || 'all';
      state.supplyPage = 1;
      renderSupplyModerationTable();
    });

    document.getElementById('supply-sort-select')?.addEventListener('change', e => {
      state.supplySort = e.target.value || 'gaps_first';
      state.supplyPage = 1;
      renderSupplyModerationTable();
    });

    document.getElementById('reset-supply-filters-btn')?.addEventListener('click', () => {
      state.supplyScope = 'all';
      state.supplyMakeFilter = 'all';
      state.supplyMissingYear = 'all';
      state.supplySearch = '';
      state.supplySort = 'gaps_first';
      state.supplyPage = 1;
      const searchInput = document.getElementById('supply-search-input');
      const scopeSel = document.getElementById('supply-scope-filter');
      const yearSel = document.getElementById('supply-missing-year-filter');
      const sortSel = document.getElementById('supply-sort-select');
      if (searchInput) searchInput.value = '';
      if (scopeSel) scopeSel.value = 'all';
      if (yearSel) yearSel.value = 'all';
      if (sortSel) sortSel.value = 'gaps_first';
      populateSupplyMakeSelect(getSupplyIndex().makeSummaries);
      setSupplyFilter('all');
    });

    document.getElementById('export-supply-csv-btn')?.addEventListener('click', exportSupplyModerationCsv);

    document.getElementById('admin-supply-tbody')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-supply-action]');
      if (!btn) return;
      const action = btn.dataset.supplyAction;
      const key = btn.dataset.supplyKey;
      const row = getSupplyIndex().rows.find(r => r.key === key);
      if (!row) return;
      if (action === 'inspect') {
        openSupplyDetailModal(key);
      } else if (action === 'upload') {
        const year = btn.dataset.supplyYear || '';
        openAdminUploadModal({ make: row.makeName, model: row.modelName, year });
      } else if (action === 'listings') {
        jumpFromSupplyToListings(row);
      }
    });

    document.getElementById('supply-detail-view-listings-btn')?.addEventListener('click', () => {
      const row = getSupplyIndex().rows.find(r => r.key === state.activeSupplyDetailKey);
      if (row) jumpFromSupplyToListings(row);
    });

    document.getElementById('supply-detail-upload-btn')?.addEventListener('click', () => {
      const row = getSupplyIndex().rows.find(r => r.key === state.activeSupplyDetailKey);
      if (!row) return;
      closeDialog('supply-detail-dialog');
      const suggestedYear = row.missingTargetYears.length > 0
        ? String(row.missingTargetYears[row.missingTargetYears.length - 1])
        : '';
      openAdminUploadModal({ make: row.makeName, model: row.modelName, year: suggestedYear });
    });

    document.getElementById('supply-detail-years-grid')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-supply-detail-add-year]');
      if (!btn) return;
      const row = getSupplyIndex().rows.find(r => r.key === state.activeSupplyDetailKey);
      if (!row) return;
      const year = btn.dataset.supplyDetailAddYear || '';
      closeDialog('supply-detail-dialog');
      openAdminUploadModal({ make: row.makeName, model: row.modelName, year });
    });

  }

  return {
    getSupplyIndex,
    populateSupplyMakeSelect,
    renderSupplyKpis,
    getSupplyBaseScopedRows,
    getFilteredSupplyRows,
    syncSupplyResetButton,
    renderSupplyModerationTable,
    refreshSupplyModeration,
    openSupplyDetailModal,
    jumpFromSupplyToListings,
    exportSupplyModerationCsv,
    setSupplyFilter,
    wireEvents
  };
}
