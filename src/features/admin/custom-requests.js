import { supabase } from '/src/features/auth/auth-api.js';
import { escapeHtml } from '/src/shared/lib/html-utils.js';
import {
  doesSellerMatchCarDetails,
  formatSellerSpecialtiesSummary
} from '/src/features/seller/seller-specialties.js';
import { buildAdminWhatsAppLink, formatAdminTimestamp } from '/src/features/admin/admin-helpers.js';

export function createCustomRequestsModule({
  state,
  adminApiFetch,
  showToast,
  logAuditAction,
  loadAuditLogs,
  renderOverview,
  renderAuditLogTable
}) {
  async function loadCustomRequests() {
    try {
      const apiData = await adminApiFetch('/api/admin/custom-requests');
      if (Array.isArray(apiData?.requests)) {
        state.customRequests = apiData.requests;
        return;
      }
    } catch (err) {
      // Fall back to direct PostgREST query only when server admin client isn't configured
      if (err?.status && err.status !== 503 && err.status !== 404 && err.status !== 502) {
        throw err;
      }
    }

    const { data, error } = await supabase
      .from('custom_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) throw new Error('Could not load custom requests.');
    state.customRequests = Array.isArray(data) ? data : [];
  }

  function getSellerResponseBadgeMeta(status) {
    const normalized = String(status || 'new').toLowerCase();
    const map = {
      new: { label: 'New for seller', classes: 'bg-blue-50 text-blue-800 border-blue-200' },
      reviewing: { label: 'Seller reviewing', classes: 'bg-amber-50 text-amber-800 border-amber-200' },
      available: { label: 'Part available', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
      unavailable: { label: 'Not available', classes: 'bg-red-50 text-red-700 border-red-200' },
      fulfilled: { label: 'Fulfilled by seller', classes: 'bg-emerald-100 text-emerald-900 border-emerald-300' }
    };
    return map[normalized] || map.new;
  }

  function renderCustomRequestsTable() {
    const counts = { all: state.customRequests.length, pending: 0, contacted: 0, fulfilled: 0, closed: 0 };
    for (const r of state.customRequests) {
      const st = String(r.status || 'pending').toLowerCase();
      if (counts[st] !== undefined) counts[st] += 1;
    }
    for (const key of Object.keys(counts)) {
      const el = document.querySelector(`[data-count-requests="${key}"]`);
      if (el) el.textContent = String(counts[key]);
    }

    const tbody = document.getElementById('admin-requests-tbody');
    if (!tbody) return;
    const sellerById = new Map(state.sellers.map(s => [s.id, s]));
    const q = state.requestSearch.trim().toLowerCase();
    const visible = state.customRequests.filter(req => {
      const st = String(req.status || 'pending').toLowerCase();
      if (state.requestFilter !== 'all' && st !== state.requestFilter) return false;
      if (!q) return true;
      const assignedSeller = req.assigned_seller_id ? sellerById.get(req.assigned_seller_id) : null;
      return [
        req.car_details,
        req.vin,
        req.part_description,
        req.requester_name,
        req.whatsapp_phone,
        req.admin_notes,
        assignedSeller?.storeName,
        assignedSeller?.sellerName
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });

    if (visible.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="px-5 py-10 text-center text-xs text-neutral-500">
            No custom part requests match the current filter.
          </td>
        </tr>
      `;
      return;
    }

    const activeSellers = state.sellers.filter(s => !s.isSuspended);

    tbody.innerHTML = visible.map(req => {
      const status = String(req.status || 'pending').toLowerCase();
      const waHref = buildAdminWhatsAppLink(req);
      const assignedSellerId = req.assigned_seller_id || '';
      const assignedSeller = assignedSellerId ? sellerById.get(assignedSellerId) : null;
      const responseMeta = assignedSellerId ? getSellerResponseBadgeMeta(req.seller_response_status) : null;

      // Sort matching specialist sellers first in the dropdown for quick routing
      const sellerChoices = [...activeSellers];
      if (assignedSeller && assignedSeller.isSuspended) {
        sellerChoices.unshift(assignedSeller);
      }
      const sortedChoices = sellerChoices
        .map(s => ({
          seller: s,
          matchesCar: doesSellerMatchCarDetails(s, req.car_details),
          summary: formatSellerSpecialtiesSummary(s, { lang: 'en', maxMakes: 2, maxModelsPerMake: 1 })
        }))
        .sort((a, b) => {
          if (a.matchesCar !== b.matchesCar) return a.matchesCar ? -1 : 1;
          return String(a.seller.storeName || a.seller.sellerName || '').localeCompare(
            String(b.seller.storeName || b.seller.sellerName || '')
          );
        });

      const sellerOptionsHtml = sortedChoices.map(({ seller, matchesCar, summary }) => {
        const baseLabel = seller.storeName || seller.sellerName || seller.phone || seller.id;
        const matchPrefix = matchesCar ? '★ ' : '';
        const specSuffix = summary ? ` (${summary})` : '';
        const suspSuffix = seller.isSuspended ? ' [Suspended]' : '';
        return `<option value="${escapeHtml(seller.id)}" ${assignedSellerId === seller.id ? 'selected' : ''}>${escapeHtml(`${matchPrefix}${baseLabel}${specSuffix}${suspSuffix}`)}</option>`;
      }).join('');

      return `
        <tr class="hover:bg-neutral-50" data-request-row="${escapeHtml(req.id)}">
          <td class="px-4 py-3.5 align-top">
            <p class="font-semibold text-neutral-900 text-sm">${escapeHtml(req.car_details || '—')}</p>
            <p class="text-xs font-mono text-neutral-500 mt-0.5">VIN: ${escapeHtml(req.vin || 'Not provided')}</p>
            <p class="text-[11px] text-neutral-400 mt-0.5">${escapeHtml(formatAdminTimestamp(req.created_at))}</p>
          </td>
          <td class="px-4 py-3.5 align-top max-w-xs">
            <p class="text-xs text-neutral-800 leading-relaxed whitespace-pre-wrap break-words">${escapeHtml(req.part_description || '—')}</p>
          </td>
          <td class="px-4 py-3.5 align-top whitespace-nowrap">
            <p class="text-xs font-semibold text-neutral-900">${escapeHtml(req.requester_name || 'Guest Visitor')}</p>
            <p class="text-xs font-mono text-neutral-600 mt-0.5">${escapeHtml(req.whatsapp_phone || '—')}</p>
            ${waHref ? `
              <a href="${escapeHtml(waHref)}" target="_blank" rel="noopener noreferrer" class="mt-2 inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-md bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 transition-colors">
                <span class="material-symbols-outlined text-[15px]" aria-hidden="true">chat</span>
                <span>WhatsApp</span>
              </a>
            ` : ''}
          </td>
          <td class="px-4 py-3.5 align-top min-w-[230px]">
            <select data-assign-request-seller="${escapeHtml(req.id)}" aria-label="Assign seller for ${escapeHtml(req.car_details || req.id)}" class="w-full min-h-[36px] text-xs font-medium rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-neutral-800 focus:border-neutral-900 focus:ring-0 cursor-pointer">
              <option value="">Unassigned</option>
              ${sellerOptionsHtml}
            </select>
            ${assignedSellerId && responseMeta ? `
              <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span class="inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${responseMeta.classes}">${escapeHtml(responseMeta.label)}</span>
                ${req.assigned_at ? `<span class="text-[10px] text-neutral-400 font-mono">${escapeHtml(formatAdminTimestamp(req.assigned_at))}</span>` : ''}
              </div>
              ${req._sellerWhatsAppUrl ? `
                <a href="${escapeHtml(req._sellerWhatsAppUrl)}" target="_blank" rel="noopener noreferrer" class="mt-1.5 inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-md bg-emerald-700 text-white text-[11px] font-semibold hover:bg-emerald-800 transition-colors">
                  <span class="material-symbols-outlined text-[14px]" aria-hidden="true">chat</span>
                  <span>Notify Seller (WhatsApp)</span>
                </a>
              ` : ''}
              ${req.seller_response_note ? `<p class="mt-1 text-[11px] text-neutral-600 break-words">Seller note: ${escapeHtml(req.seller_response_note)}</p>` : ''}
            ` : ''}
          </td>
          <td class="px-4 py-3.5 align-top">
            <select data-request-status="${escapeHtml(req.id)}" aria-label="Status for request ${escapeHtml(req.car_details || req.id)}" class="min-h-[36px] text-xs font-semibold rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-neutral-800 focus:border-neutral-900 focus:ring-0 cursor-pointer">
              <option value="pending" ${status === 'pending' ? 'selected' : ''}>Pending</option>
              <option value="contacted" ${status === 'contacted' ? 'selected' : ''}>Contacted</option>
              <option value="fulfilled" ${status === 'fulfilled' ? 'selected' : ''}>Fulfilled</option>
              <option value="closed" ${status === 'closed' ? 'selected' : ''}>Closed</option>
            </select>
          </td>
          <td class="px-4 py-3.5 align-top min-w-[240px]">
            <div class="flex items-center gap-1.5">
              <input type="text" data-request-notes="${escapeHtml(req.id)}" value="${escapeHtml(req.admin_notes || '')}" maxlength="500" placeholder="Add internal sourcing note..." aria-label="Admin notes for ${escapeHtml(req.car_details || req.id)}" class="flex-1 min-h-[36px] px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 bg-neutral-50 text-neutral-900 focus:bg-white focus:border-neutral-900 focus:ring-0">
              <button type="button" data-save-request="${escapeHtml(req.id)}" class="min-h-[36px] px-3 py-1.5 rounded-lg bg-neutral-900 text-white text-xs font-semibold hover:bg-neutral-800 cursor-pointer shrink-0">Save</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }


  async function saveCustomRequestRow(requestId) {
    const statusEl = document.querySelector(`[data-request-status="${CSS.escape(requestId)}"]`);
    const notesEl = document.querySelector(`[data-request-notes="${CSS.escape(requestId)}"]`);
    const assignEl = document.querySelector(`[data-assign-request-seller="${CSS.escape(requestId)}"]`);
    if (!statusEl || !notesEl) return;

    const status = statusEl.value;
    const adminNotes = notesEl.value.trim();
    const target = state.customRequests.find(r => r.id === requestId);

    // If the admin changed the Assigned Seller dropdown and clicked Save directly, ensure assignment is persisted too
    if (assignEl) {
      const selectedSellerId = assignEl.value ? String(assignEl.value).trim() : null;
      const currentSellerId = target?.assigned_seller_id ? String(target.assigned_seller_id).trim() : null;
      if (selectedSellerId !== currentSellerId) {
        await assignCustomRequestToSeller(requestId, selectedSellerId);
      }
    }

    let updatedRow = null;
    let usedServerApi = false;
    try {
      const result = await adminApiFetch(`/api/admin/custom-requests/${encodeURIComponent(requestId)}`, {
        method: 'POST',
        body: { status, adminNotes }
      });
      updatedRow = result?.request || null;
      usedServerApi = true;
    } catch (err) {
      if (err?.status && err.status !== 503 && err.status !== 404 && err.status !== 502) {
        showToast(err.message || 'Failed to update custom request.', 'error');
        return;
      }
    }

    if (!usedServerApi) {
      const { error } = await supabase
        .from('custom_requests')
        .update({ status, admin_notes: adminNotes || null })
        .eq('id', requestId);

      if (error) {
        showToast('Failed to update custom request.', 'error');
        return;
      }
    }

    if (target) {
      if (updatedRow) {
        Object.assign(target, updatedRow);
      } else {
        target.status = status;
        target.admin_notes = adminNotes || null;
      }
    }
    renderOverview();
    renderCustomRequestsTable();
    showToast('Custom request saved.', 'success');
    if (usedServerApi) {
      await loadAuditLogs();
      renderAuditLogTable();
    } else {
      await logAuditAction('request.update', 'custom_request', requestId, { status, hasNotes: Boolean(adminNotes) });
    }
  }

  async function assignCustomRequestToSeller(requestId, sellerId) {
    const normalizedSellerId = sellerId ? String(sellerId).trim() : null;
    const selectEl = document.querySelector(`[data-assign-request-seller="${CSS.escape(requestId)}"]`);
    if (selectEl) selectEl.disabled = true;

    try {
      let updatedRequest = null;
      let sellerWhatsAppUrl = '';
      let whatsappNotification = null;
      if (state.usersApiAvailable) {
        const result = await adminApiFetch(`/api/admin/custom-requests/${encodeURIComponent(requestId)}/assign`, {
          method: 'POST',
          body: { sellerId: normalizedSellerId }
        });
        updatedRequest = result?.request || null;
        sellerWhatsAppUrl = String(result?.sellerWhatsAppUrl || '');
        whatsappNotification = result?.whatsappNotification || null;
      } else {
        const nowIso = new Date().toISOString();
        const patch = {
          assigned_seller_id: normalizedSellerId,
          assigned_at: normalizedSellerId ? nowIso : null,
          assigned_by: normalizedSellerId ? (state.user?.uid || null) : null,
          seller_response_status: 'new',
          seller_response_note: null
        };
        const { data, error } = await supabase
          .from('custom_requests')
          .update(patch)
          .eq('id', requestId)
          .select('*')
          .single();
        if (error) {
          const msg = String(error.message || '').toLowerCase();
          if (error.code === '42703' || error.code === 'PGRST204' || msg.includes('assigned_seller_id')) {
            throw new Error('Please run database migration 011_seller_specialties_and_request_assignment.sql in Supabase first.');
          }
          throw new Error(error.message || 'Could not assign custom request.');
        }
        updatedRequest = data;
        const targetSeller = normalizedSellerId ? state.sellers.find(s => s.id === normalizedSellerId) : null;
        await logAuditAction(
          normalizedSellerId ? 'request.assign' : 'request.unassign',
          'custom_request',
          requestId,
          {
            sellerId: normalizedSellerId,
            storeName: targetSeller?.storeName || targetSeller?.sellerName || ''
          }
        );
      }

      const target = state.customRequests.find(r => r.id === requestId);
      if (target && updatedRequest) {
        Object.assign(target, updatedRequest);
      } else if (target) {
        target.assigned_seller_id = normalizedSellerId;
        target.assigned_at = normalizedSellerId ? new Date().toISOString() : null;
        target.seller_response_status = 'new';
        target.seller_response_note = null;
      }
      if (target) {
        target._sellerWhatsAppUrl = normalizedSellerId ? sellerWhatsAppUrl : '';
      }

      renderCustomRequestsTable();
      await loadAuditLogs();
      renderAuditLogTable();

      const sellerObj = normalizedSellerId ? state.sellers.find(s => s.id === normalizedSellerId) : null;
      const sellerLabel = sellerObj ? (sellerObj.storeName || sellerObj.sellerName || 'seller') : '';
      let assignToast = 'Seller assignment removed.';
      if (normalizedSellerId) {
        if (whatsappNotification?.sent) {
          assignToast = `Assigned to ${sellerLabel} — WhatsApp notification sent automatically.`;
        } else if (sellerWhatsAppUrl) {
          assignToast = `Assigned to ${sellerLabel} — click "Notify Seller (WhatsApp)" to send alert.`;
        } else {
          assignToast = `Assigned to ${sellerLabel} — it now appears as a new request in their dashboard.`;
        }
      }
      showToast(assignToast, 'success');
    } catch (err) {
      showToast(err?.message || 'Failed to assign custom request.', 'error');
      renderCustomRequestsTable();
    }
  }


    function setRequestFilter(filter) {
      state.requestFilter = filter;
      document.querySelectorAll('.request-filter-btn').forEach(btn => {
        const active = btn.dataset.requestFilter === filter;
        btn.classList.toggle('bg-neutral-900', active);
        btn.classList.toggle('text-white', active);
        btn.classList.toggle('font-semibold', active);
        btn.classList.toggle('text-neutral-600', !active);
        btn.classList.toggle('hover:bg-neutral-100', !active);
      });
      renderCustomRequestsTable();
    }

  function wireEvents() {
    document.querySelectorAll('.request-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => setRequestFilter(btn.dataset.requestFilter));
    });

    document.getElementById('requests-search-input')?.addEventListener('input', e => {
      state.requestSearch = e.target.value;
      renderCustomRequestsTable();
    });

    document.getElementById('admin-requests-tbody')?.addEventListener('click', e => {
      const saveBtn = e.target.closest('[data-save-request]');
      if (!saveBtn) return;
      saveCustomRequestRow(saveBtn.dataset.saveRequest);
    });

    document.getElementById('admin-requests-tbody')?.addEventListener('change', e => {
      const assignSelect = e.target.closest('[data-assign-request-seller]');
      if (assignSelect) {
        assignCustomRequestToSeller(assignSelect.dataset.assignRequestSeller, assignSelect.value);
        return;
      }
      const select = e.target.closest('[data-request-status]');
      if (!select) return;
      saveCustomRequestRow(select.dataset.requestStatus);
    });

  }

  return {
    loadCustomRequests,
    getSellerResponseBadgeMeta,
    renderCustomRequestsTable,
    saveCustomRequestRow,
    assignCustomRequestToSeller,
    setRequestFilter,
    wireEvents
  };
}
