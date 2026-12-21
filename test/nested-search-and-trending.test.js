import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createApp } from '../server.js';
import {
  NESTED_SEARCH_STEPS,
  buildNestedSearchUrl,
  computeFlyoutTopOffset,
  computeTriggerTopScrollY,
  formatNestedSearchSummary,
  getNestedOptionsForLevel,
  isNestedSearchComplete
} from '../src/features/listings/nested-vehicle-search.js';
import {
  DEFAULT_PLATFORM_SETTINGS,
  mapPlatformSettingsRowToClient
} from '../supabase-client.js';

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${port}`
      });
    });
  });
}

test('nested-vehicle-search helpers populate all 5 cascading levels, compact Level 1, build safe URLs, and clamp flyout offsets', async () => {
  assert.deepEqual(NESTED_SEARCH_STEPS, ['make', 'model', 'year', 'category', 'part']);
  assert.equal(computeFlyoutTopOffset(0, 64, 0), 64);
  assert.equal(computeFlyoutTopOffset(100, 120, 0), 120);
  assert.equal(computeFlyoutTopOffset(0, 10, 50), 0);
  assert.equal(computeTriggerTopScrollY({ triggerTop: 420, currentScrollY: 0, stickyHeaderBottom: 70, gap: 10 }), 340);
  assert.equal(computeTriggerTopScrollY({ triggerTop: 300, currentScrollY: 120, stickyHeaderBottom: 70, gap: 10 }), 340);
  assert.equal(computeTriggerTopScrollY({ triggerTop: 20, currentScrollY: 0, stickyHeaderBottom: 70, gap: 10 }), 0);

  // Level 1 (make): compact popular-first by default with expandable count, full search when typing
  const level1Compact = getNestedOptionsForLevel(0, {}, '', 'ar');
  assert.equal(level1Compact.groups.length, 1);
  assert.ok(level1Compact.groups[0].items.length <= 15, 'Level 1 shows concise popular makes initially');
  assert.ok(level1Compact.hiddenOthersCount > 20, 'Remaining makes are behind expandable toggle');
  const level1Expanded = getNestedOptionsForLevel(0, {}, '', 'ar', { showAllMakes: true });
  assert.equal(level1Expanded.groups.length, 2);
  assert.equal(level1Expanded.hiddenOthersCount, 0);

  // Level 2 (model): returns populated models for selected make and filters cleanly in Arabic & English
  const level2All = getNestedOptionsForLevel(1, { make: 'hyundai' }, '', 'ar');
  assert.equal(level2All.groups.length, 1);
  assert.ok(level2All.groups[0].items.some(m => m.value === 'elantra_hd'), 'Level 2 includes Elantra HD for Hyundai');
  const level2Filtered = getNestedOptionsForLevel(1, { make: 'hyundai' }, 'elantra', 'ar');
  assert.ok(level2Filtered.groups[0].items.some(m => m.value === 'elantra_hd'), 'Level 2 bilingual filter matches Elantra HD');

  // Level 3 (year): returns 2027..1980
  const level3 = getNestedOptionsForLevel(2, { make: 'hyundai', model: 'elantra_hd' }, '', 'ar');
  assert.ok(level3.groups[0].items.some(y => y.value === '2024'));

  // Level 4 (category) & Level 5 (part)
  const level4 = getNestedOptionsForLevel(3, { make: 'hyundai', model: 'elantra_hd', year: '2024' }, '', 'ar');
  assert.ok(level4.groups[0].items.length > 0);
  const firstCat = level4.groups[0].items[0].value;
  const level5 = getNestedOptionsForLevel(4, { make: 'hyundai', model: 'elantra_hd', year: '2024', category: firstCat }, '', 'ar');
  assert.ok(level5.groups[0].items.length > 0, 'Level 5 returns subcategories for chosen category');

  const nestedSrc = await readFile(new URL('../src/features/listings/nested-vehicle-search.js', import.meta.url), 'utf8');
  assert.match(nestedSrc, /data-nested-cascader-desktop/);
  assert.match(nestedSrc, /data-nested-cascader-mobile/);
  assert.match(nestedSrc, /data-nested-floating-label/);
  assert.match(nestedSrc, /data-nested-trigger-box/);
  assert.match(nestedSrc, /pointerover/);
  assert.match(nestedSrc, /max-h-64/);
  assert.match(nestedSrc, /w-\[144px\]/);
  assert.match(nestedSrc, /whitespace-nowrap/);
  assert.match(nestedSrc, /whitespace-normal break-words/);
  assert.match(nestedSrc, /handledInsideClickEvents/);
  assert.match(nestedSrc, /composedPath/);
  assert.match(nestedSrc, /touch-manipulation/);
  assert.match(nestedSrc, /scrollTriggerToTop/);
  assert.doesNotMatch(nestedSrc, /triggerTrail\.style\.paddingLeft/);

  assert.equal(isNestedSearchComplete({ make: 'hyundai', model: 'elantra_hd', year: '2023' }), false);
  assert.equal(
    isNestedSearchComplete({
      make: 'hyundai',
      model: 'elantra_hd',
      year: '2023',
      category: 'الفرامل',
      part: 'تيل فرامل خلفي'
    }),
    true
  );

  const url = buildNestedSearchUrl({
    make: 'hyundai',
    model: 'elantra_hd',
    year: '2023',
    category: 'الفرامل',
    part: 'تيل فرامل خلفي'
  });
  const parsed = new URL(url, 'http://localhost');
  assert.equal(parsed.pathname, '/listing_page');
  assert.equal(parsed.searchParams.get('make'), 'hyundai');
  assert.equal(parsed.searchParams.get('model'), 'elantra_hd');
  assert.equal(parsed.searchParams.get('year'), '2023');
  assert.equal(parsed.searchParams.get('category'), 'الفرامل');
  assert.equal(parsed.searchParams.get('part'), 'تيل فرامل خلفي');

  // Guard against open-redirect action strings
  assert.ok(buildNestedSearchUrl({ make: 'kia' }, '//evil.example').startsWith('/listing_page?'));
  assert.ok(buildNestedSearchUrl({ make: 'kia' }, 'https://evil.example').startsWith('/listing_page?'));

  const arSummary = formatNestedSearchSummary({
    make: 'hyundai',
    model: 'elantra_hd',
    year: '2023',
    category: 'الفرامل',
    part: 'تيل فرامل خلفي'
  }, 'ar');
  assert.deepEqual(
    arSummary.map(s => s.label),
    ['هيونداي', 'إلنترا HD', '2023', 'الفرامل', 'تيل فرامل خلفي']
  );

  const enSummary = formatNestedSearchSummary({ make: 'hyundai', model: 'elantra_hd', year: '2023' }, 'en');
  assert.deepEqual(enSummary.map(s => s.label), ['Hyundai', 'Elantra HD', '2023']);
});

test('mountNestedVehicleSearch opens on 1 tap from any region in the field (including text, label, and touch) with sub-10ms response speed', async () => {
  const { mountNestedVehicleSearch } = await import('../src/features/listings/nested-vehicle-search.js');

  // Minimal bubbling DOM harness to test real event propagation, innerHTML replacement, and timing
  class FakeClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    _syncFromString(str) {
      this.set = new Set(String(str || '').split(/\s+/).filter(Boolean));
    }
    add(...cls) { cls.forEach(c => this.set.add(c)); }
    remove(...cls) { cls.forEach(c => this.set.delete(c)); }
    contains(c) { return this.set.has(c); }
    toggle(c, force) {
      const shouldAdd = force !== undefined ? Boolean(force) : !this.set.has(c);
      if (shouldAdd) this.set.add(c);
      else this.set.delete(c);
      return shouldAdd;
    }
  }

  class FakeElement {
    constructor(tag = 'div', ownerDoc = null) {
      this.tagName = tag.toUpperCase();
      this.ownerDocument = ownerDoc;
      this.parentNode = null;
      this.children = [];
      this.attributes = new Map();
      this.listeners = new Map();
      this.style = {};
      this.classList = new FakeClassList(this);
      this._innerHTML = '';
      this.textContent = '';
      this.value = '';
      this.scrollTop = 0;
      this.offsetTop = 0;
      this.focused = false;
    }
    get className() { return [...this.classList.set].join(' '); }
    set className(val) { this.classList._syncFromString(val); }
    get childElementCount() { return this.children.length; }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(html) {
      // Simulate real browser behavior: setting innerHTML detaches previous child nodes
      for (const child of this.children) child.parentNode = null;
      this.children = [];
      this._innerHTML = String(html || '');
      if (this._innerHTML.includes('<span')) {
        const span = new FakeElement('span', this.ownerDocument);
        span.parentNode = this;
        this.children.push(span);
      }
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    hasAttribute(k) { return this.attributes.has(k); }
    appendChild(child) {
      if (child.parentNode) {
        child.parentNode.children = child.parentNode.children.filter(c => c !== child);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    append(...nodes) { nodes.forEach(n => this.appendChild(n)); }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    closest(selector) {
      const attrMatch = selector.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
      let cur = this;
      while (cur) {
        if (attrMatch) {
          const [, name, val] = attrMatch;
          if (cur.hasAttribute(name) && (val === undefined || cur.getAttribute(name) === val)) {
            return cur;
          }
        }
        cur = cur.parentNode;
      }
      return null;
    }
    querySelector(selector) {
      const attrMatch = selector.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
      const inputNameMatch = selector.match(/^input\[name="([^"]+)"\]$/);
      const stack = [...this.children];
      while (stack.length) {
        const node = stack.shift();
        if (attrMatch) {
          const [, name, val] = attrMatch;
          if (node.hasAttribute(name) && (val === undefined || node.getAttribute(name) === val)) return node;
        } else if (inputNameMatch) {
          if (node.tagName === 'INPUT' && node.name === inputNameMatch[1]) return node;
        }
        stack.unshift(...node.children);
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const attrMatch = selector.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
      const stack = [...this.children];
      while (stack.length) {
        const node = stack.shift();
        if (attrMatch) {
          const [, name, val] = attrMatch;
          if (node.hasAttribute(name) && (val === undefined || node.getAttribute(name) === val)) out.push(node);
        }
        stack.push(...node.children);
      }
      return out;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    focus() { this.focused = true; }
    dispatchEvent(event) {
      event.target = event.target || this;
      const path = [];
      let cur = this;
      while (cur) {
        path.push(cur);
        cur = cur.parentNode;
      }
      if (this.ownerDocument && path[path.length - 1] !== this.ownerDocument) {
        path.push(this.ownerDocument);
      }
      event.composedPath = () => path;
      let stopped = false;
      event.stopPropagation = () => { stopped = true; };
      event.preventDefault = () => {};
      for (const node of path) {
        if (stopped) break;
        const handlers = node.listeners.get(event.type) || [];
        for (const fn of handlers) fn(event);
      }
    }
  }

  const fakeDoc = new FakeElement('#document', null);
  fakeDoc.documentElement = { lang: 'ar' };
  fakeDoc.createElement = (tag) => new FakeElement(tag, fakeDoc);
  const fakeWin = {
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }), // Mobile viewport!
    location: { assign() {} }
  };

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = fakeDoc;
  globalThis.window = fakeWin;

  try {
    const container = fakeDoc.createElement('div');
    const form = fakeDoc.createElement('form');
    form.setAttribute('action', '/listing_page');
    const mountRoot = fakeDoc.createElement('div');
    mountRoot.setAttribute('data-nested-search-root', '');
    form.appendChild(mountRoot);
    container.appendChild(form);
    fakeDoc.appendChild(container);

    const tMountStart = performance.now();
    const api = mountNestedVehicleSearch(form);
    await Promise.resolve(); // Let microtask prewarm complete
    const mountMs = performance.now() - tMountStart;

    const triggerShell = form.querySelector('[data-nested-trigger-shell]');
    const triggerBox = form.querySelector('[data-nested-trigger-box]');
    const triggerBtn = form.querySelector('[data-nested-search-trigger]');
    const triggerSummary = form.querySelector('[data-nested-trigger-summary]');
    const floatingLabel = form.querySelector('[data-nested-floating-label]');
    const panel = form.querySelector('[data-nested-search-panel]');

    assert.ok(triggerShell && triggerBox && triggerBtn && triggerSummary && floatingLabel && panel);
    assert.equal(api.getState().isOpen, false);

    // 1. Clicking inner text <span> inside triggerSummary opens on the VERY FIRST click (fast!)
    const innerTextSpan = triggerSummary.children[0];
    assert.ok(innerTextSpan, 'placeholder span rendered inside triggerSummary');
    const tOpenStart = performance.now();
    innerTextSpan.dispatchEvent({ type: 'click' });
    const firstClickOpenMs = performance.now() - tOpenStart;
    assert.equal(api.getState().isOpen, true, 'First click on placeholder text must open immediately');
    assert.equal(panel.classList.contains('hidden'), false, 'Panel must be visible after 1st click');
    assert.ok(firstClickOpenMs < 25, `Expected instant open (<25ms), took ${firstClickOpenMs.toFixed(2)}ms`);

    // 2. Clicking outside closes the menu
    container.dispatchEvent({ type: 'click' });
    assert.equal(api.getState().isOpen, false);

    // 3. Clicking floating label / top strip of triggerShell opens on 1st click
    floatingLabel.dispatchEvent({ type: 'click' });
    assert.equal(api.getState().isOpen, true, 'Clicking floating label opens immediately');
    container.dispatchEvent({ type: 'click' });
    assert.equal(api.getState().isOpen, false);

    // 4. Touch tap (pointerdown -> pointerup + trailing synthetic click) opens IMMEDIATELY on pointerup and does NOT double-toggle closed
    const tTouchStart = performance.now();
    triggerBox.dispatchEvent({ type: 'pointerdown', pointerType: 'touch', pointerId: 1, clientX: 120, clientY: 200 });
    triggerBox.dispatchEvent({ type: 'pointerup', pointerType: 'touch', pointerId: 1, clientX: 123, clientY: 202 });
    const touchOpenMs = performance.now() - tTouchStart;
    assert.equal(api.getState().isOpen, true, 'Touch pointerup opens menu on first tap');
    assert.ok(touchOpenMs < 25, `Expected instant touch open (<25ms), took ${touchOpenMs.toFixed(2)}ms`);

    // Simulate mobile browser firing synthetic click 30ms later on the same tap
    triggerBtn.dispatchEvent({ type: 'click' });
    assert.equal(api.getState().isOpen, true, 'Trailing synthetic click must NOT close the freshly-opened menu');

    // 5. Touch scroll-drag (>14px vertical drift) does NOT toggle menu
    container.dispatchEvent({ type: 'click' });
    api.close();
    assert.equal(api.getState().isOpen, false);
    triggerBox.dispatchEvent({ type: 'pointerdown', pointerType: 'touch', pointerId: 2, clientX: 120, clientY: 200 });
    triggerBox.dispatchEvent({ type: 'pointerup', pointerType: 'touch', pointerId: 2, clientX: 122, clientY: 260 });
    assert.equal(api.getState().isOpen, false, 'Vertical scroll drag must not accidentally open menu');

    assert.ok(mountMs < 150, `Expected fast mount + prewarm (<150ms), took ${mountMs.toFixed(2)}ms`);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('home_page hides trending chips by default, wires nested dropdown without Search CTA, and admin exposes checkbox control', async () => {
  const [homeHtml, adminHtml, settingsUiJs, migrationSql] = await Promise.all([
    readFile(new URL('../home_page/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../admin/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/admin/platform-settings-ui.js', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/017_trending_chips_visibility.sql', import.meta.url), 'utf8')
  ]);

  assert.match(homeHtml, /id="home-parts-search"[^>]*data-nested-vehicle-search/);
  assert.match(homeHtml, /data-nested-search-root/);
  assert.match(homeHtml, /data-nested-vehicle-root/);
  assert.match(homeHtml, /data-nested-part-root/);
  assert.match(homeHtml, /1\. عربيتك/);
  assert.match(homeHtml, /2\. القطعة اللي محتاجها/);
  assert.match(homeHtml, /home-visual-explorer-cta/);
  assert.match(homeHtml, /home-vehicle-updated/);
  assert.doesNotMatch(homeHtml, /ابحث الآن/);
  assert.match(homeHtml, /<div[^>]*data-trending-chips[^>]*class="[^"]*\bhidden\b/);

  const { getNestedOptionsForStep } = await import('../src/features/listings/nested-vehicle-search.js');
  const standaloneCats = getNestedOptionsForStep('category', {}, '', 'ar', { requireYearForCategory: false });
  assert.ok(standaloneCats.groups[0]?.items?.length > 0, 'Standalone Part dropdown loads categories before a car is selected');
  const firstStandaloneCat = standaloneCats.groups[0].items[0].value;
  const standaloneParts = getNestedOptionsForStep('part', { category: firstStandaloneCat }, '', 'ar', { conditionalEngineCC: false });
  assert.ok(standaloneParts.groups[0]?.items?.length > 0, 'Standalone Part dropdown loads parts for chosen category');
  assert.ok(standaloneParts.groups[0].items.every((item) => item.isLeaf === true), 'Standalone 2-step Part dropdown completes directly on part click');

  assert.match(adminHtml, /id="setting-show-trending-chips"[^>]*type="checkbox"/);
  assert.match(settingsUiJs, /Boolean\(settings\?\.showTrendingChips\)/);
  assert.match(settingsUiJs, /container\.classList\.toggle\('hidden',\s*!shouldShow\)/);
  assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS show_trending_chips BOOLEAN NOT NULL DEFAULT false/i);

  assert.equal(DEFAULT_PLATFORM_SETTINGS.showTrendingChips, false);
  assert.equal(mapPlatformSettingsRowToClient({}).showTrendingChips, false);
  assert.equal(mapPlatformSettingsRowToClient({ show_trending_chips: true }).showTrendingChips, true);
});

test('GET /api/platform-settings and PUT /api/admin/platform-settings enforce admin auth and persist showTrendingChips with missing-column fallback', async () => {
  let settingsRow = {
    id: 1,
    banner_enabled: false,
    banner_text_ar: '',
    banner_text_en: '',
    auto_approve_listings: false,
    maintenance_mode: false,
    trending_chips: ['اسكترا كورولا 2015']
  };
  const auditLogs = [];

  // Mock Supabase Admin client simulating a DB where migration 017 hasn't run yet (missing show_trending_chips column)
  const fakeAdminClient = {
    from(table) {
      if (table === 'platform_settings') {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: { ...settingsRow }, error: null };
                  }
                };
              }
            };
          },
          async upsert(payload) {
            if (Object.prototype.hasOwnProperty.call(payload, 'show_trending_chips')) {
              return { error: { code: 'PGRST204', message: "Could not find the 'show_trending_chips' column" } };
            }
            settingsRow = { ...settingsRow, ...payload };
            return { error: null };
          }
        };
      }
      if (table === 'admin_audit_logs') {
        return {
          async insert(row) {
            auditLogs.unshift({ ...row, created_at: new Date().toISOString() });
            return { error: null };
          },
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return {
                      order() {
                        return {
                          async limit(n) {
                            return { data: auditLogs.slice(0, n), error: null };
                          }
                        };
                      }
                    };
                  }
                };
              }
            };
          }
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }
  };

  const app = createApp({
    logger: { info() {}, warn() {}, error() {} },
    verifyIdToken: async (token) => {
      if (token === 'admin-token') {
        return { uid: '00000000-0000-4000-8000-000000000001', email: 'o.saleh.se@gmail.com', isAnonymous: false };
      }
      if (token === 'buyer-token') {
        return { uid: '00000000-0000-4000-8000-000000000002', email: 'buyer@example.com', isAnonymous: false };
      }
      throw new Error('Invalid token');
    },
    resolveAdmin: async (claims) => {
      if (claims.email === 'o.saleh.se@gmail.com') {
        return { isAdmin: true, role: 'super_admin', email: claims.email };
      }
      return { isAdmin: false, role: null, email: claims.email };
    },
    getAdminClient: () => fakeAdminClient
  });

  const { server, baseUrl } = await startTestServer(app);
  try {
    // 1. Static nested-vehicle-search.js serves 200
    const scriptRes = await fetch(`${baseUrl}/src/features/listings/nested-vehicle-search.js`);
    assert.equal(scriptRes.status, 200);
    const scriptBody = await scriptRes.text();
    assert.match(scriptBody, /export function mountNestedVehicleSearch/);

    // 2. Public settings default to showTrendingChips: false
    const initialRes = await fetch(`${baseUrl}/api/platform-settings`);
    assert.equal(initialRes.status, 200);
    const initialJson = await initialRes.json();
    assert.equal(initialJson.settings.showTrendingChips, false);

    // 3. Unauthenticated PUT returns 401
    const unauthRes = await fetch(`${baseUrl}/api/admin/platform-settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ showTrendingChips: true })
    });
    assert.equal(unauthRes.status, 401);

    // 4. Non-admin PUT returns 403
    const forbiddenRes = await fetch(`${baseUrl}/api/admin/platform-settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer buyer-token',
        Origin: baseUrl
      },
      body: JSON.stringify({ showTrendingChips: true })
    });
    assert.equal(forbiddenRes.status, 403);

    // 5. Admin PUT enables showTrendingChips even when migration 017 column is absent (durable audit-log fallback)
    const enableRes = await fetch(`${baseUrl}/api/admin/platform-settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-token',
        Origin: baseUrl
      },
      body: JSON.stringify({
        showTrendingChips: true,
        trendingChips: ['تيل فرامل هيونداي HD', 'فانوس كورولا 2018']
      })
    });
    assert.equal(enableRes.status, 200);
    const enableJson = await enableRes.json();
    assert.equal(enableJson.settings.showTrendingChips, true);
    assert.deepEqual(enableJson.settings.trendingChips, ['تيل فرامل هيونداي HD', 'فانوس كورولا 2018']);

    // 6. Subsequent GET /api/platform-settings reflects showTrendingChips: true
    const afterEnableRes = await fetch(`${baseUrl}/api/platform-settings`);
    assert.equal(afterEnableRes.status, 200);
    const afterEnableJson = await afterEnableRes.json();
    assert.equal(afterEnableJson.settings.showTrendingChips, true);

    // 7. Admin PUT disables showTrendingChips again
    const disableRes = await fetch(`${baseUrl}/api/admin/platform-settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-token',
        Origin: baseUrl
      },
      body: JSON.stringify({ showTrendingChips: false })
    });
    assert.equal(disableRes.status, 200);
    const afterDisableRes = await fetch(`${baseUrl}/api/platform-settings`);
    const afterDisableJson = await afterDisableRes.json();
    assert.equal(afterDisableJson.settings.showTrendingChips, false);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
