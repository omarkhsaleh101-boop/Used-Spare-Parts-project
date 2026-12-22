import { apiUrl } from '/src/shared/lib/api-client.js';
import { supabase } from '/src/features/auth/auth-api.js';
import { escapeHtml } from '/src/shared/lib/html-utils.js';
import {
  DEFAULT_TRENDING_CHIPS,
  formatAdminTimestamp,
  sanitizeTrendingChips
} from '/src/features/admin/admin-helpers.js';

export function createSettingsModule({
  state,
  adminApiFetch,
  showToast,
  logAuditAction
}) {
  async function loadPlatformSettings() {
    try {
      const res = await fetch(apiUrl('/api/platform-settings'), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (res.ok) {
        const payload = await res.json();
        const s = payload?.settings;
        if (s && typeof s === 'object') {
          state.settings = {
            bannerEnabled: Boolean(s.bannerEnabled),
            bannerTextEn: String(s.bannerTextEn || ''),
            bannerTextAr: String(s.bannerTextAr || ''),
            autoApproveListings: Boolean(s.autoApproveListings),
            maintenanceMode: Boolean(s.maintenanceMode),
            showTrendingChips: Boolean(s.showTrendingChips),
            trendingChips: sanitizeTrendingChips(s.trendingChips),
            updatedAt: s.updatedAt || null
          };
          return;
        }
      }
    } catch {
      // Fall back to direct Supabase read below
    }

    try {
      const { data, error } = await supabase
        .from('platform_settings')
        .select('*')
        .eq('id', 1)
        .maybeSingle();
      if (!error && data) {
        state.settings = {
          bannerEnabled: Boolean(data.banner_enabled),
          bannerTextEn: String(data.banner_text_en || ''),
          bannerTextAr: String(data.banner_text_ar || ''),
          autoApproveListings: Boolean(data.auto_approve_listings),
          maintenanceMode: Boolean(data.maintenance_mode),
          showTrendingChips: Boolean(data.show_trending_chips),
          trendingChips: sanitizeTrendingChips(data.trending_chips),
          updatedAt: data.updated_at || null
        };
      }
    } catch {
      // Keep defaults if migration 007 hasn't been applied yet
    }
  }

  function renderTrendingChipsEditor() {
    const container = document.getElementById('trending-chips-list');
    if (!container) return;
    const chips = state.settings.trendingChips || [];
    if (chips.length === 0) {
      container.innerHTML = '<span class="text-xs text-neutral-500">No trending chips configured. Add one above or reset defaults.</span>';
      return;
    }
    container.innerHTML = chips.map((chip, idx) => `
      <span class="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-800">
        <span>${escapeHtml(chip)}</span>
        <button type="button" data-remove-chip-index="${idx}" aria-label="Remove chip ${escapeHtml(chip)}" class="inline-flex items-center justify-center h-5 w-5 rounded text-neutral-400 hover:text-red-700 hover:bg-red-50 cursor-pointer">
          <span class="material-symbols-outlined text-[15px]" aria-hidden="true">close</span>
        </button>
      </span>
    `).join('');
  }

  function renderSettingsForm() {
    const bannerEnabledEl = document.getElementById('setting-banner-enabled');
    const bannerEnEl = document.getElementById('setting-banner-en');
    const bannerArEl = document.getElementById('setting-banner-ar');
    const autoApproveEl = document.getElementById('setting-auto-approve');
    const maintenanceEl = document.getElementById('setting-maintenance-mode');
    const showTrendingEl = document.getElementById('setting-show-trending-chips');
    const updatedEl = document.getElementById('settings-last-updated');

    if (bannerEnabledEl) bannerEnabledEl.checked = Boolean(state.settings.bannerEnabled);
    if (bannerEnEl) bannerEnEl.value = state.settings.bannerTextEn || '';
    if (bannerArEl) bannerArEl.value = state.settings.bannerTextAr || '';
    if (autoApproveEl) autoApproveEl.checked = Boolean(state.settings.autoApproveListings);
    if (maintenanceEl) maintenanceEl.checked = Boolean(state.settings.maintenanceMode);
    if (showTrendingEl) showTrendingEl.checked = Boolean(state.settings.showTrendingChips);
    if (updatedEl) {
      updatedEl.textContent = `Last updated: ${formatAdminTimestamp(state.settings.updatedAt)}`;
    }
    renderTrendingChipsEditor();
  }


  async function savePlatformSettings() {
    const saveBtn = document.getElementById('save-platform-settings-btn');
    if (saveBtn) saveBtn.disabled = true;

    const nextSettings = {
      bannerEnabled: Boolean(document.getElementById('setting-banner-enabled')?.checked),
      bannerTextEn: String(document.getElementById('setting-banner-en')?.value || '').trim(),
      bannerTextAr: String(document.getElementById('setting-banner-ar')?.value || '').trim(),
      autoApproveListings: Boolean(document.getElementById('setting-auto-approve')?.checked),
      maintenanceMode: Boolean(document.getElementById('setting-maintenance-mode')?.checked),
      showTrendingChips: Boolean(document.getElementById('setting-show-trending-chips')?.checked),
      trendingChips: sanitizeTrendingChips(state.settings.trendingChips)
    };

    try {
      try {
        const apiResult = await adminApiFetch('/api/admin/platform-settings', {
          method: 'PUT',
          body: nextSettings
        });
        const saved = apiResult?.settings || nextSettings;
        state.settings = {
          bannerEnabled: Boolean(saved.bannerEnabled),
          bannerTextEn: String(saved.bannerTextEn || ''),
          bannerTextAr: String(saved.bannerTextAr || ''),
          autoApproveListings: Boolean(saved.autoApproveListings),
          maintenanceMode: Boolean(saved.maintenanceMode),
          showTrendingChips: Boolean(saved.showTrendingChips),
          trendingChips: sanitizeTrendingChips(saved.trendingChips),
          updatedAt: saved.updatedAt || new Date().toISOString()
        };
        renderSettingsForm();
        showToast('Site settings saved and published.', 'success');
        return;
      } catch (apiErr) {
        // Fall back to direct Supabase upsert if server API is unavailable
        console.warn('Admin settings API failed, trying direct Supabase save:', apiErr?.message || apiErr);
      }

      const payload = {
        id: 1,
        banner_enabled: nextSettings.bannerEnabled,
        banner_text_en: nextSettings.bannerTextEn,
        banner_text_ar: nextSettings.bannerTextAr,
        auto_approve_listings: nextSettings.autoApproveListings,
        maintenance_mode: nextSettings.maintenanceMode,
        show_trending_chips: nextSettings.showTrendingChips,
        trending_chips: nextSettings.trendingChips,
        updated_at: new Date().toISOString(),
        updated_by: state.user?.uid || null
      };

      let { error } = await supabase
        .from('platform_settings')
        .upsert(payload, { onConflict: 'id' });

      if (error && (error.code === '42703' || error.code === 'PGRST204' || String(error.message || '').includes('show_trending_chips'))) {
        const { show_trending_chips: _omitted, ...legacyPayload } = payload;
        const retry = await supabase
          .from('platform_settings')
          .upsert(legacyPayload, { onConflict: 'id' });
        error = retry.error;
      }

      if (error) {
        showToast('Failed to save site settings. Confirm migration 007_admin_control_center.sql has been applied.', 'error');
        return;
      }

      state.settings = {
        bannerEnabled: payload.banner_enabled,
        bannerTextEn: payload.banner_text_en,
        bannerTextAr: payload.banner_text_ar,
        autoApproveListings: payload.auto_approve_listings,
        maintenanceMode: payload.maintenance_mode,
        showTrendingChips: payload.show_trending_chips,
        trendingChips: payload.trending_chips,
        updatedAt: payload.updated_at
      };
      renderSettingsForm();
      showToast('Site settings saved and published.', 'success');
      await logAuditAction('settings.update', 'platform_settings', '1', {
        bannerEnabled: payload.banner_enabled,
        autoApproveListings: payload.auto_approve_listings,
        maintenanceMode: payload.maintenance_mode,
        showTrendingChips: payload.show_trending_chips,
        trendingChipCount: payload.trending_chips.length
      });
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Super Admin Product Upload (Single & Bulk CSV on Behalf of Seller)
  // ---------------------------------------------------------------------------


  function wireEvents() {
    // Site Settings & Trending Chips Editor
    const addTrendingChip = () => {
      const input = document.getElementById('new-trending-chip-input');
      const val = String(input?.value || '').trim();
      if (!val) return;
      if ((state.settings.trendingChips || []).length >= 12) {
        showToast('Maximum of 12 trending chips allowed.', 'error');
        return;
      }
      state.settings.trendingChips = sanitizeTrendingChips([...(state.settings.trendingChips || []), val]);
      if (input) input.value = '';
      renderTrendingChipsEditor();
    };

    document.getElementById('add-trending-chip-btn')?.addEventListener('click', addTrendingChip);
    document.getElementById('new-trending-chip-input')?.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addTrendingChip();
      }
    });

    document.getElementById('trending-chips-list')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-remove-chip-index]');
      if (!btn) return;
      const idx = Number(btn.dataset.removeChipIndex);
      if (!Number.isInteger(idx)) return;
      state.settings.trendingChips = (state.settings.trendingChips || []).filter((_, i) => i !== idx);
      renderTrendingChipsEditor();
    });

    document.getElementById('reset-trending-chips-btn')?.addEventListener('click', () => {
      state.settings.trendingChips = [...DEFAULT_TRENDING_CHIPS];
      renderTrendingChipsEditor();
    });

    document.getElementById('platform-settings-form')?.addEventListener('submit', e => {
      e.preventDefault();
      savePlatformSettings();
    });
  }

  return {
    loadPlatformSettings,
    renderTrendingChipsEditor,
    renderSettingsForm,
    savePlatformSettings,
    wireEvents
  };
}
