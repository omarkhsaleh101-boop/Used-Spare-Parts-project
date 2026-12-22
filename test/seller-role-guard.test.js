import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {
  BUYER_EMAIL_DOMAIN,
  isBuyerEmail,
  isBuyerAccountUser,
  isSellerAccountUser,
  buildGuestRedirectUrl,
  resolveSellerPageAccess,
  guardSellerPage
} from '../seller-auth-guard.js';
import { createApp } from '../server.js';

function createMockDom() {
  const hiddenClasses = new Set();
  const attributes = new Map();
  const gate = {
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    classList: {
      toggle(cls, force) {
        if (force) hiddenClasses.add(cls);
        else hiddenClasses.delete(cls);
      },
      contains(cls) {
        return hiddenClasses.has(cls);
      }
    }
  };
  return {
    documentElement: { dataset: {} },
    getElementById(id) {
      return id === 'seller-auth-gate' ? gate : null;
    },
    gate
  };
}

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    snapshot() {
      return Object.fromEntries(map.entries());
    }
  };
}

test('buyer and seller role classifiers handle all account types consistently', () => {
  assert.equal(BUYER_EMAIL_DOMAIN, '@buyer-login.souqalasli.com');
  assert.equal(isBuyerEmail('1099887766@buyer-login.souqalasli.com'), true);
  assert.equal(isBuyerEmail('  BUYER.TEST@BUYER-LOGIN.SOUQALASLI.COM  '), true);
  assert.equal(isBuyerEmail('1099887766@phone-login.souqalasli.com'), false);
  assert.equal(isBuyerEmail('seller@example.com'), false);
  assert.equal(isBuyerEmail(null), false);
  assert.equal(isBuyerEmail(''), false);

  const buyer = { uid: 'buyer-1', isAnonymous: false, email: '1012345678@buyer-login.souqalasli.com' };
  const sellerPhone = { uid: 'seller-1', isAnonymous: false, email: '1012345678@phone-login.souqalasli.com' };
  const sellerGoogle = { uid: 'seller-2', isAnonymous: false, email: 'merchant@gmail.com' };
  const anon = { uid: 'anon-1', isAnonymous: true, email: null };

  assert.equal(isBuyerAccountUser(buyer), true);
  assert.equal(isSellerAccountUser(buyer), false);

  assert.equal(isBuyerAccountUser(sellerPhone), false);
  assert.equal(isSellerAccountUser(sellerPhone), true);

  assert.equal(isBuyerAccountUser(sellerGoogle), false);
  assert.equal(isSellerAccountUser(sellerGoogle), true);

  assert.equal(isBuyerAccountUser(anon), false);
  assert.equal(isSellerAccountUser(anon), false);
  assert.equal(isSellerAccountUser(null), false);
});

test('buildGuestRedirectUrl encodes safe relative paths and blocks open redirects', () => {
  assert.equal(
    buildGuestRedirectUrl('/login', '/seller_dashboard?view=products#top', true),
    '/login?returnTo=%2Fseller_dashboard%3Fview%3Dproducts%23top'
  );
  assert.equal(
    buildGuestRedirectUrl('/login?mode=seller', '/seller_product_creation', true),
    '/login?mode=seller&returnTo=%2Fseller_product_creation'
  );
  assert.equal(
    buildGuestRedirectUrl('/account_access', '/seller_account', false),
    '/account_access'
  );
  assert.equal(
    buildGuestRedirectUrl('/login', '//evil.example/phish', true),
    '/login?returnTo=%2F'
  );
  assert.equal(
    buildGuestRedirectUrl('/login', '/\\evil.example', true),
    '/login?returnTo=%2F'
  );
});

test('resolveSellerPageAccess separates buyer, guest, anonymous, and seller access', () => {
  const buyerResult = resolveSellerPageAccess(
    { uid: 'b1', isAnonymous: false, email: '1000000001@buyer-login.souqalasli.com' },
    { currentPath: '/seller_product_creation', buyerRedirect: '/buyer_account', guestRedirect: '/login' }
  );
  assert.deepEqual(buyerResult, {
    allowed: false,
    reason: 'buyer-not-allowed',
    redirectTo: '/buyer_account'
  });

  const guestResult = resolveSellerPageAccess(null, {
    currentPath: '/seller_dashboard?view=products',
    buyerRedirect: '/buyer_account',
    guestRedirect: '/login'
  });
  assert.deepEqual(guestResult, {
    allowed: false,
    reason: 'unauthenticated',
    redirectTo: '/login?returnTo=%2Fseller_dashboard%3Fview%3Dproducts'
  });

  const anonResult = resolveSellerPageAccess(
    { uid: 'a1', isAnonymous: true, email: null },
    { currentPath: '/seller_account', buyerRedirect: '/buyer_account#profile', guestRedirect: '/account_access', includeReturnTo: false }
  );
  assert.deepEqual(anonResult, {
    allowed: false,
    reason: 'unauthenticated',
    redirectTo: '/account_access'
  });

  const sellerResult = resolveSellerPageAccess(
    { uid: 's1', isAnonymous: false, email: 'merchant@example.com' },
    { currentPath: '/seller_dashboard' }
  );
  assert.deepEqual(sellerResult, {
    allowed: true,
    reason: 'seller',
    redirectTo: null
  });
});

test('guardSellerPage blocks signed-in buyers before revealing UI, clears stale merchant storage, and redirects', () => {
  const doc = createMockDom();
  const redirects = [];
  const loc = {
    pathname: '/seller_product_creation',
    search: '',
    hash: '',
    replace(url) {
      redirects.push(url);
    }
  };
  const storage = createMockStorage({
    boop_merchant_logged_in: 'true',
    boop_merchant_name: 'Old Store',
    buyer_preference: 'keep-me'
  });

  let authCallback = null;
  let authorizedCalls = 0;
  const unauthorizedCalls = [];

  guardSellerPage({
    auth: {},
    onAuthStateChanged: (_auth, cb) => {
      authCallback = cb;
      return () => {};
    },
    buyerRedirect: '/buyer_account',
    guestRedirect: '/login',
    doc,
    loc,
    storage,
    onAuthorized: () => {
      authorizedCalls += 1;
    },
    onUnauthorized: (access) => {
      unauthorizedCalls.push(access);
    }
  });

  // Immediately checking before auth resolves
  assert.equal(doc.documentElement.dataset.sellerAuthState, 'checking');

  // Signed-in buyer arrives
  authCallback({
    uid: 'buyer-uid-1',
    isAnonymous: false,
    email: '1099887766@buyer-login.souqalasli.com'
  });

  assert.equal(doc.documentElement.dataset.sellerAuthState, 'unauthorized');
  assert.equal(doc.gate.classList.contains('hidden'), false);
  assert.equal(doc.gate.getAttribute('aria-busy'), 'true');
  assert.equal(authorizedCalls, 0);
  assert.equal(unauthorizedCalls.length, 1);
  assert.equal(unauthorizedCalls[0].reason, 'buyer-not-allowed');
  assert.deepEqual(redirects, ['/buyer_account']);
  assert.deepEqual(storage.snapshot(), { buyer_preference: 'keep-me' });
});

test('guardSellerPage reveals UI once per seller UID and immediately revokes on mid-session switch to buyer or auth error', () => {
  const doc = createMockDom();
  const redirects = [];
  const loc = {
    pathname: '/seller_dashboard',
    search: '?view=products',
    hash: '',
    replace(url) {
      redirects.push(url);
    }
  };

  let authCallback = null;
  let errorCallback = null;
  const authorizedUids = [];
  const unauthorizedReasons = [];

  guardSellerPage({
    auth: {},
    onAuthStateChanged: (_auth, cb, errCb) => {
      authCallback = cb;
      errorCallback = errCb;
      return () => {};
    },
    buyerRedirect: '/buyer_account',
    guestRedirect: '/login',
    doc,
    loc,
    storage: createMockStorage(),
    onAuthorized: (user) => {
      authorizedUids.push(user.uid);
    },
    onUnauthorized: (access) => {
      unauthorizedReasons.push(access.reason);
    }
  });

  // Seller signs in (and fires twice with same UID)
  const seller = { uid: 'seller-99', isAnonymous: false, email: '1011223344@phone-login.souqalasli.com' };
  authCallback(seller);
  authCallback(seller);

  assert.equal(doc.documentElement.dataset.sellerAuthState, 'authorized');
  assert.equal(doc.gate.classList.contains('hidden'), true);
  assert.equal(doc.gate.getAttribute('aria-busy'), 'false');
  assert.deepEqual(authorizedUids, ['seller-99']);
  assert.deepEqual(redirects, []);

  // Mid-session switch to buyer immediately revokes UI and redirects
  authCallback({ uid: 'buyer-2', isAnonymous: false, email: '1022334455@buyer-login.souqalasli.com' });
  assert.equal(doc.documentElement.dataset.sellerAuthState, 'unauthorized');
  assert.equal(doc.gate.classList.contains('hidden'), false);
  assert.deepEqual(unauthorizedReasons, ['buyer-not-allowed']);
  assert.deepEqual(redirects, ['/buyer_account']);

  // Auth listener error also denies access on a fresh guard
  const errDoc = createMockDom();
  const errRedirects = [];
  let errListener = null;
  guardSellerPage({
    auth: {},
    onAuthStateChanged: (_auth, _cb, errCb) => {
      errListener = errCb;
      return () => {};
    },
    doc: errDoc,
    loc: {
      pathname: '/seller_product_import',
      search: '',
      hash: '',
      replace(url) {
        errRedirects.push(url);
      }
    },
    storage: createMockStorage()
  });
  errListener(new Error('auth-failed'));
  assert.equal(errDoc.documentElement.dataset.sellerAuthState, 'unauthorized');
  assert.deepEqual(errRedirects, ['/login?returnTo=%2Fseller_product_import']);
  assert.ok(errorCallback);
});

test('all seller-only pages enforce pre-paint auth hiding and guardSellerPage', async () => {
  const sellerPages = [
    { file: 'seller_dashboard/code.html', moduleFile: 'src/features/seller/dashboard/index.js', expectedBuyerRedirect: '/buyer_account', expectedGuestRedirect: '/login' },
    { file: 'seller_product_creation/code.html', moduleFile: 'src/features/seller/seller-product-creation.page.js', expectedBuyerRedirect: '/buyer_account', expectedGuestRedirect: '/login' },
    { file: 'seller_product_import/code.html', moduleFile: 'src/features/seller/seller-product-import.page.js', expectedBuyerRedirect: '/buyer_account', expectedGuestRedirect: '/login' },
    { file: 'seller_account/code.html', expectedBuyerRedirect: '/buyer_account#profile', expectedGuestRedirect: '/account_access' }
  ];

  for (const page of sellerPages) {
    const html = await fs.readFile(path.resolve(page.file), 'utf8');
    const source = page.moduleFile
      ? `${html}\n${await fs.readFile(path.resolve(page.moduleFile), 'utf8')}`
      : html;
    assert.match(html, /document\.documentElement\.dataset\.sellerAuthState\s*=\s*['"]checking['"]/, `${page.file} must set sellerAuthState="checking" before paint`);
    assert.match(html, /html\[data-seller-auth-state="checking"\]\s+body\s*>\s*\*:not\(#seller-auth-gate\)/, `${page.file} must hide body children while checking auth`);
    assert.match(html, /id="seller-auth-gate"/, `${page.file} must include neutral #seller-auth-gate`);
    assert.match(source, /import\s*\{[^}]*\bguardSellerPage\b[^}]*\}\s*from\s*['"]\/seller-auth-guard\.js['"]/, `${page.file} must import guardSellerPage`);
    assert.match(source, /\bguardSellerPage\s*\(/, `${page.file} must invoke guardSellerPage`);
    assert.ok(source.includes(page.expectedBuyerRedirect), `${page.file} must redirect buyers to ${page.expectedBuyerRedirect}`);
    assert.ok(source.includes(page.expectedGuestRedirect), `${page.file} must redirect guests to ${page.expectedGuestRedirect}`);
    assert.doesNotMatch(source, /ensureSellerAuth\(\s*\{\s*interactive\s*:\s*true\s*\}\s*\)/, `${page.file} must not trigger interactive auth popups over an existing buyer session`);
  }
});

test('supabase-client.js unifies buyer email check and rejects buyers without interactive popup', async () => {
  const source = await fs.readFile(path.resolve('src/features/auth/auth-api.js'), 'utf8');
  assert.match(source, /BUYER_LOGIN_DOMAIN\s*=\s*['"]@buyer-login\.souqalasli\.com['"]/);
  assert.match(source, /reason\s*=\s*['"]buyer-not-allowed['"]/);
  assert.match(source, /isBuyer\s*=\s*true/);
});

test('server serves /seller-auth-guard.js cleanly with HTTP 200', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/seller-auth-guard.js`);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.match(body, /export function guardSellerPage/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
