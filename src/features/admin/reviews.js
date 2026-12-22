import { escapeHtml } from '/src/shared/lib/html-utils.js';
import { formatAdminTimestamp } from '/src/features/admin/admin-helpers.js';

export function createReviewsModule({
  state,
  adminApiFetch,
  showToast,
  loadAuditLogs,
  renderAuditLogTable
}) {
  async function loadAdminReviews() {
    if (state.adminRole !== 'super_admin') {
      state.reviews = [];
      state.reviewCounts = { all: 0, pending: 0, approved: 0, rejected: 0 };
      return;
    }
    try {
      const data = await adminApiFetch('/api/admin/reviews');
      state.reviews = Array.isArray(data?.reviews) ? data.reviews : [];
      state.reviewCounts = data?.counts || {
        all: state.reviews.length,
        pending: state.reviews.filter(r => r.reviewStatus === 'pending').length,
        approved: state.reviews.filter(r => r.reviewStatus === 'approved').length,
        rejected: state.reviews.filter(r => r.reviewStatus === 'rejected').length
      };
    } catch (err) {
      console.warn('Could not load reviews moderation queue:', err?.message || err);
      state.reviews = [];
      state.reviewCounts = { all: 0, pending: 0, approved: 0, rejected: 0 };
    }
  }

  function renderReviewsModerationTable() {
    const badgeEl = document.getElementById('nav-badge-pending-reviews');
    const pendingCount = state.reviews.filter(r => r.reviewStatus === 'pending').length;
    const approvedCount = state.reviews.filter(r => r.reviewStatus === 'approved').length;
    const rejectedCount = state.reviews.filter(r => r.reviewStatus === 'rejected').length;
    const allCount = state.reviews.length;

    if (badgeEl) badgeEl.textContent = String(pendingCount);

    const countMap = { all: allCount, pending: pendingCount, approved: approvedCount, rejected: rejectedCount };
    document.querySelectorAll('[data-count-reviews]').forEach(el => {
      const key = el.getAttribute('data-count-reviews');
      el.textContent = String(countMap[key] ?? 0);
    });

    document.querySelectorAll('.review-filter-btn').forEach(btn => {
      const active = btn.dataset.reviewFilter === state.reviewFilter;
      btn.classList.toggle('bg-neutral-900', active);
      btn.classList.toggle('text-white', active);
      btn.classList.toggle('font-semibold', active);
      btn.classList.toggle('text-neutral-600', !active);
      btn.classList.toggle('hover:bg-neutral-100', !active);
    });

    const tbody = document.getElementById('admin-reviews-tbody');
    const countEl = document.getElementById('reviews-table-count');
    if (!tbody) return;

    const q = String(state.reviewSearch || '').trim().toLowerCase();
    const filtered = state.reviews.filter(item => {
      if (state.reviewFilter !== 'all' && item.reviewStatus !== state.reviewFilter) return false;
      if (!q) return true;
      const haystack = [
        item.sellerName,
        item.buyerName,
        item.partName,
        item.reviewText,
        item.moderationNote
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });

    if (countEl) countEl.textContent = String(filtered.length);

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="px-5 py-10 text-center text-xs text-neutral-500">${
        state.reviewFilter === 'pending'
          ? 'No pending customer reviews waiting for Super Admin moderation.'
          : 'No customer reviews match the current filter.'
      }</td></tr>`;
      return;
    }

    const badgeStyle = {
      pending: 'bg-amber-50 text-amber-800 border-amber-200',
      approved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      rejected: 'bg-red-50 text-red-700 border-red-200'
    };

    tbody.innerHTML = filtered.map(item => {
      const st = item.reviewStatus || 'pending';
      const cls = badgeStyle[st] || 'bg-neutral-100 text-neutral-700 border-neutral-200';
      const stars = '★'.repeat(Math.max(1, Math.min(5, Number(item.rating) || 0))) + '☆'.repeat(Math.max(0, 5 - (Number(item.rating) || 0)));
      return `<tr class="align-top hover:bg-neutral-50/70">
        <td class="px-4 py-3.5 max-w-[200px]">
          <p class="text-xs font-bold text-neutral-900 truncate">${escapeHtml(item.sellerName || 'Verified Seller')}</p>
          ${item.partName ? `<p class="mt-0.5 text-[11px] text-neutral-500 truncate">${escapeHtml(item.partName)}</p>` : ''}
          <p class="mt-1 font-mono text-[10px] text-neutral-400">${escapeHtml(formatAdminTimestamp(item.createdAt))}</p>
        </td>
        <td class="px-4 py-3.5 whitespace-nowrap">
          <p class="text-xs font-semibold text-neutral-900">${escapeHtml(item.buyerName || 'Verified Buyer')}</p>
        </td>
        <td class="px-4 py-3.5 whitespace-nowrap">
          <span class="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-2 py-1 text-xs font-bold text-amber-800" dir="ltr">
            <span>${stars}</span>
            <span class="tabular-nums">${escapeHtml(item.rating)}/5</span>
          </span>
        </td>
        <td class="px-4 py-3.5 min-w-[260px] max-w-[380px]">
          <p class="text-xs leading-relaxed text-neutral-800 whitespace-pre-line break-words">${escapeHtml(item.reviewText)}</p>
        </td>
        <td class="px-4 py-3.5 whitespace-nowrap">
          <span class="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${cls}">${escapeHtml(st)}</span>
          ${item.moderatedAt ? `<p class="mt-1 font-mono text-[10px] text-neutral-400">${escapeHtml(formatAdminTimestamp(item.moderatedAt))}</p>` : ''}
        </td>
        <td class="px-4 py-3.5 min-w-[240px]">
          <div class="space-y-2">
            <input type="text" data-review-note-input="${escapeHtml(item.id)}" value="${escapeHtml(item.moderationNote || '')}" maxlength="400" placeholder="Optional moderation note..." class="w-full min-h-[34px] px-2.5 py-1 text-xs rounded-lg border border-neutral-200 bg-neutral-50 text-neutral-900 focus:bg-white focus:border-neutral-900 focus:ring-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" data-moderate-review="${escapeHtml(item.id)}" data-decision="approved" ${st === 'approved' ? 'disabled' : ''} class="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-40 cursor-pointer">
                Approve &amp; Publish
              </button>
              <button type="button" data-moderate-review="${escapeHtml(item.id)}" data-decision="rejected" ${st === 'rejected' ? 'disabled' : ''} class="min-h-[32px] px-2.5 py-1 rounded-lg border border-red-200 bg-white text-red-700 text-xs font-semibold hover:bg-red-50 disabled:opacity-40 cursor-pointer">
                Reject
              </button>
            </div>
          </div>
        </td>
      </tr>`;
    }).join('');
  }

  async function moderateCustomerReview(ratingId, decision, triggerBtn) {
    if (state.adminRole !== 'super_admin') {
      showToast('Only a Super Admin can moderate customer reviews.', 'error');
      return;
    }
    const noteInput = document.querySelector(`[data-review-note-input="${CSS.escape(ratingId)}"]`);
    const moderationNote = noteInput ? noteInput.value.trim() : '';
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const res = await adminApiFetch(`/api/admin/reviews/${encodeURIComponent(ratingId)}/moderate`, {
        method: 'POST',
        body: { decision, moderationNote }
      });
      if (res?.review) {
        const idx = state.reviews.findIndex(r => r.id === ratingId);
        if (idx >= 0) {
          state.reviews[idx] = { ...state.reviews[idx], ...res.review };
        }
      }
      await loadAuditLogs();
      renderReviewsModerationTable();
      renderAuditLogTable();
      showToast(
        decision === 'approved'
          ? 'Review approved and published to the seller profile.'
          : 'Review rejected and hidden from public view.',
        'success'
      );
    } catch (err) {
      showToast(err?.message || 'Failed to moderate review.', 'error');
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }


  function wireEvents() {
    document.querySelectorAll('.review-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.reviewFilter = btn.dataset.reviewFilter || 'pending';
        renderReviewsModerationTable();
      });
    });

    document.getElementById('reviews-search-input')?.addEventListener('input', e => {
      state.reviewSearch = e.target.value || '';
      renderReviewsModerationTable();
    });

    document.getElementById('admin-reviews-tbody')?.addEventListener('click', e => {
      const btn = e.target.closest('button[data-moderate-review]');
      if (!btn) return;
      const ratingId = btn.getAttribute('data-moderate-review');
      const decision = btn.getAttribute('data-decision');
      if (ratingId && (decision === 'approved' || decision === 'rejected')) {
        moderateCustomerReview(ratingId, decision, btn);
      }
    });
  }

  return {
    loadAdminReviews,
    renderReviewsModerationTable,
    moderateCustomerReview,
    wireEvents
  };
}
