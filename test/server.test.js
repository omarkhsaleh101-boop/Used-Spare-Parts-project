import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { app, buildSecurityHeaders, resolveCacheControl, resolvePort } from '../server.js';

test('resolvePort avoids colliding with NGINX_PORT and defaults to 3000', () => {
  assert.equal(resolvePort({ PORT: '8080', NGINX_PORT: '8080', DEFAULT_APP_PORT: '3000' }), 3000);
  assert.equal(resolvePort({ PORT: '8080', NGINX_PORT: '8080' }), 3000);
  assert.equal(resolvePort({ PORT: '3000', NGINX_PORT: '8080' }), 3000);
  assert.equal(resolvePort({ PORT: '8080' }), 8080);
  assert.equal(resolvePort({ APP_PORT: '4100', PORT: '8080' }), 4100);
  assert.equal(resolvePort({}), 3000);
});

test('buildSecurityHeaders enforces strict framing by default and honors configured preview frame-ancestors', () => {
  const strict = buildSecurityHeaders({});
  assert.equal(strict['X-Frame-Options'], 'DENY');
  assert.equal(strict['X-Content-Type-Options'], 'nosniff');
  assert.equal(strict['Content-Security-Policy'], "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self';");

  const preview = buildSecurityHeaders({
    CSP_HEADER_VALUE: "frame-ancestors 'self' https://*.google.com;"
  });
  assert.equal(preview['X-Frame-Options'], undefined);
  assert.equal(preview['X-Content-Type-Options'], 'nosniff');
  assert.equal(
    preview['Content-Security-Policy'],
    "frame-ancestors 'self' https://*.google.com; object-src 'none'; base-uri 'self'; form-action 'self';"
  );
});

test('application routes serve the canonical pages and shared assets', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const expectedHeaders = buildSecurityHeaders(process.env);
  const routes = {
    '/': 'home_page/code.html',
    '/listing_page': 'listing_page/code.html',
    '/product_info_page': 'product_info_page/code.html',
    '/account_access': 'buyer_account/code.html',
    '/login': 'buyer_account/code.html',
    '/login?productId=123': 'buyer_account/code.html',
    '/login?intent=order_with_media': 'buyer_account/code.html',
    '/login?role=seller': 'login/code.html',
    '/login?mode=register': 'login/code.html',
    '/login?role=seller&mode=register': 'login/code.html',
    '/login?returnTo=%2Fseller_dashboard': 'login/code.html',
    '/account_access?role=seller': 'login/code.html',
    '/account_access/index.html': 'buyer_account/code.html',
    '/login/index.html?role=seller': 'login/code.html',
    '/buyer_account': 'buyer_account/code.html',
    '/seller_account': 'seller_account/code.html',
    '/seller_dashboard': 'seller_dashboard/code.html',
    '/seller_dashboard?view=products': 'seller_dashboard/code.html',
    '/seller_orders': 'seller_dashboard/code.html',
    '/seller_orders/': 'seller_dashboard/code.html',
    '/seller_products': 'seller_dashboard/code.html',
    '/seller_products/': 'seller_dashboard/code.html',
    '/seller_product_creation': 'seller_product_creation/code.html',
    '/seller_product_creation/index.html': 'seller_product_creation/code.html',
    '/seller_product_import': 'seller_product_import/code.html',
    '/seller_product_import/index.html': 'seller_product_import/code.html',
    '/src/shared/lib/client-cache.js': 'src/shared/lib/client-cache.js',
    '/src/shared/lib/limits-and-guards.js': 'src/shared/lib/limits-and-guards.js',
    '/src/shared/lib/network-guards.js': 'src/shared/lib/network-guards.js',
    '/src/shared/lib/media-storage.js': 'src/shared/lib/media-storage.js',
    '/src/shared/lib/error-reporting-client.js': 'src/shared/lib/error-reporting-client.js',
    '/src/shared/ui/skeleton-loaders.js': 'src/shared/ui/skeleton-loaders.js',
    '/src/features/orders/order-date.js': 'src/features/orders/order-date.js',
    '/src/features/orders/order-number.js': 'src/features/orders/order-number.js',
    '/src/features/orders/order-pagination.js': 'src/features/orders/order-pagination.js',
    '/src/features/listings/parts-search.js': 'src/features/listings/parts-search.js',
    '/src/features/listings/parts-search-ui.js': 'src/features/listings/parts-search-ui.js',
    '/product-categories.js': 'src/shared/lib/product-categories.js',
    '/src/shared/lib/product-categories.js': 'src/shared/lib/product-categories.js',
    '/api-client.js': 'src/shared/lib/api-client.js',
    '/src/shared/lib/api-client.js': 'src/shared/lib/api-client.js',
    '/src/features/seller/csv-import.js': 'src/features/seller/csv-import.js',
    '/html-utils.js': 'src/shared/lib/html-utils.js',
    '/src/shared/lib/html-utils.js': 'src/shared/lib/html-utils.js',
    '/supabase-client.js': 'supabase-client.js',
    '/src/lib/supabase.js': 'src/shared/lib/supabase.js',
    '/src/shared/lib/supabase.js': 'src/shared/lib/supabase.js',
    '/src/features/listings/vehicle-catalog.js': 'src/features/listings/vehicle-catalog.js',
    '/src/features/listings/vehicle-combobox.js': 'src/features/listings/vehicle-combobox.js',
    '/src/data/egypt-vehicles.json': 'src/data/egypt-vehicles.json',
    '/sw.js': 'sw.js'
  };
  for (const [route, file] of Object.entries(routes)) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('cache-control'), resolveCacheControl(route), route);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), expectedHeaders['X-Frame-Options'] ?? null);
    assert.equal(response.headers.get('content-security-policy'), expectedHeaders['Content-Security-Policy']);
    const body = await response.text();
    if (route === '/product_info_page' || route === '/listing_page') {
      // Server-side SEO injection rewrites the head meta (absolute canonical/
      // OG URLs) instead of serving the template byte-for-byte.
      assert.match(body, new RegExp(`rel="canonical" href="${base}${route}"`), route);
      assert.match(body, /property="og:url"/, route);
    } else {
      assert.equal(body, await readFile(new URL(`../${file}`, import.meta.url), 'utf8'), route);
    }
  }

  // Verify local Supabase UMD bundle and public config endpoint are served cleanly
  const vendorRes = await fetch(base + '/vendor/supabase.js');
  assert.equal(vendorRes.status, 200);
  const publicCfgRes = await fetch(base + '/api/config/public');
  assert.equal(publicCfgRes.status, 200);
  const publicCfg = await publicCfgRes.json();
  assert.ok(publicCfg.supabaseUrl.startsWith('https://'));
  assert.ok(publicCfg.supabasePublishableKey.startsWith('sb_publishable_'));

  for (const blockedRoute of ['/server.js', '/stateless-media.js', '/error-monitoring.js', '/src/lib/supabase-server.js', '/supabase/migrations/001_initial_schema.sql', '/package.json', '/test/server.test.js']) {
    const response = await fetch(base + blockedRoute);
    assert.equal(response.status, 404, `expected 404 for ${blockedRoute}`);
  }

  // Verify SEO crawlability endpoints: /robots.txt, /sitemap.xml, canonical Link headers, X-Robots-Tag, and real 404
  const robotsRes = await fetch(base + '/robots.txt');
  assert.equal(robotsRes.status, 200);
  assert.match(robotsRes.headers.get('content-type') || '', /text\/plain/i);
  const robotsBody = await robotsRes.text();
  assert.match(robotsBody, /User-agent:\s*\*/i);
  assert.match(robotsBody, /Disallow:\s*\/api\//i);
  assert.match(robotsBody, /Disallow:\s*\/seller_dashboard/i);
  assert.match(robotsBody, /Sitemap:\s*https?:\/\/.+\/sitemap\.xml/i);

  const sitemapRes = await fetch(base + '/sitemap.xml');
  assert.equal(sitemapRes.status, 200);
  assert.match(sitemapRes.headers.get('content-type') || '', /application\/xml/i);
  const sitemapBody = await sitemapRes.text();
  assert.match(sitemapBody, /<urlset\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(sitemapBody, /<loc>https?:\/\/.+\/<\/loc>/);
  assert.match(sitemapBody, /<loc>https?:\/\/.+\/listing_page<\/loc>/);
  assert.match(sitemapBody, /<loc>https?:\/\/.+\/product_info_page<\/loc>/);

  const aliasRes = await fetch(base + '/parts');
  assert.equal(aliasRes.status, 200);
  assert.match(aliasRes.headers.get('link') || '', /\/listing_page>;\s*rel="canonical"/i);

  for (const privateRoute of ['/login', '/account_access', '/buyer_account', '/seller_dashboard', '/seller_product_creation']) {
    const privRes = await fetch(base + privateRoute);
    assert.equal(privRes.status, 200, privateRoute);
    assert.equal(privRes.headers.get('x-robots-tag'), 'noindex, nofollow', privateRoute);
  }

  for (const callbackRoute of ['/auth/callback', '/auth/callback/']) {
    const cbRes = await fetch(base + callbackRoute);
    assert.equal(cbRes.status, 200, `${callbackRoute} must return 200 instead of 404`);
    assert.equal(cbRes.headers.get('cache-control'), 'no-store');
    assert.equal(cbRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    const cbBody = await cbRes.text();
    assert.match(cbBody, /SUPABASE_OAUTH_CALLBACK/);
    assert.match(cbBody, /window\.location\.origin/);
  }

  const missingRes = await fetch(base + '/this-route-does-not-exist-404');
  assert.equal(missingRes.status, 404, 'unknown GET route must return HTTP 404 instead of soft-404 200');
  assert.equal(missingRes.headers.get('x-robots-tag'), 'noindex, nofollow');
  const missingBody = await missingRes.text();
  assert.match(missingBody, /404/);
});

test('GET /architecture serves interactive architecture explorer with scoped CSP and onboarding docs contain no secrets', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  for (const route of ['/architecture', '/architecture/']) {
    const res = await fetch(base + route);
    assert.equal(res.status, 200, `${route} must return HTTP 200`);
    assert.match(res.headers.get('content-type') || '', /text\/html/i);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    const csp = res.headers.get('content-security-policy') || '';
    assert.match(csp, /https:\/\/cdn\.jsdelivr\.net/);
    assert.match(csp, /object-src 'none'/);
    const html = await res.text();
    assert.match(html, /https:\/\/cdn\.jsdelivr\.net\/npm\/mermaid@12\.3\.0\/dist\/mermaid\.min\.js/);
    assert.match(html, /System Architecture Map/);
    assert.match(html, /Database Schema/);
    assert.match(html, /Auth, Moderation/);
    assert.match(html, /File &amp; API Reference/);
    assert.match(html, /data-zoom="in"/);
    assert.match(html, /data-zoom="reset"/);
  }

  // Markdown docs must remain blocked over HTTP
  const mdRes = await fetch(base + '/docs/ARCHITECTURE_AND_ONBOARDING.md');
  assert.equal(mdRes.status, 404);

  // Verify onboarding files exist, contain Mermaid diagrams, and never leak real keys or project refs
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  const handoff = await readFile(new URL('../docs/ARCHITECTURE_AND_ONBOARDING.md', import.meta.url), 'utf8');
  const archHtml = await readFile(new URL('../docs/architecture.html', import.meta.url), 'utf8');

  assert.match(handoff, /```mermaid[\s\S]*flowchart TD/);
  assert.match(handoff, /```mermaid[\s\S]*erDiagram/);
  assert.match(handoff, /```mermaid[\s\S]*sequenceDiagram/);
  assert.match(handoff, /NOTIFY pgrst, 'reload schema'/);

  // Mermaid sequenceDiagram treats ';' as a statement separator; ensure none appear inside sequence diagrams
  const mdSequenceBlocks = [...handoff.matchAll(/```mermaid\s*\n(sequenceDiagram[\s\S]*?)```/g)].map(m => m[1]);
  assert.ok(mdSequenceBlocks.length >= 1);
  for (const block of mdSequenceBlocks) {
    assert.doesNotMatch(block, /;/, 'Markdown sequenceDiagram must not contain raw semicolons');
  }
  const htmlSequenceBlocks = [...archHtml.matchAll(/'sequenceDiagram'([\s\S]*?)\]\.join\('\\n'\)/g)].map(m => m[1]);
  assert.equal(htmlSequenceBlocks.length, 3, 'docs/architecture.html should define 3 sequence diagrams');
  for (const block of htmlSequenceBlocks) {
    assert.doesNotMatch(block, /;/, 'HTML sequenceDiagram must not contain raw semicolons');
  }

  for (const [label, content] of [
    ['README.md', readme],
    ['docs/ARCHITECTURE_AND_ONBOARDING.md', handoff],
    ['docs/architecture.html', archHtml]
  ]) {
    assert.doesNotMatch(content, /bnmkyitgqwlmndhjxncp/, `${label} must not embed live Supabase project ref`);
    assert.doesNotMatch(content, /sb_publishable_pwahq/i, `${label} must not embed live publishable key`);
    assert.doesNotMatch(content, /sb_secret_(?!your_)[A-Za-z0-9_-]{8,}/, `${label} must not embed a real secret key`);
  }
});

