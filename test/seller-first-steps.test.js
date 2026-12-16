import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CSV_TEMPLATE_HEADERS,
  buildCsvImportTemplate,
  buildSellerFirstSteps,
  buildWhatsAppShareHref,
  isSellerProfileComplete
} from '../src/lib/seller-first-steps.js';
import { mapImportHeader, parseImportRows } from '../csv-import.js';
import { IMPORT_TEMPLATE_COLUMNS } from '../src/lib/import-workbook.js';

const completeProfile = {
  storeName: 'الفرسان للاستيراد',
  phone: '01012345678',
  governorate: 'القاهرة',
  address: 'القاهرة، مدينة نصر - شارع مصطفى النحاس'
};

test('checklist shows for a new seller and tracks real completion', () => {
  const fresh = buildSellerFirstSteps({ profile: null, listings: [], sellerId: 's1', origin: 'https://x.test' });
  assert.equal(fresh.show, true);
  assert.equal(fresh.doneCount, 0);
  assert.equal(fresh.progressPercent, 0);
  assert.deepEqual(
    fresh.steps.map((s) => s.id),
    ['profile', 'first-listing', 'import', 'photo', 'share']
  );

  const started = buildSellerFirstSteps({
    profile: completeProfile,
    listings: [{ id: 'l1', photoUrls: [] }],
    sellerId: 's1',
    origin: 'https://x.test'
  });
  assert.equal(started.steps.find((s) => s.id === 'profile').done, true);
  assert.equal(started.steps.find((s) => s.id === 'first-listing').done, true);
  assert.equal(started.steps.find((s) => s.id === 'photo').done, false);
  // Still shown: profile complete but no photo yet is fine — actually hidden
  // once selling with a complete profile.
  assert.equal(started.show, false);

  const incomplete = buildSellerFirstSteps({
    profile: { storeName: 'محل', phone: '', governorate: '' },
    listings: [{ id: 'l1', photoUrls: ['https://img.test/a.jpg'] }]
  });
  assert.equal(incomplete.show, true);
  assert.equal(incomplete.steps.find((s) => s.id === 'photo').done, true);
  assert.equal(isSellerProfileComplete(completeProfile), true);
  assert.equal(isSellerProfileComplete(null), false);
});

test('CSV template headers match the import parser and template columns', () => {
  for (const header of CSV_TEMPLATE_HEADERS) {
    assert.equal(mapImportHeader(header), header, `parser must accept ${header}`);
  }
  const templateKeys = IMPORT_TEMPLATE_COLUMNS.map((col) => col.key);
  for (const key of templateKeys) {
    assert.ok(CSV_TEMPLATE_HEADERS.includes(key), `CSV template missing ${key}`);
  }

  const csv = buildCsvImportTemplate();
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /مثال — احذف السطر ده/);
  const parsed = parseImportRows(csv.replace(/^\uFEFF/, ''));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].make, 'kia');
});

test('WhatsApp share link is a wa.me deep link with encoded Egyptian text', () => {
  const href = buildWhatsAppShareHref({
    storeName: 'الفرسان & شركاه',
    storeUrl: 'https://x.test/seller_profile?id=s1'
  });
  assert.ok(href.startsWith('https://wa.me/?text='));
  const text = decodeURIComponent(new URL(href).searchParams.get('text'));
  assert.match(text, /الفرسان & شركاه/);
  assert.match(text, /seller_profile\?id=s1/);
  assert.ok(!href.includes('الفرسان'), 'raw Arabic must be percent-encoded');
});

test('dashboard and import page wire the checklist and CSV template', async () => {
  const dashboard = await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8');
  assert.match(dashboard, /seller-first-steps/);
  assert.match(dashboard, /buildSellerFirstSteps/);
  assert.match(dashboard, /خطواتك الأولى عشان تبدأ تبيع/);
  const importPage = await readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8');
  assert.match(importPage, /download-csv-template-btn/);
  assert.match(importPage, /buildCsvImportTemplate/);
  const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /\/src\/lib\/seller-first-steps\.js/);
});
