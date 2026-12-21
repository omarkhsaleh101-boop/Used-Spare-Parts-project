import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  WIZARD_STEPS, clampStep, canJumpToStep, validateWizardStep,
  buildAutoTitle, serializeDraft, parseDraft, serializeLastCar, parseLastCar,
  buildClonePrefill,
} from '../src/features/seller/creation-wizard.js';

const ROOT = process.cwd();
const read = (rel) => fs.readFile(path.join(ROOT, rel), 'utf8');

test('wizard steps are photos first, then car, part, price & warranty', () => {
  assert.deepEqual(WIZARD_STEPS.map((s) => s.key), ['photos', 'car', 'part', 'price']);
  assert.equal(clampStep(0), 1);
  assert.equal(clampStep(99), 4);
  assert.equal(canJumpToStep(2, 3), true);
  assert.equal(canJumpToStep(4, 3), false);
});

test('per-step validation focuses the first invalid field', () => {
  assert.equal(validateWizardStep(1, {}).ok, true, 'photos optional');
  assert.equal(validateWizardStep(2, {}).field, 'create-make');
  assert.equal(validateWizardStep(2, { make: 'toyota' }).field, 'create-model');
  assert.equal(validateWizardStep(2, { make: 'toyota', model: 'corolla' }).field, 'create-year');
  assert.equal(validateWizardStep(2, { make: 'toyota', model: 'corolla', year: '2015' }).ok, true);
  assert.equal(validateWizardStep(3, {}).field, 'create-category');
  assert.equal(validateWizardStep(3, { category: 'c', subcategory: 's', positionRequired: true }).field, 'create-position-pills');
  assert.equal(validateWizardStep(3, { category: 'c', subcategory: 's', isOtherPart: true }).field, 'create-custom-part-name');
  assert.equal(validateWizardStep(3, { category: 'c', subcategory: 's', countryRequired: true }).field, 'create-manufacturer-country');
  assert.equal(validateWizardStep(4, { warrantyDays: '0' }).field, 'create-warranty-days');
  assert.equal(validateWizardStep(4, { warrantyDays: '14', price: '-5' }).field, 'create-price');
  assert.equal(validateWizardStep(4, { warrantyDays: '14', price: '', quantity: '1' }).ok, true);
});

test('auto title combines part, side and car', () => {
  assert.equal(
    buildAutoTitle({ part: 'فانوس أمامي', side: 'يمين', make: 'هيونداي', model: 'إلنترا', year: '2016' }),
    'فانوس أمامي يمين هيونداي إلنترا 2016',
  );
  assert.equal(buildAutoTitle({ part: 'دينامو' }), 'دينامو');
});

test('draft round-trips without file objects and rejects junk', () => {
  const json = serializeDraft({ make: 'toyota', model: 'corolla', price: '500', photo: { name: 'x.jpg' }, step: 3 });
  const draft = parseDraft(json);
  assert.equal(draft.make, 'toyota');
  assert.equal(draft.step, 3);
  assert.equal('photo' in draft, false);
  assert.equal(parseDraft('not json'), null);
  assert.equal(parseDraft('[]'), null);
});

test('last car round-trips only with make and model', () => {
  assert.deepEqual(parseLastCar(serializeLastCar({ make: 'kia', model: 'cerato', year: '2018', engineCC: '1600' })),
    { make: 'kia', model: 'cerato', year: '2018', engineCC: '1600' });
  assert.equal(serializeLastCar({ make: 'kia' }), '');
  assert.equal(parseLastCar('{}'), null);
});

test('clone prefill strips id, photos, status and stock', () => {
  const prefill = buildClonePrefill({
    id: 'orig-1', status: 'approved', isAvailable: true, quantity: 7,
    photoUrls: ['https://example.com/a.jpg'], sellerId: 's1',
    make: 'hyundai', model: 'elantra', year: '2016', engineCC: '1600',
    category: 'lighting', subcategory: 'فانوس أمامي', position: 'right',
    partName: 'فانوس أمامي يمين', partNumber: '92101', price: 2500, warrantyDays: 14,
    partType: 'used', conditionGrade: 'good',
  });
  assert.equal('id' in prefill, false);
  assert.equal('photoUrls' in prefill, false);
  assert.equal('status' in prefill, false);
  assert.equal(prefill.quantity, '1');
  assert.equal(prefill.make, 'hyundai');
  assert.equal(prefill.price, '2500');
  assert.equal(prefill.step, 1, 'clone starts at photos step');
});

test('creation page wires wizard, clone, draft and optional collapse', async () => {
  const html = `${await read('seller_product_creation/code.html')}\n${await read('src/features/seller/seller-product-creation.page.js')}`;
  assert.match(html, /١ · الصور/);
  assert.match(html, /data-wizard-step="1"[\s\S]{0,400}صور وفيديو القطعة/);
  assert.match(html, /id="creation-wizard-next"/);
  assert.match(html, /id="creation-wizard-back"/);
  assert.match(html, /تفاصيل إضافية \(اختياري\)/);
  assert.match(html, /نفس العربية اللي فاتت؟/);
  assert.match(html, /WIZARD_CLONE_KEY/);
  assert.match(html, /localStorage\.removeItem\(WIZARD_DRAFT_KEY\)/);
  // Submit payload is the existing createListing shape with no original id.
  assert.match(html, /await createListing\(newListing\)/);
  assert.doesNotMatch(html, /newListing\.id\s*=/);
});

test('dashboard offers clone listing action', async () => {
  const html = `${await read('seller_dashboard/code.html')}\n${await read('src/features/seller/dashboard/inventory-table.js')}`;
  assert.match(html, /data-action="clone-listing"/);
  assert.match(html, /كرر الإعلان/);
  assert.match(html, /buildClonePrefill\(item\)/);
});
