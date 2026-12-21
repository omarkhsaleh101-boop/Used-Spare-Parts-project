import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('landing has FAQ, prominent request banner, and no chips/CTA/numbers regressions', async () => {
  const home = await readFile(new URL('../home_page/code.html', import.meta.url), 'utf8');
  assert.doesNotMatch(home, /id="available-parts-section"/);
  assert.doesNotMatch(home, /قطع متاحة للشراء/);
  assert.doesNotMatch(home, /home-available-parts\.js/);
  assert.match(home, /id="faq-section"/);
  assert.equal((home.match(/<details/g) || []).length, 5);
  assert.match(home, /إمتى بدفع؟/);
  assert.match(home, /id="custom-request-banner"[\s\S]*?href="#custom-request-section"/);
  assert.doesNotMatch(home, /ابحث الآن/);
});
