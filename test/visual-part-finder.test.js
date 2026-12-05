import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

import {
  CATALOG_CATEGORIES,
  getPartRecord
} from '../product-categories.js';
import {
  FULL_CAR_DIAGRAM_ID,
  VISUAL_DIAGRAMS,
  getBuiltInDiagram,
  getBuiltInDiagramIds,
  getUnpinnedCategoryParts,
  hasBuiltInCategoryDiagram,
  validateBuiltInDiagramsAgainstCatalog
} from '../src/data/visualDiagrams.js';
import {
  buildMarketplaceBrowseUrl,
  buildSellerAddPartUrl,
  computeVisualFinderAvailability,
  getMatchingListingsForPart,
  parseVisualFinderUrlState,
  serializeVisualFinderUrlState
} from '../src/lib/visual-diagrams.js';
import { renderMarketplaceProductCard } from '../src/lib/product-card.js';
import { createApp } from '../server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const ALL_DIAGRAM_FILES = [
  'full-car.jpg',
  'engine.jpg',
  'suspension.jpg',
  'brakes.jpg',
  'cooling.jpg',
  'ac.jpg',
  'electrical.jpg',
  'body.jpg',
  'lights.jpg',
  'interior.jpg',
  'fuel.jpg'
];

test('Static built-in cutaway diagram assets exist in /public/diagrams/', () => {
  for (const filename of ALL_DIAGRAM_FILES) {
    const filePath = path.join(ROOT, 'public', 'diagrams', filename);
    assert.equal(fs.existsSync(filePath), true, `Expected ${filename} in /public/diagrams/`);
    assert.ok(fs.statSync(filePath).size > 50_000, `${filename} should be a real high-res image`);
  }
});

test('Built-in visualDiagrams config passes 100% catalog integrity with zero duplicated part arrays', () => {
  const warnings = validateBuiltInDiagramsAgainstCatalog();
  assert.deepEqual(warnings, []);

  const expectedDiagramIds = [FULL_CAR_DIAGRAM_ID, ...CATALOG_CATEGORIES.map((c) => c.id)].sort();
  assert.deepEqual(getBuiltInDiagramIds().sort(), expectedDiagramIds);

  // Level 1: Full Car maps all 10 catalog categories with valid (pinX, pinY, labelX, labelY)
  const fullCar = getBuiltInDiagram(FULL_CAR_DIAGRAM_ID, { includeConsumables: true });
  assert.equal(fullCar.imageUrl, '/diagrams/full-car.jpg');
  assert.equal(fullCar.pins.length, CATALOG_CATEGORIES.length);
  for (const pin of fullCar.pins) {
    assert.ok(pin.name_ar && pin.name_en, 'Label must resolve dynamically from catalog');
    assert.ok(pin.pinX >= 0 && pin.pinX <= 100 && pin.pinY >= 0 && pin.pinY <= 100);
    assert.ok(pin.labelX >= 0 && pin.labelX <= 100 && pin.labelY >= 0 && pin.labelY <= 100);
    assert.ok(Array.isArray(pin.hitZones) && pin.hitZones.length > 0, `Full car pin ${pin.id} must include hitZones`);
  }

  // Verify exterior body renders on bottom layer (1), cabin on middle layer (2), mechanical on top layer (3)
  const bodyPin = fullCar.pins.find((p) => p.categoryId === 'body_exterior');
  const cabinPin = fullCar.pins.find((p) => p.categoryId === 'interior_cabin');
  const enginePin = fullCar.pins.find((p) => p.categoryId === 'engine_transmission_drivetrain');
  assert.equal(bodyPin.hitLayer, 1);
  assert.equal(cabinPin.hitLayer, 2);
  assert.equal(enginePin.hitLayer, 3);
  assert.equal(enginePin.hitZones.length, 4);
  assert.ok(enginePin.hitZones.some((z) => z.subLabel === 'عمود كردان'));
  assert.ok(enginePin.hitZones.some((z) => z.subLabel === 'دفرنسيل وكارونة'));

  // Every one of the 10 marketplace categories has a built-in Level 2 cutaway diagram with valid pins + hitZones
  for (const cat of CATALOG_CATEGORIES) {
    assert.equal(hasBuiltInCategoryDiagram(cat.id), true, `Expected built-in diagram for ${cat.id}`);
    const diagAll = getBuiltInDiagram(cat.id, { includeConsumables: true });
    assert.ok(diagAll && diagAll.imageUrl.startsWith('/diagrams/'), `Diagram ${cat.id} must have /diagrams/ imageUrl`);
    assert.ok(diagAll.pins.length > 0, `Diagram ${cat.id} must have at least one pin`);
    for (const pin of diagAll.pins) {
      assert.ok(pin.name_ar && pin.name_en, `Pin ${pin.id} in ${cat.id} must resolve labels from catalog`);
      assert.ok(pin.pinX >= 0 && pin.pinX <= 100 && pin.pinY >= 0 && pin.pinY <= 100);
      assert.ok(pin.labelX >= 0 && pin.labelX <= 100 && pin.labelY >= 0 && pin.labelY <= 100);
      assert.ok(Array.isArray(pin.hitZones) && pin.hitZones.length > 0, `Pin ${pin.id} in ${cat.id} must have hitZones`);
    }
  }

  // Level 2: Engine has 15 pins when consumables included, 14 when SHOW_CONSUMABLES=false (hides timing_belt)
  const engineAll = getBuiltInDiagram('engine_transmission_drivetrain', { includeConsumables: true });
  assert.equal(engineAll.imageUrl, '/diagrams/engine.jpg');
  assert.equal(engineAll.pins.length, 15);
  assert.ok(engineAll.pins.some((p) => p.partId === 'timing_belt' && p.name_ar === 'سير كاتينة'));

  const engineNoConsumables = getBuiltInDiagram('engine_transmission_drivetrain', { includeConsumables: false });
  assert.equal(engineNoConsumables.pins.length, 14);
  assert.equal(engineNoConsumables.pins.some((p) => p.partId === 'timing_belt'), false);

  // Unpinned sub-parts for Engine: موتور كامل + كربراتير
  const engineUnpinned = getUnpinnedCategoryParts('engine_transmission_drivetrain', { includeConsumables: false });
  assert.deepEqual(engineUnpinned.map((p) => p.id).sort(), ['carburetor', 'complete_engine']);

  // Level 2: Suspension has 13 pins + 3 unpinned sub-parts
  const susp = getBuiltInDiagram('suspension_steering', { includeConsumables: false });
  assert.equal(susp.imageUrl, '/diagrams/suspension.jpg');
  assert.equal(susp.pins.length, 13);

  const suspUnpinned = getUnpinnedCategoryParts('suspension_steering', { includeConsumables: false });
  assert.deepEqual(
    suspUnpinned.map((p) => p.id).sort(),
    ['complete_steering_column', 'complete_strut_assembly', 'steering_gearbox']
  );

  // Newly added 8 categories cover 100% of their catalog parts on the diagram (0 unpinned)
  for (const catId of [
    'brakes',
    'cooling_system',
    'air_conditioning',
    'electrical_controls',
    'body_exterior',
    'lights_mirrors',
    'interior_cabin',
    'fuel_filters'
  ]) {
    assert.deepEqual(
      getUnpinnedCategoryParts(catId, { includeConsumables: true }),
      [],
      `All parts in ${catId} should be pinned directly on its diagram`
    );
  }

  // Consumable filtering applies automatically to newly added diagrams (e.g. brakes hides brake_pads, fuel hides filters)
  const brakesAll = getBuiltInDiagram('brakes', { includeConsumables: true });
  const brakesNoConsumables = getBuiltInDiagram('brakes', { includeConsumables: false });
  assert.equal(brakesAll.pins.length, 5);
  assert.equal(brakesNoConsumables.pins.length, 4);
  assert.equal(brakesNoConsumables.pins.some((p) => p.partId === 'brake_pads'), false);

  const fuelAll = getBuiltInDiagram('fuel_filters', { includeConsumables: true });
  const fuelNoConsumables = getBuiltInDiagram('fuel_filters', { includeConsumables: false });
  assert.equal(fuelAll.pins.length, 5);
  assert.equal(fuelNoConsumables.pins.length, 2);

  assert.ok(VISUAL_DIAGRAMS.full_car);
});

test('Live availability counts & Level 3 smart set matching sync with active vehicle filter', () => {
  const sampleListings = [
    {
      id: 'L1',
      status: 'approved',
      isAvailable: true,
      make: 'hyundai',
      model: 'elantra',
      year: '2018',
      category: 'فوانيس ومرايات',
      subcategory: 'كشاف أمامي',
      position: 'right',
      partName: 'كشاف أمامي يمين النترا 2018',
      price: 3800,
      sellerName: 'المتحدة استيراد'
    },
    {
      id: 'L2',
      status: 'approved',
      isAvailable: true,
      make: 'hyundai',
      model: 'elantra',
      year: '2018',
      category: 'فوانيس ومرايات',
      subcategory: 'كشاف أمامي',
      position: 'pair',
      partName: 'طقم كشافات أمامي النترا 2018',
      price: 7200,
      sellerName: 'الحرمين'
    },
    {
      id: 'L3',
      status: 'approved',
      isAvailable: true,
      make: 'toyota',
      model: 'corolla',
      year: '2020',
      category: 'محرك وفتيس ونقل حركة',
      subcategory: 'سير كاتينة',
      partName: 'سير كاتينة كورولا 2020',
      price: 1100,
      sellerName: 'أوتو ستار'
    },
    {
      id: 'L4',
      status: 'approved',
      isAvailable: true,
      make: 'toyota',
      model: 'corolla',
      year: '2020',
      category: 'عفشة ودركسيون',
      subcategory: 'مساعد',
      position: 'front_left',
      partName: 'مساعد أمامي شمال كورولا 2020',
      price: 2100,
      sellerName: 'أوتو ستار'
    }
  ];

  // Consumables hidden: timing_belt (L3) is excluded from counts
  const availNoConsumables = computeVisualFinderAvailability(sampleListings, {}, { includeConsumables: false });
  assert.equal(availNoConsumables.totalMatchingListings, 3);
  assert.equal(availNoConsumables.categoryCounts.engine_transmission_drivetrain, 0);
  assert.equal(availNoConsumables.partCounts.timing_belt, 0);
  assert.equal(availNoConsumables.categoryCounts.lights_mirrors, 2);
  assert.equal(availNoConsumables.categoryCounts.suspension_steering, 1);

  // Filtered by Hyundai Elantra 2018
  const elantraAvail = computeVisualFinderAvailability(
    sampleListings,
    { make: 'hyundai', model: 'elantra', year: '2018' },
    { includeConsumables: false }
  );
  assert.equal(elantraAvail.totalMatchingListings, 2);
  assert.equal(elantraAvail.categoryCounts.lights_mirrors, 2);
  assert.equal(elantraAvail.categoryCounts.suspension_steering, 0);

  // Level 3 smart set matching: exact right above compatible pair
  const matched = getMatchingListingsForPart(sampleListings, {
    categoryId: 'lights_mirrors',
    partId: 'headlight',
    position: 'right',
    make: 'hyundai',
    model: 'elantra',
    year: '2018',
    limit: 6
  });
  assert.equal(matched.totalCount, 2);
  assert.equal(matched.exactCount, 1);
  assert.equal(matched.compatibleSetCount, 1);
  assert.equal(matched.items[0].id, 'L1');
  assert.equal(matched.items[1].id, 'L2');

  const cardHtml = renderMarketplaceProductCard(matched.items[0], { lang: 'ar', variant: 'compact' });
  assert.ok(cardHtml.includes('/product_info_page?id=L1'));
  assert.ok(cardHtml.includes('كشاف أمامي يمين النترا 2018'));
});

test('URL state serialization and browse/seller deep links round-trip cleanly', () => {
  const shock = getPartRecord('shock_absorber', 'suspension_steering');
  assert.ok(shock);

  const qs = serializeVisualFinderUrlState({
    categoryId: 'suspension_steering',
    partId: 'shock_absorber',
    position: 'front_left',
    make: 'toyota',
    model: 'corolla',
    year: '2020'
  });
  const parsed = parseVisualFinderUrlState(qs, { includeConsumables: false });
  assert.equal(parsed.categoryId, 'suspension_steering');
  assert.equal(parsed.partId, 'shock_absorber');
  assert.equal(parsed.position, 'front_left');
  assert.equal(parsed.make, 'toyota');
  assert.equal(parsed.model, 'corolla');
  assert.equal(parsed.year, '2020');

  const browseUrl = buildMarketplaceBrowseUrl(parsed);
  assert.ok(browseUrl.startsWith('/listing_page?'));
  assert.ok(browseUrl.includes('make=toyota'));
  assert.ok(browseUrl.includes('partId=shock_absorber'));
  assert.ok(browseUrl.includes('position=front_left'));

  const sellerUrl = buildSellerAddPartUrl(parsed);
  assert.ok(sellerUrl.startsWith('/seller_product_creation?'));
  assert.ok(sellerUrl.includes('categoryId=suspension_steering'));
  assert.ok(sellerUrl.includes('partId=shock_absorber'));
});

test('Admin upload tab/routes are completely removed and static /diagrams/*.jpg + /explorer work', async () => {
  // Confirm Admin Upload UI & obsolete files are completely gone
  assert.equal(fs.existsSync(path.join(ROOT, 'src', 'lib', 'admin-visual-diagrams.js')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'supabase', 'migrations', '020_visual_diagrams.sql')), false);

  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin', 'code.html'), 'utf8');
  assert.equal(adminHtml.includes('data-admin-tab="visual-diagrams"'), false);
  assert.equal(adminHtml.includes('admin-visual-diagrams-root'), false);
  assert.equal(/[\u0600-\u06FF]/.test(adminHtml), false, '/admin/code.html must stay strictly English-only');

  const app = createApp({ env: { NODE_ENV: 'test' } });
  await withServer(app, async (baseUrl) => {
    // Built-in static diagram images serve 200 OK
    for (const file of ALL_DIAGRAM_FILES) {
      const imgRes = await fetch(`${baseUrl}/diagrams/${file}`);
      assert.equal(imgRes.status, 200, `/diagrams/${file} should return 200`);
      assert.ok((imgRes.headers.get('content-type') || '').includes('image/jpeg'));
    }

    // Disallowed diagram filenames return 404
    const badImg = await fetch(`${baseUrl}/diagrams/not-allowed.jpg`);
    assert.equal(badImg.status, 404);

    // Static config module serves 200 OK
    const cfgRes = await fetch(`${baseUrl}/src/data/visualDiagrams.js`);
    assert.equal(cfgRes.status, 200);

    // Removed Admin Visual Diagrams API routes no longer exist (404)
    const oldApiRes = await fetch(`${baseUrl}/api/visual-diagrams`);
    assert.equal(oldApiRes.status, 404);

    // Buyer Visual Car Explorer page serves Spark-to-Wheels SVG leader-line UI
    const pageRes = await fetch(`${baseUrl}/explorer`);
    assert.equal(pageRes.status, 200);
    const html = await pageRes.text();
    assert.ok(html.includes('استكشف السيارة تفاعلياً'));
    assert.ok(html.includes('#F7F3E9'));
    assert.ok(html.includes('#2B6CB0'));
    assert.ok(html.includes('vpf-leader-line'));
    assert.ok(html.includes('/visual-finder-ui.js'));
  });
});
