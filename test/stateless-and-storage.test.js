import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  buildPublicMediaConfig,
  buildSafeObjectKey,
  createS3PresignedPutUrl,
  resolveMediaStorageConfig,
  verifySupabaseAccessToken
} from '../src/shared/server/stateless-media.js';
import {
  clearCachedMediaConfig,
  getPublicMediaConfig,
  uploadCompressedPhoto
} from '../src/shared/lib/media-storage.js';
import { createApp, createRateLimiters } from '../server.js';

async function startTestServer(t, appInstance) {
  const server = appInstance.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('resolveMediaStorageConfig auto-detects S3/R2 -> Cloudinary -> Supabase Storage and never leaks secrets', () => {
  const defaultCfg = resolveMediaStorageConfig({});
  assert.equal(defaultCfg.provider, 'supabase-storage');
  assert.equal(defaultCfg.s3, null);
  assert.equal(defaultCfg.cloudinary, null);

  const cloudCfg = resolveMediaStorageConfig({
    CLOUDINARY_CLOUD_NAME: 'souq-cloud',
    CLOUDINARY_UPLOAD_PRESET: 'parts_unsigned'
  });
  assert.equal(cloudCfg.provider, 'cloudinary');
  const cloudPublic = buildPublicMediaConfig({
    CLOUDINARY_CLOUD_NAME: 'souq-cloud',
    CLOUDINARY_UPLOAD_PRESET: 'parts_unsigned'
  });
  assert.equal(cloudPublic.provider, 'cloudinary');
  assert.equal(cloudPublic.cloudinary.cloudName, 'souq-cloud');
  assert.equal(cloudPublic.cloudinary.uploadPreset, 'parts_unsigned');

  const s3Env = {
    S3_ENDPOINT: 'https://account123.r2.cloudflarestorage.com',
    S3_REGION: 'auto',
    S3_BUCKET: 'spare-parts-media',
    S3_ACCESS_KEY_ID: 'R2_ACCESS_KEY_TEST',
    S3_SECRET_ACCESS_KEY: 'R2_SUPER_SECRET_VALUE',
    S3_PUBLIC_BASE_URL: 'https://cdn.souqalasli.eg'
  };
  const s3Cfg = resolveMediaStorageConfig(s3Env);
  assert.equal(s3Cfg.provider, 's3');
  assert.equal(s3Cfg.s3.publicBaseUrl, 'https://cdn.souqalasli.eg');

  const s3Public = buildPublicMediaConfig(s3Env);
  assert.equal(s3Public.provider, 's3');
  assert.equal(s3Public.presignEndpoint, '/api/media/presign');
  const serializedPublic = JSON.stringify(s3Public);
  assert.ok(!serializedPublic.includes('R2_ACCESS_KEY_TEST'), 'access key must not appear in public config');
  assert.ok(!serializedPublic.includes('R2_SUPER_SECRET_VALUE'), 'secret key must not appear in public config');
});

test('buildSafeObjectKey strips path traversal characters and enforces allowlisted image MIME types', () => {
  const key = buildSafeObjectKey({
    uid: '../../etc/passwd?seller_42',
    contentType: 'image/webp',
    now: new Date('2026-11-23T10:00:00.000Z'),
    uuid: 'abc-123-def'
  });
  assert.equal(key, 'listings/etcpasswdseller_42/2026/11/abc-123-def.webp');
  assert.ok(!key.includes('..'));

  assert.throws(
    () => buildSafeObjectKey({ uid: 'seller1', contentType: 'application/javascript' }),
    /صيغة الصورة غير مدعومة/
  );
});

test('createS3PresignedPutUrl generates a valid AWS SigV4 presigned PUT URL for Cloudflare R2 / S3', () => {
  const signed = createS3PresignedPutUrl({
    endpoint: 'https://acct.r2.cloudflarestorage.com',
    region: 'auto',
    bucket: 'parts-bucket',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    objectKey: 'listings/seller1/2026/11/photo-1.jpg',
    contentType: 'image/jpeg',
    expiresSeconds: 300,
    publicBaseUrl: 'https://media.souqalasli.eg',
    now: new Date('2026-11-23T12:00:00.000Z')
  });

  assert.equal(signed.method, 'PUT');
  assert.equal(signed.headers['Content-Type'], 'image/jpeg');
  assert.equal(signed.expiresInSeconds, 300);
  assert.equal(signed.publicUrl, 'https://media.souqalasli.eg/listings/seller1/2026/11/photo-1.jpg');

  const url = new URL(signed.uploadUrl);
  assert.equal(url.origin, 'https://acct.r2.cloudflarestorage.com');
  assert.equal(url.pathname, '/parts-bucket/listings/seller1/2026/11/photo-1.jpg');
  assert.equal(url.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.equal(url.searchParams.get('X-Amz-Credential'), 'AKIAIOSFODNN7EXAMPLE/20261123/auto/s3/aws4_request');
  assert.equal(url.searchParams.get('X-Amz-Date'), '20261123T120000Z');
  assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
  assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'content-type;host');
  assert.match(url.searchParams.get('X-Amz-Signature') || '', /^[a-f0-9]{64}$/);
});

test('verifySupabaseAccessToken validates JWT format and verifies user claims via /auth/v1/user', async () => {
  const sampleJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzZWxsZXItdWlkLTEifQ.sig123';
  const env = {
    SUPABASE_URL: 'https://bnmkyitgqwlmndhjxncp.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_key'
  };

  const verified = await verifySupabaseAccessToken(sampleJwt, {
    env,
    fetchImpl: async (url, opts) => {
      assert.equal(url, 'https://bnmkyitgqwlmndhjxncp.supabase.co/auth/v1/user');
      assert.equal(opts.headers.apikey, 'sb_publishable_test_key');
      assert.equal(opts.headers.Authorization, `Bearer ${sampleJwt}`);
      return new Response(JSON.stringify({
        id: '11111111-1111-4111-8111-111111111111',
        email: '01012345678@phone-login.souqalasli.com',
        is_anonymous: false,
        app_metadata: { provider: 'email', account_type: 'seller' },
        user_metadata: { account_type: 'buyer' }
      }), { status: 200 });
    }
  });
  assert.equal(verified.uid, '11111111-1111-4111-8111-111111111111');
  assert.equal(verified.provider, 'email');
  assert.equal(verified.accountType, 'seller');

  // Malformed token rejected before any network call
  await assert.rejects(
    verifySupabaseAccessToken('not-a-jwt', {
      env,
      fetchImpl: async () => { throw new Error('Should not call fetch'); }
    }),
    err => err.status === 401
  );

  // Expired/revoked token (HTTP 401 from Supabase Auth) rejected
  await assert.rejects(
    verifySupabaseAccessToken(sampleJwt, {
      env,
      fetchImpl: async () => new Response(JSON.stringify({ error: 'invalid_jwt' }), { status: 401 })
    }),
    err => err.status === 401
  );
});

test('stateless API routes (/healthz, /api/media/config, /api/media/presign) enforce auth, validation, and zero local disk writes', async t => {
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
      if (token === 'valid-supabase-jwt') {
        return { uid: 'seller_abc_123', email: 'seller@example.com' };
      }
      const err = new Error('رمز المصادقة غير صالح.');
      err.status = 401;
      throw err;
    }
  });

  const base = await startTestServer(t, appInstance);

  // 1. /healthz reports stateless readiness
  const healthRes = await fetch(`${base}/healthz`);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('cache-control'), 'no-store');
  const healthBody = await healthRes.json();
  assert.equal(healthBody.status, 'ok');
  assert.equal(healthBody.stateless, true);
  assert.equal(healthBody.mediaProvider, 's3');
  assert.equal(typeof healthBody.uptimeSeconds, 'number');

  // 2. /api/media/config exposes safe public metadata without credentials
  const cfgRes = await fetch(`${base}/api/media/config`);
  assert.equal(cfgRes.status, 200);
  const cfgText = await cfgRes.text();
  assert.ok(!cfgText.includes('TEST_SECRET_KEY'));
  assert.ok(!cfgText.includes('TEST_KEY_ID'));
  const cfgBody = JSON.parse(cfgText);
  assert.equal(cfgBody.provider, 's3');
  assert.equal(cfgBody.presignEndpoint, '/api/media/presign');

  // 3. /api/media/presign rejects unauthenticated requests
  const noAuthRes = await fetch(`${base}/api/media/presign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contentType: 'image/jpeg', sizeBytes: 120_000 })
  });
  assert.equal(noAuthRes.status, 401);

  // 4. Rejects unsupported MIME type
  const badMimeRes = await fetch(`${base}/api/media/presign`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer valid-supabase-jwt'
    },
    body: JSON.stringify({ contentType: 'text/html', sizeBytes: 1000 })
  });
  assert.equal(badMimeRes.status, 400);

  // 5. Rejects oversized photo (> 5 MB)
  const hugeRes = await fetch(`${base}/api/media/presign`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer valid-supabase-jwt'
    },
    body: JSON.stringify({ contentType: 'image/jpeg', sizeBytes: 6 * 1024 * 1024 })
  });
  assert.equal(hugeRes.status, 413);

  // 6. Returns signed PUT URL for valid authenticated request
  const okRes = await fetch(`${base}/api/media/presign`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer valid-supabase-jwt'
    },
    body: JSON.stringify({ contentType: 'image/jpeg', sizeBytes: 245_000 })
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('cache-control'), 'no-store');
  const signed = await okRes.json();
  assert.equal(signed.method, 'PUT');
  assert.match(signed.objectKey, /^listings\/seller_abc_123\/\d{4}\/\d{2}\/[a-f0-9-]+\.jpg$/);
  assert.ok(signed.publicUrl.startsWith('https://cdn.souqalasli.eg/listings/seller_abc_123/'));
  assert.ok(signed.uploadUrl.includes('X-Amz-Signature='));
});

test('uploadCompressedPhoto supports S3/R2 presigned PUT, Cloudinary direct, Supabase Storage, and graceful inline fallback', async () => {
  const sampleBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' });
  const sampleDataUrl = 'data:image/jpeg;base64,AQIDBA==';

  // Tier 1: S3/R2 direct presigned PUT
  clearCachedMediaConfig();
  const s3Calls = [];
  const s3Result = await uploadCompressedPhoto({
    blob: sampleBlob,
    dataUrl: sampleDataUrl,
    contentType: 'image/jpeg',
    sizeBytes: sampleBlob.size,
    getAccessToken: async () => 'jwt-token-1',
    fetchImpl: async (url, opts) => {
      s3Calls.push({ url, method: opts?.method || 'GET' });
      if (url === '/api/media/config') {
        return new Response(JSON.stringify({ provider: 's3', presignEndpoint: '/api/media/presign' }), { status: 200 });
      }
      if (url === '/api/media/presign') {
        return new Response(JSON.stringify({
          uploadUrl: 'https://r2.example.com/bucket/key.jpg?X-Amz-Signature=abc',
          publicUrl: 'https://cdn.souqalasli.eg/key.jpg',
          headers: { 'Content-Type': 'image/jpeg' }
        }), { status: 200 });
      }
      return new Response('', { status: 200 });
    }
  });
  assert.deepEqual(s3Result, { url: 'https://cdn.souqalasli.eg/key.jpg', storage: 's3' });
  assert.deepEqual(s3Calls.map(c => c.method), ['GET', 'POST', 'PUT']);

  // Tier 2: Cloudinary direct upload
  clearCachedMediaConfig();
  const cloudResult = await uploadCompressedPhoto({
    blob: sampleBlob,
    dataUrl: sampleDataUrl,
    contentType: 'image/jpeg',
    sizeBytes: sampleBlob.size,
    fetchImpl: async (url) => {
      if (url === '/api/media/config') {
        return new Response(JSON.stringify({
          provider: 'cloudinary',
          cloudinary: { cloudName: 'souq-cloud', uploadPreset: 'unsigned_parts', folder: 'listings' }
        }), { status: 200 });
      }
      assert.equal(url, 'https://api.cloudinary.com/v1_1/souq-cloud/image/upload');
      return new Response(JSON.stringify({ secure_url: 'https://res.cloudinary.com/souq-cloud/image/upload/v1/part.jpg' }), { status: 200 });
    }
  });
  assert.deepEqual(cloudResult, {
    url: 'https://res.cloudinary.com/souq-cloud/image/upload/v1/part.jpg',
    storage: 'cloudinary'
  });

  // Tier 3: Supabase Storage
  clearCachedMediaConfig();
  const sbResult = await uploadCompressedPhoto({
    blob: sampleBlob,
    dataUrl: sampleDataUrl,
    contentType: 'image/jpeg',
    sizeBytes: sampleBlob.size,
    fetchImpl: async () => new Response(JSON.stringify({ provider: 'supabase-storage' }), { status: 200 }),
    uploadToSupabaseStorage: async () => 'https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/listing-photos/listings/seller/part.jpg'
  });
  assert.deepEqual(sbResult, {
    url: 'https://bnmkyitgqwlmndhjxncp.supabase.co/storage/v1/object/public/listing-photos/listings/seller/part.jpg',
    storage: 'supabase-storage'
  });

  // Tier 4: Graceful inline fallback if object storage is not provisioned yet
  clearCachedMediaConfig();
  const fallbackResult = await uploadCompressedPhoto({
    blob: sampleBlob,
    dataUrl: sampleDataUrl,
    contentType: 'image/jpeg',
    sizeBytes: sampleBlob.size,
    fetchImpl: async () => new Response(JSON.stringify({ provider: 'supabase-storage' }), { status: 200 }),
    uploadToSupabaseStorage: async () => { throw new Error('Bucket not found'); }
  });
  assert.deepEqual(fallbackResult, { url: sampleDataUrl, storage: 'inline-fallback' });

  // Verify getPublicMediaConfig caches responses for TTL
  let configFetches = 0;
  clearCachedMediaConfig();
  await getPublicMediaConfig({
    fetchImpl: async () => {
      configFetches += 1;
      return new Response(JSON.stringify({ provider: 'supabase-storage' }), { status: 200 });
    }
  });
  await getPublicMediaConfig({
    fetchImpl: async () => {
      configFetches += 1;
      return new Response(JSON.stringify({ provider: 'supabase-storage' }), { status: 200 });
    }
  });
  assert.equal(configFetches, 1);
});

test('server.js remains stateless with zero local disk writes, zero server sessions, and pluggable rate-limit store support', async () => {
  const serverSource = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.doesNotMatch(serverSource, /\b(writeFile|writeFileSync|createWriteStream|multer|express-session)\b/);
  assert.match(serverSource, /reqPath === '\/stateless-media\.js'/);

  // Verify createRateLimiters supports custom shared store factories for multi-instance deployments
  const requestedLimiterNames = [];
  const limiters = createRateLimiters({
    createStore(name) {
      requestedLimiterNames.push(name);
      return {
        increment: async () => ({ totalHits: 1, resetTime: new Date(Date.now() + 60_000) }),
        decrement: async () => {},
        resetKey: async () => {}
      };
    }
  });
  assert.deepEqual(requestedLimiterNames.sort(), ['admin', 'auth', 'clientError', 'customRequest', 'general', 'listingWrite', 'search']);
  assert.equal(typeof limiters.adminLimiter, 'function');
  assert.equal(typeof limiters.authLimiter, 'function');
  assert.equal(typeof limiters.listingWriteLimiter, 'function');
  assert.equal(typeof limiters.clientErrorLimiter, 'function');
  assert.equal(typeof limiters.customRequestLimiter, 'function');
});
