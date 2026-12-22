import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createApp, resolveCacheControl } from '../server.js';
import { CATALOG_CATEGORIES, POSITION_TYPES, SHOW_CONSUMABLES } from '../src/shared/lib/product-categories.js';
import {
  CATEGORY_SVG_ICONS,
  CHECKLIST_CONDITIONS,
  CHECKLIST_EXTRA_ROWS_COUNT,
  CHECKLIST_THEMES,
  buildPrintableChecklistDocument,
  getDefaultChecklistConfig,
  getFilteredCatalogForChecklist,
  renderCarOrientationBlueprintSvg
} from '../src/features/seller/seller-onboarding-checklist.js';

function startTestServer(app) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((res) => server.close(res))
      });
    });
    server.on('error', reject);
  });
}

test('default checklist config dynamically reflects all 10 categories with consumables unchecked by default', () => {
  const defaults = getDefaultChecklistConfig();
  assert.equal(defaults.selectedCategoryIds.length, CATALOG_CATEGORIES.length);
  assert.equal(defaults.selectedCategoryIds.length, 10);
  assert.equal(defaults.includeConsumables, false);
  assert.equal(defaults.includePriceColumn, false);
  assert.equal(defaults.theme, CHECKLIST_THEMES.BRANDED);

  // Every category from CATALOG_CATEGORIES has a dedicated custom inline SVG icon
  for (const category of CATALOG_CATEGORIES) {
    assert.ok(
      typeof CATEGORY_SVG_ICONS[category.id] === 'string' && CATEGORY_SVG_ICONS[category.id].includes('<svg'),
      `Missing custom inline SVG icon for category ${category.id}`
    );
  }
});

test('getFilteredCatalogForChecklist filters categories and consumables dynamically without hardcoding', () => {
  const withConsumables = getFilteredCatalogForChecklist({ includeConsumables: true });
  const withoutConsumables = getFilteredCatalogForChecklist({ includeConsumables: false });

  const expectedAllParts = CATALOG_CATEGORIES.reduce((sum, c) => sum + c.parts.length, 0);
  const expectedConsumables = CATALOG_CATEGORIES.reduce(
    (sum, c) => sum + c.parts.filter((p) => p.is_consumable).length,
    0
  );

  assert.equal(withConsumables.totalCategories, 10);
  assert.equal(withConsumables.totalParts, expectedAllParts);
  assert.equal(withConsumables.hiddenConsumables, 0);

  assert.equal(withoutConsumables.totalParts, expectedAllParts - expectedConsumables);
  assert.equal(withoutConsumables.hiddenConsumables, expectedConsumables);
  assert.ok(expectedConsumables > 0, 'Catalog should include consumable items');

  // Subset category filtering (e.g. Body & Lights only)
  const subset = getFilteredCatalogForChecklist({
    selectedCategoryIds: ['body_exterior', 'lights_mirrors'],
    includeConsumables: true
  });
  assert.equal(subset.totalCategories, 2);
  assert.deepEqual(
    subset.categories.map((c) => c.id),
    ['body_exterior', 'lights_mirrors']
  );
});

test('buildPrintableChecklistDocument packs full 10-category catalog into exactly 2 A4 pages with all required sections', () => {
  const doc = buildPrintableChecklistDocument();
  const docWithPrice = buildPrintableChecklistDocument({ includePriceColumn: true });
  const docWithConsumables = buildPrintableChecklistDocument({ includeConsumables: true });
  const docWithBoth = buildPrintableChecklistDocument({ includeConsumables: true, includePriceColumn: true });

  assert.equal(doc.stats.totalCategories, 10);
  assert.equal(doc.config.includeConsumables, false);
  assert.equal(
    doc.stats.totalPages,
    2,
    `Expected full catalog to fit on exactly 2 A4 pages, got ${doc.stats.totalPages}`
  );
  assert.equal(
    docWithPrice.stats.totalPages,
    2,
    `Expected full catalog with price column to fit on exactly 2 A4 pages, got ${docWithPrice.stats.totalPages}`
  );
  assert.equal(
    docWithConsumables.stats.totalPages,
    2,
    `Expected full catalog with consumables to fit on exactly 2 A4 pages, got ${docWithConsumables.stats.totalPages}`
  );
  assert.equal(
    docWithBoth.stats.totalPages,
    2,
    `Expected full catalog with consumables and price column to fit on exactly 2 A4 pages, got ${docWithBoth.stats.totalPages}`
  );

  // Page 1 keeps Seller/Vehicle info box with ONLY Imported and New conditions (no مستعمل)
  assert.match(doc.html, /اسم المحل \/ البائع:/);
  assert.match(doc.html, /رقم التليفون:/);
  assert.deepEqual(CHECKLIST_CONDITIONS.map((c) => c.id), ['import', 'new']);
  assert.match(doc.html, />استيراد</);
  assert.match(doc.html, />جديد</);
  assert.doesNotMatch(doc.html, />مستعمل</);
  assert.doesNotMatch(doc.html, /class="chk-doc-header"/);
  assert.doesNotMatch(doc.html, /نموذج جرد وتوريد قطع الغيار — تسجيل سريع للبائعين/);
  assert.doesNotMatch(doc.html, /class="chk-steps-strip"/);
  assert.doesNotMatch(doc.html, /class="chk-guide-box"/);
  assert.doesNotMatch(doc.html, /chk-blueprint-svg/);
  assert.doesNotMatch(doc.html, /دليل رموز الاتجاهات/);

  // Dynamic Front & Rear Half Cut selectable component checkboxes
  assert.match(doc.html, /data-part-id="front_half_cut"[^>]*data-dynamic-components="true"/);
  assert.match(doc.html, /data-part-id="rear_half_cut"[^>]*data-dynamic-components="true"/);
  for (const comp of ['إكصدام', 'كبوت', 'شبكة', 'فوانيس', 'تابلوه', '2 رفرف', 'شنطة خلفية / باب شنطة', 'رف سماعات خلفي']) {
    assert.ok(doc.html.includes(`>${comp}<`), `Missing dynamic half-cut component checkbox: ${comp}`);
  }

  // Bumper Valance (ستارة) omits طقم option (أمامي / خلفي only)
  const valanceMatch = doc.html.match(/data-part-id="bumper_valance"[\s\S]*?<\/div>\s*<\/div>/);
  assert.ok(valanceMatch, 'Expected bumper_valance row in checklist');
  assert.match(valanceMatch[0], />أمامي</);
  assert.match(valanceMatch[0], />خلفي</);
  assert.doesNotMatch(valanceMatch[0], />طقم</);

  // Vertical column dividers inside category grids
  assert.match(doc.html, /chk-cell--has-divider/);

  // Every category from CATALOG_CATEGORIES appears in the rendered HTML
  for (const category of CATALOG_CATEGORIES) {
    assert.ok(doc.html.includes(`data-category-id="${category.id}"`), `Missing category ${category.id}`);
    assert.ok(doc.html.includes(category.name_ar), `Missing Arabic title for ${category.id}`);
  }

  // All 4 position_type checkbox modes render with expected labels
  assert.ok(doc.html.includes(`data-position-type="${POSITION_TYPES.NONE}"`));
  assert.ok(doc.html.includes(`data-position-type="${POSITION_TYPES.FOUR_CORNERS}"`));
  assert.ok(doc.html.includes(`data-position-type="${POSITION_TYPES.FRONT_REAR}"`));
  assert.ok(doc.html.includes(`data-position-type="${POSITION_TYPES.LEFT_RIGHT}"`));
  assert.match(doc.html, />أ\.ي</);
  assert.match(doc.html, />أ\.ش</);
  assert.match(doc.html, />خ\.ي</);
  assert.match(doc.html, />خ\.ش</);
  assert.match(doc.html, />أمامي</);
  assert.match(doc.html, />خلفي</);
  assert.match(doc.html, />يمين</);
  assert.match(doc.html, />شمال</);
  assert.match(doc.html, />طقم</);

  // Extra Parts & Notes box on final page
  assert.match(doc.html, /قطع إضافية أو ملاحظات أخرى/);
  const extraRowsCount = (doc.html.match(/class="chk-extra-row"/g) || []).length;
  assert.equal(extraRowsCount, CHECKLIST_EXTRA_ROWS_COUNT);

  // Running footer on every page with page X of Y and NO photography hint
  for (let p = 1; p <= doc.stats.totalPages; p += 1) {
    assert.ok(
      doc.html.includes(`صفحة ${p} من ${doc.stats.totalPages}`),
      `Missing running footer for page ${p}`
    );
  }
  assert.doesNotMatch(doc.html, /تأكد من التصوير في إضاءة واضحة بعد تحديد القطع/);
});

test('pre-fill details, price column toggle, theme switcher, and HTML escaping work safely', () => {
  const doc = buildPrintableChecklistDocument({
    sellerName: 'مركز النور <script>alert(1)</script>',
    sellerPhone: '01012345678',
    vehicleMake: 'تويوتا',
    vehicleModel: 'كورولا',
    vehicleYear: '2020-2023',
    defaultCondition: 'import',
    includePriceColumn: true,
    theme: CHECKLIST_THEMES.BW
  });

  assert.equal(doc.config.theme, CHECKLIST_THEMES.BW);
  assert.ok(doc.html.includes('data-checklist-theme="bw"'));
  assert.ok(doc.html.includes('data-price-column="on"'));
  assert.ok(doc.html.includes('chk-price-blank'), 'Price column blanks should render when enabled');
  assert.ok(doc.html.includes('chk-box--checked'), 'Selected default condition should render checked');
  assert.ok(doc.html.includes('تويوتا'));
  assert.ok(doc.html.includes('كورولا'));
  assert.ok(doc.html.includes('2020-2023'));
  assert.ok(doc.html.includes('01012345678'));
  assert.ok(!doc.html.includes('<script>alert(1)</script>'), 'Must escape untrusted pre-fill HTML');
  assert.ok(doc.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  const bwBlueprint = renderCarOrientationBlueprintSvg(CHECKLIST_THEMES.BW);
  assert.ok(bwBlueprint.includes('<svg') && bwBlueprint.includes('أ.ي'));

  const noPriceDoc = buildPrintableChecklistDocument({ includePriceColumn: false });
  assert.ok(!noPriceDoc.html.includes('chk-price-blank'), 'Price column blanks must be hidden when toggled off');
});

test('Admin HTML & server route wire the Printable Onboarding Checklist tab and @media print A4 rules', async () => {
  const adminHtml = await readFile(new URL('../admin/code.html', import.meta.url), 'utf8');
  const adminJs = await readFile(new URL('../src/features/admin/admin-dashboard.js', import.meta.url), 'utf8');

  // Cairo Arabic font loaded for sharp RTL print output
  assert.match(adminHtml, /family=Cairo:/);

  // Admin tab, split configurator controls, and live A4 preview container
  assert.match(adminHtml, /data-admin-tab="onboarding-checklist"/);
  assert.match(adminHtml, /data-admin-panel="onboarding-checklist"/);
  assert.match(adminHtml, /id="checklist-seller-name"/);
  assert.match(adminHtml, /id="checklist-seller-phone"/);
  assert.match(adminHtml, /id="checklist-vehicle-make"/);
  assert.match(adminHtml, /id="checklist-vehicle-model"/);
  assert.match(adminHtml, /id="checklist-vehicle-year"/);
  assert.match(adminHtml, /id="checklist-default-condition"/);
  assert.match(adminHtml, /id="checklist-categories-list"/);
  assert.match(adminHtml, /id="checklist-include-consumables"/);
  assert.doesNotMatch(adminHtml, /id="checklist-include-consumables"[^>]*\bchecked\b/, 'Consumables checkbox should not be checked by default');
  assert.match(adminHtml, /id="checklist-include-price"/);
  assert.match(adminHtml, /data-checklist-theme-btn="branded"/);
  assert.match(adminHtml, /data-checklist-theme-btn="bw"/);
  assert.match(adminHtml, /id="checklist-print-btn"/);
  assert.match(adminHtml, /id="admin-checklist-print-root"/);

  // Dedicated @page A4 portrait (margin: 0 suppresses browser header/timestamp & URL footer) & @media print rules
  assert.match(adminHtml, /@page\s*\{[\s\S]*?size:\s*A4 portrait;[\s\S]*?margin:\s*0;/);
  assert.match(adminHtml, /@media print\s*\{/);
  assert.match(adminHtml, /print-color-adjust:\s*exact/);
  assert.match(adminHtml, /break-inside:\s*avoid/);
  assert.doesNotMatch(adminHtml, /<option value="used">/, 'Used condition option should be removed from onboarding sheet');
  assert.match(
    adminHtml,
    /\.chk-part-row--directional\s*\{[\s\S]*?justify-content:\s*flex-start;/,
    'Directional checklist rows should keep side checkboxes flush next to the part name'
  );
  assert.match(
    adminHtml,
    /\.chk-part-dir-name\s*\{[\s\S]*?flex:\s*0\s+1\s+auto;/,
    'Directional part name should not stretch across the row with flex: 1'
  );

  // Window print trigger wired in admin-dashboard.js
  assert.match(adminJs, /from '\/src\/features\/seller\/seller-onboarding-checklist\.js'/);
  assert.match(adminJs, /window\.print\(\)/);

  // Server serves module with 200 and no-cache
  assert.equal(resolveCacheControl('/src/features/seller/seller-onboarding-checklist.js'), 'no-cache');
  const app = createApp();
  const srv = await startTestServer(app);
  try {
    const res = await fetch(`${srv.baseUrl}/src/features/seller/seller-onboarding-checklist.js`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    const body = await res.text();
    assert.match(body, /export function buildPrintableChecklistDocument/);
  } finally {
    await srv.close();
  }
});
