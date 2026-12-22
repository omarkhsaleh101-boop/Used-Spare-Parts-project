import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

test('seller dashboard link is visible only to signed-in sellers', async () => {
  const source = (await readFile(new URL('../src/shared/lib/buyer-navigation.js', import.meta.url), 'utf8'))
    .replace(/^import .*;\n/gm, '');

  for (const [user, visible] of [
    [null, false],
    [{ isAnonymous: true }, false],
    [{ isAnonymous: false, email: '123@buyer-login.souqalasli.com' }, false],
    [{ isAnonymous: false, email: '123@phone-login.souqalasli.com' }, true]
  ]) {
    const classes = new Set(['hidden']);
    const link = {
      classList: {
        toggle(name, enabled) {
          if (enabled) classes.add(name);
          else classes.delete(name);
        }
      }
    };
    const document = {
      querySelectorAll: selector => selector === '[data-seller-dashboard-link]' ? [link] : []
    };
    runInNewContext(source, {
      document,
      auth: {},
      onAuthStateChanged: (_auth, callback) => callback(user)
    });
    assert.equal(!classes.has('hidden') && classes.has('inline-flex'), visible);
  }
});

test('mobile bottom nav account link routes buyers, sellers, and guests to their matching destination', async () => {
  const source = (await readFile(new URL('../src/shared/lib/buyer-navigation.js', import.meta.url), 'utf8'))
    .replace(/^import .*;\n/gm, '');

  for (const [user, expectedHref] of [
    [null, '/account_access'],
    [{ isAnonymous: true }, '/account_access'],
    [{ isAnonymous: false, email: '123@buyer-login.souqalasli.com' }, '/buyer_account'],
    [{ isAnonymous: false, email: '123@phone-login.souqalasli.com' }, '/seller_dashboard']
  ]) {
    const attrs = new Map();
    const mobileAccountLink = {
      setAttribute(name, value) {
        attrs.set(name, value);
      }
    };
    const document = {
      querySelectorAll: selector => selector === '[data-mobile-account-link]' ? [mobileAccountLink] : []
    };
    runInNewContext(source, {
      document,
      auth: {},
      onAuthStateChanged: (_auth, callback) => callback(user)
    });
    assert.equal(attrs.get('href'), expectedHref);
  }
});

test('3-state header controls toggle guest CTAs, buyer orders shortcut, and Account Dropdown Pill per role', async () => {
  const source = (await readFile(new URL('../src/shared/lib/buyer-navigation.js', import.meta.url), 'utf8'))
    .replace(/^import .*;\n/gm, '');

  const makeEl = (initial = ['hidden']) => {
    const classes = new Set(initial);
    return {
      classes,
      classList: {
        toggle(name, enabled) {
          if (enabled) classes.add(name);
          else classes.delete(name);
        },
        contains(name) {
          return classes.has(name);
        }
      },
      setAttribute() {},
      querySelector() { return null; }
    };
  };

  for (const [user, expected] of [
    [null, { guest: true, accountMenu: false, buyerOrders: false, buyerSection: false, sellerSection: false }],
    [{ isAnonymous: false, email: '01012345678@buyer-login.souqalasli.com' }, { guest: false, accountMenu: true, buyerOrders: true, buyerSection: true, sellerSection: false }],
    [{ isAnonymous: false, email: '01099999999@phone-login.souqalasli.com' }, { guest: false, accountMenu: true, buyerOrders: false, buyerSection: false, sellerSection: true }]
  ]) {
    const buyerSection = makeEl(['hidden']);
    const sellerSection = makeEl(['hidden']);
    const accountMenuRoot = makeEl(['hidden']);
    accountMenuRoot.querySelector = selector => {
      if (selector === '[data-account-menu-buyer]') return buyerSection;
      if (selector === '[data-account-menu-seller]') return sellerSection;
      return null;
    };
    const map = {
      '[data-guest-actions]': [makeEl(['flex'])],
      '[data-account-menu-root]': [accountMenuRoot],
      '[data-buyer-orders-quick-link]': [makeEl(['hidden'])]
    };
    const document = {
      querySelectorAll: selector => map[selector] || []
    };
    runInNewContext(source, {
      document,
      auth: {},
      onAuthStateChanged: (_auth, callback) => callback(user)
    });
    assert.equal(!map['[data-guest-actions]'][0].classes.has('hidden'), expected.guest);
    assert.equal(!accountMenuRoot.classes.has('hidden'), expected.accountMenu);
    assert.equal(!map['[data-buyer-orders-quick-link]'][0].classes.has('hidden'), expected.buyerOrders);
    assert.equal(!buyerSection.classes.has('hidden'), expected.buyerSection);
    assert.equal(!sellerSection.classes.has('hidden'), expected.sellerSection);
  }
});


