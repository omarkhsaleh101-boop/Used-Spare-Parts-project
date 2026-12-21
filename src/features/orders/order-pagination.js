export function getOrderPage(total, requestedPage, pageSize = 10) {
  const safeTotal = Math.max(0, Math.floor(Number(total) || 0));
  const safePageSize = Math.max(1, Math.floor(Number(pageSize) || 10));
  const safeRequested = Math.floor(Number(requestedPage) || 1);
  const pageCount = Math.max(1, Math.ceil(safeTotal / safePageSize));
  const page = Math.min(Math.max(1, safeRequested), pageCount);
  const start = (page - 1) * safePageSize;
  return { page, pageCount, start, end: Math.min(start + safePageSize, safeTotal) };
}

export function getPageRange(currentPage, pageCount, siblingCount = 1) {
  const totalPages = Math.max(1, Math.floor(Number(pageCount) || 1));
  const page = Math.min(Math.max(1, Math.floor(Number(currentPage) || 1)), totalPages);
  const siblings = Math.max(0, Math.floor(Number(siblingCount) || 1));

  // If all pages fit cleanly without ellipsis, show every page button
  if (totalPages <= siblings * 2 + 5) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  const leftSibling = Math.max(page - siblings, 2);
  const rightSibling = Math.min(page + siblings, totalPages - 1);
  const showLeftEllipsis = leftSibling > 2;
  const showRightEllipsis = rightSibling < totalPages - 1;

  const range = [1];

  if (showLeftEllipsis) {
    range.push('ellipsis');
  } else {
    for (let i = 2; i < leftSibling; i += 1) range.push(i);
  }

  for (let i = leftSibling; i <= rightSibling; i += 1) {
    range.push(i);
  }

  if (showRightEllipsis) {
    range.push('ellipsis');
  } else {
    for (let i = rightSibling + 1; i < totalPages; i += 1) range.push(i);
  }

  range.push(totalPages);
  return range;
}

export const DEFAULT_PAGE_SIZE_OPTIONS = Object.freeze([10, 25, 50, 100]);

export function parsePageParam(searchOrUrl, paramName = 'page') {
  try {
    const raw = String(searchOrUrl || '');
    const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw;
    const params = new URLSearchParams(query);
    const parsed = Number.parseInt(params.get(paramName) || '1', 10);
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
  } catch {
    return 1;
  }
}

export function parsePageSizeParam(
  searchOrUrl,
  allowedSizes = DEFAULT_PAGE_SIZE_OPTIONS,
  fallback = 10,
  paramName = 'perPage'
) {
  const validSizes = Array.isArray(allowedSizes) && allowedSizes.length > 0
    ? allowedSizes.map(n => Math.floor(Number(n))).filter(n => Number.isFinite(n) && n >= 1)
    : [...DEFAULT_PAGE_SIZE_OPTIONS];
  const safeFallback = validSizes.includes(fallback) ? fallback : (validSizes[0] || 10);
  try {
    const raw = String(searchOrUrl || '');
    const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw;
    const params = new URLSearchParams(query);
    const parsed = Number.parseInt(params.get(paramName) || '', 10);
    return validSizes.includes(parsed) ? parsed : safeFallback;
  } catch {
    return safeFallback;
  }
}

export function buildPaginationSummary({
  page,
  pageCount,
  start,
  end,
  total,
  lang = 'ar',
  itemLabelAr = 'عنصر',
  itemLabelEn = 'items'
} = {}) {
  const safeTotal = Math.max(0, Number(total) || 0);
  if (safeTotal === 0) return '';
  const from = Math.min(safeTotal, Math.max(1, Number(start || 0) + 1));
  const to = Math.min(safeTotal, Math.max(from, Number(end || safeTotal)));
  if (lang === 'en') {
    return `Page ${page} of ${pageCount} · Showing ${from}–${to} of ${safeTotal} ${itemLabelEn}`;
  }
  return `الصفحة ${page} من ${pageCount} · عرض ${from}–${to} من ${safeTotal} ${itemLabelAr}`;
}

export function scrollSectionIntoView(target, offsetPx = 84) {
  if (!target || typeof window === 'undefined' || typeof target.getBoundingClientRect !== 'function') return;
  const rect = target.getBoundingClientRect();
  if (rect.top >= offsetPx && rect.top <= window.innerHeight * 0.45) return;
  const prefersReduced = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const top = Math.max(0, window.scrollY + rect.top - offsetPx);
  window.scrollTo({ top, behavior: prefersReduced ? 'auto' : 'smooth' });
}

const paginationHandlers = new WeakMap();

export function renderPaginationControls(container, {
  total = 0,
  page: requestedPage = 1,
  pageSize = 10,
  pageSizeOptions = null,
  pageSizeSelectId = '',
  lang,
  ariaLabel,
  itemLabelAr = 'قطعة',
  itemLabelEn = 'items',
  summaryId = '',
  prevId = '',
  nextId = '',
  siblingCount = 1,
  onPageChange = null,
  onPageSizeChange = null
} = {}) {
  const safePageSize = Math.max(1, Math.floor(Number(pageSize) || 10));
  const pageInfo = getOrderPage(total, requestedPage, safePageSize);
  if (!container) return pageInfo;

  const normalizedSizes = Array.isArray(pageSizeOptions)
    ? Array.from(new Set(
        pageSizeOptions
          .map(size => Math.floor(Number(size)))
          .filter(size => Number.isFinite(size) && size >= 1)
      ))
    : [];
  if (normalizedSizes.length > 0 && !normalizedSizes.includes(safePageSize)) {
    normalizedSizes.push(safePageSize);
    normalizedSizes.sort((a, b) => a - b);
  }
  const hasSizeControl = normalizedSizes.length > 1 && typeof onPageSizeChange === 'function';

  const activeLang = lang || (typeof document !== 'undefined' ? document.documentElement?.lang : 'ar') || 'ar';
  const isEnglish = activeLang === 'en';
  const shouldHide = total <= 0 || (!hasSizeControl && pageInfo.pageCount <= 1);

  if (container.classList && typeof container.classList.toggle === 'function') {
    container.classList.toggle('hidden', shouldHide);
  }

  if (shouldHide) {
    container.innerHTML = '';
    return pageInfo;
  }

  const summaryText = buildPaginationSummary({
    ...pageInfo,
    total,
    lang: activeLang,
    itemLabelAr,
    itemLabelEn
  });

  let sizeControlHtml = '';
  if (hasSizeControl) {
    const sizeLabel = isEnglish ? 'Show' : 'عرض';
    const sizeAriaLabel = isEnglish ? 'Items per page' : 'عدد العناصر في الصفحة';
    const sizeOptionsHtml = normalizedSizes.map(size => (
      `<option value="${size}"${size === safePageSize ? ' selected' : ''}>${size}</option>`
    )).join('');
    sizeControlHtml = `
      <label class="inline-flex items-center gap-2 text-xs font-medium text-on-surface-variant whitespace-nowrap shrink-0">
        <span>${sizeLabel}</span>
        <select${pageSizeSelectId ? ` id="${pageSizeSelectId}"` : ''} data-pagination-size aria-label="${sizeAriaLabel}" class="min-h-[40px] rounded-lg border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 text-base sm:text-xs font-bold text-on-surface tabular-nums focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 cursor-pointer">
          ${sizeOptionsHtml}
        </select>
      </label>
    `;
  }

  let navHtml = '';
  if (pageInfo.pageCount > 1) {
    const tokens = getPageRange(pageInfo.page, pageInfo.pageCount, siblingCount);
    const navLabel = ariaLabel || (isEnglish ? 'Pagination' : 'التنقل بين الصفحات');
    const prevLabel = isEnglish ? 'Previous' : 'السابق';
    const nextLabel = isEnglish ? 'Next' : 'التالي';
    const prevDisabled = pageInfo.page <= 1;
    const nextDisabled = pageInfo.page >= pageInfo.pageCount;

    const pageButtonsHtml = tokens.map(token => {
      if (token === 'ellipsis') {
        return '<span aria-hidden="true" class="inline-flex min-h-[40px] min-w-[32px] items-center justify-center px-1 text-xs font-bold text-on-surface-variant select-none">…</span>';
      }
      const isCurrent = token === pageInfo.page;
      const btnClasses = isCurrent
        ? 'inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-primary bg-primary px-3 py-1.5 text-xs font-bold text-white tabular-nums shadow-sm whitespace-nowrap shrink-0 cursor-default'
        : 'inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-1.5 text-xs font-bold text-on-surface hover:bg-surface-container tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer';
      const pageAria = isEnglish ? `Page ${token}` : `الصفحة ${token}`;
      return `<button type="button" data-pagination-page="${token}" ${isCurrent ? 'aria-current="page" disabled' : ''} aria-label="${pageAria}" class="${btnClasses}">${token}</button>`;
    }).join('');

    const navBtnClasses = 'inline-flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-outline-variant bg-surface-container-lowest px-3.5 py-1.5 text-xs font-bold text-on-surface hover:bg-surface-container disabled:opacity-40 disabled:hover:bg-surface-container-lowest disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer';

    navHtml = `
      <nav aria-label="${navLabel}" class="flex flex-wrap items-center gap-1.5">
        <button${prevId ? ` id="${prevId}"` : ''} type="button" data-pagination-page="${Math.max(1, pageInfo.page - 1)}" ${prevDisabled ? 'disabled' : ''} class="${navBtnClasses}">${prevLabel}</button>
        <div class="flex flex-wrap items-center gap-1">${pageButtonsHtml}</div>
        <button${nextId ? ` id="${nextId}"` : ''} type="button" data-pagination-page="${Math.min(pageInfo.pageCount, pageInfo.page + 1)}" ${nextDisabled ? 'disabled' : ''} class="${navBtnClasses}">${nextLabel}</button>
      </nav>
    `;
  }

  container.innerHTML = `
    <span${summaryId ? ` id="${summaryId}"` : ''} aria-live="polite" class="text-xs font-medium text-on-surface-variant tabular-nums">${summaryText}</span>
    <div class="flex flex-wrap items-center gap-3">
      ${sizeControlHtml}
      ${navHtml}
    </div>
  `;

  if ((typeof onPageChange === 'function' || typeof onPageSizeChange === 'function') && typeof container.addEventListener === 'function') {
    const existing = paginationHandlers.get(container);
    if (existing) {
      existing.onPageChange = onPageChange;
      existing.onPageSizeChange = onPageSizeChange;
    } else {
      const state = { onPageChange, onPageSizeChange };
      const clickListener = event => {
        if (typeof state.onPageChange !== 'function') return;
        const button = event.target?.closest?.('button[data-pagination-page]');
        if (!button || button.disabled) return;
        const targetPage = Number.parseInt(button.getAttribute('data-pagination-page') || '', 10);
        if (Number.isFinite(targetPage) && targetPage >= 1) {
          state.onPageChange(targetPage);
        }
      };
      const changeListener = event => {
        if (typeof state.onPageSizeChange !== 'function') return;
        const select = event.target?.closest?.('select[data-pagination-size]')
          || (event.target?.matches?.('select[data-pagination-size]') ? event.target : null)
          || (event.target?.getAttribute?.('data-pagination-size') !== null && event.target?.getAttribute?.('data-pagination-size') !== undefined ? event.target : null);
        if (!select || select.disabled) return;
        const nextSize = Number.parseInt(select.value || '', 10);
        if (Number.isFinite(nextSize) && nextSize >= 1) {
          state.onPageSizeChange(nextSize);
        }
      };
      container.addEventListener('click', clickListener);
      container.addEventListener('change', changeListener);
      paginationHandlers.set(container, state);
    }
  }

  return pageInfo;
}
