export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

/**
 * Validates image URLs before injecting them into <img src>.
 * Allows only https://, http://, safe same-origin root-relative paths (/...),
 * and base64 raster data URLs (jpeg/png/webp/gif), blocking javascript:, vbscript:,
 * data:text/html, and data:image/svg+xml payloads.
 */
export function sanitizeImageUrl(url, fallback = '') {
  const raw = String(url ?? '').trim();
  if (!raw) return fallback;
  if (SAFE_DATA_IMAGE_RE.test(raw)) {
    return raw;
  }
  if (raw.startsWith('/') && !raw.startsWith('//') && !/[\r\n\0]/.test(raw)) {
    return raw;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    // Reject malformed URLs
  }
  return fallback;
}

/**
 * Validates and formats a phone number into a safe tel: URI.
 * Strips formatting separators and rejects non-numeric/script injection payloads.
 */
export function sanitizeTelHref(phone, fallback = '') {
  const cleaned = String(phone ?? '').trim().replace(/[^\d+]/g, '');
  if (!/^\+?\d{7,15}$/.test(cleaned)) {
    return fallback;
  }
  return `tel:${encodeURIComponent(cleaned)}`;
}

/**
 * Ensures a post-login returnTo path stays on the same origin (root-relative path only),
 * preventing open redirects to external domains or javascript: URLs.
 */
export function sanitizeSafeReturnTo(raw, fallback = '/seller_dashboard') {
  const value = String(raw ?? '').trim();
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\') || /[\r\n\0]/.test(value)) {
    return fallback;
  }
  try {
    const parsed = new URL(value, 'https://souqalasli.local');
    if (parsed.origin !== 'https://souqalasli.local') return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

let activeSelectMenuCleanup = null;
const activeScrollLocks = new Set();

/**
 * Reference-counted scroll lock so closing one mobile modal/drawer never
 * unlocks scrolling while another overlay is still open.
 */
export function lockPageScroll(owner = 'default') {
  if (typeof document === 'undefined' || !document.body) return;
  activeScrollLocks.add(String(owner));
  document.documentElement.classList.add('overflow-hidden');
  document.body.classList.add('overflow-hidden');
}

export function unlockPageScroll(owner = 'default') {
  if (typeof document === 'undefined' || !document.body) return;
  activeScrollLocks.delete(String(owner));
  if (activeScrollLocks.size === 0) {
    document.documentElement.classList.remove('overflow-hidden');
    document.body.classList.remove('overflow-hidden');
    document.documentElement.style.overflow = '';
  }
}

export function isTouchCoarseDevice() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(pointer: coarse)')?.matches) return true;
  } catch {
    /* ignore */
  }
  return Boolean(typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 && window.innerWidth < 1024);
}

/**
 * Closes any open chained dropdown menu popover created by openSelectDropdown.
 */
export function closeSelectDropdown() {
  if (typeof activeSelectMenuCleanup === 'function') {
    const cleanup = activeSelectMenuCleanup;
    activeSelectMenuCleanup = null;
    cleanup();
  }
}

function ensureChainedSelectStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById('souq-chained-select-styles')) return;
  const style = document.createElement('style');
  style.id = 'souq-chained-select-styles';
  style.textContent = `
    [data-chained-select-menu] {
      position: fixed;
      z-index: 9999;
      overflow-y: auto;
      background-color: #ffffff;
      color: #0f172a;
      border: 1px solid #cbd5e1;
      border-radius: 0.75rem;
      padding: 0.25rem 0;
      box-shadow: 0 20px 25px -5px rgba(15, 23, 42, 0.16), 0 8px 10px -6px rgba(15, 23, 42, 0.1);
      box-sizing: border-box;
    }
    [data-chained-select-menu] [role="option"] {
      width: 100%;
      padding: 0.625rem 0.875rem;
      font-size: 0.875rem;
      line-height: 1.35rem;
      font-weight: 600;
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 0.5rem;
      background: transparent;
      color: #1e293b;
      border: 0;
      cursor: pointer;
      transition: background-color 120ms ease, color 120ms ease;
    }
    [data-chained-select-menu][dir="rtl"] [role="option"] {
      text-align: right;
    }
    [data-chained-select-menu][dir="ltr"] [role="option"] {
      text-align: left;
    }
    [data-chained-select-menu] [role="option"]:hover {
      background-color: #f1f5f9;
      color: #0f172a;
    }
    [data-chained-select-menu] [role="option"][data-highlighted="true"] {
      background-color: #0f172a;
      color: #ffffff;
    }
  `;
  document.head.appendChild(style);
}

function scrollOptionIntoMenuView(menu, btn) {
  if (!menu || !btn) return;
  const btnTop = btn.offsetTop;
  const btnBottom = btnTop + btn.offsetHeight;
  if (btnTop < menu.scrollTop) {
    menu.scrollTop = btnTop;
  } else if (btnBottom > menu.scrollTop + menu.clientHeight) {
    menu.scrollTop = btnBottom - menu.clientHeight;
  }
}

function getSelectableOptions(select) {
  return Array.from(select?.options || []).filter(option => !option.disabled && !option.hidden);
}

function isRealDomSelect(element) {
  return Boolean(
    typeof document !== 'undefined' &&
    element &&
    typeof element.tagName === 'string' &&
    element.tagName.toUpperCase() === 'SELECT' &&
    typeof element.getBoundingClientRect === 'function'
  );
}

function openFloatingSelectMenu(select) {
  const selectableOptions = getSelectableOptions(select);
  if (selectableOptions.length === 0) return false;

  ensureChainedSelectStyles();

  try {
    select.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  } catch {
    /* ignore scroll errors */
  }

  const direction = (
    (typeof getComputedStyle === 'function' ? getComputedStyle(select).direction : '') ||
    document.documentElement?.dir ||
    'rtl'
  );
  const isRtl = direction === 'rtl';

  const menu = document.createElement('div');
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('data-chained-select-menu', 'true');
  menu.setAttribute('data-target-select', select.id || select.name || '');
  menu.dir = direction;

  let activeIndex = selectableOptions.findIndex(option => option.value === select.value && option.value !== '');
  if (activeIndex === -1) {
    activeIndex = selectableOptions.findIndex(option => option.value !== '');
  }
  if (activeIndex === -1) {
    activeIndex = 0;
  }
  const buttons = [];

  const updateHighlight = (nextIndex, shouldScroll = false) => {
    if (buttons.length === 0) return;
    activeIndex = ((nextIndex % buttons.length) + buttons.length) % buttons.length;
    buttons.forEach((btn, idx) => {
      btn.setAttribute('data-highlighted', idx === activeIndex ? 'true' : 'false');
    });
    if (shouldScroll) {
      scrollOptionIntoMenuView(menu, buttons[activeIndex]);
    }
  };

  const commitValue = (optionValue) => {
    closeSelectDropdown();
    if (!select.isConnected || select.disabled) return;
    select.value = optionValue;
    try {
      select.focus({ preventScroll: true });
    } catch {
      try {
        select.focus();
      } catch {
        /* ignore focus error */
      }
    }
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };

  selectableOptions.forEach((option, index) => {
    const optionValue = option.value;
    const isSelected = optionValue === select.value && optionValue !== '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    btn.setAttribute('data-option-value', optionValue);
    if (option.hasAttribute?.('data-preserve-language')) {
      btn.setAttribute('data-preserve-language', '');
    }

    const labelSpan = document.createElement('span');
    labelSpan.className = 'whitespace-normal break-words leading-snug';
    labelSpan.textContent = option.textContent || '';
    btn.appendChild(labelSpan);

    if (isSelected) {
      const checkSpan = document.createElement('span');
      checkSpan.className = 'text-xs font-bold shrink-0';
      checkSpan.setAttribute('aria-hidden', 'true');
      checkSpan.textContent = '✓';
      btn.appendChild(checkSpan);
    }

    btn.addEventListener('mouseenter', () => updateHighlight(index, false));
    btn.addEventListener('mousedown', (event) => {
      // Keep focus steady on desktop while allowing native touch scrolling on mobile
      event.preventDefault();
    });
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      commitValue(optionValue);
    });

    buttons.push(btn);
    menu.appendChild(btn);
  });

  const positionMenu = () => {
    if (!select.isConnected || select.disabled) {
      closeSelectDropdown();
      return;
    }
    const rect = select.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      closeSelectDropdown();
      return;
    }
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 800;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1024;
    const gap = 6;
    const margin = 8;
    const spaceBelow = viewportHeight - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    const openBelow = spaceBelow >= 140 || spaceBelow >= spaceAbove;
    const maxHeight = Math.max(120, Math.min(260, openBelow ? spaceBelow : spaceAbove));
    const width = Math.min(Math.max(rect.width, 240), Math.max(200, viewportWidth - margin * 2));

    let left = isRtl ? rect.right - width : rect.left;
    left = Math.max(margin, Math.min(left, viewportWidth - width - margin));

    menu.style.width = `${Math.round(width)}px`;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.maxHeight = `${Math.round(maxHeight)}px`;

    if (openBelow) {
      menu.style.top = `${Math.round(rect.bottom + gap)}px`;
      menu.style.bottom = '';
    } else {
      menu.style.top = '';
      menu.style.bottom = `${Math.round(viewportHeight - rect.top + gap)}px`;
    }
  };

  positionMenu();
  document.body.appendChild(menu);
  select.setAttribute('aria-expanded', 'true');
  updateHighlight(activeIndex, true);

  const openedAt = Date.now();
  let isClosed = false;
  let typeahead = '';
  let typeaheadTimer = null;
  let rafId = null;

  const onOutsidePointerDown = (event) => {
    // Ignore trailing pointer/click events fired while the previous native <select> closes
    if (Date.now() - openedAt < 250) return;
    if (menu.contains(event.target)) return;
    closeSelectDropdown();
  };

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      updateHighlight(activeIndex + 1, true);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      updateHighlight(activeIndex - 1, true);
    } else if (event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      updateHighlight(0, true);
    } else if (event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      updateHighlight(buttons.length - 1, true);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      const targetBtn = buttons[activeIndex];
      if (targetBtn) {
        commitValue(targetBtn.getAttribute('data-option-value') ?? '');
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSelectDropdown();
      try {
        select.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    } else if (event.key === 'Tab') {
      closeSelectDropdown();
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      clearTimeout(typeaheadTimer);
      typeahead += event.key.toLowerCase();
      typeaheadTimer = setTimeout(() => { typeahead = ''; }, 700);
      const matchIndex = selectableOptions.findIndex(opt =>
        (opt.textContent || '').trim().toLowerCase().startsWith(typeahead)
      );
      if (matchIndex !== -1) {
        event.preventDefault();
        updateHighlight(matchIndex, true);
      }
    }
  };

  const onScrollOrResize = (event) => {
    if (event?.target === menu) return;
    positionMenu();
  };

  const attachOutsideListeners = () => {
    if (isClosed) return;
    positionMenu();
    document.addEventListener('pointerdown', onOutsidePointerDown, true);
    document.addEventListener('mousedown', onOutsidePointerDown, true);
  };

  if (typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(attachOutsideListeners);
  } else {
    attachOutsideListeners();
  }

  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('scroll', onScrollOrResize, true);
  window.addEventListener('resize', onScrollOrResize);

  activeSelectMenuCleanup = () => {
    isClosed = true;
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    clearTimeout(typeaheadTimer);
    document.removeEventListener('pointerdown', onOutsidePointerDown, true);
    document.removeEventListener('mousedown', onOutsidePointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('scroll', onScrollOrResize, true);
    window.removeEventListener('resize', onScrollOrResize);
    select.removeAttribute?.('aria-expanded');
    menu.remove();
  };

  return true;
}

/**
 * Directs the user's focus to a target dropdown element and reliably opens
 * its selection options menu for a seamless chained selection experience across
 * all browsers, mobile devices, and embedded iframes.
 *
 * @param {HTMLSelectElement|HTMLElement|null|undefined} select
 */
export function openSelectDropdown(select) {
  if (!select || typeof select.focus !== 'function' || select.disabled) return;
  closeSelectDropdown();

  // On touch mobile devices, auto-chaining focus/popovers onto the next dropdown fights
  // the virtual keyboard and native OS picker, causing jarring viewport jumps.
  const isDomNode = typeof Element !== 'undefined' && select instanceof Element;
  if (isDomNode && isTouchCoarseDevice()) {
    return;
  }

  try {
    select.focus();
  } catch {
    /* ignore focus error if element is unattached */
  }

  // Native <select> showPicker() is blocked in cross-origin iframes (SecurityError)
  // and fails/dismisses inconsistently across browsers after another <select> changes.
  // Rendering a positioned listbox popover guarantees the menu always visibly opens.
  if (isRealDomSelect(select)) {
    if (openFloatingSelectMenu(select)) {
      return;
    }
  }

  if (typeof select.showPicker === 'function') {
    try {
      select.showPicker();
    } catch {
      /* showPicker may throw if not triggered by a user gesture or not supported */
    }
  }
}
