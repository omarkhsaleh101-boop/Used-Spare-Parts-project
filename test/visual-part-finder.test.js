import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  CATALOG_CATEGORIES,
  getPartRecord
} from '../src/shared/lib/product-categories.js';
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
} from '../src/features/visual-finder/visual-diagrams.js';
import { renderMarketplaceProductCard } from '../src/features/listings/product-card.js';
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

test('Diagram plates are deduplicated: no byte-identical files, every imageUrl exists', () => {
  const hashes = new Map();
  for (const filename of ALL_DIAGRAM_FILES) {
    const bytes = fs.readFileSync(path.join(ROOT, 'public', 'diagrams', filename));
    const hash = crypto.createHash('md5').update(bytes).digest('hex');
    assert.equal(hashes.has(hash), false, `${filename} duplicates ${hashes.get(hash)}`);
    hashes.set(hash, filename);
  }
  for (const diagram of Object.values(VISUAL_DIAGRAMS)) {
    const filename = String(diagram.imageUrl || '').replace('/diagrams/', '');
    assert.ok(ALL_DIAGRAM_FILES.includes(filename), `${diagram.id} imageUrl ${diagram.imageUrl} must be a shipped plate`);
  }
});

test('Explorer part click shows no blue highlight box (red selection + keyboard focus ring only)', () => {
  const finderHtml = fs.readFileSync(path.join(ROOT, 'visual_finder', 'code.html'), 'utf8');
  const finderUi = fs.readFileSync(path.join(ROOT, 'src', 'features', 'visual-finder', 'visual-finder-ui.js'), 'utf8');
  // Browser-default blue outline around the clicked SVG region is disabled.
  assert.match(finderHtml, /\.vpf-hit-zone \{[\s\S]*?outline: none;/);
  assert.match(finderHtml, /\.vpf-hit-zone:focus \{\s*outline: none;/);
  // No blue hover stroke on board hit zones and no blue focus ring on labels.
  assert.doesNotMatch(finderHtml, /\.vpf-hit-zone--board:hover \{[^}]*#2B6CB0/);
  assert.doesNotMatch(finderUi, /focus-visible:ring-\[#2B6CB0\]/);
  // Selection feedback and keyboard focus visibility remain (red).
  assert.match(finderHtml, /\.vpf-hit-zone\.is-active \{[^}]*stroke: #DC2626;/);
  assert.match(finderUi, /focus-visible:ring-2 focus-visible:ring-\[#DC2626\]/);
  // Modal opening on part click is unchanged.
  assert.match(finderUi, /openPartDrawer\(partId, '', \{ fromDiagramPin: true \}\)/);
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
  const suspPin = fullCar.pins.find((p) => p.categoryId === 'suspension_steering');
  assert.equal(bodyPin.hitLayer, 1);
  assert.equal(cabinPin.hitLayer, 2);
  assert.equal(enginePin.hitLayer, 3);
  assert.equal(enginePin.hitZones.length, 5);
  assert.ok(enginePin.hitZones.some((z) => z.subLabel === 'عمود كردان'));
  assert.ok(enginePin.hitZones.some((z) => z.subLabel === 'دفرنسيل وكارونة'));
  assert.ok(enginePin.hitZones.some((z) => z.subLabel === 'شكمان وعادم'));
  assert.ok(suspPin.hitZones.some((z) => z.subLabel === 'مقص أمامي'));
  assert.ok(suspPin.hitZones.some((z) => z.subLabel === 'اسكترا وتيش دركسيون'));

  // Every one of the 10 marketplace categories has a built-in Level 2 cutaway diagram with valid pins + hitZones
  for (const cat of CATALOG_CATEGORIES) {
    assert.equal(hasBuiltInCategoryDiagram(cat.id), true, `Expected built-in diagram for ${cat.id}`);
    const diagAll = getBuiltInDiagram(cat.id, { includeConsumables: true });
    assert.ok(
      diagAll && diagAll.imageUrl.startsWith('/diagrams/'),
      `Diagram ${cat.id} must have a valid /diagrams/ imageUrl`
    );
    assert.ok(diagAll.pins.length > 0, `Diagram ${cat.id} must have at least one pin`);
    for (const pin of diagAll.pins) {
      assert.ok(pin.name_ar && pin.name_en, `Pin ${pin.id} in ${cat.id} must resolve labels from catalog`);
      assert.ok(pin.pinX >= 0 && pin.pinX <= 100 && pin.pinY >= 0 && pin.pinY <= 100);
      assert.ok(pin.labelX >= 0 && pin.labelX <= 100 && pin.labelY >= 0 && pin.labelY <= 100);
      assert.ok(Array.isArray(pin.hitZones) && pin.hitZones.length > 0, `Pin ${pin.id} in ${cat.id} must have hitZones`);
    }
  }

  // Level 2: Engine has 16 pins when consumables included (including camshaft & flywheel; automatic + manual transmission unified into 1 pin), 15 when SHOW_CONSUMABLES=false
  const engineAll = getBuiltInDiagram('engine_transmission_drivetrain', { includeConsumables: true });
  assert.equal(engineAll.imageUrl, '/diagrams/engine.jpg');
  assert.equal(engineAll.pins.length, 16);
  assert.ok(engineAll.pins.some((p) => p.partId === 'timing_belt' && p.name_ar === 'سير كاتينة'));
  assert.ok(engineAll.pins.some((p) => p.id === 'eng_camshaft' && p.partId === 'camshaft' && p.name_ar === 'عمود كامات'));
  assert.ok(engineAll.pins.some((p) => p.id === 'eng_flywheel' && p.partId === 'flywheel' && p.name_ar === 'تيرس فولام'));
  const transPin = engineAll.pins.find((p) => p.id === 'eng_transmission');
  assert.ok(transPin, 'Engine diagram should expose one unified Transmission pin');
  assert.equal(transPin.name_ar, 'فتيس');
  assert.equal(transPin.name_en, 'Transmission');
  assert.deepEqual([...transPin.variantPartIds], ['automatic_transmission', 'manual_transmission']);

  const engineNoConsumables = getBuiltInDiagram('engine_transmission_drivetrain', { includeConsumables: false });
  assert.equal(engineNoConsumables.pins.length, 15);
  assert.equal(engineNoConsumables.pins.some((p) => p.partId === 'timing_belt'), false);

  // Unpinned sub-parts for Engine (parts not visibly drawn on the engine cutaway)
  const engineUnpinned = getUnpinnedCategoryParts('engine_transmission_drivetrain', { includeConsumables: false });
  assert.deepEqual(
    engineUnpinned.map((p) => p.id).sort(),
    ['air_filter_housing', 'carburetor', 'catalytic_converter', 'complete_engine', 'muffler', 'torque_converter']
  );

  // Level 2: Suspension has 14 pins (including steering_shaft_u_joint) + 4 unpinned sub-parts
  const susp = getBuiltInDiagram('suspension_steering', { includeConsumables: false });
  assert.equal(susp.imageUrl, '/diagrams/suspension.jpg');
  assert.equal(susp.pins.length, 14);
  assert.ok(susp.pins.some((p) => p.id === 'susp_steering_shaft_u_joint' && p.partId === 'steering_shaft_u_joint'));

  const suspUnpinned = getUnpinnedCategoryParts('suspension_steering', { includeConsumables: false });
  assert.deepEqual(
    suspUnpinned.map((p) => p.id).sort(),
    ['complete_knuckle_strut_assembly', 'complete_steering_column', 'complete_strut_assembly', 'power_steering_reservoir']
  );

  // Air Conditioning pins 100% of its catalog parts (including newly added ac_lines)
  const acDiag = getBuiltInDiagram('air_conditioning', { includeConsumables: true });
  assert.equal(acDiag.pins.length, 8);
  assert.ok(acDiag.pins.some((p) => p.id === 'ac_lines' && p.partId === 'ac_lines'));
  assert.deepEqual(getUnpinnedCategoryParts('air_conditioning', { includeConsumables: true }), []);

  // Body & Exterior highlights door_hinge and Full Car includes side skirt hitZone
  assert.ok(bodyPin.hitZones.some((z) => z.subLabel === 'عتب جانبي'));
  const bodyDiag = getBuiltInDiagram('body_exterior', { includeConsumables: true });
  assert.equal(bodyDiag.pins.length, 13);
  assert.ok(bodyDiag.pins.some((p) => p.id === 'body_door_hinge' && p.partId === 'door_hinge'));

  // Interior Cabin highlights newly visible airbag, infotainment, console & sun visor pins
  const interiorDiag = getBuiltInDiagram('interior_cabin', { includeConsumables: true });
  assert.equal(interiorDiag.pins.length, 15);
  for (const expectedPinId of [
    'int_steering_wheel_airbag',
    'int_infotainment_radio',
    'int_dashboard_airbag',
    'int_sun_visors',
    'int_center_console'
  ]) {
    assert.ok(interiorDiag.pins.some((p) => p.id === expectedPinId), `Missing pin ${expectedPinId} on interior_cabin`);
  }

  // Every catalog part in every category is covered by either a diagram pin or getUnpinnedCategoryParts with zero duplicates
  for (const cat of CATALOG_CATEGORIES) {
    const diagAll = getBuiltInDiagram(cat.id, { includeConsumables: true });
    const pinnedIds = new Set();
    for (const pin of diagAll.pins) {
      if (pin.partId) pinnedIds.add(pin.partId);
      if (Array.isArray(pin.variantPartIds)) {
        for (const vId of pin.variantPartIds) pinnedIds.add(vId);
      }
    }
    const unpinnedIds = getUnpinnedCategoryParts(cat.id, { includeConsumables: true }).map((p) => p.id);
    for (const id of unpinnedIds) {
      assert.equal(pinnedIds.has(id), false, `Part ${id} in ${cat.id} should not be in both pinned and unpinned`);
    }
    const coveredCount = pinnedIds.size + unpinnedIds.length;
    assert.equal(coveredCount, cat.parts.length, `Pinned + unpinned count must equal catalog count for ${cat.id}`);
  }

  // Consumable filtering applies automatically to newly added diagrams (e.g. brakes hides brake_pads, fuel hides filters)
  const brakesAll = getBuiltInDiagram('brakes', { includeConsumables: true });
  const brakesNoConsumables = getBuiltInDiagram('brakes', { includeConsumables: false });
  assert.equal(brakesAll.pins.length, 5);
  assert.equal(brakesNoConsumables.pins.length, 4);
  assert.equal(brakesNoConsumables.pins.some((p) => p.partId === 'brake_pads'), false);

  const fuelAll = getBuiltInDiagram('fuel_filters', { includeConsumables: true });
  const fuelNoConsumables = getBuiltInDiagram('fuel_filters', { includeConsumables: false });
  assert.equal(fuelAll.imageUrl, '/diagrams/fuel.jpg');
  assert.deepEqual(
    fuelAll.pins.map((p) => p.partId),
    ['fuel_tank', 'fuel_pump', 'fuel_level_sender', 'fuel_rail', 'fuel_injectors']
  );
  assert.equal(fuelAll.pins.length, 5);
  assert.equal(fuelNoConsumables.pins.length, 5);
  assert.deepEqual(
    getUnpinnedCategoryParts('fuel_filters', { includeConsumables: true }).map((p) => p.id).sort(),
    ['air_filter', 'fuel_filter', 'oil_filter']
  );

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
    assert.ok(html.includes('#F7F7F4'));
    assert.ok(html.includes('#2B6CB0'));
    assert.ok(html.includes('vpf-leader-line'));
    assert.ok(html.includes('/src/features/visual-finder/visual-finder-ui.js'));
    assert.ok(html.includes('data-vpf-nested-vehicle-search'), '/explorer should use the single nested vehicle search form');
    assert.ok(html.includes('data-nested-search-root'), '/explorer should mount the landing-page nested dropdown widget');
    assert.equal(html.includes('vpf-vehicle-spotlight'), false, '/explorer should not include blue spotlight highlighting');
    assert.equal(html.includes('vpf-vehicle-editor-spotlight'), false, '/explorer should not include blue editor spotlight highlighting');
    assert.equal(html.includes('vpf-make-select'), false, '/explorer should not render 3 separate vehicle select boxes');
  });

  // Guard against blank position pills in Part Drawer (getPositionOptions returns .ar / .en)
  const uiJs = fs.readFileSync(path.join(ROOT, 'src', 'features', 'visual-finder', 'visual-finder-ui.js'), 'utf8');
  assert.equal(uiJs.includes('opt.label_ar'), false, 'visual-finder-ui.js must use opt.ar (not undefined opt.label_ar)');
  assert.equal(uiJs.includes('opt.label_en'), false, 'visual-finder-ui.js must use opt.en (not undefined opt.label_en)');
  assert.ok(uiJs.includes('opt.ar') && uiJs.includes('opt.en'), 'visual-finder-ui.js must render bilingual position labels');
  assert.equal(uiJs.includes('data-vpf-mobile-chips'), false, 'Mobile explorer should not render numbered chip lists below the diagram');
  assert.ok(uiJs.includes('data-vpf-rotate-overlay'), 'Mobile portrait view should prompt user to rotate phone horizontally');
  assert.ok(uiJs.includes('mountNestedVehicleSearch'), 'visual-finder-ui.js must mount the single nested vehicle dropdown');
  assert.ok(uiJs.includes('data-vpf-transmission-toggle') && uiJs.includes('data-vpf-trans-option'), 'Parts modal should include Manual/Automatic toggle for transmission');
});
