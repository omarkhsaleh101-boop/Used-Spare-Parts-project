import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createApp, resolveCacheControl } from '../server.js';
import {
  buildMarketplaceSupplyIndex,
  buildSupplyModerationCsv,
  filterAndSortSupplyRows,
  formatYearRanges,
  parseListingYears
} from '../src/features/admin/supply-moderation.js';

function startTestServer(app) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise(res => server.close(res))
      });
    });
    server.on('error', reject);
  });
}

test('parseListingYears handles single years, ranges, Arabic numerals, lists, and clamping', () => {
  assert.deepEqual(parseListingYears('2023'), [2023]);
  assert.deepEqual(parseListingYears('2018-2021'), [2018, 2019, 2020, 2021]);
  assert.deepEqual(parseListingYears('2021 – 2019'), [2019, 2020, 2021]);
  assert.deepEqual(parseListingYears('٢٠٢٠ - ٢٠٢٢'), [2020, 2021, 2022]);
  assert.deepEqual(parseListingYears('2017, 2019 / 2022'), [2017, 2019, 2022]);
  assert.deepEqual(parseListingYears('2025-2035'), [2025, 2026, 2027]);
  assert.deepEqual(parseListingYears(''), []);
});

test('formatYearRanges compresses consecutive years into clean spans', () => {
  assert.equal(formatYearRanges([2015, 2016, 2017, 2020, 2022, 2023]), '2015-2017, 2020, 2022-2023');
  assert.equal(formatYearRanges([2024]), '2024');
  assert.equal(formatYearRanges([]), '');
});

test('buildMarketplaceSupplyIndex accurately classifies covered, low, and zero-seller gap models', () => {
  const sellers = [
    { id: 's1', storeName: 'Cairo Original Auto', phone: '01000000001', governorate: 'Cairo', isVerified: true, isSuspended: false },
    { id: 's2', storeName: 'Giza Spare Parts', phone: '01000000002', governorate: 'Giza', isVerified: false, isSuspended: false },
    { id: 's3', storeName: 'Suspended Trader', phone: '01000000003', governorate: 'Alexandria', isVerified: true, isSuspended: true }
  ];

  const listings = [
    // Nissan Sunny N17 -> 2 active sellers, 3 active parts -> Covered
    { id: 'l1', seller_id: 's1', make: 'Nissan', model: 'Sunny N17', year: '2018-2022', category: 'محرك', status: 'approved', is_available: true, quantity: 4 },
    { id: 'l2', seller_id: 's1', make: 'نيسان', model: 'صني N17', year: '2023', category: 'فرامل', status: 'approved', is_available: true, quantity: 2 },
    { id: 'l3', seller_id: 's2', make: 'nissan', model: 'sunny_n17', year: '2024-2026', category: 'عفشة', status: 'approved', is_available: true, quantity: 3 },
    // Hyundai Elantra HD -> 1 active seller, 2 active parts -> Low Supply
    { id: 'l4', seller_id: 's1', make: 'Hyundai', model: 'Elantra HD', year: '2019-2021', category: 'كهرباء', status: 'approved', is_available: true, quantity: 1 },
    { id: 'l5', seller_id: 's1', make: 'Hyundai', model: 'Elantra HD', year: '2022', category: 'فرامل', status: 'approved', is_available: true, quantity: 2 },
    // Pending listing for Kia Sportage -> still a Gap (0 active sellers) with pendingPartsCount = 1
    { id: 'l6', seller_id: 's2', make: 'Kia', model: 'Sportage', year: '2023', category: 'تكييف', status: 'pending', is_available: true, quantity: 1 },
    // Suspended seller listing for Hyundai Verna -> must NOT count as active live supply
    { id: 'l7', seller_id: 's3', make: 'Hyundai', model: 'Verna', year: '2015-2019', category: 'محرك', status: 'approved', is_available: true, quantity: 5 },
    // Uncatalogued custom model -> preserved with inCatalog: false
    { id: 'l8', seller_id: 's1', make: 'Toyota', model: 'Custom Prototype X', year: '2024', category: 'محرك', status: 'approved', is_available: true, quantity: 1 }
  ];

  const customRequests = [
    { id: 'r1', car_details: 'Hyundai Verna 2018', status: 'pending' },
    { id: 'r2', car_details: 'نيسان صني N17 2021', status: 'fulfilled' }
  ];

  const index = buildMarketplaceSupplyIndex({
    listings,
    sellers,
    customRequests,
    targetYearStart: 2015,
    targetYearEnd: 2026
  });

  assert.ok(index.summary.totalCatalogModels > 500, 'Should cover full Egyptian catalog');
  assert.equal(index.summary.uncataloguedModels, 1);
  assert.equal(index.summary.healthyModels, 1);
  assert.equal(index.summary.lowSupplyModels, 1);
  assert.equal(index.summary.coveredModels, 2);
  assert.equal(index.summary.gapModels, index.summary.totalCatalogModels - 2);
  assert.equal(index.summary.totalActiveParts, 6);
  assert.equal(index.summary.totalPendingParts, 1);
  assert.equal(index.summary.activeSellersWithInventory, 2);

  const sunny = index.rows.find(r => r.key === 'nissan:sunny_n17');
  assert.ok(sunny);
  assert.equal(sunny.supplyStatus, 'covered');
  assert.equal(sunny.activeSellerCount, 2);
  assert.equal(sunny.verifiedSellerCount, 1);
  assert.equal(sunny.activePartsCount, 3);
  assert.equal(sunny.activeStockUnits, 9);
  assert.equal(sunny.coveredYearsLabel, '2018-2026');
  assert.equal(sunny.missingTargetYearsLabel, '2015-2017');
  assert.equal(sunny.demandRequestsCount, 1);
  assert.equal(sunny.openDemandRequestsCount, 0);

  const elantra = index.rows.find(r => r.key === 'hyundai:elantra_hd');
  assert.ok(elantra);
  assert.equal(elantra.supplyStatus, 'low');
  assert.equal(elantra.activeSellerCount, 1);
  assert.equal(elantra.activePartsCount, 2);

  const verna = index.rows.find(r => r.key === 'hyundai:verna');
  assert.ok(verna);
  assert.equal(verna.supplyStatus, 'gap', 'Suspended seller listing must not mark model covered');
  assert.equal(verna.activeSellerCount, 0);
  assert.equal(verna.demandRequestsCount, 1);
  assert.equal(verna.openDemandRequestsCount, 1);

  const uncat = index.rows.find(r => !r.inCatalog);
  assert.ok(uncat);
  assert.equal(uncat.makeName, 'Toyota');
  assert.equal(uncat.modelName, 'Custom Prototype X');
  assert.equal(uncat.activePartsCount, 1);
});

test('filterAndSortSupplyRows filters by gap, scope, missing year, search, and sorts accurately', () => {
  const index = buildMarketplaceSupplyIndex({
    sellers: [
      { id: 's1', storeName: 'Delta Parts', isVerified: true, isSuspended: false },
      { id: 's2', storeName: 'Nile Motors', isVerified: true, isSuspended: false }
    ],
    listings: [
      { id: 'l1', seller_id: 's1', make: 'Nissan', model: 'Sunny N17', year: '2020-2024', status: 'approved', is_available: true, quantity: 2 },
      { id: 'l2', seller_id: 's2', make: 'Nissan', model: 'Sunny N17', year: '2024-2025', status: 'approved', is_available: true, quantity: 1 },
      { id: 'l3', seller_id: 's2', make: 'Nissan', model: 'Sunny N17', year: '2024', status: 'approved', is_available: true, quantity: 1 }
    ],
    customRequests: [
      { id: 'r1', car_details: 'Hyundai Verna 2017', status: 'pending' }
    ]
  });

  // Missing year 2024 excludes Sunny N17 (which covers 2024)
  const missing2024 = filterAndSortSupplyRows(index.rows, {
    makeSlug: 'nissan',
    missingYear: '2024'
  });
  assert.ok(missing2024.every(r => r.key !== 'nissan:sunny_n17'));

  // Missing year 2026 includes Sunny N17 (which only covers 2020-2025)
  const missing2026 = filterAndSortSupplyRows(index.rows, {
    makeSlug: 'nissan',
    missingYear: '2026'
  });
  assert.ok(missing2026.some(r => r.key === 'nissan:sunny_n17'));

  // Popular scope only returns Top 12 makes
  const popularGaps = filterAndSortSupplyRows(index.rows, {
    status: 'gap',
    scope: 'popular'
  });
  assert.ok(popularGaps.length > 0);
  assert.ok(popularGaps.every(r => r.isPopularMake && r.supplyStatus === 'gap'));
  // Buyer-demanded gap (Hyundai Verna) should float to the top in gaps_first sort
  assert.equal(popularGaps[0].key, 'hyundai:verna');

  // Arabic search matches English catalog row
  const arabicHit = filterAndSortSupplyRows(index.rows, { search: 'صني N17' });
  assert.equal(arabicHit.length, 1);
  assert.equal(arabicHit[0].key, 'nissan:sunny_n17');

  // Most parts sort puts Sunny N17 first
  const byParts = filterAndSortSupplyRows(index.rows, { sort: 'most_parts' });
  assert.equal(byParts[0].key, 'nissan:sunny_n17');
});

test('buildSupplyModerationCsv exports UTF-8 BOM and neutralizes CSV formula injection', () => {
  const csv = buildSupplyModerationCsv([
    {
      makeName: '=CMD()',
      modelName: '+Corolla',
      isPopularMake: true,
      inCatalog: true,
      supplyStatus: 'gap',
      activeSellerCount: 0,
      verifiedSellerCount: 0,
      activePartsCount: 0,
      pendingPartsCount: 0,
      activeStockUnits: 0,
      demandRequestsCount: 2,
      coveredYearsLabel: '',
      missingTargetYearsLabel: '2015-2026',
      unspecifiedYearActiveParts: 0,
      recommendedAction: '@Recruit seller'
    }
  ]);

  assert.ok(csv.startsWith('\uFEFFMake,Model,'));
  assert.ok(csv.includes("'=CMD()"));
  assert.ok(csv.includes("'+Corolla"));
  assert.ok(csv.includes("'@Recruit seller"));
});

test('admin panel HTML wires Supply Moderation tab strictly in English and server serves module with no-cache', async () => {
  const html = await readFile(new URL('../admin/code.html', import.meta.url), 'utf8');
  assert.match(html, /data-admin-tab="supply"/);
  assert.match(html, /data-admin-panel="supply"/);
  assert.match(html, /id="supply-detail-dialog"/);
  assert.match(html, /id="export-supply-csv-btn"/);
  assert.equal(/[\u0600-\u06FF]/.test(html), false, 'admin/code.html must remain strictly English-only');

  assert.equal(resolveCacheControl('/src/features/admin/supply-moderation.js'), 'no-cache');

  const app = createApp();
  const { baseUrl, close } = await startTestServer(app);
  try {
    const res = await fetch(`${baseUrl}/src/features/admin/supply-moderation.js`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    const body = await res.text();
    assert.match(body, /export function buildMarketplaceSupplyIndex/);
  } finally {
    await close();
  }
});
