// Platform settings API extracted from supabase-client.js (Phase 5A).
// Public symbols are re-exported by the supabase-client.js barrel.
import { dedupeInFlight } from '../../shared/lib/client-cache.js';
import { DEFAULT_TIMEOUTS, fetchWithTimeout } from '../../shared/lib/network-guards.js';
import { clientCache, runDbOperation, supabase } from '../auth/auth-api.js';

// ---------------------------------------------------------------------------
// Public Platform Settings (Announcement Banner, Trending Chips, Maintenance)
// ---------------------------------------------------------------------------

export const DEFAULT_PLATFORM_SETTINGS = Object.freeze({
  id: 1,
  bannerEnabled: false,
  bannerTextAr: '',
  bannerTextEn: '',
  autoApproveListings: false,
  maintenanceMode: false,
  showTrendingChips: false,
  trendingChips: [
    'اسكترا كورولا 2015',
    'كباس تكييف كيا سيراتو',
    'فتيس نيسان صني سوبر صالون',
    'مساعدين هيونداي MD'
  ],
  updatedAt: null
});

export function mapPlatformSettingsRowToClient(row) {
  if (!row || typeof row !== 'object') {
    return { ...DEFAULT_PLATFORM_SETTINGS, trendingChips: [...DEFAULT_PLATFORM_SETTINGS.trendingChips] };
  }
  const rawChips = Array.isArray(row.trending_chips)
    ? row.trending_chips
    : Array.isArray(row.trendingChips)
      ? row.trendingChips
      : DEFAULT_PLATFORM_SETTINGS.trendingChips;
  const trendingChips = rawChips
    .map(item => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 12);

  return {
    id: Number(row.id || 1),
    bannerEnabled: Boolean(row.banner_enabled ?? row.bannerEnabled),
    bannerTextAr: String(row.banner_text_ar ?? row.bannerTextAr ?? '').trim(),
    bannerTextEn: String(row.banner_text_en ?? row.bannerTextEn ?? '').trim(),
    autoApproveListings: Boolean(row.auto_approve_listings ?? row.autoApproveListings),
    maintenanceMode: Boolean(row.maintenance_mode ?? row.maintenanceMode),
    showTrendingChips: Boolean(row.show_trending_chips ?? row.showTrendingChips ?? false),
    trendingChips,
    updatedAt: row.updated_at || row.updatedAt || null
  };
}

const PLATFORM_SETTINGS_TTL_MS = 60 * 1000;

export async function fetchPlatformSettings({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    const cached = clientCache.get('platform_settings');
    if (cached) return cached;
  }

  return dedupeInFlight('platform_settings', async () => {
    try {
      if (typeof fetch === 'function' && typeof window !== 'undefined') {
        try {
          const res = await fetchWithTimeout('/api/platform-settings', {
            method: 'GET',
            headers: { Accept: 'application/json' },
            timeoutMs: DEFAULT_TIMEOUTS.dbReadMs
          });
          if (res.ok) {
            const payload = await res.json();
            if (payload && payload.settings) {
              const mapped = mapPlatformSettingsRowToClient(payload.settings);
              clientCache.set('platform_settings', mapped, PLATFORM_SETTINGS_TTL_MS);
              return mapped;
            }
          }
        } catch {
          // Fall back to direct Supabase read
        }
      }

      const { data, error } = await runDbOperation(
        () => supabase.from('platform_settings').select('*').eq('id', 1).maybeSingle(),
        { timeoutMs: DEFAULT_TIMEOUTS.dbReadMs, label: 'supabase:platform-settings' }
      );
      if (error || !data) {
        return mapPlatformSettingsRowToClient(null);
      }
      const mapped = mapPlatformSettingsRowToClient(data);
      clientCache.set('platform_settings', mapped, PLATFORM_SETTINGS_TTL_MS);
      return mapped;
    } catch {
      return mapPlatformSettingsRowToClient(null);
    }
  });
}
