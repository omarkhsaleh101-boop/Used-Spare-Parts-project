import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createApp } from '../server.js';
import {
  mapSellerProfileRowToClient,
  planSellerAvatarSync,
  sanitizeSellerAvatarUrl
} from '../supabase-client.js';
import { renderTrustedSellerCard } from '../src/features/seller/home-trusted-sellers.js';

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

test('planSellerAvatarSync backfills a metadata-only logo once the avatar_url column exists', () => {
  const meta = 'https://cdn.example.com/avatars/logo.webp';
  // Column value wins, no backfill needed.
  assert.deepEqual(
    planSellerAvatarSync({ avatar_url: 'https://cdn.example.com/avatars/row.webp' }, meta),
    { avatarUrl: 'https://cdn.example.com/avatars/row.webp', backfillUrl: null }
  );
  // Migration 037 applied (column present but empty) + logo only in auth
  // metadata from the pre-migration fallback: show it and backfill it so the
  // public cards can see it without the seller re-uploading.
  assert.deepEqual(
    planSellerAvatarSync({ avatar_url: null }, meta),
    { avatarUrl: meta, backfillUrl: meta }
  );
  // Column still missing: show the metadata logo to the seller, no backfill.
  assert.deepEqual(
    planSellerAvatarSync({ id: 's1' }, meta),
    { avatarUrl: meta, backfillUrl: null }
  );
  // No logo anywhere / unsafe metadata: initials fallback.
  assert.deepEqual(planSellerAvatarSync({ avatar_url: null }, ''), { avatarUrl: '', backfillUrl: null });
  assert.deepEqual(planSellerAvatarSync({ avatar_url: null }, 'javascript:alert(1)'), { avatarUrl: '', backfillUrl: null });
  assert.deepEqual(planSellerAvatarSync(null, meta), { avatarUrl: meta, backfillUrl: null });
});

test('landing trusted-seller card renders logo with initials fallback, and initials when no logo', () => {
  const base = {
    id: 'seller-1',
    storeName: 'مركز النور',
    governorate: 'القاهرة',
    isVerified: true,
    ratingSummary: { average: 0, count: 0 }
  };
  const withLogo = renderTrustedSellerCard({ ...base, avatarUrl: 'https://cdn.example.com/avatars/nour.webp' });
  assert.match(withLogo, /<img src="https:\/\/cdn\.example\.com\/avatars\/nour\.webp"/);
  assert.match(withLogo, /onerror="this\.onerror=null;this\.style\.display='none';this\.nextElementSibling\.style\.display='flex'"/);
  assert.match(withLogo, /style="display:none" class="w-11 h-11 sm:w-12 sm:h-12 rounded-full[^>]*>م<\/span>/);

  const withoutLogo = renderTrustedSellerCard({ ...base, avatarUrl: '' });
  assert.doesNotMatch(withoutLogo, /<img/);
  assert.match(withoutLogo, />م<\/span>/);
});

test('GET /api/sellers returns empty avatarUrl (initials fallback) when seller has no logo', async () => {
  const mockAdmin = createMockAdminClient({
    id: crypto.randomUUID(),
    store_name: 'متجر السلام',
    seller_name: 'سامي',
    phone: '01012345678',
    governorate: 'الجيزة',
    area: 'الهرم',
    address: 'شارع الهرم 1',
    avatar_url: null,
    is_verified: true,
    is_suspended: false,
    created_at: '2026-12-16T00:00:00Z'
  });
  const app = createApp({ env: { NODE_ENV: 'test' }, getAdminClient: () => mockAdmin });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/sellers`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.sellers[0].avatarUrl, '');
    assert.doesNotMatch(renderTrustedSellerCard(json.sellers[0]), /<img/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('upload auto-saves the logo and pending-public state is surfaced, not silent', async () => {
  const [accountHtml, directoryHtml, profileHtml, clientJs] = await Promise.all([
    readFile(new URL('../seller_account/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../sellers_page/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../seller_profile/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/seller/seller-api.js', import.meta.url), 'utf8')
  ]);

  // Upload/remove persist immediately; form save reports pending-public logos.
  assert.match(accountHtml, /saveSellerAvatarUrl\(currentAvatarUrl\)/);
  assert.match(accountHtml, /saveSellerAvatarUrl\(""\)/);
  assert.match(accountHtml, /avatarPendingPublic/);
  assert.match(accountHtml, /لسه مش ظاهرة للعملاء/);

  // Client: dedicated avatar save, metadata backfill, pending flag.
  assert.match(clientJs, /export async function saveSellerAvatarUrl/);
  assert.match(clientJs, /supabase:backfill-seller-avatar/);
  assert.match(clientJs, /mapped\.avatarPendingPublic/);
  assert.match(clientJs, /await syncSellerAvatarMetadata\(profileRow\.avatar_url/);

  // Directory thumbnail falls back to the initial on a broken logo URL;
  // profile card already swaps to the initial on image error.
  assert.match(directoryHtml, /onerror="this\.onerror=null;this\.style\.display='none';this\.nextElementSibling\.style\.display=''"/);
  assert.match(profileHtml, /img\.addEventListener\("error"/);
});
