import { createSellerManualOrder } from '/src/features/orders/orders-api.js';
import { EGYPT_GOVERNORATES } from '/src/features/orders/order-leads-shipping.js';

export function buildScannedSalesOrderPayload({ order_meta = {}, items = [], bundles = [], computed_financials = {} } = {}) {
    const cleanItems = Array.isArray(items) ? items : [];
    const itemNames = cleanItems
      .map((it) => String(it?.part_name_ar || it?.raw_text || '').trim())
      .filter(Boolean);
    let partName = itemNames.slice(0, 3).join(' + ');
    if (itemNames.length > 3) {
      partName += ` (+${itemNames.length - 3})`;
    }
    if (!partName) {
      const firstBundle = Array.isArray(bundles) ? bundles.find((b) => String(b?.label || '').trim()) : null;
      partName = String(firstBundle?.label || 'طلب فاتورة ورقية').trim();
    }
    const totalQuantity = cleanItems.reduce((sum, it) => {
      const q = Number(it?.quantity);
      return sum + (Number.isFinite(q) && q > 0 ? Math.round(q) : 1);
    }, 0);
    const totalAmount = Number(
      computed_financials?.computed_total ??
      order_meta?.written_total ??
      0
    );
    const vehicleRaw = String(order_meta?.vehicle_info || '').trim();
    const yearMatch = vehicleRaw.match(/\b(19|20)\d{2}\b/);
    const listingYear = yearMatch ? yearMatch[0] : '';
    const noteParts = [
      cleanItems.length > 1 ? `عدد البنود: ${cleanItems.length}` : '',
      order_meta?.warranty_terms ? `الضمان: ${String(order_meta.warranty_terms).trim()}` : '',
      order_meta?.order_notes ? String(order_meta.order_notes).trim() : '',
      cleanItems.map((it) => String(it?.notes || '').trim()).filter(Boolean).join(' · ')
    ].filter(Boolean);

    return {
      source: 'handwritten_sheet',
      partName: partName.slice(0, 200),
      quantity: Math.max(1, Math.min(1000, totalQuantity || 1)),
      listingPrice: Number.isFinite(totalAmount) && totalAmount > 0 ? totalAmount : 0,
      listingModel: vehicleRaw.slice(0, 100),
      listingYear: listingYear.slice(0, 40),
      listingEngineCC: order_meta?.engine_cc || '',
      buyerName: String(order_meta?.customer_name || '').trim() || 'عميل فاتورة ورقية',
      buyerContact: String(order_meta?.customer_phone || '').trim(),
      orderNumber: String(order_meta?.receipt_number || '').trim(),
      monitoringNotes: noteParts.join(' | ').slice(0, 1000),
      status: 'pending'
    };
  }

export function createManualOrderModalController({ state, appendCreatedSellerOrder, showToast }) {
  // Create Order Modal (Manual Order + Handwritten Sheet Import)
  const createOrderDialog = document.getElementById('seller-create-order-modal');
  const openCreateOrderModalBtn = document.getElementById('open-create-order-modal-btn');
  const closeCreateOrderModalBtn = document.getElementById('create-order-close-btn');
  const manualOrderCancelBtn = document.getElementById('manual-order-cancel-btn');
  const createOrderTabManual = document.getElementById('create-order-tab-manual');
  const createOrderTabHandwritten = document.getElementById('create-order-tab-handwritten');
  const createOrderPanelManual = document.getElementById('create-order-panel-manual');
  const createOrderPanelHandwritten = document.getElementById('create-order-panel-handwritten');
  const manualOrderForm = document.getElementById('manual-order-form');
  const manualOrderError = document.getElementById('manual-order-error');
  const manualOrderListingSelect = document.getElementById('manual-order-listing-select');
  const manualOrderPartNameInput = document.getElementById('manual-order-part-name');
  const manualOrderQuantityInput = document.getElementById('manual-order-quantity');
  const manualOrderPriceInput = document.getElementById('manual-order-price');
  const manualOrderMakeInput = document.getElementById('manual-order-make');
  const manualOrderModelInput = document.getElementById('manual-order-model');
  const manualOrderYearInput = document.getElementById('manual-order-year');
  const manualOrderStatusSelect = document.getElementById('manual-order-status');
  const manualOrderBuyerNameInput = document.getElementById('manual-order-buyer-name');
  const manualOrderBuyerPhoneInput = document.getElementById('manual-order-buyer-phone');
  const manualOrderGovernorateSelect = document.getElementById('manual-order-governorate');
  const manualOrderAddressNotesInput = document.getElementById('manual-order-address-notes');
  const manualOrderNotesInput = document.getElementById('manual-order-notes');
  const manualOrderSubmitBtn = document.getElementById('manual-order-submit-btn');

  function populateManualOrderGovernorateSelect() {
    if (!manualOrderGovernorateSelect || manualOrderGovernorateSelect.dataset.populated === '1') return;
    for (const gov of EGYPT_GOVERNORATES) {
      const opt = document.createElement('option');
      opt.value = gov.ar;
      opt.textContent = gov.ar;
      manualOrderGovernorateSelect.appendChild(opt);
    }
    manualOrderGovernorateSelect.dataset.populated = '1';
  }
  populateManualOrderGovernorateSelect();

  function populateManualOrderListingSelect() {
    if (!manualOrderListingSelect) return;
    const prevValue = manualOrderListingSelect.value;
    manualOrderListingSelect.innerHTML = '<option value="">— طلب مخصص / قطعة غير مدرجة بالمخزون —</option>';
    for (const item of state.allListings || []) {
      const opt = document.createElement('option');
      opt.value = item.id;
      const veh = [item.make, item.model, item.year].filter(Boolean).join(' ');
      const priceText = Number(item.price || 0) > 0 ? ` — ${Number(item.price).toLocaleString('en-US')} ج.م` : '';
      opt.textContent = `${item.partName || 'قطعة غيار'}${veh ? ` (${veh})` : ''}${priceText}`;
      manualOrderListingSelect.appendChild(opt);
    }
    if (prevValue && [...manualOrderListingSelect.options].some(o => o.value === prevValue)) {
      manualOrderListingSelect.value = prevValue;
    }
  }

  function setCreateOrderMethod(method) {
    const isHandwritten = method === 'handwritten';
    createOrderPanelManual?.classList.toggle('hidden', isHandwritten);
    createOrderPanelHandwritten?.classList.toggle('hidden', !isHandwritten);
    if (createOrderTabManual) {
      createOrderTabManual.setAttribute('aria-selected', String(!isHandwritten));
      createOrderTabManual.classList.toggle('bg-zinc-900', !isHandwritten);
      createOrderTabManual.classList.toggle('text-white', !isHandwritten);
      createOrderTabManual.classList.toggle('shadow-sm', !isHandwritten);
      createOrderTabManual.classList.toggle('text-zinc-700', isHandwritten);
      createOrderTabManual.classList.toggle('hover:text-zinc-900', isHandwritten);
    }
    if (createOrderTabHandwritten) {
      createOrderTabHandwritten.setAttribute('aria-selected', String(isHandwritten));
      createOrderTabHandwritten.classList.toggle('bg-zinc-900', isHandwritten);
      createOrderTabHandwritten.classList.toggle('text-white', isHandwritten);
      createOrderTabHandwritten.classList.toggle('shadow-sm', isHandwritten);
      createOrderTabHandwritten.classList.toggle('text-zinc-700', !isHandwritten);
      createOrderTabHandwritten.classList.toggle('hover:text-zinc-900', !isHandwritten);
    }
  }

  function showManualOrderError(msg) {
    if (!manualOrderError) return;
    if (!msg) {
      manualOrderError.textContent = '';
      manualOrderError.classList.add('hidden');
      return;
    }
    manualOrderError.textContent = msg;
    manualOrderError.classList.remove('hidden');
  }

  function openCreateOrderModal(initialMethod = 'manual') {
    if (!createOrderDialog) return;
    populateManualOrderGovernorateSelect();
    populateManualOrderListingSelect();
    showManualOrderError('');
    setCreateOrderMethod(initialMethod);
    if (!createOrderDialog.open) {
      createOrderDialog.showModal();
    }
  }

  function closeCreateOrderModal() {
    if (createOrderDialog?.open) {
      createOrderDialog.close();
    }
  }

  openCreateOrderModalBtn?.addEventListener('click', () => openCreateOrderModal('manual'));
  closeCreateOrderModalBtn?.addEventListener('click', closeCreateOrderModal);
  manualOrderCancelBtn?.addEventListener('click', closeCreateOrderModal);
  createOrderDialog?.addEventListener('click', (event) => {
    if (event.target === createOrderDialog) closeCreateOrderModal();
  });
  createOrderTabManual?.addEventListener('click', () => setCreateOrderMethod('manual'));
  createOrderTabHandwritten?.addEventListener('click', () => setCreateOrderMethod('handwritten'));

  manualOrderListingSelect?.addEventListener('change', () => {
    const selectedId = manualOrderListingSelect.value;
    if (!selectedId) return;
    const item = (state.allListings || []).find(l => l.id === selectedId);
    if (!item) return;
    if (manualOrderPartNameInput) manualOrderPartNameInput.value = item.partName || '';
    if (manualOrderMakeInput) manualOrderMakeInput.value = item.make || '';
    if (manualOrderModelInput) manualOrderModelInput.value = item.model || '';
    if (manualOrderYearInput) manualOrderYearInput.value = item.year || '';
    if (manualOrderPriceInput) manualOrderPriceInput.value = Number(item.price || 0) > 0 ? String(item.price) : '';
  });

  manualOrderForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    showManualOrderError('');

    const partName = String(manualOrderPartNameInput?.value || '').trim();
    const buyerName = String(manualOrderBuyerNameInput?.value || '').trim();
    const buyerContact = String(manualOrderBuyerPhoneInput?.value || '').trim();
    const quantityNum = Number(manualOrderQuantityInput?.value || 1);
    const priceRaw = String(manualOrderPriceInput?.value || '').trim();
    const listingPrice = priceRaw === '' ? 0 : Number(priceRaw);

    if (!partName) {
      showManualOrderError('يرجى كتابة اسم القطعة المطلوبة.');
      manualOrderPartNameInput?.focus();
      return;
    }
    if (!Number.isFinite(quantityNum) || quantityNum < 1 || quantityNum > 1000) {
      showManualOrderError('الكمية يجب أن تكون رقمًا صحيحًا بين 1 و 1000.');
      manualOrderQuantityInput?.focus();
      return;
    }
    if (!Number.isFinite(listingPrice) || listingPrice < 0) {
      showManualOrderError('السعر المدخل غير صالح.');
      manualOrderPriceInput?.focus();
      return;
    }
    if (buyerName.length < 2) {
      showManualOrderError('يرجى كتابة اسم المشتري.');
      manualOrderBuyerNameInput?.focus();
      return;
    }
    const phoneDigits = buyerContact.replace(/\D/g, '');
    if (phoneDigits.length < 7 || phoneDigits.length > 20) {
      showManualOrderError('يرجى إدخال رقم هاتف صحيح للمشتري.');
      manualOrderBuyerPhoneInput?.focus();
      return;
    }

    const submitLabelEl = manualOrderSubmitBtn?.querySelector('span:last-child');
    if (manualOrderSubmitBtn) manualOrderSubmitBtn.disabled = true;
    if (submitLabelEl) submitLabelEl.textContent = 'جارٍ الحفظ...';

    try {
      const selectedListingId = String(manualOrderListingSelect?.value || '').trim();
      const selectedListing = selectedListingId ? (state.allListings || []).find(l => l.id === selectedListingId) : null;
      const result = await createSellerManualOrder({
        source: 'manual',
        listingId: selectedListingId,
        partName,
        quantity: Math.round(quantityNum),
        listingPrice,
        listingMake: String(manualOrderMakeInput?.value || '').trim(),
        listingModel: String(manualOrderModelInput?.value || '').trim(),
        listingYear: String(manualOrderYearInput?.value || '').trim(),
        listingEngineCC: selectedListing?.engineCC || '',
        buyerName,
        buyerContact,
        governorate: String(manualOrderGovernorateSelect?.value || '').trim(),
        addressNotes: String(manualOrderAddressNotesInput?.value || '').trim(),
        monitoringNotes: String(manualOrderNotesInput?.value || '').trim(),
        status: String(manualOrderStatusSelect?.value || 'pending').trim()
      });

      appendCreatedSellerOrder(result);
      manualOrderForm.reset();
      if (manualOrderQuantityInput) manualOrderQuantityInput.value = '1';
      closeCreateOrderModal();
      showToast('تمت إضافة الطلب اليدوي إلى طلبات الشراء بنجاح.', 'success');
    } catch (err) {
      showManualOrderError(err?.message || 'تعذر حفظ الطلب الجديد.');
    } finally {
      if (manualOrderSubmitBtn) manualOrderSubmitBtn.disabled = false;
      if (submitLabelEl) submitLabelEl.textContent = 'حفظ وإضافة للطلبات';
    }
  });


  return {
    populateManualOrderListingSelect,
    openCreateOrderModal,
    closeCreateOrderModal
  };
}
