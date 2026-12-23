/**
 * Favourite sellers: local-first toggles synced to the buyer account
 * (favourite_sellers table, migration 038) when logged in.
 * Buttons: <button data-favourite-seller data-seller-id data-store-name ...>
 */
import { auth } from '../auth/auth-api.js';
import { fetchFavouriteSellers, setFavouriteSeller } from './seller-api.js';
import { normalizeFavouriteSeller, favouriteSellerButtonHtml, FAVOURITE_SELLERS_STORAGE_KEY } from './workshop-trade.js';

export { favouriteSellerButtonHtml };

function loadLocal() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(FAVOURITE_SELLERS_STORAGE_KEY) || '[]');
    return (Array.isArray(raw) ? raw : []).map(normalizeFavouriteSeller).filter(Boolean);
  } catch {
    return [];
  }
}

function saveLocal(list) {
  try {
    window.localStorage.setItem(FAVOURITE_SELLERS_STORAGE_KEY, JSON.stringify(list));
    window.dispatchEvent(new CustomEvent('souq-favourites-changed'));
  } catch { /* ignore */ }
}

let favourites = null;
let mounted = false;

export function getFavouriteSellers() {
  if (!favourites) favourites = typeof window !== 'undefined' ? loadLocal() : [];
  return [...favourites];
}

export function isFavouriteSeller(sellerId) {
  return getFavouriteSellers().some(entry => entry.sellerId === String(sellerId || ''));
}

export function paintFavouriteButtons() {
  document.querySelectorAll('[data-favourite-seller]').forEach((btn) => {
    const active = isFavouriteSeller(btn.dataset.sellerId);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    const label = btn.querySelector('[data-favourite-seller-label]');
    if (label) label.textContent = active ? 'تاجر مفضل ✓' : 'ضيفه للتجار المفضلين';
    const actionLabel = active ? 'شيله من التجار المفضلين' : 'ضيفه للتجار المفضلين';
    btn.setAttribute('aria-label', actionLabel);
    btn.setAttribute('title', actionLabel);
    btn.classList.toggle('border-red-200', active);
    btn.classList.toggle('bg-red-50', active);
    btn.classList.toggle('text-red-700', active);
    const icon = btn.querySelector('.material-symbols-outlined');
    if (icon) icon.style.fontVariationSettings = active ? "'FILL' 1" : "'FILL' 0";
  });
  document.dispatchEvent(new CustomEvent('souq:favourite-sellers-changed', {
    detail: { sellers: getFavouriteSellers() }
  }));
}

async function syncFromAccount() {
  if (!auth.currentUser || auth.currentUser.isAnonymous) return;
  try {
    const account = await fetchFavouriteSellers();
    const byId = new Map(getFavouriteSellers().map(entry => [entry.sellerId, entry]));
    for (const entry of account) {
      if (!byId.has(entry.sellerId)) byId.set(entry.sellerId, entry);
    }
    favourites = [...byId.values()];
    saveLocal(favourites);
    // Push local-only favourites up to the account.
    const accountIds = new Set(account.map(entry => entry.sellerId));
    for (const entry of favourites) {
      if (!accountIds.has(entry.sellerId)) {
        void setFavouriteSeller(entry, true).catch(() => {});
      }
    }
    paintFavouriteButtons();
  } catch { /* local list still works */ }
}

export function mountFavouriteSellers() {
  if (mounted || typeof document === 'undefined') return;
  mounted = true;
  favourites = loadLocal();
  document.addEventListener('click', async (event) => {
    const btn = event.target.closest?.('[data-favourite-seller]');
    if (!btn) return;
    event.preventDefault();
    const seller = normalizeFavouriteSeller({
      sellerId: btn.dataset.sellerId,
      storeName: btn.dataset.storeName,
      avatarUrl: btn.dataset.avatarUrl,
      governorate: btn.dataset.governorate,
      area: btn.dataset.area,
      isVerified: btn.dataset.verified === 'true'
    });
    if (!seller) return;
    const active = isFavouriteSeller(seller.sellerId);
    favourites = active
      ? favourites.filter(entry => entry.sellerId !== seller.sellerId)
      : [...favourites, seller];
    saveLocal(favourites);
    paintFavouriteButtons();
    if (auth.currentUser && !auth.currentUser.isAnonymous) {
      try {
        await setFavouriteSeller(seller, !active);
      } catch (err) {
        console.warn('Favourite seller sync failed:', err?.message || err);
      }
    }
  });
  paintFavouriteButtons();
  void syncFromAccount();
  // Buttons rendered later (async cards) get painted on demand.
  window.setTimeout(paintFavouriteButtons, 800);
  window.setTimeout(paintFavouriteButtons, 2500);
}

