import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONDITION_GRADES,
  PART_TYPES,
  formatPartConditionBadge,
  formatPartConditionForStorage,
  localizeManufacturerCountry,
  parsePartCondition,
  validatePartCondition
} from '../src/lib/part-condition.js';
import { mapListingClientToRow, mapListingRowToClient } from '../supabase-client.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

test('part-condition validates New parts require manufacturerCountry and clears used grade', () => {
  const missingCountry = validatePartCondition({ partType: 'new', manufacturerCountry: '' });
  assert.equal(missingCountry.ok, false);

  const tooShort = validatePartCondition({ partType: 'new', manufacturerCountry: 'A' });
  assert.equal(tooShort.ok, false);

  const validNew = validatePartCondition({
    partType: 'new',
    conditionGrade: 'perfect',
    manufacturerCountry: '  اليابان  '
  });
  assert.deepEqual(validNew, {
    ok: true,
    partType: PART_TYPES.NEW,
    conditionGrade: null,
    manufacturerCountry: 'اليابان',
    error: null
  });
});

test('part-condition validates Imported Used parts have 3 levels (perfect, good, fair)', () => {
  assert.deepEqual(CONDITION_GRADES, ['perfect', 'good', 'fair']);

  for (const grade of CONDITION_GRADES) {
    const res = validatePartCondition({ partType: 'used', conditionGrade: grade, manufacturerCountry: 'China' });
    assert.deepEqual(res, {
      ok: true,
      partType: PART_TYPES.USED,
      conditionGrade: grade,
      manufacturerCountry: '',
      error: null
    });
  }

  const missingGrade = validatePartCondition({ partType: 'used', conditionGrade: '' });
  assert.equal(missingGrade.ok, false);
});

test('part-condition round-trips cleanly through storage condition string and DB mappers', () => {
  const newStored = formatPartConditionForStorage({ partType: 'new', manufacturerCountry: 'ألمانيا' });
  assert.equal(newStored, 'جديد | بلد التصنيع: ألمانيا');
  assert.deepEqual(parsePartCondition({ condition: newStored }), {
    partType: 'new',
    conditionGrade: null,
    manufacturerCountry: 'ألمانيا'
  });

  const perfectStored = formatPartConditionForStorage({ partType: 'used', conditionGrade: 'perfect' });
  assert.deepEqual(parsePartCondition({ condition: perfectStored }), {
    partType: 'used',
    conditionGrade: 'perfect',
    manufacturerCountry: ''
  });

  const fairStored = formatPartConditionForStorage({ partType: 'used', conditionGrade: 'fair' });
  assert.deepEqual(parsePartCondition({ condition: fairStored }), {
    partType: 'used',
    conditionGrade: 'fair',
    manufacturerCountry: ''
  });

  // Client -> DB row -> Client round-trip even without migration 014 columns present
  const dbRow = mapListingClientToRow({
    partName: 'فلتر زيت أصلي',
    make: 'toyota',
    model: 'corolla',
    year: '2020',
    partType: 'new',
    manufacturerCountry: 'اليابان'
  }, '11111111-1111-4111-8111-111111111111');
  assert.equal(dbRow.condition, 'جديد | بلد التصنيع: اليابان');

  const clientBack = mapListingRowToClient({ id: 'abc', ...dbRow });
  assert.equal(clientBack.partType, 'new');
  assert.equal(clientBack.conditionGrade, null);
  assert.equal(clientBack.manufacturerCountry, 'اليابان');
});

test('part-condition formats bilingual badges for New and 3-level Imported Used parts', () => {
  assert.equal(localizeManufacturerCountry('اليابان', 'en'), 'Japan');
  assert.equal(localizeManufacturerCountry('Germany', 'ar'), 'ألمانيا');

  const newAr = formatPartConditionBadge({ partType: 'new', manufacturerCountry: 'اليابان' }, 'ar');
  assert.equal(newAr.shortLabel, 'جديد · اليابان');
  assert.match(newAr.detailLabel, /بلد التصنيع: اليابان/);

  const newEn = formatPartConditionBadge({ partType: 'new', manufacturerCountry: 'اليابان' }, 'en');
  assert.equal(newEn.shortLabel, 'New · Japan');

  const usedPerfectAr = formatPartConditionBadge({ partType: 'used', conditionGrade: 'perfect' }, 'ar');
  assert.equal(usedPerfectAr.shortLabel, 'استيراد · ممتازة');

  const usedGoodEn = formatPartConditionBadge({ partType: 'used', conditionGrade: 'good' }, 'en');
  assert.equal(usedGoodEn.shortLabel, 'Imported Used · Good');

  const usedFairAr = formatPartConditionBadge({ partType: 'used', conditionGrade: 'fair' }, 'ar');
  assert.equal(usedFairAr.shortLabel, 'استيراد · مقبولة');
});

test('seller creation, dashboard, listing, and product detail pages wire New/Used part type and 3-level condition', () => {
  const creationHtml = fs.readFileSync(path.join(ROOT, 'seller_product_creation', 'code.html'), 'utf8');
  assert.match(creationHtml, /id="create-part-type-used"/);
  assert.match(creationHtml, /id="create-part-type-new"/);
  assert.match(creationHtml, /id="create-manufacturer-country"/);
  assert.match(creationHtml, /value="perfect"/);
  assert.match(creationHtml, /value="good"/);
  assert.match(creationHtml, /value="fair"/);

  const dashboardHtml = fs.readFileSync(path.join(ROOT, 'seller_dashboard', 'code.html'), 'utf8');
  assert.match(dashboardHtml, /id="edit-condition-dialog"/);
  assert.match(dashboardHtml, /data-action="edit-condition"/);

  const listingHtml = fs.readFileSync(path.join(ROOT, 'listing_page', 'code.html'), 'utf8');
  const productCardJs = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'product-card.js'), 'utf8');
  assert.match(`${listingHtml}\n${productCardJs}`, /formatPartConditionBadge/);
  assert.match(`${listingHtml}\n${productCardJs}`, /data-part-condition-badge/);

  const detailHtml = fs.readFileSync(path.join(ROOT, 'product_info_page', 'code.html'), 'utf8');
  assert.match(detailHtml, /id="detail-condition-badge"/);
  assert.match(detailHtml, /https:\/\/schema\.org\/NewCondition/);
});
