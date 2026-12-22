// Lightweight, dependency-free Tailwind skeleton builders for perceived-speed loading states.
// Used both as runtime fallbacks when re-entering loading states and verified by unit tests.

function normalizeCount(count, fallback = 3) {
  const n = Number(count);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(Math.floor(n), 10);
}

/**
 * Responsive 12-col listing card skeletons matching listing_page/code.html renderCards().
 */
export function renderListingCardsSkeleton(count = 3) {
  const total = normalizeCount(count, 3);
  const cards = Array.from({ length: total }, () => `
    <article class="bg-surface rounded-xl border border-outline-variant p-4 sm:p-5 animate-pulse" aria-hidden="true">
      <div class="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
        <div class="md:col-span-4 rounded-lg bg-surface-container-high aspect-[4/3] w-full"></div>
        <div class="md:col-span-5 space-y-3">
          <div class="h-3 w-36 rounded bg-surface-container-high"></div>
          <div class="h-5 w-4/5 rounded bg-surface-container-high"></div>
          <div class="h-3.5 w-2/3 rounded bg-surface-container"></div>
          <div class="flex flex-wrap gap-2 pt-1">
            <div class="h-6 w-32 rounded bg-surface-container"></div>
            <div class="h-6 w-28 rounded bg-surface-container"></div>
          </div>
          <div class="pt-3 border-t border-outline-variant/60 flex items-center gap-2.5">
            <div class="w-7 h-7 rounded-full bg-surface-container-high shrink-0"></div>
            <div class="space-y-1.5 flex-1">
              <div class="h-3 w-32 rounded bg-surface-container-high"></div>
              <div class="h-2.5 w-24 rounded bg-surface-container"></div>
            </div>
          </div>
        </div>
        <div class="md:col-span-3 flex flex-col justify-between items-start md:items-end border-t md:border-t-0 md:border-r border-outline-variant/60 pt-3 md:pt-0 md:pr-4 gap-4">
          <div class="w-full space-y-2">
            <div class="h-7 w-28 md:mr-auto rounded bg-surface-container-high"></div>
            <div class="h-3 w-24 md:mr-auto rounded bg-surface-container"></div>
          </div>
          <div class="w-full space-y-2">
            <div class="h-9 w-full rounded-lg bg-surface-container-high"></div>
            <div class="h-9 w-full rounded-lg bg-surface-container"></div>
          </div>
        </div>
      </div>
    </article>`).join('');

  return `<div data-skeleton="listings" role="status" aria-busy="true" aria-live="polite" class="space-y-4">
    <span class="sr-only">جاري تحميل قطع الغيار المتاحة...</span>
    ${cards}
  </div>`;
}

/**
 * Responsive order skeletons (mobile cards + desktop table rows) for buyer_account & seller_dashboard.
 * @param {number} count
 * @param {'buyer'|'seller'} variant
 */
export function renderOrdersSkeleton(count = 3, variant = 'buyer') {
  const total = normalizeCount(count, 3);
  const isSeller = variant === 'seller';
  const blockBg = isSeller ? 'bg-surface-container-high' : 'bg-slate-200';
  const softBg = isSeller ? 'bg-surface-container' : 'bg-slate-100';
  const divider = isSeller ? 'divide-outline-variant/60' : 'divide-slate-200';
  const borderColor = isSeller ? 'border-outline-variant/60' : 'border-slate-100';

  const mobileCards = Array.from({ length: total }, () => `
    <div class="p-4 space-y-3 animate-pulse" aria-hidden="true">
      <div class="flex items-center justify-between gap-2">
        <div class="h-5 w-24 rounded ${blockBg}"></div>
        <div class="h-5 w-20 rounded-full ${softBg}"></div>
      </div>
      <div class="space-y-2">
        <div class="h-4 w-3/4 rounded ${blockBg}"></div>
        <div class="h-3 w-1/2 rounded ${softBg}"></div>
      </div>
      <div class="grid grid-cols-2 gap-2 pt-2 border-t ${borderColor}">
        <div class="h-3.5 w-20 rounded ${softBg}"></div>
        <div class="h-3.5 w-24 rounded ${softBg}"></div>
      </div>
    </div>`).join('');

  const desktopRows = Array.from({ length: total }, () => `
    <tr class="animate-pulse" aria-hidden="true">
      <td class="px-4 py-4"><div class="h-5 w-24 rounded ${blockBg}"></div></td>
      <td class="px-4 py-4 space-y-2"><div class="h-4 w-48 rounded ${blockBg}"></div><div class="h-3 w-32 rounded ${softBg}"></div></td>
      <td class="px-4 py-4"><div class="h-4 w-10 rounded ${softBg}"></div></td>
      <td class="px-4 py-4"><div class="h-4 w-20 rounded ${blockBg}"></div></td>
      <td class="px-4 py-4"><div class="h-4 w-24 rounded ${softBg}"></div></td>
      <td class="px-4 py-4"><div class="h-4 w-28 rounded ${softBg}"></div></td>
      <td class="px-4 py-4"><div class="h-6 w-20 rounded-full ${blockBg}"></div></td>
    </tr>`).join('');

  return `<div data-skeleton="orders-${isSeller ? 'seller' : 'buyer'}" role="status" aria-busy="true" aria-live="polite">
    <span class="sr-only">جارٍ تحميل الطلبات...</span>
    <div class="block md:hidden divide-y ${divider}">${mobileCards}</div>
    <div class="hidden md:block overflow-x-auto">
      <table class="w-full min-w-[760px] text-sm">
        <tbody class="divide-y ${divider}">${desktopRows}</tbody>
      </table>
    </div>
  </div>`;
}

/**
 * 7-column inventory table skeleton rows matching seller_dashboard/code.html inventory table.
 */
export function renderInventoryRowsSkeleton(count = 4) {
  const total = normalizeCount(count, 4);
  return Array.from({ length: total }, (_, idx) => `
    <tr data-skeleton="inventory-row" class="animate-pulse" ${idx === 0 ? 'role="status" aria-busy="true"' : 'aria-hidden="true"'}>
      <td class="p-3.5 text-center"><div class="w-4 h-4 mx-auto rounded bg-surface-container-high"></div></td>
      <td class="p-3.5">
        <div class="flex items-center gap-3">
          <div class="w-12 h-12 rounded-lg bg-surface-container-high shrink-0"></div>
          <div class="space-y-2 flex-1">
            <div class="h-4 w-40 rounded bg-surface-container-high"></div>
            <div class="h-3 w-28 rounded bg-surface-container"></div>
          </div>
        </div>
      </td>
      <td class="p-3.5 space-y-2">
        <div class="h-3.5 w-24 rounded bg-surface-container-high"></div>
        <div class="h-3 w-20 rounded bg-surface-container"></div>
      </td>
      <td class="p-3.5"><div class="h-9 w-28 rounded-lg bg-surface-container-high"></div></td>
      <td class="p-3.5"><div class="h-6 w-24 rounded-full bg-surface-container"></div></td>
      <td class="p-3.5"><div class="h-6 w-20 rounded-full bg-surface-container-high"></div></td>
      <td class="p-3.5">
        <div class="flex items-center justify-center gap-2">
          <div class="w-8 h-8 rounded-lg bg-surface-container"></div>
          <div class="w-8 h-8 rounded-lg bg-surface-container"></div>
        </div>
      </td>
    </tr>`).join('');
}

/**
 * 2-column form fields skeleton matching seller_account/code.html profile form.
 */
export function renderFormFieldsSkeleton(count = 6) {
  const total = normalizeCount(count, 6);
  const fields = Array.from({ length: total }, (_, idx) => `
    <div class="${idx === total - 1 ? 'sm:col-span-2' : ''} space-y-2" aria-hidden="true">
      <div class="h-3.5 w-24 rounded bg-slate-200"></div>
      <div class="h-10 w-full rounded-lg bg-slate-100"></div>
    </div>`).join('');

  return `<div data-skeleton="form-fields" role="status" aria-busy="true" aria-live="polite" class="mt-5 grid gap-4 sm:grid-cols-2 animate-pulse">
    <span class="sr-only">جارٍ تحميل بيانات النموذج...</span>
    ${fields}
    <div class="sm:col-span-2 pt-1" aria-hidden="true">
      <div class="h-10 w-44 rounded-lg bg-slate-200"></div>
    </div>
  </div>`;
}
