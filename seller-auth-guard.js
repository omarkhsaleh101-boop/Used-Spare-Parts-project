export const BUYER_EMAIL_DOMAIN = '@buyer-login.souqalasli.com';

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
  authTimeoutMs = 12000,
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

  // The auth gate must never spin forever: if the auth callback has not
  // fired within the timeout (hung session refresh, dead module graph,
  // stale service-worker cache), swap the spinner for an honest
  // error + retry instead of leaving the seller on a loading screen.
  let authResolved = false;
  let authTimer = null;
  const clearAuthTimer = () => {
    if (authTimer !== null) {
      clearTimeout(authTimer);
      authTimer = null;
    }
  };
  if (Number.isFinite(authTimeoutMs) && authTimeoutMs > 0) {
    authTimer = setTimeout(() => {
      if (authResolved) return;
      const gate = doc?.getElementById?.('seller-auth-gate');
      if (!gate) return;
      gate.setAttribute?.('aria-busy', 'false');
      gate.dataset.sellerAuthTimeout = 'true';
      const message = gate.querySelector?.('p');
      if (message) {
        message.textContent = 'التحميل أخد وقت أطول من المعتاد. اتأكد من الاتصال وحاول تاني.';
      }
      if (typeof doc?.createElement === 'function' && typeof gate.appendChild === 'function'
        && !gate.querySelector?.('[data-seller-auth-retry]')) {
        const retry = doc.createElement('button');
        retry.type = 'button';
        retry.dataset.sellerAuthRetry = 'true';
        retry.textContent = 'حاول تاني';
        retry.className = 'rounded-full bg-black px-5 py-2.5 text-sm font-bold text-white';
        retry.addEventListener?.('click', () => loc?.reload?.());
        gate.appendChild(retry);
      }
    }, authTimeoutMs);
    authTimer?.unref?.();
  }

  const denyAccess = (access) => {
    authResolved = true;
    clearAuthTimer();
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

      authResolved = true;
      clearAuthTimer();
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
