import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getCategoryRecord, getPartRecord } from '../product-categories.js';
import { resolveCanonicalMake, resolveCanonicalModel } from '../src/lib/vehicle-catalog.js';
import { parseVisualFinderUrlState } from '../src/lib/visual-diagrams.js';

const homeHtml = await readFile(new URL('../home_page/code.html', import.meta.url), 'utf8');
const partsSearchUi = await readFile(new URL('../parts-search-ui.js', import.meta.url), 'utf8');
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

test('popular model chips resolve to real catalog makes/models', () => {
  const chips = [...homeHtml.matchAll(/data-home-model-chip data-make="([^"]+)" data-model="([^"]+)"/g)]
    .map((m) => ({ make: m[1], model: m[2] }));
  assert.deepEqual(chips, [
    { make: 'toyota', model: 'corolla' },
    { make: 'nissan', model: 'sunny' },
    { make: 'kia', model: 'cerato' },
    { make: 'hyundai', model: 'elantra' }
  ]);
  for (const chip of chips) {
    assert.ok(resolveCanonicalMake(chip.make), `unknown make ${chip.make}`);
    const resolved = resolveCanonicalModel(chip.make, chip.model);
    assert.ok(resolved, `unknown model ${chip.make}/${chip.model}`);
    assert.ok(resolved.model || resolved.family, `model ${chip.model} has no catalog entry`);
  }
});

test('popular part chips resolve to real catalog categories/parts', () => {
  const chips = [...homeHtml.matchAll(/data-home-part-chip data-category="([^"]+)" data-part="([^"]+)"/g)]
    .map((m) => ({ category: m[1], part: m[2] }));
  assert.equal(chips.length, 4);
  for (const chip of chips) {
    const cat = getCategoryRecord(chip.category);
    assert.ok(cat, `unknown category ${chip.category}`);
    assert.equal(cat.name_ar, chip.category);
    const part = getPartRecord(chip.part, chip.category);
    assert.ok(part, `unknown part ${chip.part} in ${chip.category}`);
    assert.equal(part.name_ar, chip.part);
    assert.equal(part.category_id, cat.id);
  }
});

test('quick chips are wired to the split selector controllers', () => {
  assert.match(partsSearchUi, /querySelectorAll\('\[data-home-model-chip\]'\)/);
  assert.match(partsSearchUi, /querySelectorAll\('\[data-home-part-chip\]'\)/);
  assert.match(partsSearchUi, /vehicleCtrl\.setState\(\{ make, model, year: keepYear \}\)/);
  assert.match(partsSearchUi, /partCtrl\.setState\(\{ category, part \}\)/);
  assert.match(partsSearchUi, /syncSplitPersistence\(\{ updateUrl: true \}\)/);
  assert.match(partsSearchUi, /openNextIncompleteSplitStep\(\)/);
  assert.match(partsSearchUi, /aria-pressed/);
});

test('primary search CTA submits the home search form', () => {
  const form = extractBetween(homeHtml, 'id="home-parts-search"', '</form>');
  assert.match(form, /<button type="submit" class="home-search-cta" data-parts-search-submit>/);
  assert.match(form, /data-parts-search-submit-label>ابحث الآن</);
  // Incomplete selection opens the missing selector (existing split handler).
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
  const vpfCss = extractBetween(homeHtml, '.home-vpf-card {', '/* Popular model/part quick chips');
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
    'موديلات شائعة:',
    'قطع شائعة:',
    'دوس على اسم القسم على رسم العربية، وهنوريك القطع المتوفرة على طول.',
    'التاجر يصوّرلك القطعة فيديو',
    'شحن لكل محافظات مصر'
  ];
  for (const ar of expectedAr) {
    assert.ok(homeHtml.includes(ar), `home page missing copy: ${ar}`);
    assert.ok(enLocale[ar], `en.json missing translation for: ${ar}`);
  }
  assert.equal(enLocale['ابحث الآن'], 'Search now');
  // The unverifiable "first platform" claim was removed, not strengthened.
  assert.doesNotMatch(homeHtml, /أول منصة مصرية/);
});
