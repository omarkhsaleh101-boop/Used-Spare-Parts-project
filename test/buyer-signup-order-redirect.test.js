import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const supabaseClient = readFileSync(new URL('../src/features/auth/auth-api.js', import.meta.url), 'utf-8');
const buyerAccount = readFileSync(new URL('../buyer_account/code.html', import.meta.url), 'utf-8');
const productInfo = `${readFileSync(new URL('../product_info_page/code.html', import.meta.url), 'utf-8')}\n${readFileSync(new URL('../src/features/listings/product-info.page.js', import.meta.url), 'utf-8')}`;

test('registerBuyerAccount persists buyer profile before notifying auth listeners and exports waitForInitialAuthSession', () => {
  assert.match(supabaseClient, /export async function waitForInitialAuthSession\(\)/);
  const regBody = supabaseClient.match(/export async function registerBuyerAccount[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(regBody.length > 0, 'registerBuyerAccount must exist');
  const saveIdx = regBody.indexOf('await saveBuyerProfile(');
  const notifyIdx = regBody.indexOf('notifyAuthListeners(normalizedUser)');
  assert.ok(saveIdx > 0 && notifyIdx > 0, 'registerBuyerAccount must save profile and notify listeners');
  assert.ok(saveIdx < notifyIdx, 'saveBuyerProfile must complete before notifyAuthListeners');
});

test('buyer_account prevents auth listener race during signup and redirects to safe returnTo URL immediately', () => {
  assert.match(buyerAccount, /let authSubmitInProgress = false;/);
  assert.match(buyerAccount, /if \(authSubmitInProgress\) return;/);
  assert.match(buyerAccount, /const returnUrl = safeReturnUrl\(\);[\s\S]{0,220}window\.location\.assign\(returnUrl\);/);
  assert.match(buyerAccount, /await showAccount\(user,\s*\{\s*forceRefresh:\s*true\s*\}\)/);
});

test('product_info_page awaits auth session hydration before auto-opening order modal on ?order=1 return', () => {
  assert.match(productInfo, /waitForInitialAuthSession/);
  assert.match(productInfo, /async function openOrderModal\(\)[\s\S]{0,350}await waitForInitialAuthSession\(\);/);
  assert.match(productInfo, /if \(params\.get\("order"\) === "1"\)[\s\S]{0,450}await openOrderModal\(\);/);
  assert.match(productInfo, /if \(orderModal && !orderModal\.open\)\s*\{\s*orderModal\.showModal\(\);\s*\}/);
});

test('buyer_account clarifies seller vs buyer account separation and offers one-tap switch to register on invalid credentials', () => {
  const accountAccess = readFileSync(new URL('../account_access/code.html', import.meta.url), 'utf-8');
  assert.ok(buyerAccount.includes('id="buyer-auth-subtitle"'));
  assert.ok(buyerAccount.includes('id="buyer-auth-recovery-hint"'));
  assert.ok(buyerAccount.includes('id="buyer-switch-to-register-btn"'));
  assert.match(buyerAccount, /authMode === "login" && error\?\.code === "auth\/invalid-credentials"[\s\S]{0,120}authRecoveryHint\?\.classList\.remove\("hidden"\)/);
  assert.ok(accountAccess.includes('href="/buyer_account?mode=register"'));
  assert.ok(accountAccess.includes('href="/login?mode=register"'));
});

test('buyer return destinations accept safe aliases and restore product orders', () => {
  const source = buyerAccount.match(/function safeReturnUrl\(\) \{[\s\S]*?\n    \}/)?.[0];
  assert.ok(source);
  const safeReturnUrl = search => runInNewContext(`(${source})()`, {
    URL, URLSearchParams, window: { location: { search, origin: 'https://example.com' } }
  });
  assert.equal(safeReturnUrl('?returnTo=%2Flisting_page'), 'https://example.com/listing_page');
  assert.equal(safeReturnUrl('?returnUrl=%2Flisting_page'), 'https://example.com/listing_page');
  assert.equal(safeReturnUrl('?productId=part%2F123'), 'https://example.com/product_info_page?id=part%2F123&order=1');
  assert.equal(safeReturnUrl('?returnUrl=%2F%2Fevil.example'), '');
  assert.equal(safeReturnUrl('?returnTo=%2F%5Cevil.example'), '');
});

test('guest order and photo requests send both auth modes back to the selected product and resume the order', async () => {
  const productSource = productInfo.match(/function buildProductReturnPath\([\s\S]*?\n  \}/)?.[0];
  const buildSource = productInfo.match(/function buildSellerContactAuthUrl\([\s\S]*?\n  \}/)?.[0];
  const modalSource = productInfo.match(/function openSellerContactAuthModal\([\s\S]*?\n  \}/)?.[0];
  const orderSource = productInfo.match(/async function openOrderModal\(\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(productSource && buildSource && modalSource && orderSource);
  for (const user of [null, { isAnonymous: true }]) {
    const registerLink = {};
    const loginLink = {};
    const modal = { open: false, showModal() { this.open = true; } };
    const context = {
      URLSearchParams,
      window: { location: { pathname: '/product_info_page', search: '?id=old&color=red', hash: '#details' } },
      currentListing: { id: 'selected/id' },
      sellerContactAuthRegister: registerLink,
      sellerContactAuthLogin: loginLink,
      sellerContactAuthModal: modal,
      waitForInitialAuthSession: async () => {},
      auth: { currentUser: user }
    };
    runInNewContext(`${productSource}\n${buildSource}\n${modalSource}\nthis.openOrderModal = ${orderSource}`, context);
    await context.openOrderModal();
    assert.equal(modal.open, true);
    for (const [link, expectedMode] of [[registerLink, 'register'], [loginLink, null]]) {
      const url = new URL(link.href, 'https://example.com');
      assert.equal(url.searchParams.get('mode'), expectedMode);
      const product = new URL(url.searchParams.get('returnTo'), 'https://example.com');
      assert.equal(product.searchParams.get('id'), 'selected/id');
      assert.equal(product.searchParams.get('order'), '1');
      assert.equal(product.searchParams.get('color'), 'red');
      assert.equal(product.hash, '#details');
    }
  }
});

test('completed guest orders return to the product without creating a duplicate order', () => {
  const source = productInfo.match(/function buildProductReturnPath\([\s\S]*?\n  \}/)?.[0];
  assert.ok(source);
  assert.match(productInfo, /signupParams\.set\("returnTo", buildProductReturnPath\(false, loadedListing\)\)/);
  const returnPath = runInNewContext(`(${source})(false, { id: 'ordered' })`, {
    URLSearchParams,
    currentListing: null,
    window: { location: { pathname: '/product_info_page', search: '?id=old&order=1', hash: '' } }
  });
  assert.equal(returnPath, '/product_info_page?id=ordered');
});

test('product header login links preserve the currently selected product', () => {
  const productSource = productInfo.match(/function buildProductReturnPath\([\s\S]*?\n  \}/)?.[0];
  const syncSource = productInfo.match(/function syncProductLoginLinks\(\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(productSource && syncSource);
  assert.equal((productInfo.match(/data-product-login(?:\s|>)/g) || []).length, 3);
  const links = [{}, {}, {}];
  const context = {
    URLSearchParams,
    currentListing: { id: 'selected' },
    window: { location: { pathname: '/product_info_page', search: '?id=old', hash: '' } },
    document: { querySelectorAll: () => links }
  };
  runInNewContext(`${productSource}\n${syncSource}\nsyncProductLoginLinks()`, context);
  for (const link of links) {
    const url = new URL(link.href, 'https://example.com');
    assert.equal(url.pathname, '/buyer_account');
    assert.equal(url.searchParams.get('returnTo'), '/product_info_page?id=selected');
  }
});

test('buyer login and registration redirect after claiming guest orders without requiring a profile', async () => {
  const source = buyerAccount.match(/authForm\.addEventListener\("submit", async event => \{[\s\S]*?\n    \}\);/)?.[0];
  assert.ok(source);
  for (const mode of ['login', 'register']) {
    const events = [];
    const elements = {
      'buyer-auth-submit': {},
      'buyer-auth-password': { value: 'password' },
      'buyer-auth-confirm': { value: 'password' },
      'buyer-auth-phone': { value: '01012345678' },
      'buyer-register-name': { value: 'Buyer' }
    };
    let submitHandler;
    const context = {
      authForm: { addEventListener(_type, handler) { submitHandler = handler; } },
      document: { getElementById: id => elements[id] },
      authMode: mode,
      authMessage: { classList: { add() {} } },
      authRecoveryHint: { classList: { add() {} } },
      registerBuyerAccount: async () => { events.push('register'); return {}; },
      signInBuyerAccount: async () => { events.push('login'); return {}; },
      claimGuestOrdersForBuyer: async () => { events.push('claim'); },
      safeReturnUrl: () => 'https://example.com/product_info_page?id=123&order=1',
      window: { location: { assign(url) { events.push(url); } } },
      showAccount: async () => { events.push('account'); },
      showAuthMessage: () => {},
      console
    };
    runInNewContext(source, context);
    await submitHandler({ preventDefault() {} });
    assert.deepEqual(events, [mode, 'claim', 'https://example.com/product_info_page?id=123&order=1']);
  }
});

test('buyer mode tabs switch required fields and selected state', () => {
  const source = buyerAccount.match(/function setAuthMode\(mode\) \{[\s\S]*?\n    \}/)?.[0];
  assert.ok(source);
  const element = () => ({
    classList: { toggle() {}, add() {} },
    setAttribute(name, value) { this[name] = value; }
  });

  test('product entries default to registration while ordinary entry defaults to login', () => {
    const initialization = buyerAccount.match(/const initialPageParams = new URLSearchParams\(window\.location\.search\);[\s\S]*?\n    \}/)?.[0];
    assert.ok(initialization);
    for (const [search, expected] of [
      ['', 'login'],
      ['?mode=register', 'register'],
      ['?productId=123', 'register'],
      ['?intent=order_with_media', 'register'],
      ['?intent=other', 'login']
    ]) {
      let mode = 'login';
      runInNewContext(initialization, {
        URLSearchParams, window: { location: { search } }, setAuthMode: next => { mode = next; }
      });
      assert.equal(mode, expected, search);
    }
  });
  const elements = Object.fromEntries([
    'buyer-register-name', 'buyer-auth-confirm', 'buyer-auth-password',
    'buyer-auth-submit', 'buyer-login-mode', 'buyer-register-mode'
  ].map(id => [id, element()]));
  const context = {
    document: { getElementById: id => elements[id] },
    nameWrap: element(), confirmWrap: element(), authMessage: element(), authRecoveryHint: element()
  };
  const setMode = runInNewContext(`(${source})`, context);
  setMode('register');
  assert.equal(elements['buyer-register-name'].required, true);
  assert.equal(elements['buyer-auth-confirm'].required, true);
  assert.equal(elements['buyer-register-mode']['aria-pressed'], 'true');
  setMode('login');
  assert.equal(elements['buyer-register-name'].required, false);
  assert.equal(elements['buyer-auth-confirm'].required, false);
  assert.equal(elements['buyer-login-mode']['aria-pressed'], 'true');
});

