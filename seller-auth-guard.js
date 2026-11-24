export const BUYER_EMAIL_DOMAIN = '@buyer-login.souqalasli.invalid';

export function isBuyerEmail(email) {
  return typeof email === 'string' && email.trim().toLowerCase().endsWith(BUYER_EMAIL_DOMAIN);
}

export function isBuyerAccountUser(user) {
  return Boolean(user && !user.isAnonymous && isBuyerEmail(user.email));
}

export function isSellerAccountUser(user) {
  return Boolean(user && !user.isAnonymous && !isBuyerEmail(user.email));
}

export function buildGuestRedirectUrl(guestRedirect = '/login', currentPath = '/', includeReturnTo = true) {
  if (!includeReturnTo) return guestRedirect;
  const raw = typeof currentPath === 'string' ? currentPath.trim() : '';
  const safePath = raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') ? raw : '/';
  const separator = guestRedirect.includes('?') ? '&' : '?';
  return `${guestRedirect}${separator}returnTo=${encodeURIComponent(safePath)}`;
}

export function resolveSellerPageAccess(
  user,
  {
    currentPath = '/',
    buyerRedirect = '/buyer_account',
    guestRedirect = '/login',
    includeReturnTo = true
  } = {}
) {
  if (!user || user.isAnonymous) {
    return {
      allowed: false,
      reason: 'unauthenticated',
      redirectTo: buildGuestRedirectUrl(guestRedirect, currentPath, includeReturnTo)
    };
  }
  if (isBuyerAccountUser(user)) {
    return {
      allowed: false,
      reason: 'buyer-not-allowed',
      redirectTo: buyerRedirect
    };
  }
  if (isSellerAccountUser(user)) {
    return {
      allowed: true,
      reason: 'seller',
      redirectTo: null
    };
  }
  return {
    allowed: false,
    reason: 'unauthorized',
    redirectTo: buildGuestRedirectUrl(guestRedirect, currentPath, includeReturnTo)
  };
}

function clearStaleMerchantStorage(storage) {
  if (!storage || typeof storage.length !== 'number') return;
  try {
    const keys = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith('boop_merchant_')) {
        keys.push(key);
      }
    }
    for (const key of keys) {
      storage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

export function guardSellerPage({
  auth,
  onAuthStateChanged,
  onAuthorized,
  onUnauthorized,
  buyerRedirect = '/buyer_account',
  guestRedirect = '/login',
  includeReturnTo = true,
  doc = globalThis.document,
  loc = globalThis.location,
  storage = globalThis.localStorage
} = {}) {
  const rootEl = doc?.documentElement;
  if (rootEl) {
    rootEl.dataset.sellerAuthState = 'checking';
  }

  let authorizedUid = null;
  let redirecting = false;

  const getCurrentPath = () => `${loc?.pathname || '/'}${loc?.search || ''}${loc?.hash || ''}`;

  const setGateVisible = (visible) => {
    const gate = doc?.getElementById?.('seller-auth-gate');
    if (!gate) return;
    gate.setAttribute?.('aria-busy', visible ? 'true' : 'false');
    gate.classList?.toggle?.('hidden', !visible);
  };

  const denyAccess = (access) => {
    authorizedUid = null;
    if (rootEl) {
      rootEl.dataset.sellerAuthState = 'unauthorized';
    }
    setGateVisible(true);
    if (access.reason === 'buyer-not-allowed') {
      clearStaleMerchantStorage(storage);
    }
    try {
      onUnauthorized?.(access);
    } catch {
      // Never block security redirect on cleanup failure
    }
    if (!redirecting && access.redirectTo && typeof loc?.replace === 'function') {
      redirecting = true;
      loc.replace(access.redirectTo);
    }
  };

  return onAuthStateChanged(
    auth,
    (user) => {
      const access = resolveSellerPageAccess(user, {
        currentPath: getCurrentPath(),
        buyerRedirect,
        guestRedirect,
        includeReturnTo
      });

      if (!access.allowed) {
        denyAccess(access);
        return;
      }

      if (rootEl) {
        rootEl.dataset.sellerAuthState = 'authorized';
      }
      setGateVisible(false);

      if (authorizedUid !== user.uid) {
        authorizedUid = user.uid;
        Promise.resolve(onAuthorized?.(user)).catch((error) => {
          console.error('Seller page initialization failed after authorization:', error);
        });
      }
    },
    () => {
      denyAccess({
        allowed: false,
        reason: 'auth-error',
        redirectTo: buildGuestRedirectUrl(guestRedirect, getCurrentPath(), includeReturnTo)
      });
    }
  );
}
