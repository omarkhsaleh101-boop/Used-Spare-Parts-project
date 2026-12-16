import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();

test('warranty category row cannot overflow its card (RTL)', async () => {
  const html = await fs.readFile(path.join(ROOT, 'seller_account/code.html'), 'utf8');
  const section = html.slice(html.indexOf('id="warranty-settings"'), html.indexOf('id="seller-reputation-section"'));
  assert.ok(section.length > 0, 'warranty settings section exists');

  // Both grid cards may shrink below their content's intrinsic width.
  assert.equal((section.match(/min-w-0 rounded-xl border border-slate-200 bg-slate-50\/70/g) || []).length, 2);

  // The select/days/button row wraps instead of overflowing.
  assert.match(section, /<div class="flex flex-col flex-wrap gap-2 sm:flex-row">\s*<select id="warranty-category-select"/);

  // Select can shrink below its longest option (min-w-0) and takes leftover space.
  assert.match(section, /<select id="warranty-category-select" class="[^"]*\bmin-w-0\b[^"]*\bflex-1\b[^"]*">/);

  // Days input keeps a bounded width; button is full-width stacked on mobile.
  assert.match(section, /<div class="relative w-full sm:w-28 shrink-0">\s*<input id="warranty-category-days"/);
  assert.match(section, /<button id="warranty-add-category-btn"[^>]*class="[^"]*\bw-full\b[^"]*\bsm:w-auto\b[^"]*">إضافة \/ تحديث<\/button>/);
});
