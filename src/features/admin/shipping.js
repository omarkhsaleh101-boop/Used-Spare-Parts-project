import { apiUrl } from '/src/shared/lib/api-client.js';
import { escapeHtml } from '/src/shared/lib/html-utils.js';
import { formatAdminTimestamp, formatEgpAmount } from '/src/features/admin/admin-helpers.js';
import { formatEngineCCLabel, normalizeEngineCC } from '/src/data/engineDisplacements.js';
import {
  EGYPT_GOVERNORATES,
  SHIPPING_STATUSES,
  SHIPPING_STATUS_META,
  normalizeShippingStatus
} from '/src/features/orders/order-leads-shipping.js';

export function createShippingModule({
  state,
  adminApiFetch,
  showToast
}) {
  let demoShipRatesCache = new Map();

  async function loadDemoShippingRates() {
    const configRes = await fetch(apiUrl('/api/demo-checkout/config'));
    if (!configRes.ok) throw new Error('Unable to load prototype configuration.');
    const config = await configRes.json();
    const panel = document.getElementById('demo-shipping-rates');
    if (!panel) return;
    panel.classList.toggle('hidden', !config.enabled);
    if (!config.enabled) return;
    const { rates } = await adminApiFetch('/api/admin/demo-shipping-rates');
    demoShipRatesCache = new Map(rates.map(rate => [`${rate.governorate}:${rate.package_size}`, rate.amount_piasters]));
    const tbody = document.getElementById('demo-rates-tbody');
    if (!tbody) return;
    const cellInput = (gov, size) => {
      const piasters = demoShipRatesCache.get(`${gov.id}:${size}`);
      const value = Number.isInteger(piasters) ? (piasters / 100).toFixed(2) : '';
      return `<td class="px-2 py-1.5">
        <input type="number" min="0" step="0.01" inputmode="decimal"
          data-rate-gov="${escapeHtml(gov.id)}" data-rate-size="${size}" value="${value}"
          placeholder="—" aria-label="${escapeHtml(gov.en)} ${size} shipping price EGP"
          class="w-28 rounded-lg border border-neutral-300 px-2.5 py-1.5 text-sm tabular-nums focus:border-sky-600 focus:ring-1 focus:ring-sky-600"/>
      </td>`;
    };
    tbody.innerHTML = EGYPT_GOVERNORATES.map(gov => `
      <tr class="hover:bg-neutral-50">
        <td class="px-3 py-1.5 whitespace-nowrap">
          <span class="block text-xs font-bold text-neutral-900">${escapeHtml(gov.ar)}</span>
          <span class="block text-[10px] text-neutral-500">${escapeHtml(gov.en)}</span>
        </td>
        ${cellInput(gov, 'small')}
        ${cellInput(gov, 'medium')}
        ${cellInput(gov, 'large')}
      </tr>`).join('');
    const status = document.getElementById('demo-rates-status');
    if (status) {
      const total = EGYPT_GOVERNORATES.length * 3;
      status.textContent = rates.length
        ? `${rates.length} of ${total} rates configured. Configured rows are pre-filled above; press “Save all rates” after editing.`
        : `No shipping rates configured yet. Fill in the price for each destination and package size, then press “Save all rates”.`;
    }
  }

  async function loadShippingMonitorOrders() {
    try {
      const data = await adminApiFetch('/api/admin/shipping-orders');
      state.shippingOrders = Array.isArray(data?.orders) ? data.orders : [];
      state.shippingSummary = data?.summary || {
        total: state.shippingOrders.length,
        pending_confirmation: 0,
        ready_for_pickup: 0,
        in_transit: 0,
        delivered: 0,
        cancelled: 0
      };
    } catch (err) {
      console.warn('Could not load shipping monitor orders:', err?.message || err);
      state.shippingOrders = [];
    }
  }

  function populateShippingGovernorateSelect() {
    const select = document.getElementById('shipping-governorate-filter');
    if (!select || select.dataset.populated === '1') return;
    select.innerHTML = [
      '<option value="all">All Governorates (27)</option>',
      ...EGYPT_GOVERNORATES.map(gov => `<option value="${escapeHtml(gov.ar)}">${escapeHtml(gov.en)} (${escapeHtml(gov.ar)})</option>`)
    ].join('');
    select.dataset.populated = '1';
  }

  function renderShippingMonitorTable() {
    populateShippingGovernorateSelect();

    const allOrders = Array.isArray(state.shippingOrders) ? state.shippingOrders : [];
    const counts = {
      all: allOrders.length,
      pending_confirmation: 0,
      ready_for_pickup: 0,
      in_transit: 0,
      delivered: 0,
      cancelled: 0
    };
    for (const order of allOrders) {
      const st = normalizeShippingStatus(order.shippingStatus, order.status);
      if (counts[st] !== undefined) counts[st] += 1;
    }

    Object.entries(counts).forEach(([key, val]) => {
      const el = document.querySelector(`[data-count-shipping="${key}"]`);
      if (el) el.textContent = String(val);
    });

    const navBadge = document.getElementById('nav-badge-shipping-pending');
    if (navBadge) navBadge.textContent = String(counts.pending_confirmation);

    let filtered = allOrders;
    if (state.shippingStatusFilter && state.shippingStatusFilter !== 'all') {
      filtered = filtered.filter(o => normalizeShippingStatus(o.shippingStatus, o.status) === state.shippingStatusFilter);
    }
    if (state.shippingGovernorateFilter && state.shippingGovernorateFilter !== 'all') {
      filtered = filtered.filter(o => o.governorate === state.shippingGovernorateFilter);
    }
    const q = String(state.shippingSearch || '').trim().toLowerCase();
    if (q) {
      filtered = filtered.filter(o => [
        o.orderNumber,
        o.partName,
        o.sellerName,
        o.sellerPhone,
        o.buyerName,
        o.buyerContact,
        o.governorate,
        o.addressNotes,
        o.trackingCode,
        o.monitoringNotes
      ].join(' ').toLowerCase().includes(q));
    }

    const tbody = document.getElementById('admin-shipping-tbody');
    if (!tbody) return;

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="px-5 py-10 text-center text-xs text-neutral-500">No orders match the current shipping monitor filters.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(order => {
      const shippingStatus = normalizeShippingStatus(order.shippingStatus, order.status);
      const meta = SHIPPING_STATUS_META[shippingStatus] || SHIPPING_STATUS_META.pending_confirmation;
      const statusOptionsHtml = SHIPPING_STATUSES.map(code => {
        const m = SHIPPING_STATUS_META[code];
        return `<option value="${escapeHtml(code)}" ${code === shippingStatus ? 'selected' : ''}>${escapeHtml(m.en)}</option>`;
      }).join('');
      const total = (Number(order.listingPrice || 0) * Math.max(1, Number(order.quantity || 1)));
      const vehicle = [order.listingMake, order.listingModel, order.listingYear].filter(Boolean).join(' ');
      const orderCC = normalizeEngineCC(order.listingEngineCC);
      const orderCCBadge = orderCC && orderCC !== 'all'
        ? formatEngineCCLabel(orderCC, 'en', { compact: true })
        : '';

      return `<tr data-shipping-order-row="${escapeHtml(order.id)}" class="hover:bg-neutral-50/60 align-top">
        <td class="px-4 py-3 whitespace-nowrap">
          <div class="font-mono text-xs font-bold text-neutral-900">${escapeHtml(order.orderNumber || order.id.slice(0, 8))}</div>
          <div class="text-[11px] text-neutral-500 mt-0.5">${escapeHtml(formatAdminTimestamp(order.createdAt))}</div>
          <span class="mt-1 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}">${escapeHtml(meta.en)}</span>
        </td>
        <td class="px-4 py-3 min-w-[180px]">
          <div class="font-semibold text-xs text-neutral-900">${escapeHtml(order.partName || 'Spare Part')}</div>
          ${(vehicle || orderCCBadge) ? `<div class="flex items-center gap-1.5 flex-wrap text-[11px] text-neutral-500 mt-0.5">${vehicle ? `<span>${escapeHtml(vehicle)}</span>` : ''}${orderCCBadge ? `<span class="inline-flex items-center rounded bg-neutral-100 border border-neutral-200 px-1.5 py-0 text-[10px] font-mono font-bold text-neutral-700">${escapeHtml(orderCCBadge)}</span>` : ''}</div>` : ''}
          <div class="text-[11px] font-mono font-bold text-neutral-800 mt-1">Qty ${escapeHtml(order.quantity || 1)} · ${escapeHtml(formatEgpAmount(total))}</div>
        </td>
        <td class="px-4 py-3 min-w-[140px]">
          <div class="text-xs font-semibold text-neutral-900">${escapeHtml(order.sellerName || 'Seller')}</div>
          <div class="font-mono text-[11px] text-neutral-600 mt-0.5">${escapeHtml(order.sellerPhone || '—')}</div>
        </td>
        <td class="px-4 py-3 min-w-[150px]">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-xs font-semibold text-neutral-900">${escapeHtml(order.buyerName || 'Buyer')}</span>
            ${order.isGuestOrder ? '<span class="rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Guest</span>' : ''}
          </div>
          <div class="font-mono text-[11px] text-neutral-600 mt-0.5">${escapeHtml(order.buyerContact || '—')}</div>
        </td>
        <td class="px-4 py-3 min-w-[150px]">
          <div class="text-xs font-bold text-neutral-900">${escapeHtml(order.governorate || 'Unspecified')}</div>
          ${order.addressNotes ? `<div class="text-[11px] text-neutral-600 mt-0.5 line-clamp-2">${escapeHtml(order.addressNotes)}</div>` : '<div class="text-[11px] text-neutral-400 mt-0.5">No address notes</div>'}
        </td>
        <td class="px-4 py-3 min-w-[270px] space-y-2">
          <select data-shipping-status-select class="w-full min-h-[34px] rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-900">
            ${statusOptionsHtml}
          </select>
          <input data-shipping-tracking-input type="text" maxlength="100" value="${escapeHtml(order.trackingCode || '')}" placeholder="Tracking code (e.g., Bosta / Aramex #)" class="w-full min-h-[32px] rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 font-mono text-xs text-neutral-900 focus:bg-white">
          <input data-shipping-notes-input type="text" maxlength="1000" value="${escapeHtml(order.monitoringNotes || '')}" placeholder="Internal monitoring notes..." class="w-full min-h-[32px] rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs text-neutral-900 focus:bg-white">
        </td>
        <td class="px-4 py-3 text-right whitespace-nowrap">
          <button type="button" data-save-shipping-order="${escapeHtml(order.id)}" class="inline-flex items-center gap-1 min-h-[34px] px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors cursor-pointer">
            <span class="material-symbols-outlined text-[15px]" aria-hidden="true">save</span>
            <span>Save</span>
          </button>
        </td>
      </tr>`;
    }).join('');
  }

  async function handleSaveShippingOrder(orderId, rowEl, buttonEl) {
    if (!orderId || !rowEl) return;
    const statusSelect = rowEl.querySelector('[data-shipping-status-select]');
    const trackingInput = rowEl.querySelector('[data-shipping-tracking-input]');
    const notesInput = rowEl.querySelector('[data-shipping-notes-input]');

    const payload = {
      shippingStatus: statusSelect?.value || 'pending_confirmation',
      trackingCode: trackingInput?.value?.trim() || '',
      monitoringNotes: notesInput?.value?.trim() || ''
    };

    if (buttonEl) {
      buttonEl.disabled = true;
      buttonEl.textContent = 'Saving...';
    }
    try {
      const result = await adminApiFetch(`/api/admin/orders/${encodeURIComponent(orderId)}/shipping`, {
        method: 'PATCH',
        body: payload
      });
      if (result?.order) {
        const idx = state.shippingOrders.findIndex(o => o.id === orderId);
        if (idx >= 0) {
          state.shippingOrders[idx] = { ...state.shippingOrders[idx], ...result.order };
        }
        renderShippingMonitorTable();
      }
      showToast('Shipping monitoring status saved.', 'success');
    } catch (err) {
      showToast(err?.message || 'Could not update shipping status.', 'error');
      if (buttonEl) {
        buttonEl.disabled = false;
        buttonEl.textContent = 'Save';
      }
    }
  }


  // ---------------------------------------------------------------------------
  // Moderation Queue (pending sellers/listings + recent photo spot-check)
  // ---------------------------------------------------------------------------


  function wireEvents() {
    document.getElementById('demo-rates-save-all')?.addEventListener('click', async e => {
      e.preventDefault();
      const button = e.currentTarget;
      const inputs = Array.from(document.querySelectorAll('#demo-rates-tbody input[data-rate-gov]'));
      const updates = [];
      for (const input of inputs) {
        const raw = String(input.value || '').trim();
        if (!raw) continue;
        const amount = Number(raw);
        if (!Number.isFinite(amount) || amount < 0) {
          input.classList.add('border-rose-500');
          showToast('Shipping prices must be positive numbers.', 'error');
          return;
        }
        input.classList.remove('border-rose-500');
        const key = `${input.dataset.rateGov}:${input.dataset.rateSize}`;
        const amountPiasters = Math.round(amount * 100);
        if (demoShipRatesCache.get(key) !== amountPiasters) {
          updates.push({ governorate: input.dataset.rateGov, packageSize: input.dataset.rateSize, amountPiasters });
        }
      }
      if (!updates.length) {
        showToast('No shipping rate changes to save.', 'success');
        return;
      }
      button.disabled = true;
      try {
        for (const update of updates) {
          await adminApiFetch('/api/admin/demo-shipping-rates', { method: 'PUT', body: update });
        }
        await loadDemoShippingRates();
        showToast(`${updates.length} shipping rate${updates.length === 1 ? '' : 's'} saved.`, 'success');
      } catch (err) {
        showToast(err.message || 'Unable to save shipping rates.', 'error');
      } finally { button.disabled = false; }
    });
  }

  return {
    loadDemoShippingRates,
    loadShippingMonitorOrders,
    populateShippingGovernorateSelect,
    renderShippingMonitorTable,
    handleSaveShippingOrder,
    wireEvents
  };
}
