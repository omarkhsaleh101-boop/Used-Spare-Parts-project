import { auth, checkIsAdmin, clearAuthLocalStorage, getBuyerProfile, getSellerProfile, onAuthStateChanged, signOut, supabase } from '/supabase-client.js';

const queryAll = selector => (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function' ? Array.from(document.querySelectorAll(selector)) : []);

const accessLinks = queryAll('[data-account-access-link]');
const guestActionGroups = queryAll('[data-guest-actions]');
const mobileAccountLinks = queryAll('[data-mobile-account-link]');
const mobileGuestCtas = queryAll('[data-mobile-guest-cta]');
const mobileAvatarLinks = queryAll('[data-mobile-avatar-link]');
const mobileAccountCards = queryAll('[data-mobile-account-card]');
const mobileGuestDrawerActions = queryAll('[data-mobile-guest-drawer-actions]');
const mobileSignOutFooters = queryAll('[data-mobile-signout-footer]');
const ordersLinks = queryAll('[data-buyer-orders-link]');
const buyerOrdersQuickLinks = queryAll('[data-buyer-orders-quick-link]');
const profileLinks = queryAll('[data-buyer-profile-link]');
const sellerProfileLinks = queryAll('[data-seller-profile-link]');
const sellerDashboardLinks = queryAll('[data-seller-dashboard-link]');
const accountMenuRoots = queryAll('[data-account-menu-root]');
const signOutButtons = queryAll('[data-buyer-signout]');

const ACTIVE_BUYER_STATUSES = new Set(['pending', 'confirmed', 'ready_for_pickup', 'shipped', 'in_transit']);
const PENDING_SELLER_STATUSES = new Set(['pending', 'confirmed', 'ready_for_pickup']);

let currentState = {
  role: 'guest',
  displayName: '',
  firstName: '',
  initial: '',
  activeCount: 0
};
let authSequence = 0;

function isEnglishUi() {
  return typeof document !== 'undefined' && document.documentElement?.lang === 'en';
}

function t(arText, enText) {
  return isEnglishUi() ? enText : arText;
}

function toggleHidden(el, shouldHide, visibleDisplayClass = '') {
  if (!el || !el.classList || typeof el.classList.toggle !== 'function') return;
  el.classList.toggle('hidden', shouldHide);
  if (visibleDisplayClass) {
    el.classList.toggle(visibleDisplayClass, !shouldHide);
  }
}

function setHref(el, href) {
  if (!el) return;
  if (typeof el.setAttribute === 'function') {
    el.setAttribute('href', href);
  } else {
    el.href = href;
  }
}

function extractFirstName(name) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  return clean.split(' ')[0];
}

function extractInitial(name) {
  const clean = String(name || '').trim();
  if (!clean) return '';
  return Array.from(clean)[0].toUpperCase();
}

function deriveFallbackName(user) {
  if (!user) return '';
  const direct = String(user.displayName || '').trim();
  if (direct) return direct;
  const email = String(user.email || '').trim();
  if (email && !email.endsWith('@buyer-login.souqalasli.com') && !email.endsWith('@phone-login.souqalasli.com')) {
    return email.split('@')[0];
  }
  return '';
}

function roleLabelFor(role) {
  if (role === 'buyer') return t('حساب مشتري', 'Buyer Account');
  if (role === 'admin') return t('مسؤول المنصة', 'Platform Admin');
  if (role === 'seller') return t('تاجر معتمد', 'Verified Seller');
  return '';
}

function closeAllAccountMenus({ restoreFocus = false } = {}) {
  accountMenuRoots.forEach(root => {
    const trigger = root.querySelector?.('[data-account-menu-trigger]');
    const panel = root.querySelector?.('[data-account-dropdown-panel]');
    const chevron = root.querySelector?.('[data-account-chevron]');
    if (!panel || panel.classList?.contains('hidden')) return;
    panel.classList.add('hidden');
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus && typeof trigger.focus === 'function') {
        trigger.focus();
      }
    }
    if (chevron) chevron.classList.remove('rotate-180');
  });
}

function bindAccountDropdowns() {
  if (!accountMenuRoots.length) return;

  accountMenuRoots.forEach(root => {
    const trigger = root.querySelector?.('[data-account-menu-trigger]');
    const panel = root.querySelector?.('[data-account-dropdown-panel]');
    const chevron = root.querySelector?.('[data-account-chevron]');
    if (!trigger || !panel || typeof trigger.addEventListener !== 'function') return;

    trigger.addEventListener('click', event => {
      event.stopPropagation();
      const willOpen = panel.classList.contains('hidden');
      closeAllAccountMenus();
      if (willOpen) {
        panel.classList.remove('hidden');
        trigger.setAttribute('aria-expanded', 'true');
        if (chevron) chevron.classList.add('rotate-180');
      }
    });

    panel.querySelectorAll?.('a').forEach(link => {
      link.addEventListener('click', () => closeAllAccountMenus());
    });
  });

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('click', event => {
      const clickedInside = accountMenuRoots.some(root => typeof root.contains === 'function' && root.contains(event.target));
      if (!clickedInside) closeAllAccountMenus();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeAllAccountMenus({ restoreFocus: true });
    });
  }
}

function applyNavigationState(state) {
  const { role, displayName, firstName, initial, activeCount } = state;
  const isBuyer = role === 'buyer';
  const isSeller = role === 'seller';
  const isAdmin = role === 'admin';
  const isSellerOrAdmin = isSeller || isAdmin;
  const isSignedIn = isBuyer || isSellerOrAdmin;

  const adminBasePath = '/' + 'admin';
  const defaultAccountLabel = t('حسابي', 'My Account');
  const triggerText = firstName || defaultAccountLabel;
  const fullDisplayName = displayName || defaultAccountLabel;
  const roleBadgeText = roleLabelFor(role);
  const workspaceHref = isAdmin ? adminBasePath : '/seller_dashboard';
  const workspaceText = isAdmin ? t('لوحة الإدارة', 'Admin Console') : t('لوحة التاجر', 'Seller Dashboard');
  const accountDestination = isBuyer ? '/buyer_account' : workspaceHref;

  accessLinks.forEach(link => {
    if (link.style) {
      link.style.display = isSignedIn ? 'none' : '';
    }
    toggleHidden(link, isSignedIn);
  });

  guestActionGroups.forEach(group => {
    toggleHidden(group, isSignedIn, 'flex');
  });

  mobileGuestCtas.forEach(cta => {
    toggleHidden(cta, isSignedIn, 'inline-flex');
  });

  mobileGuestDrawerActions.forEach(box => {
    toggleHidden(box, isSignedIn);
  });

  mobileSignOutFooters.forEach(footer => {
    toggleHidden(footer, !isSignedIn);
  });

  mobileAccountLinks.forEach(link => {
    setHref(link, isSignedIn ? accountDestination : '/account_access');
  });

  mobileAvatarLinks.forEach(link => {
    toggleHidden(link, !isSignedIn, 'inline-flex');
    setHref(link, accountDestination);
    const initialEl = link.querySelector?.('[data-account-avatar-initial]');
    const iconEl = link.querySelector?.('[data-account-avatar-icon]');
    const dotEl = link.querySelector?.('[data-account-notif-dot]');
    if (initialEl && iconEl) {
      if (initial) {
        initialEl.textContent = initial;
        initialEl.classList.remove('hidden');
        if (initialEl.style) initialEl.style.display = '';
        iconEl.classList.add('hidden');
        if (iconEl.style) iconEl.style.display = 'none';
      } else {
        initialEl.classList.add('hidden');
        if (initialEl.style) initialEl.style.display = 'none';
        iconEl.classList.remove('hidden');
        if (iconEl.style) iconEl.style.display = '';
      }
    }
    if (dotEl) dotEl.classList.toggle('hidden', activeCount <= 0);
  });

  ordersLinks.forEach(link => {
    toggleHidden(link, !isBuyer);
  });

  buyerOrdersQuickLinks.forEach(link => {
    toggleHidden(link, !isBuyer, 'inline-flex');
    const countPill = link.querySelector?.('[data-buyer-active-orders-badge]');
    if (countPill) {
      countPill.textContent = String(activeCount);
      countPill.classList.toggle('hidden', activeCount <= 0);
      countPill.classList.toggle('inline-flex', activeCount > 0);
    }
  });

  profileLinks.forEach(link => {
    toggleHidden(link, !isBuyer);
  });

  sellerProfileLinks.forEach(link => {
    toggleHidden(link, !isSellerOrAdmin);
  });

  sellerDashboardLinks.forEach(link => {
    toggleHidden(link, !isSellerOrAdmin, 'inline-flex');
    setHref(link, workspaceHref);
    const labelEl = link.querySelector?.('[data-workspace-cta-label]');
    if (labelEl) {
      labelEl.textContent = workspaceText;
    }
  });

  accountMenuRoots.forEach(root => {
    toggleHidden(root, !isSignedIn);
    if (!isSignedIn) {
      const panel = root.querySelector?.('[data-account-dropdown-panel]');
      if (panel) panel.classList.add('hidden');
    }

    const triggerLabel = root.querySelector?.('[data-account-trigger-label]');
    if (triggerLabel) triggerLabel.textContent = triggerText;

    const fullNameEl = root.querySelector?.('[data-account-full-name]');
    if (fullNameEl) fullNameEl.textContent = fullDisplayName;

    const roleBadgeEl = root.querySelector?.('[data-account-role-badge]');
    if (roleBadgeEl) roleBadgeEl.textContent = roleBadgeText;

    const initialEl = root.querySelector?.('[data-account-avatar-initial]');
    const iconEl = root.querySelector?.('[data-account-avatar-icon]');
    if (initialEl && iconEl) {
      if (initial) {
        initialEl.textContent = initial;
        initialEl.classList.remove('hidden');
        if (initialEl.style) initialEl.style.display = '';
        iconEl.classList.add('hidden');
        if (iconEl.style) iconEl.style.display = 'none';
      } else {
        initialEl.classList.add('hidden');
        if (initialEl.style) initialEl.style.display = 'none';
        iconEl.classList.remove('hidden');
        if (iconEl.style) iconEl.style.display = '';
      }
    }

    const notifDot = root.querySelector?.('[data-account-notif-dot]');
    if (notifDot) notifDot.classList.toggle('hidden', activeCount <= 0);

    const buyerMenu = root.querySelector?.('[data-account-menu-buyer]');
    const sellerMenu = root.querySelector?.('[data-account-menu-seller]');
    const adminMenu = root.querySelector?.('[data-account-menu-admin]');
    if (buyerMenu) buyerMenu.classList.toggle('hidden', !isBuyer);
    if (sellerMenu) sellerMenu.classList.toggle('hidden', !isSeller);
    if (adminMenu) {
      adminMenu.classList.toggle('hidden', !isAdmin);
      adminMenu.querySelectorAll?.('[data-admin-route]').forEach(link => {
        const route = link.getAttribute?.('data-admin-route');
        setHref(link, isAdmin ? (route === 'shipping' ? `${adminBasePath}#shipping-monitor` : adminBasePath) : '/seller_dashboard');
      });
    }

    root.querySelectorAll?.('[data-account-orders-count]').forEach(badge => {
      badge.textContent = String(activeCount);
      badge.classList.toggle('hidden', activeCount <= 0);
      badge.classList.toggle('inline-flex', activeCount > 0);
    });
  });

  mobileAccountCards.forEach(card => {
    toggleHidden(card, !isSignedIn);
    const fullNameEl = card.querySelector?.('[data-account-full-name]');
    if (fullNameEl) fullNameEl.textContent = fullDisplayName;

    const roleBadgeEl = card.querySelector?.('[data-account-role-badge]');
    if (roleBadgeEl) roleBadgeEl.textContent = roleBadgeText;

    const initialEl = card.querySelector?.('[data-account-avatar-initial]');
    const iconEl = card.querySelector?.('[data-account-avatar-icon]');
    if (initialEl && iconEl) {
      if (initial) {
        initialEl.textContent = initial;
        initialEl.classList.remove('hidden');
        if (initialEl.style) initialEl.style.display = '';
        iconEl.classList.add('hidden');
        if (iconEl.style) iconEl.style.display = 'none';
      } else {
        initialEl.classList.add('hidden');
        if (initialEl.style) initialEl.style.display = 'none';
        iconEl.classList.remove('hidden');
        if (iconEl.style) iconEl.style.display = '';
      }
    }

    const buyerBlock = card.querySelector?.('[data-mobile-role-buyer]');
    const sellerBlock = card.querySelector?.('[data-mobile-role-seller]');
    const adminBlock = card.querySelector?.('[data-mobile-role-admin]');
    if (buyerBlock) buyerBlock.classList.toggle('hidden', !isBuyer);
    if (sellerBlock) sellerBlock.classList.toggle('hidden', !isSeller);
    if (adminBlock) {
      adminBlock.classList.toggle('hidden', !isAdmin);
      adminBlock.querySelectorAll?.('[data-admin-route]').forEach(link => {
        const route = link.getAttribute?.('data-admin-route');
        setHref(link, isAdmin ? (route === 'shipping' ? `${adminBasePath}#shipping-monitor` : adminBasePath) : '/seller_dashboard');
      });
    }

    card.querySelectorAll?.('[data-account-orders-count]').forEach(badge => {
      badge.textContent = String(activeCount);
      badge.classList.toggle('hidden', activeCount <= 0);
      badge.classList.toggle('inline-flex', activeCount > 0);
    });
  });

  signOutButtons.forEach(button => {
    toggleHidden(button, !isSignedIn, 'inline-flex');
  });
}

async function hydrateSignedInDetails(user, baseRole, seq) {
  if (!user || !user.uid) return;
  let resolvedRole = baseRole;
  let resolvedName = deriveFallbackName(user);
  let activeCount = 0;

  try {
    if (baseRole === 'seller' && typeof checkIsAdmin === 'function') {
      const adminFlag = await checkIsAdmin(user);
      if (adminFlag) resolvedRole = 'admin';
    }
  } catch {
    // Keep seller fallback if admin RPC check is unavailable
  }

  try {
    if (resolvedRole === 'buyer' && typeof getBuyerProfile === 'function') {
      const profile = await getBuyerProfile(user.uid);
      if (profile?.buyerName) resolvedName = profile.buyerName;
    } else if ((resolvedRole === 'seller' || resolvedRole === 'admin') && typeof getSellerProfile === 'function') {
      const profile = await getSellerProfile(user.uid);
      if (profile?.storeName || profile?.sellerName) {
        resolvedName = profile.storeName || profile.sellerName;
      }
    }
  } catch {
    // Non-blocking profile hydration
  }

  try {
    if (typeof supabase?.from === 'function') {
      if (resolvedRole === 'buyer') {
        const { data } = await supabase.from('orders').select('id, status').eq('buyer_id', user.uid).limit(50);
        if (Array.isArray(data)) {
          activeCount = data.filter(row => ACTIVE_BUYER_STATUSES.has(String(row.status || '').toLowerCase())).length;
        }
      } else if (resolvedRole === 'seller') {
        const { data } = await supabase.from('orders').select('id, status').eq('seller_id', user.uid).limit(50);
        if (Array.isArray(data)) {
          activeCount = data.filter(row => PENDING_SELLER_STATUSES.has(String(row.status || '').toLowerCase())).length;
        }
      }
    }
  } catch {
    // Non-blocking badge hydration
  }

  if (seq !== authSequence) return;

  currentState = {
    role: resolvedRole,
    displayName: resolvedName,
    firstName: extractFirstName(resolvedName),
    initial: extractInitial(resolvedName),
    activeCount
  };
  applyNavigationState(currentState);
}

function initHomeHeaderScrollSearch() {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  const containers = queryAll('[data-home-header-search]');
  if (!containers.length) return;

  const updateVisibility = () => {
    const scrolled = (window.scrollY || 0) >= 260;
    containers.forEach(container => {
      const input = container.querySelector?.('input[type="search"]');
      const isActive = Boolean(input && (document.activeElement === input || String(input.value || '').trim().length > 0));
      const shouldShow = scrolled || isActive;
      container.classList.toggle('opacity-0', !shouldShow);
      container.classList.toggle('pointer-events-none', !shouldShow);
      container.classList.toggle('opacity-100', shouldShow);
      container.classList.toggle('pointer-events-auto', shouldShow);
      container.setAttribute('aria-hidden', shouldShow ? 'false' : 'true');
    });
  };

  window.addEventListener('scroll', updateVisibility, { passive: true });
  containers.forEach(container => {
    const input = container.querySelector?.('input[type="search"]');
    if (input) {
      input.addEventListener('focus', updateVisibility);
      input.addEventListener('blur', updateVisibility);
    }
  });
  updateVisibility();
}

function initGlobalMobileControls() {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;

  queryAll('[data-global-mobile-menu-btn]').forEach(btn => {
    const targetId = btn.getAttribute?.('data-global-mobile-menu-btn');
    const menu = targetId ? document.getElementById(targetId) : null;
    if (!menu || typeof btn.addEventListener !== 'function') return;

    const closeMenu = () => {
      menu.classList.add('hidden');
      btn.setAttribute('aria-expanded', 'false');
    };

    btn.addEventListener('click', event => {
      event.stopPropagation();
      const willOpen = menu.classList.contains('hidden');
      menu.classList.toggle('hidden', !willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });

    menu.querySelectorAll?.('a').forEach(link => {
      link.addEventListener('click', closeMenu);
    });

    if (typeof document.addEventListener === 'function') {
      document.addEventListener('click', event => {
        if (!menu.classList.contains('hidden') && !menu.contains(event.target) && !btn.contains(event.target)) {
          closeMenu();
        }
      });
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !menu.classList.contains('hidden')) closeMenu();
      });
    }
  });

  queryAll('[data-global-mobile-search-btn]').forEach(btn => {
    const targetId = btn.getAttribute?.('data-global-mobile-search-btn');
    const bar = targetId ? document.getElementById(targetId) : null;
    if (!bar || typeof btn.addEventListener !== 'function') return;

    btn.addEventListener('click', () => {
      const willOpen = bar.classList.contains('hidden');
      bar.classList.toggle('hidden', !willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      if (willOpen) {
        const input = bar.querySelector?.('input[type="search"]');
        input?.focus?.();
      }
    });
  });
}

bindAccountDropdowns();
initHomeHeaderScrollSearch();
initGlobalMobileControls();

onAuthStateChanged(auth, user => {
  const seq = ++authSequence;
  const isBuyer = Boolean(
    user &&
    !user.isAnonymous &&
    user.email?.endsWith('@buyer-login.souqalasli.com')
  );
  const isSeller = Boolean(user && !user.isAnonymous && !isBuyer);
  const baseRole = isBuyer ? 'buyer' : isSeller ? 'seller' : 'guest';
  const fallbackName = isBuyer || isSeller ? deriveFallbackName(user) : '';

  currentState = {
    role: baseRole,
    displayName: fallbackName,
    firstName: extractFirstName(fallbackName),
    initial: extractInitial(fallbackName),
    activeCount: 0
  };
  applyNavigationState(currentState);

  if (baseRole !== 'guest') {
    hydrateSignedInDetails(user, baseRole, seq);
  }
});

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('seller-language-changed', () => {
    applyNavigationState(currentState);
  });
}

signOutButtons.forEach(button => {
  if (typeof button.addEventListener !== 'function') return;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await signOut(auth);
      clearAuthLocalStorage();
      window.location.assign('/');
    } catch (error) {
      console.error('Account sign-out failed:', error);
      button.disabled = false;
      button.title = `تعذر تسجيل الخروج: ${error.message}`;
    }
  });
});
