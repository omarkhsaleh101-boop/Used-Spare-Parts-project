import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sanitizeImageUrl, sanitizeTelHref, sanitizeSafeReturnTo } from '../src/shared/lib/html-utils.js';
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
        return { uid: 'buyer_uid_1', provider: 'password', email: '01012345678@buyer-login.souqalasli.com' };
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
  const supabaseClient = await Promise.all([
      readFile(new URL('../src/features/auth/auth-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/seller-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/listings/listings-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/orders/orders-api.js', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/orders/custom-requests-api.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n'));
  const sellerDashboard = `${await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/dashboard/index.js', import.meta.url), 'utf8')}`;
  const sellerImport = `${await readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')}`;
  const productInfo = `${await readFile(new URL('../product_info_page/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/listings/product-info.page.js', import.meta.url), 'utf8')}`;
  const sellerCreation = `${await readFile(new URL('../seller_product_creation/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-creation.page.js', import.meta.url), 'utf8')}`;

  assert.ok(!supabaseClient.includes('signInAnonymously'), 'anonymous seller fallback must be removed');
  assert.ok(!supabaseClient.includes('PRIMARY_ADMIN_EMAIL'), 'hardcoded admin email must not be exposed in client JS');
  assert.ok(supabaseClient.includes("supabase.from('admins')"), 'checkIsAdmin must query the admins table');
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

test('Pre-launch security hardening: .gitignore, .env.example, migration 006, SRI fallback, and error sanitization', async () => {
  const gitignore = await readFile(new URL('../.gitignore', import.meta.url), 'utf8');
  assert.match(gitignore, /^\.env$/m);
  assert.match(gitignore, /^\.env\.\*$/m);
  assert.match(gitignore, /^!\.env\.example$/m);
  assert.match(gitignore, /^\*\.key$/m);

  const envExample = await readFile(new URL('../.env.example', import.meta.url), 'utf8');
  assert.doesNotMatch(envExample, /bnmkyitgqwlmndhjxncp\.supabase\.co/);
  assert.doesNotMatch(envExample, /sb_publishable_pwahq-/);
  assert.match(envExample, /^ALLOWED_ORIGINS=/m);

  const migration006 = await readFile(new URL('../supabase/migrations/006_prelaunch_security_hardening.sql', import.meta.url), 'utf8');
  // H1: Blocks two-step rejected -> pending -> approved bypass
  assert.match(migration006, /IF OLD\.status = 'rejected'/);
  // M2: Locks reserved_quantity outside transition_order_status
  assert.match(migration006, /souq\.allow_reserved_qty_update/);
  assert.match(migration006, /NEW\.reserved_quantity IS DISTINCT FROM OLD\.reserved_quantity/);
  // H2: Removes client-editable user_metadata trust from is_buyer_user() and restricts buyer_profiles DELETE
  const isBuyerBody = migration006.match(/CREATE OR REPLACE FUNCTION public\.is_buyer_user\(\)[\s\S]*?\$\$;/)?.[0] || '';
  assert.ok(isBuyerBody.length > 0);
  assert.doesNotMatch(isBuyerBody, /user_metadata/);
  assert.match(migration006, /CREATE POLICY "buyer_profiles_delete_admin_only"/);
  // H3: Replaces USING (true) on seller_profiles with active-listing scoped policy and narrows anon columns
  assert.match(migration006, /DROP POLICY IF EXISTS "seller_profiles_public_read"/);
  assert.match(migration006, /REVOKE SELECT ON TABLE public\.seller_profiles FROM anon;/);
  assert.match(migration006, /CREATE POLICY "seller_profiles_public_active_sellers_read"/);
  // H5: Revokes direct anon INSERT on custom_requests
  assert.match(migration006, /REVOKE INSERT ON TABLE public\.custom_requests FROM anon;/);

  // L2: Pinned fallback CDN with SRI hash
  const clientLib = await readFile(new URL('../src/shared/lib/supabase.js', import.meta.url), 'utf8');
  assert.match(clientLib, /@supabase\/supabase-js@2\.119\.2\/dist\/umd\/supabase\.js/);
  assert.match(clientLib, /sha384-[A-Za-z0-9+/=]{40,}/);

  // M1: No Supabase Dashboard setup instructions or reflected error_description in login/client
  const loginHtml = await readFile(new URL('../login/code.html', import.meta.url), 'utf8');
  assert.doesNotMatch(loginHtml, /Supabase Dashboard/);
  assert.doesNotMatch(loginHtml, /\+\s*oauthErrorDesc/);

  const { mapSupabaseError, mapPhoneAuthError, extractListingStoragePaths } = await import('../supabase-client.js');

  // Sanitizes raw Postgres/RLS internal details
  const rlsErr = mapSupabaseError(
    { code: '42501', message: 'new row violates row-level security policy for table "listings"' },
    'فشل العملية.'
  );
  assert.equal(rlsErr.code, 'permission-denied');
  assert.doesNotMatch(rlsErr.message, /listings|row-level security|table/i);

  const rawSqlErr = mapSupabaseError(
    { code: '42703', message: 'column "secret_col" of relation "orders" does not exist' },
    'تعذر تحميل البيانات.'
  );
  assert.equal(rawSqlErr.message, 'تعذر تحميل البيانات.');

  // Preserves safe Arabic RPC business errors
  const rpcErr = mapSupabaseError(
    { code: 'P0001', message: 'الكمية المتاحة حاليًا لا تكفي لقبول هذا الطلب.' },
    'تعذر التحديث.'
  );
  assert.equal(rpcErr.message, 'الكمية المتاحة حاليًا لا تكفي لقبول هذا الطلب.');

  // Phone auth errors do not leak Supabase Dashboard paths
  const confirmErr = mapPhoneAuthError({ code: 'email_not_confirmed', message: 'Email not confirmed' }, 'seller');
  assert.doesNotMatch(confirmErr.message, /Supabase Dashboard|Confirm email/i);

  // Storage path extractor confines cleanup to owner's folder
  const extracted = extractListingStoragePaths([
    'https://example.supabase.co/storage/v1/object/public/listing-photos/listings/sellerA/p1.jpg',
    'https://example.supabase.co/storage/v1/object/public/listing-photos/listings/sellerB/p2.jpg',
    'https://cdn.example.com/external.jpg'
  ], 'sellerA');
  assert.deepEqual(extracted, ['listings/sellerA/p1.jpg']);
});

test('Server hardening: X-Forwarded-Host spoof rejection, ALLOWED_ORIGINS, DB buyer check, presign quota, /api/custom-requests, and structured error logs', async t => {
  const { createGlobalErrorHandler, isAllowedRequestOrigin } = await import('../server.js');
  const { verifySupabaseAccessToken } = await import('../src/shared/server/supabase-server.js');

  // Verify user_metadata.account_type is NOT trusted in verifySupabaseAccessToken
  const fakeToken = 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjQ3MDAwMDAwMDB9.sig';
  const claims = await verifySupabaseAccessToken(fakeToken, {
    useCache: false,
    env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' },
    fetchImpl: async () => new Response(JSON.stringify({
      id: 'user-1',
      email: 'oauth@example.com',
      is_anonymous: false,
      app_metadata: { provider: 'google' },
      user_metadata: { account_type: 'seller' }
    }), { status: 200 })
  });
  assert.equal(claims.accountType, null);

  // Spoofed X-Forwarded-Host must NOT bypass origin validation
  assert.equal(
    isAllowedRequestOrigin({
      headers: {
        origin: 'https://evil.example',
        host: '127.0.0.1:3000',
        'x-forwarded-host': 'evil.example'
      }
    }, {}),
    false
  );
  // Reverse-proxied custom domain with browser-enforced Sec-Fetch-Site: same-origin is allowed
  assert.equal(
    isAllowedRequestOrigin({
      headers: {
        origin: 'https://spare-souq.ai.studio',
        host: 'ais-pre-internal.run.app',
        'sec-fetch-site': 'same-origin',
        referer: 'https://spare-souq.ai.studio/'
      }
    }, {}),
    true
  );
  // Cross-site or mismatched referer must still be rejected
  assert.equal(
    isAllowedRequestOrigin({
      headers: {
        origin: 'https://evil.example',
        host: 'ais-pre-internal.run.app',
        'sec-fetch-site': 'cross-site'
      }
    }, {}),
    false
  );
  assert.equal(
    isAllowedRequestOrigin({
      headers: {
        origin: 'https://spare-souq.ai.studio',
        host: 'ais-pre-internal.run.app',
        'sec-fetch-site': 'same-origin',
        referer: 'https://evil.example/'
      }
    }, {}),
    false
  );
  // Explicit ALLOWED_ORIGINS requires matching Origin
  assert.equal(
    isAllowedRequestOrigin({ headers: { origin: 'https://souqalasli.com', host: 'internal:3000' } }, { ALLOWED_ORIGINS: 'https://souqalasli.com' }),
    true
  );
  assert.equal(
    isAllowedRequestOrigin({ headers: { host: 'internal:3000' } }, { ALLOWED_ORIGINS: 'https://souqalasli.com' }),
    false
  );

  // Structured error handler includes timestamp, requestId, userId, and stack
  const errorLogs = [];
  const errHandler = createGlobalErrorHandler({ logger: { error: m => errorLogs.push(JSON.parse(m)), warn() {} } });
  let statusOut = 0;
  errHandler(
    new Error('Sensitive DB crash'),
    { method: 'POST', originalUrl: '/api/test', requestId: 'req-123', userId: 'user-456' },
    { headersSent: false, status(c) { statusOut = c; return this; }, json() { return this; } },
    () => {}
  );
  assert.equal(statusOut, 500);
  assert.equal(errorLogs.length, 1);
  assert.ok(errorLogs[0].timestamp);
  assert.equal(errorLogs[0].requestId, 'req-123');
  assert.equal(errorLogs[0].userId, 'user-456');
  assert.match(errorLogs[0].stack || '', /Sensitive DB crash/);

  // Integration test: presign DB buyer check + per-seller quota + /api/custom-requests rate limit
  const insertedRows = [];
  const warnLogs = [];
  const appInstance = createApp({
    logger: { error() {}, warn: m => warnLogs.push(JSON.parse(m)) },
    env: {
      SUPABASE_URL: 'https://example.supabase.co',
      S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
      S3_REGION: 'auto',
      S3_BUCKET: 'spare-parts',
      S3_ACCESS_KEY_ID: 'KEY_ID',
      S3_SECRET_ACCESS_KEY: 'SECRET_KEY',
      S3_PUBLIC_BASE_URL: 'https://cdn.example.com'
    },
    rateLimitOverrides: {
      sellerPresignMax: 2,
      customRequestMax: 2,
      clientErrorMax: 2
    },
    verifyIdToken: async (token) => {
      if (token === 'oauth-buyer') return { uid: 'buyer-oauth-1', email: 'buyer@gmail.com', isAnonymous: false };
      if (token === 'real-seller') return { uid: 'seller-real-1', email: 'seller@gmail.com', isAnonymous: false };
      const e = new Error('bad');
      e.status = 401;
      throw e;
    },
    checkBuyerProfile: async (uid) => uid === 'buyer-oauth-1',
    insertCustomRequest: async (row) => { insertedRows.push(row); }
  });

  const base = await startTestServer(t, appInstance);
  const validPresignBody = JSON.stringify({ contentType: 'image/jpeg', sizeBytes: 120000 });

  // OAuth buyer caught via DB buyer_profiles lookup even without buyer email domain
  const oauthBuyerRes = await fetch(`${base}/api/media/presign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer oauth-buyer' },
    body: validPresignBody
  });
  assert.equal(oauthBuyerRes.status, 403);
  assert.ok(oauthBuyerRes.headers.get('x-request-id'));
  assert.ok(warnLogs.some(l => l.event === 'media_presign_denied' && l.userId === 'buyer-oauth-1'));

  // Per-seller presign quota enforces 429 on 3rd request
  for (let i = 0; i < 2; i++) {
    const ok = await fetch(`${base}/api/media/presign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer real-seller' },
      body: validPresignBody
    });
    assert.equal(ok.status, 200);
  }
  const quotaRes = await fetch(`${base}/api/media/presign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer real-seller' },
    body: validPresignBody
  });
  assert.equal(quotaRes.status, 429);

  // /api/custom-requests validates input, inserts cleanly, and enforces rate limit
  const validReqPayload = JSON.stringify({
    carDetails: 'تويوتا كورولا 2018',
    partDescription: 'فانوس أمامي يمين أصلي',
    whatsappPhone: '01012345678'
  });
  const cr1 = await fetch(`${base}/api/custom-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: validReqPayload
  });
  assert.equal(cr1.status, 201);
  const cr1Body = await cr1.json();
  assert.ok(cr1Body.id);
  assert.equal(cr1Body.referenceCode.length, 8);
  assert.equal(insertedRows.length, 1);

  const cr2 = await fetch(`${base}/api/custom-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: validReqPayload
  });
  assert.equal(cr2.status, 201);

  const cr3 = await fetch(`${base}/api/custom-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: validReqPayload
  });
  assert.equal(cr3.status, 429);
});

