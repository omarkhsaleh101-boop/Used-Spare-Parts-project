// Builds the clean static web bundle for Capacitor (`npm run build:mobile`).
//
// Copies ONLY client assets (HTML pages, browser JS/CSS, locales, diagrams,
// downloads and the Supabase UMD vendor bundle) into the Capacitor `webDir`
// from capacitor.config.json. Server-only files (`server.js`,
// any `**/server/**` directory, `*-server.js` helpers, `test/`,
// `supabase/migrations/`, `scripts/`, ...) are never copied, and the build
// fails if a denied file would be included.
//
// The deployed backend base URL baked into the mobile bundle comes from
// MOBILE_API_BASE_URL, falling back to API_BASE_URL, then APP_URL, then the
// DEFAULT_MOBILE_API_BASE_URL constant in api-client.js. It is a public
// origin (no secrets), e.g. https://souqalasli.com.

import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PAGE_DIRS = Object.freeze([
  'admin',
  'home_page',
  'listing_page',
  'product_info_page',
  'sellers_page',
  'seller_profile',
  'visual_finder',
  'login',
  'account_access',
  'buyer_account',
  'seller_account',
  'seller_dashboard',
  'seller_product_creation',
  'seller_product_import',
  'seller_bulk_photo',
  'order_capture',
  'order_proof'
]);

const ROUTE_ALIASES = Object.freeze({
  sellers_page: 'sellers',
  visual_finder: 'explorer'
});

const ROOT_JS_DENYLIST = new Set([
  'server.js'
]);

const SRC_LIB_DENYLIST = new Set([]);

const DENIED_DIR_NAMES = new Set(['server', 'test', 'tests', 'migrations', 'scripts', 'node_modules', 'android', 'ios', 'www', '.git']);

function isServerOnlySegment(segments) {
  return segments.some((segment) => segment === 'server');
}

export function normalizeMobileApiBaseUrl(value) {
  const raw = String(value ?? '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
  if (parsed.protocol === 'http:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
    console.warn(`[build:mobile] Ignoring non-HTTPS API base URL "${raw}" (http is only allowed for localhost development).`);
    return '';
  }
  return raw;
}

export function resolveMobileApiBaseUrl(env = process.env) {
  const configured = normalizeMobileApiBaseUrl(
    env.MOBILE_API_BASE_URL || env.API_BASE_URL || env.APP_URL || ''
  );
  return configured || 'https://souqalasli.com';
}

async function pathExists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function copyRequired(sourceRelative, destAbsolute) {
  const source = path.join(rootDir, sourceRelative);
  if (!(await pathExists(source))) {
    throw new Error(`[build:mobile] Required client asset is missing: ${sourceRelative}`);
  }
  await cp(source, destAbsolute, { recursive: true, force: true });
}

async function assertWebDirClean(webDir) {
  const stack = [webDir];
  while (stack.length) {
    const current = stack.pop();
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const relative = path.relative(webDir, path.join(current, entry.name));
      const segments = relative.split(path.sep);
      if (segments.some(segment => DENIED_DIR_NAMES.has(segment)) || isServerOnlySegment(segments)) {
        throw new Error(`[build:mobile] Server-only directory leaked into webDir: ${relative}`);
      }
      if (entry.isDirectory()) {
        stack.push(path.join(current, entry.name));
      } else if (
        entry.name === 'server.js' ||
        entry.name === 'supabase-server.js' ||
        entry.name.endsWith('-server.js') ||
        entry.name.endsWith('.routes.js') ||
        ROOT_JS_DENYLIST.has(entry.name) ||
        SRC_LIB_DENYLIST.has(entry.name)
      ) {
        throw new Error(`[build:mobile] Server-only file leaked into webDir: ${relative}`);
      }
    }
  }
}

async function countFiles(dir) {
  let count = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) count += await countFiles(path.join(dir, entry.name));
    else count += 1;
  }
  return count;
}

export async function buildMobile({ env = process.env, root = rootDir } = {}) {
  const config = JSON.parse(await readFile(path.join(root, 'capacitor.config.json'), 'utf8'));
  const webDirName = String(config.webDir || 'www').trim().replace(/^\/+|\/+$/g, '') || 'www';
  const webDir = path.resolve(root, webDirName);
  if (!webDir.startsWith(`${root}${path.sep}`) || webDir === root) {
    throw new Error(`[build:mobile] Refusing unsafe webDir: ${config.webDir}`);
  }

  const apiBaseUrl = resolveMobileApiBaseUrl(env);

  await rm(webDir, { recursive: true, force: true });
  await mkdir(webDir, { recursive: true });

  const rootEntries = await readdir(root, { withFileTypes: true });
  for (const entry of rootEntries) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    const isClientJs = name.endsWith('.js') && !ROOT_JS_DENYLIST.has(name);
    const isClientAsset =
      name.endsWith('.html') ||
      name.endsWith('.css') ||
      name.endsWith('.svg') ||
      name.endsWith('.png') ||
      name.endsWith('.csv') ||
      name === 'seller-app.webmanifest' ||
      name === 'metadata.json';
    if (isClientJs || isClientAsset) {
      await cp(path.join(root, name), path.join(webDir, name), { force: true });
    }
  }

  for (const dirName of ['locales', 'src/data']) {
    if (await pathExists(path.join(root, dirName))) {
      await cp(path.join(root, dirName), path.join(webDir, dirName), { recursive: true, force: true });
    }
  }

  const srcLibSource = path.join(root, 'src', 'lib');
  const srcLibDest = path.join(webDir, 'src', 'lib');
  await mkdir(srcLibDest, { recursive: true });
  for (const entry of await readdir(srcLibSource, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (SRC_LIB_DENYLIST.has(entry.name) || entry.name.endsWith('-server.js') || entry.name.endsWith('.routes.js')) continue;
    await cp(path.join(srcLibSource, entry.name), path.join(srcLibDest, entry.name), { force: true });
  }

  async function copyClientFeatureDir(sourceDir, destDir) {
    for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
      const nextSource = path.join(sourceDir, entry.name);
      const nextDest = path.join(destDir, entry.name);
      if (entry.isDirectory()) {
        if (DENIED_DIR_NAMES.has(entry.name)) continue;
        await copyClientFeatureDir(nextSource, nextDest);
      } else if (entry.isFile()) {
        if (
          entry.name === 'server.js' ||
          entry.name === 'supabase-server.js' ||
          entry.name.endsWith('-server.js') ||
          entry.name.endsWith('.routes.js')
        ) {
          continue;
        }
        await mkdir(destDir, { recursive: true });
        await cp(nextSource, nextDest, { force: true });
      }
    }
  }

  const srcFeaturesSource = path.join(root, 'src', 'features');
  if (await pathExists(srcFeaturesSource)) {
    await copyClientFeatureDir(srcFeaturesSource, path.join(webDir, 'src', 'features'));
  }

  // Phase 6A shared foundation modules. Copy ui/ and lib/ only — never
  // src/shared/server/ (server-only helpers live there).
  for (const sharedDir of ['ui', 'lib']) {
    const sharedSource = path.join(root, 'src', 'shared', sharedDir);
    if (await pathExists(sharedSource)) {
      await copyClientFeatureDir(sharedSource, path.join(webDir, 'src', 'shared', sharedDir));
    }
  }

  if (await pathExists(path.join(root, 'public'))) {
    for (const entry of await readdir(path.join(root, 'public'), { withFileTypes: true })) {
      if (entry.isDirectory() && !DENIED_DIR_NAMES.has(entry.name)) {
        await cp(path.join(root, 'public', entry.name), path.join(webDir, entry.name), { recursive: true, force: true });
      }
    }
  }

  const supabaseVendorSource = path.join(root, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js');
  if (await pathExists(supabaseVendorSource)) {
    await mkdir(path.join(webDir, 'vendor'), { recursive: true });
    await cp(supabaseVendorSource, path.join(webDir, 'vendor', 'supabase.js'), { force: true });
  } else {
    console.warn('[build:mobile] Supabase UMD vendor bundle not found under node_modules; native pages will use the CDN fallback.');
  }

  for (const dirName of PAGE_DIRS) {
    const pageSource = path.join(root, dirName, 'code.html');
    if (!(await pathExists(pageSource))) continue;
    const pageHtml = await readFile(pageSource, 'utf8');
    await mkdir(path.join(webDir, dirName), { recursive: true });
    await writeFile(path.join(webDir, dirName, 'code.html'), pageHtml);
    await writeFile(path.join(webDir, dirName, 'index.html'), pageHtml);
    const alias = ROUTE_ALIASES[dirName];
    if (alias) {
      await mkdir(path.join(webDir, alias), { recursive: true });
      await writeFile(path.join(webDir, alias, 'index.html'), pageHtml);
    }
  }

  const homePage = await readFile(path.join(root, 'home_page', 'code.html'), 'utf8').catch(() => null);
  if (homePage) {
    await writeFile(path.join(webDir, 'index.html'), homePage);
  }

  const apiClientDest = path.join(webDir, 'src', 'shared', 'lib', 'api-client.js');
  const apiClientSource = await readFile(apiClientDest, 'utf8');
  const rewritten = apiClientSource.replace(
    /(export\s+const\s+DEFAULT_MOBILE_API_BASE_URL\s*=\s*)['"][^'"]*['"]/,
    `$1${JSON.stringify(apiBaseUrl)}`
  );
  if (rewritten === apiClientSource && !apiClientSource.includes(apiBaseUrl)) {
    throw new Error('[build:mobile] Could not bake the API base URL into api-client.js');
  }
  await writeFile(apiClientDest, rewritten);

  await assertWebDirClean(webDir);
  const fileCount = await countFiles(webDir);
  console.log(`[build:mobile] Wrote ${fileCount} files to ${path.relative(root, webDir)}/ (API base: ${apiBaseUrl})`);
  return { webDir, apiBaseUrl, fileCount };
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  buildMobile().catch((error) => {
    console.error(error?.message || error);
    process.exitCode = 1;
  });
}
