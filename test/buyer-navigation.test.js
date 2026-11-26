import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

test('seller dashboard link is visible only to signed-in sellers', async () => {
  const source = (await readFile(new URL('../buyer-navigation.js', import.meta.url), 'utf8'))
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
  const source = (await readFile(new URL('../buyer-navigation.js', import.meta.url), 'utf8'))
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

