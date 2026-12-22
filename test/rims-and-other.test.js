import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  OTHER_CATEGORY_NAME,
  OTHER_PART_NAME,
  PRODUCT_CATEGORIES,
  getCategories,
  getCategoryRecord,
  getPartRecord,
  getSubcategories,
  isPartEngineCCSensitive,
  isValidCategory,
  isValidSubcategory,
  resolveLegacyCategoryAndPart
} from '../src/shared/lib/product-categories.js';
import {
  computeCategoryCounts,
  filterParts
} from '../src/features/listings/parts-search.js';
import {
  getNestedOptionsForStep,
  isNestedSearchComplete,
  requiresConditionalEngineCCStep
} from '../src/features/listings/nested-vehicle-search.js';
import { resolvePartPlaceholderSlug } from '../src/shared/ui/part-placeholders.js';
import { renderMarketplaceProductCard } from '../src/features/listings/product-card.js';
import { getUnpinnedCategoryParts } from '../src/data/visualDiagrams.js';

test('Rims (جنوط) is in universal taxonomy under صاج وأجزاء خارجية, non-CC-sensitive, has placeholder, and appears in explorer', () => {
  assert.ok(PRODUCT_CATEGORIES['صاج وأجزاء خارجية'].includes('جنوط'));
  const rimsRec = getPartRecord('جنوط', 'صاج وأجزاء خارجية');
  assert.ok(rimsRec);
  assert.equal(rimsRec.id, 'rims');
  assert.equal(rimsRec.name_ar, 'جنوط');
  assert.equal(rimsRec.name_en, 'Rims');
  assert.equal(rimsRec.requires_engine_cc, false);
  assert.equal(isPartEngineCCSensitive('جنوط', 'صاج وأجزاء خارجية'), false);
  assert.equal(requiresConditionalEngineCCStep({ category: 'صاج وأجزاء خارجية', part: 'جنوط' }), false);

  const placeholderSlug = resolvePartPlaceholderSlug({ category: 'صاج وأجزاء خارجية', subcategory: 'جنوط' });
  assert.equal(placeholderSlug, 'wheel-tire');

  const unpinnedBody = getUnpinnedCategoryParts('body_exterior', { includeConsumables: true });
  assert.ok(unpinnedBody.some((p) => p.id === 'rims' && p.name_ar === 'جنوط'));
});

test('Other (أخرى) is supported at the end of category and part dropdowns without breaking canonical lists', () => {
  const canonicalCats = getCategories();
  assert.equal(canonicalCats.includes(OTHER_CATEGORY_NAME), false);

  const buyerCats = getCategories({ includeOther: true });
  assert.equal(buyerCats[buyerCats.length - 1], OTHER_CATEGORY_NAME);

  const suspSubs = getSubcategories('عفشة ودركسيون', { includeOther: true });
  assert.equal(suspSubs[suspSubs.length - 1], OTHER_PART_NAME);

  const otherSubs = getSubcategories(OTHER_CATEGORY_NAME, { includeOther: true });
  assert.deepEqual(otherSubs, [OTHER_PART_NAME]);

  assert.equal(isValidCategory(OTHER_CATEGORY_NAME), true);
  assert.equal(isValidSubcategory(OTHER_CATEGORY_NAME, OTHER_PART_NAME), true);
  assert.equal(isValidSubcategory('عفشة ودركسيون', OTHER_PART_NAME), true);
  assert.equal(getCategoryRecord(OTHER_CATEGORY_NAME)?.name_en, 'Other');
  assert.equal(getPartRecord(OTHER_PART_NAME, 'عفشة ودركسيون')?.name_en, 'Other');

  const resolved = resolveLegacyCategoryAndPart('عفشة ودركسيون', 'أخرى');
  assert.equal(resolved.category, 'عفشة ودركسيون');
  assert.equal(resolved.subcategory, 'أخرى');
});

test('Nested vehicle search includes جنوط and أخرى and completes without Engine CC', () => {
  const catStep = getNestedOptionsForStep('category', { make: 'toyota', model: 'corolla', year: '2020' }, '', 'ar');
  const catItems = catStep.groups[0].items;
  assert.equal(catItems[catItems.length - 1].value, 'أخرى');

  const splitCatStep = getNestedOptionsForStep('category', {}, '', 'ar', { requireYearForCategory: false });
  const splitCatItems = splitCatStep.groups[0].items;
  assert.equal(splitCatItems[splitCatItems.length - 1].value, 'أخرى');

  const bodyPartStep = getNestedOptionsForStep('part', { make: 'toyota', model: 'corolla', year: '2020', category: 'صاج وأجزاء خارجية' }, '', 'ar');
  const bodyItems = bodyPartStep.groups[0].items;
  assert.ok(bodyItems.some((item) => item.value === 'جنوط' && item.isLeaf === true));
  assert.equal(bodyItems[bodyItems.length - 1].value, 'أخرى');
  assert.equal(bodyItems[bodyItems.length - 1].isLeaf, true);

  const otherPartStep = getNestedOptionsForStep('part', { make: 'toyota', model: 'corolla', year: '2020', category: 'أخرى' }, '', 'ar');
  assert.equal(otherPartStep.groups[0].items.length, 1);
  assert.equal(otherPartStep.groups[0].items[0].value, 'أخرى');

  assert.equal(
    isNestedSearchComplete({ make: 'toyota', model: 'corolla', year: '2020', category: 'صاج وأجزاء خارجية', part: 'جنوط' }),
    true
  );
  assert.equal(
    isNestedSearchComplete({ make: 'toyota', model: 'corolla', year: '2020', category: 'أخرى', part: 'أخرى' }),
    true
  );
});

test('filterParts, computeCategoryCounts, and product card handle جنوط and أخرى listings properly', () => {
  const listings = [
    {
      id: 'rim-1',
      make: 'hyundai',
      model: 'elantra',
      year: '2018',
      category: 'صاج وأجزاء خارجية',
      subcategory: 'جنوط',
      partName: 'جنوط سبور 16',
      price: 8500
    },
    {
      id: 'other-1',
      make: 'toyota',
      model: 'corolla',
      year: '2020',
      category: 'أخرى',
      subcategory: 'أخرى',
      partName: 'غطاء محرك بلاستيك مخصص',
      price: 900
    },
    {
      id: 'other-2',
      make: 'toyota',
      model: 'corolla',
      year: '2020',
      category: 'عفشة ودركسيون',
      subcategory: 'أخرى',
      partName: 'مسمار توازن خلفي معدل',
      price: 450
    }
  ];

  const rimMatches = filterParts(listings, { category: 'صاج وأجزاء خارجية', part: 'جنوط' });
  assert.deepEqual(rimMatches.map((l) => l.id), ['rim-1']);

  const otherCatMatches = filterParts(listings, { category: 'أخرى', part: 'أخرى' });
  assert.deepEqual(otherCatMatches.map((l) => l.id), ['other-1']);

  const suspOtherMatches = filterParts(listings, { category: 'عفشة ودركسيون', part: 'أخرى' });
  assert.deepEqual(suspOtherMatches.map((l) => l.id), ['other-2']);

  const { counts } = computeCategoryCounts(listings);
  assert.equal(counts.get('صاج وأجزاء خارجية'), 1);
  assert.equal(counts.get('عفشة ودركسيون'), 1);
  assert.equal(counts.get('أخرى'), 1);

  const cardHtml = renderMarketplaceProductCard(listings[1], { lang: 'ar' });
  assert.ok(cardHtml.includes('غطاء محرك بلاستيك مخصص'));
  assert.ok(cardHtml.includes('أخرى'));
});

test('Seller product creation form includes custom part name input for أخرى and English translations exist', async () => {
  const creationHtml = await readFile(new URL('../seller_product_creation/code.html', import.meta.url), 'utf8');
  assert.ok(creationHtml.includes('id="create-custom-part-wrap"'));
  assert.ok(creationHtml.includes('id="create-custom-part-name"'));
  assert.ok(creationHtml.includes('placeholder="اكتب اسم القطعة بالتفصيل..."'));
  assert.ok(creationHtml.includes('اسم القطعة المخصص'));

  const enLocale = JSON.parse(await readFile(new URL('../locales/en.json', import.meta.url), 'utf8'));
  assert.equal(enLocale['جنوط'], 'Rims');
  assert.equal(enLocale['أخرى'], 'Other');
  assert.equal(enLocale['اسم القطعة المخصص'], 'Custom Part Name');
});
