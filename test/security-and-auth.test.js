import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sanitizeImageUrl, sanitizeTelHref, sanitizeSafeReturnTo } from '../html-utils.js';
import { createApp } from '../server.js';

async function startTestServer(t, appInstance) {
  const server = appInstance.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('sanitizeImageUrl allows safe raster/http(s)/root-relative URLs and rejects active script/SVG payloads', () => {
  assert.equal(
    sanitizeImageUrl('https://cdn.souqalasli.eg/parts/brake.jpg', 'fallback.jpg'),
    'https://cdn.souqalasli.eg/parts/brake.jpg'
  );
  assert.equal(
    sanitizeImageUrl('http://images.example.com/part.png', 'fallback.jpg'),
    'http://images.example.com/part.png'
  );
  assert.equal(
    sanitizeImageUrl('/assets/placeholder.webp', 'fallback.jpg'),
    '/assets/placeholder.webp'
  );
  const validBase64 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
  assert.equal(sanitizeImageUrl(validBase64, 'fallback.jpg'), validBase64);

  const maliciousUrls = [
    'javascript:alert(1)',
    'JAVASCRIPT:alert(document.cookie)',
    'vbscript:msgbox(1)',
    'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
    'data:text/html,<script>alert(1)</script>',
    '//evil.example/tracker.png',
    'file:///etc/passwd',
    '',
    null,
    undefined
  ];
  for (const payload of maliciousUrls) {
    assert.equal(
      sanitizeImageUrl(payload, 'https://safe.example/default.jpg'),
      'https://safe.example/default.jpg',
      `should block ${String(payload)}`
    );
  }
});

test('sanitizeTelHref formats valid phone numbers and blocks script/invalid values', () => {
  assert.equal(sanitizeTelHref('01029988770'), 'tel:01029988770');
  assert.equal(sanitizeTelHref('+20 102-998-8770'), 'tel:%2B201029988770');
  assert.equal(sanitizeTelHref('(02) 2345 6789'), 'tel:0223456789');

  for (const bad of ['javascript:alert(1)', '123', 'not-a-phone', '', null, '010123456789012345678']) {
    assert.equal(sanitizeTelHref(bad, ''), '', `should block ${String(bad)}`);
  }
});

test('sanitizeSafeReturnTo enforces same-origin root-relative paths and prevents open redirects', () => {
  assert.equal(sanitizeSafeReturnTo('/seller_dashboard'), '/seller_dashboard');
  assert.equal(sanitizeSafeReturnTo('/seller_dashboard?view=products#list'), '/seller_dashboard?view=products#list');
  assert.equal(sanitizeSafeReturnTo('/seller_product_creation'), '/seller_product_creation');

  const unsafeRedirects = [
    'https://evil.example/phish',
    'http://evil.example/login',
    '//evil.example/steal',
    '/\\evil.example/steal',
    'javascript:alert(1)',
    'seller_dashboard',
    '',
    null
  ];
  for (const target of unsafeRedirects) {
    assert.equal(
      sanitizeSafeReturnTo(target, '/seller_dashboard'),
      '/seller_dashboard',
      `should block redirect to ${String(target)}`
    );
  }
});

test('POST /api/media/presign rejects anonymous and buyer tokens with 403 while allowing verified sellers', async t => {
  const s3Env = {
    SUPABASE_URL: 'https://bnmkyitgqwlmndhjxncp.supabase.co',
    S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
    S3_REGION: 'auto',
    S3_BUCKET: 'spare-parts',
    S3_ACCESS_KEY_ID: 'TEST_KEY_ID',
    S3_SECRET_ACCESS_KEY: 'TEST_SECRET_KEY',
    S3_PUBLIC_BASE_URL: 'https://cdn.souqalasli.eg'
  };

  const appInstance = createApp({
    env: s3Env,
    verifyIdToken: async (token) => {
      if (token === 'anon-jwt') {
        return { uid: 'anon_uid_1', provider: 'anonymous', email: '' };
      }
      if (token === 'buyer-jwt') {
        return { uid: 'buyer_uid_1', provider: 'password', email: '01012345678@buyer-login.souqalasli.invalid' };
      }
      if (token === 'seller-jwt') {
        return { uid: 'seller_uid_1', provider: 'google.com', email: 'seller@souqalasli.eg' };
      }
      const err = new Error('Invalid token');
      err.status = 401;
      throw err;
    }
  });

  const base = await startTestServer(t, appInstance);
  const validBody = JSON.stringify({
    fileName: 'brake-pad.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 245000
  });

  const anonRes = await fetch(`${base}/api/media/presign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer anon-jwt' },
    body: validBody
  });
  assert.equal(anonRes.status, 403);

  const buyerRes = await fetch(`${base}/api/media/presign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-jwt' },
    body: validBody
  });
  assert.equal(buyerRes.status, 403);

  const sellerRes = await fetch(`${base}/api/media/presign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer seller-jwt' },
    body: validBody
  });
  assert.equal(sellerRes.status, 200);
  const payload = await sellerRes.json();
  assert.ok(payload.uploadUrl.startsWith('https://acct.r2.cloudflarestorage.com/'));
});

test('PostgreSQL RLS & Storage migration enforce admin email o.saleh.se@gmail.com, non-self-approval, and storage bounds', async () => {
  const migrationSql = await readFile(new URL('../supabase/migrations/001_initial_schema.sql', import.meta.url), 'utf8');

  // Admin identity updated and verified
  assert.ok(migrationSql.includes("= 'o.saleh.se@gmail.com'"));
  assert.ok(!migrationSql.includes('omar.kh.saleh101@gmail.com'));

  // Row Level Security enabled on every application table
  for (const tbl of ['admins', 'buyer_profiles', 'seller_profiles', 'listings', 'orders', 'custom_requests']) {
    assert.match(migrationSql, new RegExp(`ALTER TABLE public\\.${tbl}\\s+ENABLE ROW LEVEL SECURITY;`), `RLS must be enabled on ${tbl}`);
  }

  // Listing moderation trigger + seller confirm/unconfirm + admin-only rejection + photo_urls cap
  assert.ok(migrationSql.includes('jsonb_array_length(photo_urls) <= 5'));
  assert.ok(migrationSql.includes('enforce_listing_moderation_rules'));
  assert.ok(migrationSql.includes("OLD.status = 'rejected' AND NEW.status = 'approved'"));
  assert.ok(migrationSql.includes('Only administrators can reject listings or override rejected status.'));

  // Storage bucket listing-photos with 5MB limit, raster MIME types, and seller-scoped folder RLS
  assert.ok(migrationSql.includes("'listing-photos'"));
  assert.ok(migrationSql.includes('5242880'));
  assert.ok(migrationSql.includes("ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']"));
  assert.ok(migrationSql.includes("(storage.foldername(name))[2] = auth.uid()::text"));
});

test('Client auth module and canonical pages block anonymous seller writes, enforce admin approval, and escape attributes', async () => {
  const supabaseClient = await readFile(new URL('../supabase-client.js', import.meta.url), 'utf8');
  const sellerDashboard = await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8');
  const sellerImport = await readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8');
  const productInfo = await readFile(new URL('../product_info_page/code.html', import.meta.url), 'utf8');
  const sellerCreation = await readFile(new URL('../seller_product_creation/code.html', import.meta.url), 'utf8');

  assert.ok(!supabaseClient.includes('signInAnonymously'), 'anonymous seller fallback must be removed');
  assert.ok(supabaseClient.includes("PRIMARY_ADMIN_EMAIL = 'o.saleh.se@gmail.com'"));
  assert.ok(supabaseClient.includes('auth/seller-required'));
  assert.ok(supabaseClient.includes('auth/admin-required'));

  assert.ok(sellerDashboard.includes('isCurrentUserAdmin'));
  assert.ok(sellerDashboard.includes('checkIsAdmin'));
  assert.ok(sellerDashboard.includes('sanitizeImageUrl'));

  assert.ok(!sellerImport.includes('data-id="${item.id}"'), 'item.id must be escaped in data-id attributes');
  assert.ok(sellerImport.includes('data-id="${escapeHtml(item.id)}"'));
  assert.ok(sellerImport.includes('sanitizeImageUrl'));

  assert.ok(productInfo.includes('sanitizeTelHref'));
  assert.ok(productInfo.includes('sanitizeImageUrl'));

  assert.ok(!sellerCreation.includes('alert('), 'seller creation should use inline toast instead of window.alert');
  assert.ok(sellerCreation.includes('sanitizeImageUrl'));
});
