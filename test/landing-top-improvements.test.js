import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseVisualFinderUrlState } from '../src/features/visual-finder/visual-diagrams.js';

const homeHtml = await readFile(new URL('../home_page/code.html', import.meta.url), 'utf8');
const partsSearchUi = await readFile(new URL('../src/features/listings/parts-search-ui.js', import.meta.url), 'utf8');
const enLocale = JSON.parse(await readFile(new URL('../locales/en.json', import.meta.url), 'utf8'));

function extractBetween(html, startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  assert.notEqual(start, -1, `missing marker: ${startMarker}`);
  const end = html.indexOf(endMarker, start);
  assert.notEqual(end, -1, `missing end marker after: ${startMarker}`);
  return html.slice(start, end);
}

test('landing trust strip surfaces existing claims without invented counts', () => {
  const strip = extractBetween(homeHtml, 'data-home-trust-strip', '</section>');
  assert.match(strip, /ضمان تجربة 14 يوم/);
  assert.match(strip, /التاجر يصوّرلك القطعة فيديو/);
  assert.match(strip, /شحن لكل محافظات مصر/);
  // No seller/parts/orders counts in the strip: the only number allowed is
  // the 14-day warranty that already exists elsewhere on the page.
  assert.doesNotMatch(strip, /\+\s?\d|تاجر معتمد|قطعة بالمخزن|طلب مكتمل/);
  const numbers = strip.replace(/<[^>]+>/g, ' ').match(/\d+/g) || [];
  assert.deepEqual(numbers, ['14']);
});

test('home page has exactly one trust banner (no duplicate trust bar)', () => {
  // The compact strip under the search card replaced the older, larger
  // trust bar; keeping both duplicated the same three claims.
  assert.equal((homeHtml.match(/data-home-trust-strip/g) || []).length, 1);
  assert.equal((homeHtml.match(/class="home-trust-item"/g) || []).length, 3);
  assert.doesNotMatch(homeHtml, /Trust Bar & Verification Stats|trust-sellers-card|trust-sellers-count/);
  assert.doesNotMatch(homeHtml, /فحص وتصوير فيديو|شحن لجميع محافظات مصر/);
  assert.doesNotMatch(homeHtml, /مدة الضمان بتتحدد حسب القطعة والتاجر|شوف القطعة على حقيقتها قبل ما تتشحن|ادفع وانت مطمّن، حقك محفوظ بالضمان/);
});

test('home search has no popular chips and no ابحث الآن CTA (excluded by Omar)', () => {
  // Omar explicitly excluded popular-model/part chips and a primary search
  // CTA from the landing improvements; the dropdowns auto-navigate as before.
  assert.doesNotMatch(homeHtml, /data-home-model-chip|data-home-part-chip|home-quick-chip/);
  assert.doesNotMatch(homeHtml, /موديلات شائعة|قطع شائعة/);
  assert.doesNotMatch(homeHtml, /home-search-cta|data-parts-search-submit/);
  assert.doesNotMatch(homeHtml, /ابحث الآن/);
  assert.doesNotMatch(partsSearchUi, /data-home-model-chip|data-home-part-chip|syncHomeQuickChipStates|openNextIncompleteSplitStep/);
  // Existing split-dropdown submit/auto-navigate behaviour is untouched.
  assert.match(partsSearchUi, /form\.addEventListener\('submit', \(e\) => \{\s*e\.preventDefault\(\);\s*if \(isSplitComplete\(\)\)/);
});

test('diagram labels link to the corresponding explorer category', () => {
  assert.match(homeHtml, /createElement\('a'\)/);
  assert.match(homeHtml, /data-home-explorer-category-link/);
  assert.match(homeHtml, /categoryId=\$\{encodeURIComponent\(pin\.categoryId\)\}/);
  assert.match(homeHtml, /categoryParams\.set\('categoryId', el\.dataset\.categoryId\)/);
  // The deep link format is the one the explorer actually parses.
  const parsed = parseVisualFinderUrlState('?categoryId=lights_mirrors&make=toyota&model=corolla&year=2015');
  assert.equal(parsed.categoryId, 'lights_mirrors');
  assert.equal(parsed.make, 'toyota');
  // No blue highlight styling remains in the home diagram preview.
  const vpfCss = extractBetween(homeHtml, '.home-vpf-card {', '/* Compact trust strip');
  assert.doesNotMatch(vpfCss, /#2B6CB0|#EBF4FF/i);
  assert.match(vpfCss, /\.home-vpf-label:focus-visible/);
  // Bigger frame than the old 320px desktop cap.
  assert.match(vpfCss, /width: 500px/);
});

test('landing copy is Egyptian-dialect friendly with English locale entries', () => {
  const expectedAr = [
    'قطع غيار أصلية لعربيتك',
    'دوّر على قطعتك عند تجار استيراد معتمدين، وشوفها صورة وفيديو قبل ما تدفع',
    'اختار عربيتك والقطعة، ودوّر على طول',
    'دوس على اسم القسم على رسم العربية، وهنوريك القطع المتوفرة على طول.',
    'التاجر يصوّرلك القطعة فيديو',
    'شحن لكل محافظات مصر'
  ];
  for (const ar of expectedAr) {
    assert.ok(homeHtml.includes(ar), `home page missing copy: ${ar}`);
    assert.ok(enLocale[ar], `en.json missing translation for: ${ar}`);
  }
  // The unverifiable "first platform" claim was removed, not strengthened.
  assert.doesNotMatch(homeHtml, /أول منصة مصرية/);
});
