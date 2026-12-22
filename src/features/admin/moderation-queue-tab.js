import { invalidateApprovedListingsCache } from '/src/features/listings/listings-api.js';
import { escapeHtml, sanitizeImageUrl } from '/src/shared/lib/html-utils.js';
import { formatAdminTimestamp, formatEgpAmount } from '/src/features/admin/admin-helpers.js';

export function createModerationQueueModule({
  state,
  adminApiFetch,
  showToast,
  loadListings,
  loadUsersDirectory,
  loadAuditLogs,
  renderAll,
  openDialog,
  closeDialog
}) {
  async function loadModerationQueue() {
    try {
      const data = await adminApiFetch('/api/admin/moderation-queue');
      state.moderationQueue = {
        pendingSellers: Array.isArray(data.pendingSellers) ? data.pendingSellers : [],
        pendingListings: Array.isArray(data.pendingListings) ? data.pendingListings : [],
        recentListings: Array.isArray(data.recentListings) ? data.recentListings : [],
        yearMismatches: data.yearMismatches && Array.isArray(data.yearMismatches.groups)
          ? data.yearMismatches : { total: 0, groups: [] },
        counts: data.counts || {}
      };
    } catch (err) {
      console.warn('Could not load moderation queue:', err?.message || err);
      state.moderationQueue = { pendingSellers: [], pendingListings: [], recentListings: [], yearMismatches: { total: 0, groups: [] }, counts: {}, error: err?.message || 'Failed to load.' };
    }
    const sellerIds = new Set(state.moderationQueue.pendingSellers.map(s => s.id));
    const listingIds = new Set(state.moderationQueue.pendingListings.map(l => l.id));
    state.modSelectedSellerIds = new Set([...state.modSelectedSellerIds].filter(id => sellerIds.has(id)));
    state.modSelectedListingIds = new Set([...state.modSelectedListingIds].filter(id => listingIds.has(id)));
  }

  function moderationHintBadges(hints) {
    if (!Array.isArray(hints) || !hints.length) return '';
    return `<div class="flex flex-wrap gap-1 mt-1.5">${hints.map(h => `
      <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-900" title="${escapeHtml(h.en || '')}">
        <span class="material-symbols-outlined text-[13px]" aria-hidden="true">warning</span>
        <span dir="rtl" lang="ar">${escapeHtml(h.ar || h.type)}</span>
        <span class="text-amber-700">· ${escapeHtml(h.en || h.type)}${h.count ? ` (${escapeHtml(String(h.count))})` : ''}${h.categoryMedian ? ` — median ${escapeHtml(formatEgpAmount(h.categoryMedian))}` : ''}</span>
      </span>`).join('')}</div>`;
  }

  function moderationListingCard(item, { selectable }) {
    const photos = (item.photoUrls || []).slice(0, 5);
    const checked = state.modSelectedListingIds.has(item.id);
    return `
    <article class="border border-neutral-200 rounded-lg p-3 flex flex-col sm:flex-row gap-3">
      <div class="flex gap-2 shrink-0 overflow-x-auto">
        ${photos.length ? photos.map(url => `<img src="${escapeHtml(sanitizeImageUrl(url, '/seller-app-icon.svg'))}" alt="${escapeHtml(item.partName || 'Part photo')}" loading="lazy" class="w-16 h-16 rounded-lg object-cover border border-neutral-200 bg-neutral-100">`).join('')
          : '<div class="w-16 h-16 rounded-lg border border-dashed border-neutral-300 bg-neutral-50 flex items-center justify-center text-neutral-400"><span class="material-symbols-outlined" aria-hidden="true">image_not_supported</span></div>'}
      </div>
      <div class="flex-1 min-w-0">
        <p class="text-sm font-semibold text-neutral-900 break-words">${escapeHtml(item.partName || '—')}</p>
        <p class="text-xs text-neutral-500 break-words">${escapeHtml([item.make, item.model, item.year].filter(Boolean).join(' '))}${item.category ? ` · ${escapeHtml(item.category)}${item.subcategory ? ` / ${escapeHtml(item.subcategory)}` : ''}` : ''}</p>
        <p class="text-xs text-neutral-600 mt-0.5">${escapeHtml(item.sellerName || '—')}${item.sellerVerified ? '' : ' <span class="text-amber-700 font-medium">(unverified seller)</span>'} · <span class="font-semibold tabular-nums">${escapeHtml(formatEgpAmount(item.price))}</span> · ${escapeHtml(formatAdminTimestamp(item.createdAt))}</p>
        ${moderationHintBadges(item.hints)}
      </div>
      <div class="flex sm:flex-col items-center gap-2 shrink-0">
        ${selectable ? `<label class="inline-flex items-center gap-1.5 text-xs text-neutral-600 min-h-[38px] cursor-pointer"><input type="checkbox" class="mod-listing-checkbox rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900" data-id="${escapeHtml(item.id)}" ${checked ? 'checked' : ''} aria-label="Select listing ${escapeHtml(item.partName || '')}">Select</label>` : ''}
        ${item.status === 'pending' ? `<button type="button" data-mod-action="approve-listing" data-id="${escapeHtml(item.id)}" class="min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 cursor-pointer">Approve</button>` : ''}
        <button type="button" data-mod-action="reject-listing" data-id="${escapeHtml(item.id)}" class="min-h-[38px] px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 cursor-pointer">${item.status === 'approved' ? 'Take down' : 'Reject'}</button>
      </div>
    </article>`;
  }

  function renderModerationQueue() {
    const q = state.moderationQueue;
    const countsEl = document.getElementById('moderation-queue-counts');
    if (countsEl) {
      const cards = [
        ['Pending sellers', '', q.counts.pendingSellers ?? q.pendingSellers.length],
        ['Pending listings', '', q.counts.pendingListings ?? q.pendingListings.length],
        ['Flagged listings', '', q.counts.flaggedListings ?? 0],
        ['Flagged sellers', '', q.counts.flaggedSellers ?? 0],
        ['Year mismatches', '', q.counts.yearMismatchListings ?? q.yearMismatches?.total ?? 0]
      ];
      countsEl.innerHTML = cards.map(([en, , n]) => `
        <div class="bg-white border border-neutral-200 rounded-xl p-4">
          <p class="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">${escapeHtml(en)}</p>
          <p class="text-2xl font-extrabold tabular-nums text-neutral-900 mt-1">${escapeHtml(Number(n || 0).toLocaleString('en-US'))}</p>
        </div>`).join('');
    }
    const badge = document.getElementById('nav-badge-moderation-queue');
    if (badge) badge.textContent = String((q.counts.pendingSellers ?? q.pendingSellers.length) + (q.counts.pendingListings ?? q.pendingListings.length));

    const empty = en => `<p class="text-xs text-neutral-500 py-6 text-center">${escapeHtml(en)}</p>`;
    const sellersEl = document.getElementById('moderation-pending-sellers');
    if (sellersEl) {
      sellersEl.innerHTML = q.error
        ? empty('Could not load the moderation queue.')
        : q.pendingSellers.length ? q.pendingSellers.map(s => `
        <article class="border border-neutral-200 rounded-lg p-3 flex flex-col sm:flex-row gap-3">
          <div class="flex-1 min-w-0">
            <p class="text-sm font-semibold text-neutral-900 break-words">${escapeHtml(s.storeName || s.sellerName || 'Unnamed store')}</p>
            <p class="text-xs text-neutral-500 break-words">${escapeHtml(s.sellerName || '')}${s.phone ? ` · <span class="font-mono">${escapeHtml(s.phone)}</span>` : ''}${[s.governorate, s.area].filter(Boolean).length ? ` · ${escapeHtml([s.governorate, s.area].filter(Boolean).join(', '))}` : ''}</p>
            <p class="text-xs text-neutral-600 mt-0.5"><span class="tabular-nums font-semibold">${escapeHtml(String(s.listingCount ?? 0))}</span> listings · joined ${escapeHtml(formatAdminTimestamp(s.createdAt))}</p>
            ${moderationHintBadges(s.hints)}
          </div>
          <div class="flex sm:flex-col items-center gap-2 shrink-0">
            <label class="inline-flex items-center gap-1.5 text-xs text-neutral-600 min-h-[38px] cursor-pointer"><input type="checkbox" class="mod-seller-checkbox rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900" data-id="${escapeHtml(s.id)}" ${state.modSelectedSellerIds.has(s.id) ? 'checked' : ''} aria-label="Select seller ${escapeHtml(s.storeName || s.sellerName || '')}">Select</label>
            <button type="button" data-mod-action="approve-seller" data-id="${escapeHtml(s.id)}" class="min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 cursor-pointer">Approve</button>
            <button type="button" data-mod-action="reject-seller" data-id="${escapeHtml(s.id)}" class="min-h-[38px] px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 cursor-pointer">Reject</button>
          </div>
        </article>`).join('') : empty('No pending sellers.');
    }
    const listingsEl = document.getElementById('moderation-pending-listings');
    if (listingsEl) {
      listingsEl.innerHTML = q.pendingListings.length
        ? q.pendingListings.map(item => moderationListingCard(item, { selectable: true })).join('')
        : empty('No pending listings.');
    }
    const yearEl = document.getElementById('moderation-year-mismatches');
    if (yearEl) {
      const groups = q.yearMismatches?.groups || [];
      yearEl.innerHTML = groups.length ? groups.map(g => `
        <article class="border border-amber-200 bg-amber-50/60 rounded-lg p-3">
          <p class="text-sm font-semibold text-neutral-900 break-words">${escapeHtml(g.sellerName || '—')} · ${escapeHtml([g.make, g.model].filter(Boolean).join(' '))}
            <span class="tabular-nums text-amber-800">(${escapeHtml(String(g.count))} listings)</span></p>
          <p class="text-xs text-neutral-600 mt-0.5">Stored year: <span class="font-mono">${escapeHtml((g.yearValues || []).join(', ') || '—')}</span>${g.generation ? ` · generation: <span class="tabular-nums font-semibold">${escapeHtml(String(g.generation.min))}-${escapeHtml(String(g.generation.max))}</span>` : ''}${g.examplePartName ? ` · e.g. ${escapeHtml(g.examplePartName)}` : ''}</p>
        </article>`).join('')
        : empty('No year/generation mismatches. 🎉');
    }
    const recentEl = document.getElementById('moderation-recent-listings');
    if (recentEl) {
      recentEl.innerHTML = q.recentListings.length
        ? q.recentListings.map(item => moderationListingCard(item, { selectable: false })).join('')
        : empty('No recently approved listings.');
    }
    syncModerationBulkControls();
  }

  function syncModerationBulkControls() {
    const set = (id, count) => {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = count === 0;
    };
    set('mod-bulk-approve-sellers', state.modSelectedSellerIds.size);
    set('mod-bulk-reject-sellers', state.modSelectedSellerIds.size);
    set('mod-bulk-approve-listings', state.modSelectedListingIds.size);
    set('mod-bulk-reject-listings', state.modSelectedListingIds.size);
    const sc = document.getElementById('mod-selected-sellers-count');
    if (sc) sc.textContent = String(state.modSelectedSellerIds.size);
    const lc = document.getElementById('mod-selected-listings-count');
    if (lc) lc.textContent = String(state.modSelectedListingIds.size);
  }

  async function submitModerationDecision(kind, ids, decision, reason = '') {
    if (!ids.length) return;
    try {
      const result = await adminApiFetch(`/api/admin/moderation/${kind}`, {
        method: 'POST',
        body: { ids, decision, reason }
      });
      const failed = (result.results || []).filter(r => !r.ok);
      showToast(
        `${result.message || 'Done.'} (${result.updated}/${ids.length})${failed.length ? ` — ${failed[0].error}` : ''}`,
        failed.length && !result.updated ? 'error' : 'success'
      );
      if (kind === 'sellers') ids.forEach(id => state.modSelectedSellerIds.delete(id));
      else ids.forEach(id => state.modSelectedListingIds.delete(id));
      invalidateApprovedListingsCache();
      await Promise.all([loadModerationQueue(), loadListings(), loadUsersDirectory(), loadAuditLogs()]);
      renderAll();
    } catch (err) {
      showToast(err?.message || 'Moderation action failed.', 'error');
    }
  }

  function openModerationRejectDialog(kind, ids) {
    if (!ids.length) return;
    state.pendingModerationReject = { kind, ids: [...ids] };
    const title = document.getElementById('moderation-reject-title');
    if (title) title.textContent = ids.length === 1 ? 'Reject' : `Reject ${ids.length} items`;
    const textarea = document.getElementById('moderation-reject-reason');
    if (textarea) textarea.value = '';
    openDialog('moderation-reject-dialog');
  }


  function wireEvents() {
    // Moderation queue: bulk select + approve/reject (server-authorized, audited)
    document.querySelector('[data-admin-panel="moderation"]')?.addEventListener('change', e => {
      const sellerBox = e.target.closest('.mod-seller-checkbox');
      const listingBox = e.target.closest('.mod-listing-checkbox');
      if (sellerBox) {
        if (sellerBox.checked) state.modSelectedSellerIds.add(sellerBox.dataset.id);
        else state.modSelectedSellerIds.delete(sellerBox.dataset.id);
      }
      if (listingBox) {
        if (listingBox.checked) state.modSelectedListingIds.add(listingBox.dataset.id);
        else state.modSelectedListingIds.delete(listingBox.dataset.id);
      }
      if (sellerBox || listingBox) syncModerationBulkControls();
    });

    document.querySelector('[data-admin-panel="moderation"]')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-mod-action]');
      if (!btn) return;
      const { modAction, id } = btn.dataset;
      if (modAction === 'approve-seller') void submitModerationDecision('sellers', [id], 'approved');
      else if (modAction === 'reject-seller') openModerationRejectDialog('sellers', [id]);
      else if (modAction === 'approve-listing') void submitModerationDecision('listings', [id], 'approved');
      else if (modAction === 'reject-listing') openModerationRejectDialog('listings', [id]);
    });

    document.getElementById('mod-bulk-approve-sellers')?.addEventListener('click', () => {
      void submitModerationDecision('sellers', [...state.modSelectedSellerIds], 'approved');
    });
    document.getElementById('mod-bulk-reject-sellers')?.addEventListener('click', () => {
      openModerationRejectDialog('sellers', [...state.modSelectedSellerIds]);
    });
    document.getElementById('mod-bulk-approve-listings')?.addEventListener('click', () => {
      void submitModerationDecision('listings', [...state.modSelectedListingIds], 'approved');
    });
    document.getElementById('mod-bulk-reject-listings')?.addEventListener('click', () => {
      openModerationRejectDialog('listings', [...state.modSelectedListingIds]);
    });
    document.getElementById('moderation-reject-submit')?.addEventListener('click', () => {
      const pending = state.pendingModerationReject;
      const reason = document.getElementById('moderation-reject-reason')?.value.trim() || '';
      if (!pending) return;
      if (reason.length < 4) {
        showToast('Enter a rejection reason (at least 4 characters).', 'error');
        return;
      }
      closeDialog('moderation-reject-dialog');
      state.pendingModerationReject = null;
      void submitModerationDecision(pending.kind, pending.ids, 'rejected', reason);
    });

  }

  return {
    loadModerationQueue,
    renderModerationQueue,
    syncModerationBulkControls,
    submitModerationDecision,
    openModerationRejectDialog,
    wireEvents
  };
}
