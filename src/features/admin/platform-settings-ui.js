import { fetchPlatformSettings } from '/src/features/admin/platform-settings-api.js';
import { escapeHtml } from '/src/shared/lib/html-utils.js';

const BANNER_DISMISS_PREFIX = 'souq_banner_dismissed_v1_';

function getActiveLanguage() {
  return document.documentElement.lang === 'en' ? 'en' : 'ar';
}

function getBannerMessage(settings, lang) {
  if (!settings || !settings.bannerEnabled) return '';
  if (lang === 'en') {
    return settings.bannerTextEn || settings.bannerTextAr || '';
  }
  return settings.bannerTextAr || settings.bannerTextEn || '';
}

function getDismissKey(settings) {
  const signature = `${settings.bannerTextAr || ''}|${settings.bannerTextEn || ''}`.slice(0, 120);
  return `${BANNER_DISMISS_PREFIX}${signature}`;
}

function isBannerDismissed(settings) {
  try {
    return sessionStorage.getItem(getDismissKey(settings)) === '1';
  } catch {
    return false;
  }
}

function markBannerDismissed(settings) {
  try {
    sessionStorage.setItem(getDismissKey(settings), '1');
  } catch {
    // Ignore private mode storage errors
  }
}

function renderAnnouncementBanner(settings) {
  const existing = document.getElementById('platform-announcement-banner');
  const lang = getActiveLanguage();
  const message = getBannerMessage(settings, lang);

  if (!message || isBannerDismissed(settings)) {
    existing?.remove();
    return;
  }

  let banner = existing;
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'platform-announcement-banner';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', lang === 'en' ? 'Site announcement' : 'إعلان المنصة');
    banner.className = 'w-full bg-primary text-on-primary border-b border-outline-variant/30 text-xs sm:text-sm';
    const header = document.querySelector('header');
    if (header && header.parentNode) {
      header.parentNode.insertBefore(banner, header);
    } else {
      document.body.prepend(banner);
    }
  }

  const dismissLabel = lang === 'en' ? 'Dismiss announcement' : 'إغلاق الإعلان';
  banner.innerHTML = `
    <div class="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex items-center justify-between gap-3">
      <div class="flex items-center gap-2 min-w-0">
        <span class="material-symbols-outlined text-base shrink-0 text-amber-300" aria-hidden="true">campaign</span>
        <p data-preserve-language class="font-medium leading-snug break-words">${escapeHtml(message)}</p>
      </div>
      <button type="button" data-dismiss-announcement aria-label="${escapeHtml(dismissLabel)}" class="inline-flex items-center justify-center min-h-[32px] min-w-[32px] rounded-md text-on-primary/80 hover:text-on-primary hover:bg-white/10 transition-colors shrink-0 cursor-pointer">
        <span class="material-symbols-outlined text-base" aria-hidden="true">close</span>
      </button>
    </div>
  `;

  banner.querySelector('[data-dismiss-announcement]')?.addEventListener('click', () => {
    markBannerDismissed(settings);
    banner.remove();
  });
}

function renderMaintenanceNotice(settings) {
  const existing = document.getElementById('platform-maintenance-banner');
  if (!settings?.maintenanceMode) {
    existing?.remove();
    return;
  }
  const lang = getActiveLanguage();
  const text = lang === 'en'
    ? 'Scheduled maintenance is underway. Some listing updates may be temporarily paused.'
    : 'تجري أعمال صيانة مجدولة حالياً. قد تتوقف بعض تحديثات الإعلانات مؤقتاً.';

  let notice = existing;
  if (!notice) {
    notice = document.createElement('div');
    notice.id = 'platform-maintenance-banner';
    notice.setAttribute('role', 'status');
    notice.className = 'w-full bg-amber-100 text-amber-950 border-b border-amber-300 text-xs sm:text-sm';
    const header = document.querySelector('header');
    if (header && header.parentNode) {
      header.parentNode.insertBefore(notice, header.nextSibling);
    } else {
      document.body.prepend(notice);
    }
  }
  notice.innerHTML = `
    <div class="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex items-center justify-center gap-2 text-center">
      <span class="material-symbols-outlined text-base shrink-0 text-amber-700" aria-hidden="true">engineering</span>
      <span data-preserve-language class="font-bold">${escapeHtml(text)}</span>
    </div>
  `;
}

function renderTrendingChips(settings) {
  const container = document.querySelector('[data-trending-chips]');
  if (!container) return;
  const chips = Array.isArray(settings?.trendingChips) ? settings.trendingChips : [];
  const shouldShow = Boolean(settings?.showTrendingChips) && chips.length > 0;
  container.classList.toggle('hidden', !shouldShow);
  if (!shouldShow) return;

  const existingLinks = container.querySelectorAll('a');
  existingLinks.forEach(link => link.remove());

  const fragment = document.createDocumentFragment();
  for (const label of chips) {
    const text = String(label || '').trim();
    if (!text) continue;
    const anchor = document.createElement('a');
    anchor.className = 'inline-flex items-center min-h-[48px] px-3.5 py-2 bg-surface-container rounded-lg hover:bg-surface-container-high transition-colors';
    anchor.href = `/listing_page?q=${encodeURIComponent(text)}`;
    anchor.dataset.preserveLanguage = '';
    anchor.textContent = text;
    fragment.appendChild(anchor);
  }
  container.appendChild(fragment);
}

let loadedSettings = null;

async function initPlatformSettingsUi() {
  try {
    loadedSettings = await fetchPlatformSettings();
    renderAnnouncementBanner(loadedSettings);
    renderMaintenanceNotice(loadedSettings);
    renderTrendingChips(loadedSettings);
  } catch {
    // Graceful no-op if platform_settings is unavailable
  }
}

window.addEventListener('seller-language-changed', () => {
  if (!loadedSettings) return;
  renderAnnouncementBanner(loadedSettings);
  renderMaintenanceNotice(loadedSettings);
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPlatformSettingsUi, { once: true });
} else {
  initPlatformSettingsUi();
}
