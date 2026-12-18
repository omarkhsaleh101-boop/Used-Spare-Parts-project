import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createApp } from '../server.js';
import {
  mapSellerProfileRowToClient,
  sanitizeSellerAvatarUrl
} from '../supabase-client.js';
import { renderTrustedSellerCard } from '../home-trusted-sellers.js';

function createMockAdminClient(sellerRow) {
  function makeBuilder(table) {
    const state = { filters: [], limitVal: null, head: false };
    const run = () => {
      let rows = [];
      if (table === 'seller_profiles' && sellerRow) rows = [sellerRow];
      for (const fn of state.filters) rows = rows.filter(fn);
      const count = rows.length;
      if (state.limitVal != null) rows = rows.slice(0, state.limitVal);
      if (state.head) return { data: null, count, error: null };
      return { data: rows, count, error: null };
    };
    const builder = {
      select(_cols, opts = {}) { if (opts?.head) state.head = true; return builder; },
      eq(col, val) { state.filters.push(r => r[col] === val); return builder; },
      in(col, vals) { state.filters.push(r => (vals || []).includes(r[col])); return builder; },
      not() { return builder; },
      order() { return builder; },
      limit(n) { state.limitVal = n; return builder; },
      maybeSingle() { const r = run(); return Promise.resolve({ data: r.data[0] || null, error: null }); },
      then(resolve, reject) { try { resolve(run()); } catch (e) { if (reject) reject(e); } }
    };
    return builder;
  }
  return { from: table => makeBuilder(table) };
}

test('sanitizeSellerAvatarUrl and mapSellerProfileRowToClient keep safe HTTPS/data URLs and strip unsafe URLs', () => {
  assert.equal(
    sanitizeSellerAvatarUrl('https://cdn.example.com/avatars/seller-1.webp'),
    'https://cdn.example.com/avatars/seller-1.webp'
  );
  assert.equal(sanitizeSellerAvatarUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeSellerAvatarUrl('data:image/svg+xml;base64,PHN2Zz4='), '');

  const row = mapSellerProfileRowToClient({
    id: 's1',
    seller_name: 'أحمد',
    store_name: 'متجر النور',
    phone: '01012345678',
    address: 'القاهرة',
    avatar_url: 'https://cdn.example.com/store.jpg'
  });
  assert.equal(row.avatarUrl, 'https://cdn.example.com/store.jpg');

  const unsafeRow = mapSellerProfileRowToClient({
    id: 's2',
    store_name: 'متجر',
    avatar_url: 'javascript:alert(1)'
  });
  assert.equal(unsafeRow.avatarUrl, '');
});

test('GET /api/sellers and GET /api/sellers/:sellerId expose sanitized avatarUrl and render on home cards', async () => {
  const sellerId = crypto.randomUUID();
  const mockAdmin = createMockAdminClient({
    id: sellerId,
    store_name: 'مركز النور',
    seller_name: 'كريم',
    phone: '01012345678',
    governorate: 'القاهرة',
    area: 'الحرفيين',
    address: 'شارع النصر 10',
    avatar_url: 'https://cdn.example.com/avatars/nour.webp',
    is_verified: true,
    is_suspended: false,
    created_at: '2026-12-16T00:00:00Z'
  });

  const app = createApp({
    env: { NODE_ENV: 'test' },
    getAdminClient: () => mockAdmin
  });

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const listRes = await fetch(`${baseUrl}/api/sellers`);
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.sellers[0].avatarUrl, 'https://cdn.example.com/avatars/nour.webp');

    const profileRes = await fetch(`${baseUrl}/api/sellers/${sellerId}`);
    assert.equal(profileRes.status, 200);
    const profileJson = await profileRes.json();
    assert.equal(profileJson.seller.avatarUrl, 'https://cdn.example.com/avatars/nour.webp');

    const cardHtml = renderTrustedSellerCard(listJson.sellers[0]);
    assert.match(cardHtml, /<img src="https:\/\/cdn\.example\.com\/avatars\/nour\.webp"/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Seller account, seller profile, and sellers directory pages wire seller avatar upload and display', async () => {
  const [accountHtml, profileHtml, directoryHtml] = await Promise.all([
    readFile(new URL('../seller_account/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../seller_profile/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../sellers_page/code.html', import.meta.url), 'utf8')
  ]);

  assert.match(accountHtml, /id="seller-profile-avatar-input"/);
  assert.match(accountHtml, /uploadSellerAvatarPhoto/);
  assert.match(accountHtml, /avatarUrl:\s*currentAvatarUrl/);
  assert.match(accountHtml, /id="seller-profile-avatar-remove"/);

  assert.match(profileHtml, /sanitizeImageUrl\(seller\.avatarUrl/);
  assert.match(profileHtml, /id="profile-avatar"/);

  assert.match(directoryHtml, /sanitizeImageUrl\(seller\.avatarUrl/);
});
