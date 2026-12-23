/**
 * Shared cart drawer for Souq Al-Asli (workshop/trader basket).
 *
 * Local-first: items persist in localStorage for everyone and sync to the
 * buyer's account (cart_items) when logged in. Checkout re-validates every
 * line against fresh listings, flags price/stock changes, then creates one
 * order request per line through the existing order lifecycle, grouped by
 * seller via cart_group_id. Unpriced lines go as quote requests.
 */
import { auth, getBuyerProfile, isAuthenticatedBuyerUser, onAuthStateChanged } from '../auth/auth-api.js';
import { attachTradePrices, fetchCartItems, syncCartItems } from '../seller/seller-api.js';
import { createOrderRequest } from '../orders/orders-api.js';
import { fetchListingCardsByIds } from '../listings/listings-api.js';
import {
  addToCartItems,
  cartItemsMissingEngineCC,
  cartTotals,
  normalizeCartEngineCC,
  normalizeCartItem,
  validateCartAgainstListings,
  CART_STORAGE_KEY
} from '../seller/workshop-trade.js';
import { isListingEngineCCSensitive } from '../../shared/lib/product-categories.js';
import {
  ENGINE_CC_SHOW_ALL_SENTINEL,
  getEngineCCOptionsForModel,
  normalizeEngineCC
} from '../../data/engineDisplacements.js';
import { EGYPT_GOVERNORATES } from '../orders/order-leads-shipping.js';

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function loadLocalCart() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(CART_STORAGE_KEY) || '[]');
    return (Array.isArray(raw) ? raw : []).map(normalizeCartItem).filter(Boolean);
  } catch {
    return [];
  }
}

function saveLocalCart(items) {
  try {
    window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
  } catch { /* storage unavailable */ }
}

export function getCartItems() {
  return loadLocalCart();
}

let mounted = null;

export function mountCart() {
  if (mounted) return mounted;
  if (typeof document === 'undefined') return null;

  let items = loadLocalCart();
  let buyerProfile = null;
  let authResolved = false;
  let pendingConfirm = false;
  let checkingOut = false;
  const engineShowAll = new Set();
  const engineErrorIds = new Set();
  let metaHydratedFor = '';

  const root = document.createElement('div');
  root.id = 'souq-cart-root';
  root.innerHTML = `
    <button type="button" id="souq-cart-fab" aria-label="سلة المشتريات" class="fixed bottom-5 start-5 z-[90] min-h-[52px] px-4 rounded-full bg-black text-white shadow-xl items-center gap-2 font-bold text-sm" style="display:none">
      <span class="material-symbols-outlined text-[20px]" aria-hidden="true">shopping_cart</span>
      <span>السلة</span>
      <span id="souq-cart-count" dir="ltr" class="inline-flex min-w-[22px] h-[22px] px-1 items-center justify-center rounded-full bg-amber-400 text-black text-[12px] font-extrabold tabular-nums">0</span>
    </button>
    <div id="souq-cart-backdrop" class="fixed inset-0 z-[91] bg-black/50" style="display:none"></div>
    <aside id="souq-cart-drawer" role="dialog" aria-modal="true" aria-label="سلة المشتريات" class="fixed inset-y-0 end-0 z-[92] w-[min(430px,100vw)] bg-white shadow-2xl flex-col" style="display:none">
      <div class="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-slate-200">
        <h2 class="text-base font-extrabold text-slate-900">سلة المشتريات</h2>
        <button type="button" id="souq-cart-close" aria-label="إغلاق" class="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 cursor-pointer">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>
      <div id="souq-cart-body" class="flex-1 overflow-y-auto px-4 py-3 space-y-4"></div>
      <div class="border-t border-slate-200 px-4 py-3.5 space-y-3 bg-slate-50">
        <div id="souq-cart-status" class="hidden text-[13px] font-semibold leading-relaxed" role="status" aria-live="polite"></div>
        <div id="souq-cart-guest" class="space-y-2.5" style="display:none">
          <p class="text-[13px] font-semibold text-slate-700 leading-relaxed">طلب الشراء لازم يتبعت من حساب مشتري. سجّل دخولك أو اعمل حساب، والسلة هتفضل محفوظة وهترجع لها على طول بعد الدخول.</p>
          <div class="grid grid-cols-2 gap-2">
            <a id="souq-cart-login" href="/buyer_account" class="min-h-[48px] inline-flex items-center justify-center rounded-xl bg-black text-white font-extrabold text-sm hover:bg-slate-800">تسجيل الدخول</a>
            <a id="souq-cart-register" href="/buyer_account?mode=register" class="min-h-[48px] inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-900 font-extrabold text-sm hover:bg-slate-50">إنشاء حساب</a>
          </div>
        </div>
        <div id="souq-cart-buyer" class="space-y-2.5" style="display:none">
          <p id="souq-cart-buyer-summary" class="hidden text-[13px] font-semibold text-slate-700 leading-relaxed"></p>
          <div class="grid grid-cols-2 gap-2">
            <label id="souq-cart-name-field" class="hidden space-y-1">
              <span class="block text-[12px] font-bold text-slate-600">الاسم بالكامل (ناقص في حسابك)</span>
              <input id="souq-cart-name" type="text" autocomplete="name" placeholder="الاسم بالكامل" class="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm">
            </label>
            <label id="souq-cart-phone-field" class="hidden space-y-1">
              <span class="block text-[12px] font-bold text-slate-600">رقم الموبايل (ناقص في حسابك)</span>
              <input id="souq-cart-phone" type="tel" autocomplete="tel" inputmode="tel" placeholder="01xxxxxxxxx" class="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm">
            </label>
          </div>
          <label class="block space-y-1">
            <span class="block text-[12px] font-bold text-slate-600">محافظة التوصيل</span>
            <select id="souq-cart-governorate" aria-label="محافظة التوصيل" class="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm">
              <option value="">اختر المحافظة</option>
              ${EGYPT_GOVERNORATES.map(gov => `<option value="${esc(gov.ar)}">${esc(gov.ar)}</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="flex items-center justify-between text-sm font-bold text-slate-900">
          <span>الإجمالي (من غير الشحن)</span>
          <span id="souq-cart-total" dir="ltr" class="tabular-nums">0 ج.م</span>
        </div>
        <button type="button" id="souq-cart-checkout" class="w-full min-h-[48px] rounded-xl bg-black text-white font-extrabold text-sm hover:bg-slate-800 disabled:opacity-50 cursor-pointer">ابعت طلبات الشراء</button>
        <p class="text-[11px] text-slate-500 leading-relaxed">كل تاجر بيوصله طلب لوحده بقطعه. القطع اللي من غير سعر بتتبعت كطلب سعر، والتاجر يرد عليك بالسعر قبل أي التزام.</p>
      </div>
    </aside>`;
  document.body.appendChild(root);

  // Header cart entry: pages opt in with <span data-cart-header-slot></span>
  // in the header actions zone. Always visible (guest + logged in); the
  // badge reflects total quantity and updates on every render().
  const cartLabel = document.documentElement?.lang === 'en' ? 'Shopping cart' : 'سلة المشتريات';
  const headerButtons = Array.from(document.querySelectorAll('[data-cart-header-slot]')).map((slot) => {
    slot.innerHTML = `
      <button type="button" data-cart-header-btn aria-label="${cartLabel}" title="${cartLabel}" class="relative inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 transition-colors cursor-pointer">
        <span class="material-symbols-outlined text-[22px]" aria-hidden="true">shopping_cart</span>
        <span data-cart-header-count dir="ltr" class="absolute -top-0.5 -end-0.5 min-w-[20px] h-5 px-1 items-center justify-center rounded-full bg-amber-400 text-black text-[11px] font-extrabold tabular-nums ring-2 ring-white" style="display:none">0</span>
      </button>`;
    const btn = slot.querySelector('[data-cart-header-btn]');
    btn.addEventListener('click', open);
    return btn;
  });

  const fab = root.querySelector('#souq-cart-fab');
  const backdrop = root.querySelector('#souq-cart-backdrop');
  const drawer = root.querySelector('#souq-cart-drawer');
  const body = root.querySelector('#souq-cart-body');
  const statusEl = root.querySelector('#souq-cart-status');
  const checkoutBtn = root.querySelector('#souq-cart-checkout');

  function setStatus(message, tone = 'info') {
    if (!message) {
      statusEl.classList.add('hidden');
      statusEl.textContent = '';
      return;
    }
    statusEl.className = `text-[13px] font-semibold leading-relaxed rounded-xl px-3 py-2 ${
      tone === 'error' ? 'bg-red-50 text-red-800 border border-red-200'
        : tone === 'warn' ? 'bg-amber-50 text-amber-900 border border-amber-200'
          : 'bg-emerald-50 text-emerald-800 border border-emerald-200'}`;
    statusEl.textContent = message;
  }

  function persist({ sync = true } = {}) {
    saveLocalCart(items);
    render();
    if (sync && auth.currentUser && !auth.currentUser.isAnonymous) {
      void syncCartItems(items).catch(() => {});
    }
  }

  function savedVehicleEngineCC() {
    try {
      const saved = JSON.parse(window.localStorage.getItem('souq_last_vehicle_v1') || 'null');
      const cc = normalizeEngineCC(saved?.engineCC || saved?.engine_cc || '');
      return cc && cc !== 'all' ? cc : '';
    } catch { return ''; }
  }

  // A line needs the inline selector when the part is CC-sensitive and
  // the listing itself doesn't already pin a specific engine CC.
  function itemNeedsEngineCC(item) {
    if (normalizeCartEngineCC(item.listingEngineCC)) return false;
    return item.needsEngineCC === true
      || isListingEngineCCSensitive(item);
  }

  function engineSelectorHtml(item) {
    if (!itemNeedsEngineCC(item)) return '';
    const selected = normalizeCartEngineCC(item.engineCC);
    let showAll = engineShowAll.has(item.listingId);
    let options = getEngineCCOptionsForModel(item.make, item.model, {
      includeAllOption: false,
      showAll
    });
    if (selected && !options.some(opt => opt.code === selected)) {
      showAll = true;
      options = getEngineCCOptionsForModel(item.make, item.model, {
        includeAllOption: false,
        showAll: true
      });
    }
    const hasError = engineErrorIds.has(item.listingId) && !selected;
    const narrowed = !showAll && options.length > 0;
    return `
                <div class="mt-2.5 rounded-xl border ${hasError ? 'border-red-300 bg-rose-50' : 'border-amber-200 bg-amber-50/70'} p-2.5 space-y-1.5" data-cart-engine-wrap="${esc(item.listingId)}">
                  <label class="block text-[12px] font-extrabold text-slate-900" for="souq-cart-engine-${esc(item.listingId)}">سعة محرك عربيتك (CC) <span class="text-rose-600">*</span></label>
                  <select id="souq-cart-engine-${esc(item.listingId)}" data-cart-engine="${esc(item.listingId)}" aria-label="سعة محرك عربيتك (CC)" ${hasError ? 'aria-invalid="true"' : ''} class="w-full min-h-[44px] rounded-lg border ${hasError ? 'border-rose-500 ring-1 ring-rose-500/30' : 'border-amber-300'} bg-white px-2.5 text-sm">
                    <option value="" ${selected ? '' : 'selected'}>اختر سعة المحرك (مطلوب)...</option>
                    ${options.map(opt => `<option value="${esc(opt.code)}" ${opt.code === selected ? 'selected' : ''}>${esc(opt.ar)}</option>`).join('')}
                    ${narrowed ? `<option value="${ENGINE_CC_SHOW_ALL_SENTINEL}">أخرى / عرض كل السعات...</option>` : ''}
                  </select>
                  <p class="text-[11px] ${hasError ? 'font-bold text-rose-700' : 'text-amber-900/80'}">${hasError ? 'اختار سعة محرك عربيتك عشان نقدر نبعت طلب القطعة دي.' : 'القطعة دي بتختلف حسب سعة المحرك — اختار سعة عربيتك عشان التاجر يبعتلك الصح.'}</p>
                </div>`;
  }

  // Pull fresh listing metadata so CC-sensitive lines (incl. old carts
  // saved before this existed) show the selector before checkout.
  async function hydrateListingMeta() {
    const ids = items.map(item => item.listingId).sort().join(',');
    if (!ids || ids === metaHydratedFor) return;
    metaHydratedFor = ids;
    try {
      const listings = await fetchListingCardsByIds(items.map(item => item.listingId));
      const byId = new Map(listings.map(listing => [listing.id, listing]));
      const savedCC = savedVehicleEngineCC();
      let changed = false;
      items = items.map(item => {
        const listing = byId.get(item.listingId);
        if (!listing) return item;
        const next = {
          ...item,
          make: listing.make || item.make,
          model: listing.model || item.model,
          category: listing.category || item.category,
          subcategory: listing.subcategory || item.subcategory,
          listingEngineCC: normalizeCartEngineCC(listing.engineCC ?? listing.engine_cc) || item.listingEngineCC,
          needsEngineCC: isListingEngineCCSensitive(listing)
        };
        if (!next.engineCC && next.needsEngineCC && !next.listingEngineCC && savedCC) {
          next.engineCC = savedCC;
        }
        if (JSON.stringify(next) !== JSON.stringify(item)) changed = true;
        return next;
      });
      if (changed) persist();
      else render();
    } catch { /* selector still works from add-time metadata */ }
  }

  function render() {
    const totals = cartTotals(items);
    const hasHeaderCart = headerButtons.length > 0;
    fab.style.display = !hasHeaderCart && totals.lineCount > 0 ? 'inline-flex' : 'none';
    root.querySelector('#souq-cart-count').textContent = String(totals.itemCount);
    for (const btn of headerButtons) {
      const badge = btn.querySelector('[data-cart-header-count]');
      badge.textContent = String(totals.itemCount);
      badge.style.display = totals.itemCount > 0 ? 'inline-flex' : 'none';
      btn.setAttribute('aria-label', totals.itemCount > 0 ? `${cartLabel} (${totals.itemCount})` : cartLabel);
    }
    root.querySelector('#souq-cart-total').textContent = totals.hasUnpriced
      ? `${totals.subtotal.toLocaleString()} ج.م + قطع بسعر عند التواصل`
      : `${totals.subtotal.toLocaleString()} ج.م`;
    checkoutBtn.disabled = totals.lineCount === 0 || checkingOut;
    checkoutBtn.textContent = pendingConfirm ? 'تمام، أكّد وابعت الطلبات' : 'ابعت طلبات الشراء';
    // Orders require a logged-in buyer (server returns 401 for guests):
    // guests get a login/register CTA instead of a details form, buyers
    // only fill what their account doesn't already know.
    const isBuyer = isAuthenticatedBuyerUser(auth.currentUser);
    const showCheckout = authResolved && totals.lineCount > 0;
    root.querySelector('#souq-cart-guest').style.display = showCheckout && !isBuyer ? 'block' : 'none';
    root.querySelector('#souq-cart-buyer').style.display = showCheckout && isBuyer ? 'block' : 'none';
    checkoutBtn.style.display = showCheckout && isBuyer ? 'block' : 'none';

    if (totals.lineCount === 0) {
      body.innerHTML = '<p class="text-sm text-slate-500 leading-relaxed py-8 text-center">السلة فاضية. ضيف قطع من صفحة القطع أو من صفحة القطعة نفسها، وابعتهم كلهم مرة واحدة.</p>';
      return;
    }
    const cartThumbHtml = (item) => {
      const placeholder = `<span class="w-14 h-14 rounded-lg border border-slate-200 bg-slate-100 text-slate-400 flex items-center justify-center shrink-0" aria-hidden="true"><span class="material-symbols-outlined text-[22px] leading-none">image</span></span>`;
      const url = String(item.photoUrl || '').trim();
      if (!url || !/^(https?:\/\/|\/)/i.test(url)) return placeholder;
      return `<img src="${esc(url)}" alt="" width="56" height="56" loading="lazy" class="w-14 h-14 rounded-lg object-cover border border-slate-200 bg-slate-100 shrink-0" onerror="this.onerror=null;this.style.display='none';this.nextElementSibling.style.display='flex'">${placeholder.replace('class="w-14', 'style="display:none" class="w-14')}`;
    };

    body.innerHTML = totals.groups.map(group => {
      const groupSubtotalHtml = group.hasUnpriced && !(group.subtotal > 0)
        ? `<span class="text-[12px] font-bold text-amber-700 shrink-0">طلب سعر</span>`
        : `<span class="text-[12px] font-bold text-slate-600 shrink-0"><span class="tabular-nums">${group.subtotal.toLocaleString()}</span> ج.م${group.hasUnpriced ? ' +' : ''}</span>`;
      return `
      <section class="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <header class="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <span class="text-[13px] font-extrabold text-slate-900 truncate">${esc(group.sellerName || 'تاجر')}</span>
          ${groupSubtotalHtml}
        </header>
        <ul class="divide-y divide-slate-100">
          ${group.items.map(item => `
            <li class="px-3.5 py-3 flex items-start gap-3" data-cart-line="${esc(item.listingId)}">
              ${cartThumbHtml(item)}
              <div class="flex-1 min-w-0">
                <a href="/product_info_page?id=${encodeURIComponent(item.listingId)}" class="block text-[13px] font-bold text-slate-900 leading-snug line-clamp-2 hover:underline">${esc(item.partName || 'قطعة غيار')}</a>
                <p class="text-[12px] mt-0.5 leading-snug ${item.priceSnapshot === null ? 'text-amber-700 font-semibold' : 'text-slate-600'}">
                  ${item.priceSnapshot === null ? 'السعر عند التواصل — هيتبعت طلب سعر' : `<span class="tabular-nums font-bold">${item.priceSnapshot.toLocaleString()}</span> ج.م${item.priceType === 'trade' ? ' <span class="text-emerald-700 font-bold">(سعر الورشة)</span>' : ''}`}
                </p>
                ${engineSelectorHtml(item)}
                <div class="flex items-center justify-between gap-2 mt-2.5">
                  <div class="inline-flex items-center h-8 rounded-lg border border-slate-300 bg-white overflow-hidden">
                    <button type="button" data-cart-dec="${esc(item.listingId)}" aria-label="قلل الكمية" class="w-8 h-8 inline-flex items-center justify-center text-base font-bold ${item.quantity <= 1 ? 'text-slate-300' : 'text-slate-700 hover:bg-slate-100 active:bg-slate-200'} transition-colors cursor-pointer">−</button>
                    <span dir="ltr" class="w-8 h-8 inline-flex items-center justify-center border-x border-slate-200 text-[13px] font-extrabold text-slate-900 tabular-nums select-none">${item.quantity}</span>
                    <button type="button" data-cart-inc="${esc(item.listingId)}" aria-label="زوّد الكمية" class="w-8 h-8 inline-flex items-center justify-center text-base font-bold text-slate-700 hover:bg-slate-100 active:bg-slate-200 transition-colors cursor-pointer">+</button>
                  </div>
                  <button type="button" data-cart-remove="${esc(item.listingId)}" aria-label="شيل القطعة من السلة" title="شيل القطعة من السلة" class="-me-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"><span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span></button>
                </div>
              </div>
            </li>`).join('')}
        </ul>
      </section>`;
    }).join('');
  }

  function open() {
    backdrop.style.display = 'block';
    drawer.style.display = 'flex';
    void hydrateBuyer();
    void hydrateListingMeta();
  }
  function close() {
    backdrop.style.display = 'none';
    drawer.style.display = 'none';
  }

  async function hydrateBuyer() {
    if (!isAuthenticatedBuyerUser(auth.currentUser)) return;
    try {
      buyerProfile = buyerProfile || await getBuyerProfile();
    } catch { /* fall through: missing-field inputs will ask */ }
    const name = String(buyerProfile?.buyerName || auth.currentUser?.displayName || '').trim();
    const phone = String(buyerProfile?.phone || '').trim();
    const nameInput = root.querySelector('#souq-cart-name');
    const phoneInput = root.querySelector('#souq-cart-phone');
    if (name && !nameInput.value) nameInput.value = name;
    if (phone && !phoneInput.value) phoneInput.value = phone;
    // Only ask for details the account doesn't already have.
    root.querySelector('#souq-cart-name-field').classList.toggle('hidden', name.length >= 2);
    root.querySelector('#souq-cart-phone-field').classList.toggle('hidden', /^\+?[\d\s()-]{7,20}$/.test(phone));
    const summary = root.querySelector('#souq-cart-buyer-summary');
    if (name || phone) {
      summary.textContent = `الطلب هيتبعت باسم ${name || 'حسابك'}${phone ? ` — ${phone}` : ''}`;
      summary.classList.remove('hidden');
    } else {
      summary.classList.add('hidden');
    }
  }

  async function syncFromAccount() {
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;
    try {
      const accountItems = await fetchCartItems();
      if (items.length === 0 && accountItems.length > 0) {
        const listings = await attachTradePrices(await fetchListingCardsByIds(accountItems.map(i => i.listingId)));
        const byId = new Map(listings.map(l => [l.id, l]));
        items = accountItems.map(item => {
          const listing = byId.get(item.listingId);
          return normalizeCartItem({
            ...item,
            sellerId: listing?.sellerId || '',
            sellerName: listing?.sellerName || '',
            partName: listing?.partName || '',
            photoUrl: listing?.photoUrls?.[0] || '',
            make: listing?.make || '',
            model: listing?.model || '',
            category: listing?.category || '',
            subcategory: listing?.subcategory || '',
            listingEngineCC: listing?.engineCC || '',
            needsEngineCC: listing ? isListingEngineCCSensitive(listing) : false
          });
        }).filter(Boolean);
        saveLocalCart(items);
        render();
      } else if (items.length > 0) {
        void syncCartItems(items).catch(() => {});
      }
    } catch { /* local cart still works */ }
  }

  async function checkout() {
    if (checkingOut || items.length === 0) return;
    const name = root.querySelector('#souq-cart-name').value.trim();
    const phone = root.querySelector('#souq-cart-phone').value.trim();
    const governorate = root.querySelector('#souq-cart-governorate').value;
    if (!auth.currentUser || auth.currentUser.isAnonymous) {
      setStatus('سجّل الدخول بحساب المشتري الأول عشان تبعت الطلبات، والسلة هتفضل محفوظة.', 'warn');
      return;
    }
    if (!governorate) {
      setStatus('اختار محافظة التوصيل عشان نبعت الطلبات.', 'error');
      return;
    }
    if (name.length < 2 || !/^\+?[\d\s()-]{7,20}$/.test(phone)) {
      setStatus('كمّل الاسم ورقم الموبايل الناقصين في حسابك عشان نبعت الطلبات.', 'error');
      return;
    }
    checkingOut = true;
    render();
    try {
      await hydrateBuyer();
      const listings = await attachTradePrices(await fetchListingCardsByIds(items.map(i => i.listingId)));
      const byId = new Map(listings.map(l => [l.id, l]));
      const validated = validateCartAgainstListings(items, byId, {
        accountType: buyerProfile?.accountType || 'buyer',
        buyerId: auth.currentUser.uid
      });
      // Engine CC is fixable right here in the cart: stop before sending
      // anything (no partial orders) and highlight the lines that need it.
      const missingEngine = cartItemsMissingEngineCC(items, byId, isListingEngineCCSensitive)
        .filter(item => byId.has(item.listingId));
      if (missingEngine.length > 0) {
        const savedCC = savedVehicleEngineCC();
        items = items.map(item => {
          const listing = byId.get(item.listingId);
          if (!listing) return item;
          return {
            ...item,
            make: listing.make || item.make,
            model: listing.model || item.model,
            category: listing.category || item.category,
            subcategory: listing.subcategory || item.subcategory,
            listingEngineCC: normalizeCartEngineCC(listing.engineCC ?? listing.engine_cc) || item.listingEngineCC,
            needsEngineCC: isListingEngineCCSensitive(listing),
            engineCC: item.engineCC || savedCC
          };
        });
        const stillMissing = cartItemsMissingEngineCC(items, byId, isListingEngineCCSensitive);
        if (stillMissing.length > 0) {
          engineErrorIds.clear();
          stillMissing.forEach(item => engineErrorIds.add(item.listingId));
          pendingConfirm = false;
          persist();
          const names = stillMissing.map(item => item.partName || 'قطعة').join('، ');
          setStatus(`اختار سعة محرك عربيتك (CC) للقطع دي من السلة نفسها قبل ما نبعت: ${names}.`, 'error');
          body.querySelector(`[data-cart-engine="${stillMissing[0].listingId}"]`)?.focus();
          return;
        }
      }
      const blocked = validated.filter(v => v.status === 'unavailable' || v.status === 'stock_short');
      const changed = validated.filter(v => v.status === 'price_changed');
      if (blocked.length > 0) {
        const names = blocked.map(v => v.item.partName || 'قطعة').join('، ');
        items = items.filter(item => !blocked.some(v => v.item.listingId === item.listingId));
        pendingConfirm = false;
        persist();
        setStatus(`شيلنا من السلة قطع مش متاحة أو كميتها مش كفاية: ${names}. راجع السلة وابعت تاني.`, 'warn');
        return;
      }
      if (changed.length > 0 && !pendingConfirm) {
        // Refresh snapshots to current prices, then ask for one confirmation.
        items = items.map(item => {
          const hit = changed.find(v => v.item.listingId === item.listingId);
          return hit ? { ...item, priceSnapshot: hit.currentPrice, priceType: hit.priceType } : item;
        });
        pendingConfirm = true;
        persist();
        const names = changed.map(v => v.item.partName || 'قطعة').join('، ');
        setStatus(`السعر اتغيّر من ساعة ما ضفت: ${names}. حدّثنا الأسعار في السلة — دوس تأكيد لو تمام.`, 'warn');
        return;
      }

      const groups = cartTotals(items).groups;
      const succeeded = new Set();
      const failures = [];
      for (const group of groups) {
        const cartGroupId = (typeof crypto !== 'undefined' && crypto.randomUUID)
          ? crypto.randomUUID() : null;
        for (const item of group.items) {
          const listing = byId.get(item.listingId);
          try {
            await createOrderRequest(
              { ...listing, sellerIsVerified: listing.sellerIsVerified !== false },
              { buyerName: name, buyerContact: phone, quantity: item.quantity, cartGroupId, governorate, engineCC: normalizeCartEngineCC(item.engineCC) || normalizeCartEngineCC(listing?.engineCC ?? listing?.engine_cc) }
            );
            succeeded.add(item.listingId);
          } catch (err) {
            failures.push(`${item.partName || 'قطعة'}: ${err?.message || 'تعذر إرسال الطلب'}`);
          }
        }
      }
      items = items.filter(item => !succeeded.has(item.listingId));
      pendingConfirm = false;
      persist();
      if (failures.length === 0) {
        setStatus(`تمام، بعتنا ${succeeded.size} طلب. كل تاجر هيأكد التوفر والسعر النهائي قبل الشحن.`, 'info');
      } else {
        setStatus(`اتبعت ${succeeded.size} طلب، وفيه مشاكل في الباقي: ${failures.join(' | ')}`, 'warn');
      }
    } catch (err) {
      setStatus(err?.message || 'تعذر إرسال الطلبات حالياً. حاول تاني.', 'error');
    } finally {
      checkingOut = false;
      render();
    }
  }

  fab.addEventListener('click', open);
  backdrop.addEventListener('click', close);
  root.querySelector('#souq-cart-close').addEventListener('click', close);
  checkoutBtn.addEventListener('click', () => { void checkout(); });
  body.addEventListener('change', (event) => {
    const select = event.target.closest?.('[data-cart-engine]');
    if (!select) return;
    const id = select.dataset.cartEngine;
    if (select.value === ENGINE_CC_SHOW_ALL_SENTINEL) {
      engineShowAll.add(id);
      render();
      body.querySelector(`[data-cart-engine="${id}"]`)?.focus();
      return;
    }
    const cc = normalizeCartEngineCC(select.value);
    items = items.map(item => item.listingId === id ? { ...item, engineCC: cc } : item);
    if (cc) engineErrorIds.delete(id);
    pendingConfirm = false;
    persist();
    if (cc && engineErrorIds.size === 0) setStatus('');
  });

  body.addEventListener('click', (event) => {
    const inc = event.target.closest('[data-cart-inc]');
    const dec = event.target.closest('[data-cart-dec]');
    const remove = event.target.closest('[data-cart-remove]');
    const id = inc?.dataset.cartInc || dec?.dataset.cartDec || remove?.dataset.cartRemove;
    if (!id) return;
    pendingConfirm = false;
    if (remove) items = items.filter(item => item.listingId !== id);
    else {
      items = items.map(item => item.listingId === id
        ? { ...item, quantity: Math.max(1, item.quantity + (inc ? 1 : -1)) }
        : item);
    }
    persist();
  });

  document.addEventListener('click', (event) => {
    const btn = event.target.closest?.('[data-add-to-cart]');
    if (!btn) return;
    event.preventDefault();
    const item = normalizeCartItem({
      listingId: btn.dataset.id,
      sellerId: btn.dataset.sellerId,
      sellerName: btn.dataset.sellerName,
      partName: btn.dataset.partName,
      photoUrl: btn.dataset.photoUrl,
      quantity: Number(btn.dataset.quantity) || 1,
      priceSnapshot: btn.dataset.price ? Number(btn.dataset.price) : null,
      priceType: btn.dataset.priceType,
      make: btn.dataset.make || '',
      model: btn.dataset.model || '',
      category: btn.dataset.category || '',
      subcategory: btn.dataset.subcategory || '',
      listingEngineCC: btn.dataset.listingEngineCc || '',
      needsEngineCC: isListingEngineCCSensitive({
        partName: btn.dataset.partName || '',
        category: btn.dataset.category || '',
        subcategory: btn.dataset.subcategory || ''
      }),
      engineCC: savedVehicleEngineCC()
    });
    if (!item) return;
    items = addToCartItems(items, item);
    pendingConfirm = false;
    persist();
    const original = btn.innerHTML;
    btn.innerHTML = '<span>اتضافت للسلة ✓</span>';
    window.setTimeout(() => { btn.innerHTML = original; }, 1400);
  });

  // Guest CTA returns here after login; cart itself persists in
  // localStorage (and syncs to the account once logged in).
  const returnTo = `${window.location.pathname}${window.location.search}#cart`;
  root.querySelector('#souq-cart-login').href =
    `/buyer_account?returnTo=${encodeURIComponent(returnTo)}`;
  root.querySelector('#souq-cart-register').href =
    `/buyer_account?mode=register&returnTo=${encodeURIComponent(returnTo)}`;

  onAuthStateChanged(auth, () => {
    authResolved = true;
    buyerProfile = null;
    render();
    void hydrateBuyer();
    void syncFromAccount();
  });

  window.addEventListener('storage', (event) => {
    if (event.key === CART_STORAGE_KEY) {
      items = loadLocalCart();
      render();
    }
  });

  render();
  void syncFromAccount();
  if (window.location.hash === '#cart' && items.length > 0) open();

  mounted = {
    open,
    close,
    addItems(newItems = []) {
      for (const raw of newItems) items = addToCartItems(items, raw);
      pendingConfirm = false;
      persist();
      open();
    },
    getItems: () => [...items],
    refresh: () => { items = loadLocalCart(); render(); }
  };
  return mounted;
}
