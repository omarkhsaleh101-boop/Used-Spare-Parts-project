import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const html = await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8');
const identityFunction = html.match(/  async function loadSellerIdentity\(seller\) \{[\s\S]*?\n  \}/)?.[0];
assert.ok(identityFunction, 'seller identity loader exists');

async function loadIdentity(user, getProfile) {
  const elements = Object.fromEntries(
    ['seller-welcome-name', 'seller-store-name', 'seller-store-address', 'seller-profile-error']
      .map(id => [id, {
        textContent: '',
        attributes: new Set(),
        classList: { removed: [], remove(name) { this.removed.push(name); } },
        setAttribute(name) { this.attributes.add(name); }
      }])
  );
  const errors = [];
  const loader = runInNewContext(`(${identityFunction})`, {
    document: { getElementById: id => elements[id] },
    getSellerProfile: getProfile,
    console: { error: (...args) => errors.push(args) }
  });
  await loader(user);
  return { elements, errors };
}

test('seller identity comes from the seller profile without translating personal data', async () => {
  let requestedUid;
  const { elements } = await loadIdentity({ uid: 'seller-1', displayName: 'Account name' }, async uid => {
    requestedUid = uid;
    return { sellerName: 'Seller Name', storeName: 'Store Name', address: 'Store Address' };
  });
  assert.equal(requestedUid, 'seller-1');
  assert.equal(elements['seller-welcome-name'].textContent, ' Seller Name');
  assert.equal(elements['seller-store-name'].textContent, 'Store Name');
  assert.ok(elements['seller-store-name'].attributes.has('data-preserve-language'));
  assert.equal(elements['seller-store-address'].textContent, 'Store Address');
});

test('missing profiles use the account name and anonymous users do not fetch profiles', async () => {
  const missing = await loadIdentity({ uid: 'seller-1', displayName: 'Account name' }, async () => null);
  assert.equal(missing.elements['seller-welcome-name'].textContent, ' Account name');
  assert.equal(missing.elements['seller-store-name'].textContent, '');
  const anonymous = await loadIdentity({ uid: 'anonymous', isAnonymous: true }, () => {
    throw new Error('anonymous users must not fetch profiles');
  });
  assert.equal(anonymous.errors.length, 0);
});

test('profile errors are logged and surfaced without inventing a store name', async () => {
  const { elements, errors } = await loadIdentity(
    { uid: 'seller-1', displayName: 'Account name' },
    async () => { throw new Error('profile unavailable'); }
  );
  assert.equal(elements['seller-welcome-name'].textContent, ' Account name');
  assert.equal(elements['seller-store-name'].textContent, '');
  assert.deepEqual(elements['seller-profile-error'].classList.removed, ['hidden']);
  assert.equal(errors.length, 1);
});

test('generateProductUuid creates unique valid document IDs', async () => {
  const clientJs = await readFile(new URL('../firebase-client.js', import.meta.url), 'utf8');
  const fnMatch = clientJs.match(/export function generateProductUuid\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(fnMatch, 'generateProductUuid function exists in firebase-client.js');

  const generateProductUuid = runInNewContext(`(${fnMatch.replace('export function', 'function')})`, {
    crypto: globalThis.crypto
  });

  const id1 = generateProductUuid();
  const id2 = generateProductUuid();
  assert.notEqual(id1, id2);
  assert.match(id1, /^[a-zA-Z0-9_\-]+$/);
  assert.ok(id1.length <= 128);
});
