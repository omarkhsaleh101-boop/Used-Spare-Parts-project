import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  MAX_RECENT_SEARCHES,
  MAX_SEARCH_QUERY_LENGTH,
  buildSearchSuggestions,
  buildZeroResultFallback,
  cleanVoiceTranscript,
  clearRecentSearches,
  computeCategoryCounts,
  damerauLevenshtein,
  extractSearchIntent,
  filterParts,
  getRecentSearchKey,
  loadLastVehicle,
  loadRecentSearches,
  normalizeSearchValue,
  partCategories,
  removeRecentSearch,
  sanitizeQueryInput,
  saveLastVehicle,
  saveRecentSearch
} from '../src/features/listings/parts-search.js';
import {
  CATALOG_CATEGORIES,
  CATALOG_PARTS,
  POSITION_PRESETS,
  SHOW_CONSUMABLES,
  formatPartWithPosition,
  getCategories,
  getSubcategories
} from '../src/shared/lib/product-categories.js';

const listings = [
  { id: 'a', partName: 'إسكترا دركسيون كهرباء', make: 'Toyota', model: 'Corolla', year: '2016', partNumber: 'EPS-5' },
  { id: 'b', partName: 'Steering rack', make: 'toyota', model: 'Corolla', year: '2015' },
  { id: 'c', partName: 'كباس تكييف', make: 'kia', model: 'cerato', year: '2016' },
  { id: 'd', partName: 'فتيس أوتوماتيك', make: 'hyundai', model: 'elantra', year: '2014' },
  { id: 'e', partName: 'قطعة غير مصنفة', make: 'kia', model: 'cerato', year: '2016' }
];
const ids = items => items.map(item => item.id);

test('filters vehicle, category and part together using Arabic and English aliases', () => {
  assert.deepEqual(ids(filterParts(listings, { category: 'steering-suspension', part: 'steering-rack' })), ['a', 'b']);
  assert.deepEqual(ids(filterParts(listings, { make: 'TOYOTA', model: 'corolla', year: '2016', category: 'steering-suspension', part: 'steering-rack' })), ['a']);
  assert.deepEqual(ids(filterParts(listings, { category: 'ac' })), ['c']);
  assert.deepEqual(ids(filterParts(listings, { category: 'transmission' })), ['d']);
  assert.deepEqual(ids(filterParts(listings, { make: 'kia' })), ['c', 'e']);
});

test('filters using canonical Arabic product categories and subcategories', () => {
  // Filtering legacy listings by canonical Arabic category
  assert.deepEqual(ids(filterParts(listings, { category: 'عفشة' })), ['a', 'b']);
  assert.deepEqual(ids(filterParts(listings, { category: 'تكييف' })), ['c']);
  assert.deepEqual(ids(filterParts(listings, { category: 'ناقل الحركة (جير)' })), ['d']);
  assert.deepEqual(ids(filterParts(listings, { category: 'عفشة', part: 'دركسيون (جريدة)' })), ['a', 'b']);

  // Listings with explicit category and subcategory attributes
  const catalogListings = [
    { id: 'cat1', partName: 'كمبروسر تكييف نيسان صني', category: 'تكييف', subcategory: 'كمبروسر تكييف', make: 'Nissan', model: 'Sunny', year: '2019' },
    { id: 'cat2', partName: 'مساعدين أمامي أصلي', category: 'عفشة', subcategory: 'مساعدين أمامي', make: 'Toyota', model: 'Corolla', year: '2018' },
    { id: 'cat3', partName: 'طقم تيل فرامل أمامي كوري', category: 'فرامل', subcategory: 'تيل فرامل أمامي', make: 'Kia', model: 'Cerato', year: '2017' }
  ];

  assert.deepEqual(ids(filterParts(catalogListings, { category: 'تكييف' })), ['cat1']);
  assert.deepEqual(ids(filterParts(catalogListings, { category: 'تكييف', part: 'كمبروسر تكييف' })), ['cat1']);
  assert.deepEqual(ids(filterParts(catalogListings, { category: 'عفشة', part: 'مساعدين أمامي' })), ['cat2']);
  assert.deepEqual(ids(filterParts(catalogListings, { category: 'فرامل', part: 'تيل فرامل أمامي' })), ['cat3']);
  assert.deepEqual(ids(filterParts(catalogListings, { category: 'فرامل', part: 'كمبروسر تكييف' })), []);
});

test('combines text search and exact year with structured filters', () => {
  assert.deepEqual(ids(filterParts(listings, { category: 'steering-suspension', queryText: 'كهرباء' })), ['a', 'b']);
  assert.deepEqual(ids(filterParts(listings, { year: '16' })), []);
  assert.deepEqual(ids(filterParts(listings, { queryText: 'اسكترا' })), ['a', 'b']);
  assert.equal(filterParts(listings).length, listings.length);
  assert.equal(filterParts(listings, { make: 'all', model: 'all', year: 'all' }).length, listings.length);
});

test('matches parts with year ranges and multi-year lists when searching by single year', () => {
  const multiYearListings = [
    { id: 'r1', partName: 'اسكترا دركسيون', make: 'toyota', model: 'corolla', year: '2014-2019' },
    { id: 'r2', partName: 'مساعدين أمامي', make: 'toyota', model: 'corolla', year: '2017 - 2021' },
    { id: 'l1', partName: 'كباس تكييف', make: 'toyota', model: 'corolla', year: '2013, 2016, 2019' },
    { id: 's1', partName: 'دينامو', make: 'toyota', model: 'corolla', year: '2016' }
  ];

  // Year 2016 should match r1 (2014-2019), l1 (2013, 2016, 2019), and s1 (2016)
  assert.deepEqual(ids(filterParts(multiYearListings, { year: '2016' })), ['r1', 'l1', 's1']);

  // Year 2014 should match r1 only
  assert.deepEqual(ids(filterParts(multiYearListings, { year: '2014' })), ['r1']);

  // Year 2018 should match r1 and r2
  assert.deepEqual(ids(filterParts(multiYearListings, { year: '2018' })), ['r1', 'r2']);

  // Year 2022 matches none
  assert.deepEqual(ids(filterParts(multiYearListings, { year: '2022' })), []);
});

test('invalid or inconsistent category and part IDs never silently return all results', () => {
  assert.deepEqual(filterParts(listings, { category: 'unknown' }), []);
  assert.deepEqual(filterParts(listings, { category: 'ac', part: 'gearbox' }), []);
  assert.deepEqual(filterParts(listings, { category: 'تكييف', part: 'مقصات' }), []);
  assert.deepEqual(filterParts(listings, { part: 'gearbox' }), []);
  assert.deepEqual(filterParts(listings, { part: 'مساعدين أمامي' }), []);
  const allParts = partCategories.flatMap(category => category.parts);
  assert.equal(new Set(allParts.map(part => part.id)).size, allParts.length);

  // Validate all 10 canonical 2-level product categories have subcategories
  const categories = getCategories();
  assert.equal(categories.length, 10);
  for (const cat of categories) {
    const subs = getSubcategories(cat);
    assert.ok(Array.isArray(subs) && subs.length > 0, `Category ${cat} should have subcategories`);
  }
});

test('handles Arabic normalization, multi-token cross-field ranking, and query sanitization', () => {
  // Arabic normalization: taa marbuta, alif forms, diacritics, tatweel, Eastern Arabic numerals
  assert.equal(normalizeSearchValue('بَطّارِيَّة ٢٠١٨'), normalizeSearchValue('بطاريه 2018'));
  assert.equal(normalizeSearchValue('إِسـكترا'), normalizeSearchValue('اسكترا'));
  assert.equal(sanitizeQueryInput('   ' + 'a'.repeat(200)).length, MAX_SEARCH_QUERY_LENGTH);

  const richCatalog = [
    {
      id: 'p1',
      partName: 'فانوس أمامي يمين أصلي',
      category: 'فوانيس وكشافات',
      subcategory: 'فانوس أمامي',
      make: 'Toyota',
      model: 'Corolla',
      year: '2018',
      partNumber: '81110-02E60',
      price: 4500
    },
    {
      id: 'p2',
      partName: 'تيل فرامل أمامي سيراميك',
      category: 'فرامل',
      subcategory: 'تيل فرامل أمامي',
      make: 'Hyundai',
      model: 'Elantra',
      year: '2019',
      partNumber: '58101-F2A00',
      price: 1200
    },
    {
      id: 'p3',
      partName: 'فانوس خلفي شمال',
      category: 'فوانيس وكشافات',
      subcategory: 'فانوس خلفي',
      make: 'Kia',
      model: 'Cerato',
      year: '2017',
      partNumber: '92401-A7000',
      price: 2800
    }
  ];

  // Multi-token cross-field query in Arabic with stop-words & Eastern Arabic digits
  assert.deepEqual(ids(filterParts(richCatalog, { queryText: 'عايز فانوس كورولا ٢٠١٨' })), ['p1']);
  // Part-number/OEM search was removed from the website: code-only query finds nothing
  assert.deepEqual(ids(filterParts(richCatalog, { queryText: '8111002e60' })), []);
  // Arabic make alias matches English make field
  assert.deepEqual(ids(filterParts(richCatalog, { queryText: 'هيونداي تيل فرامل' })), ['p2']);
});

test('builds grouped autocomplete suggestions, extracts structured intent, and computes live category counts', () => {
  const richCatalog = [
    {
      id: 'p1',
      partName: 'فانوس أمامي يمين',
      category: 'فوانيس وكشافات',
      subcategory: 'فانوس أمامي',
      make: 'Toyota',
      model: 'Corolla',
      year: '2018',
      partNumber: '81110-02E60',
      price: 4500
    },
    {
      id: 'p2',
      partName: 'تيل فرامل أمامي',
      category: 'فرامل',
      subcategory: 'تيل فرامل أمامي',
      make: 'Toyota',
      model: 'Corolla',
      year: '2018',
      partNumber: '04465-02220',
      price: 1100
    },
    {
      id: 'p3',
      partName: 'كمبروسر تكييف',
      category: 'تكييف',
      subcategory: 'كمبروسر تكييف',
      make: 'Kia',
      model: 'Cerato',
      year: '2016',
      partNumber: '97701-A7000',
      price: 6800
    }
  ];

  // Zero-query suggestions return dynamic popular parts
  const emptySugg = buildSearchSuggestions(richCatalog, '');
  assert.equal(emptySugg.products.length, 0);
  assert.ok(emptySugg.popular.length >= 2);

  // Code-only query no longer matches (OEM removed); text query matches by text
  const codeSugg = buildSearchSuggestions(richCatalog, '8111002e60');
  assert.equal(codeSugg.products.length, 0);
  const textSugg = buildSearchSuggestions(richCatalog, 'فانوس كورولا');
  assert.equal(textSugg.products[0].id, 'p1');
  assert.equal(textSugg.products[0].matchedBy, 'text');

  // Vehicle & category hits with live counts
  const vehicleSugg = buildSearchSuggestions(richCatalog, 'كورولا');
  assert.ok(vehicleSugg.vehicles.some(v => v.make === 'Toyota' && v.model === 'Corolla' && v.count === 2));

  // Auto-intent extraction for multi-dimension queries
  const intent = extractSearchIntent('فانوس كورولا 2018', richCatalog);
  assert.ok(intent);
  assert.equal(intent.make, 'Toyota');
  assert.equal(intent.model, 'Corolla');
  assert.equal(intent.year, '2018');

  // Category counts respect vehicle filters
  const { total, counts } = computeCategoryCounts(richCatalog, { make: 'Toyota', model: 'Corolla' });
  assert.equal(total, 2);
  assert.equal(counts.get('فوانيس ومرايات'), 1);
  assert.equal(counts.get('فرامل'), 1);
  assert.equal(counts.get('تكييف') || 0, 0);
});

test('generates smart zero-result fallbacks with filter relaxation, typo recovery, and related stock', () => {
  const catalog = [
    { id: 'z1', partName: 'فانوس أمامي كورولا', category: 'فوانيس وكشافات', subcategory: 'فانوس أمامي', make: 'Toyota', model: 'Corolla', year: '2018', price: 4200 },
    { id: 'z2', partName: 'تيل فرامل كورولا', category: 'فرامل', subcategory: 'تيل فرامل أمامي', make: 'Toyota', model: 'Corolla', year: '2018', price: 1100 },
    { id: 'z3', partName: 'كمبروسر تكييف سيراتو', category: 'تكييف', subcategory: 'كمبروسر تكييف', make: 'Kia', model: 'Cerato', year: '2016', price: 6500 }
  ];

  // Year mismatch should suggest relaxing the year filter with 1 recovered match
  const yearFallback = buildZeroResultFallback(catalog, { make: 'Toyota', model: 'Corolla', year: '2024', category: 'فوانيس وكشافات' });
  assert.ok(yearFallback.relaxations.some(r => r.removedKey === 'year' && r.count === 1));
  assert.ok(yearFallback.relatedListings.length > 0);
  assert.match(yearFallback.customRequestPrefill.car, /Toyota Corolla 2024/);

  // Misspelled token should surface "Did you mean...?" via Damerau-Levenshtein distance
  assert.equal(damerauLevenshtein('corola', 'corolla'), 1);
  const typoFallback = buildZeroResultFallback(catalog, { queryText: 'corola' });
  assert.ok(typoFallback.didYouMean.length > 0);
  assert.ok(typoFallback.didYouMean.some(d => d.term.toLowerCase().includes('corolla') && d.count === 2));
});

test('persists recent searches (LRU bounded to 8), last vehicle, and cleans spoken voice transcripts', () => {
  const mem = new Map();
  const mockStorage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: k => mem.delete(k)
  };

  for (let i = 1; i <= 10; i += 1) {
    saveRecentSearch({ query: `قطعة ${i}` }, mockStorage);
  }
  const saved = loadRecentSearches(mockStorage);
  assert.equal(saved.length, MAX_RECENT_SEARCHES);
  assert.equal(saved[0].query, 'قطعة 10');

  // Re-saving an older query deduplicates and moves it to the top
  saveRecentSearch({ query: 'قطعة 5' }, mockStorage);
  const reordered = loadRecentSearches(mockStorage);
  assert.equal(reordered[0].query, 'قطعة 5');
  assert.equal(reordered.length, MAX_RECENT_SEARCHES);

  // Removing a single item and clearing all work cleanly
  const afterRemove = removeRecentSearch(getRecentSearchKey({ query: 'قطعة 5' }), mockStorage);
  assert.equal(afterRemove.length, MAX_RECENT_SEARCHES - 1);
  assert.equal(clearRecentSearches(mockStorage).length, 0);

  // Last vehicle persistence
  saveLastVehicle({ make: 'Toyota', model: 'Corolla', year: '2018' }, mockStorage);
  assert.deepEqual(loadLastVehicle(mockStorage), { make: 'Toyota', model: 'Corolla', year: '2018' });

  // Voice transcript cleanup removes Arabic/English conversational fillers and converts Arabic digits
  assert.equal(cleanVoiceTranscript('أنا عايز فانوس كورولا ٢٠١٨'), 'فانوس كورولا 2018');
  assert.equal(cleanVoiceTranscript('search for brake pads 2020'), 'brake pads 2020');
});

test('wires enhanced search combobox, voice input, quick category strip, zero-result recovery, and caching across pages', async () => {
  const [listingHtml, homeHtml, enhancedJs, serverJs, swJs] = await Promise.all([
    Promise.all([readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n')),
    readFile(new URL('../home_page/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/listings/search-bar-enhanced.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/shared/server/static-assets.js', import.meta.url), 'utf8'),
    readFile(new URL('../sw.js', import.meta.url), 'utf8')
  ]);

  // Enhanced combobox accessibility, non-overlapping dropdown & mobile overlay
  assert.match(enhancedJs, /setAttribute\('role', 'combobox'\)/);
  assert.match(enhancedJs, /setAttribute\('role', 'listbox'\)/);
  assert.match(enhancedJs, /search-suggestions-dropdown hidden absolute top-full inset-x-0 mt-2/);
  assert.match(enhancedJs, /SpeechRecognition \|\| window\.webkitSpeechRecognition/);
  assert.match(enhancedJs, /setAttribute\('aria-modal', 'true'\)/);

  // Listing page wiring: trailing search beside login, overlap-free flex inputs, voice/clear buttons, quick category bar, zero-result recovery
  assert.match(listingHtml, /id="header-search-form"[^>]*class="relative block w-full"/);
  assert.match(listingHtml, /id="header-search-input"[^>]*class="flex-1 min-w-0/);
  assert.match(listingHtml, /id="mobile-search-input"[^>]*class="flex-1 min-w-0/);
  assert.match(listingHtml, /id="header-search-clear-btn"/);
  assert.match(listingHtml, /id="header-search-voice-btn"/);
  assert.match(listingHtml, /id="mobile-search-voice-btn"/);
  assert.match(listingHtml, /id="quick-category-bar"/);
  assert.match(listingHtml, /id="active-filters-bar"/);
  assert.match(listingHtml, /id="search-intent-banner"/);
  assert.match(listingHtml, /attachEnhancedSearchBar/);
  assert.match(listingHtml, /buildZeroResultFallback/);

  // Home page wiring: removed Verified Sellers nav link, search field at end of bar beside login, overlap-free flex input, and custom request URL prefill
  assert.doesNotMatch(homeHtml, /href="#merchants-section">التجار المعتمدون/);
  assert.match(homeHtml, /id="home-header-search-form"[^>]*class="relative block w-full"/);
  assert.match(homeHtml, /id="home-header-search-input"[^>]*class="flex-1 min-w-0/);
  assert.ok(homeHtml.indexOf('id="home-header-search-form"') > homeHtml.indexOf('</nav>'), 'home_page search bar should be placed after primary nav beside login');
  assert.ok(listingHtml.indexOf('id="header-search-form"') > listingHtml.indexOf('</nav>'), 'listing_page search bar should be placed after primary nav beside login');
  assert.match(homeHtml, /id="home-mobile-search-btn"/);
  assert.match(homeHtml, /attachEnhancedSearchBar/);
  assert.match(homeHtml, /initialUrlParams\.get\('car'\)/);

  // Server allowlist and Service Worker cache include search-bar-enhanced.js
  assert.match(serverJs, /'search-bar-enhanced\.js'/);
  assert.match(swJs, /'\/src\/features\/listings\/search-bar-enhanced\.js'/);
});

test('product listing and search services avoid N+1 query bottlenecks via batching, relational joins, and shared fetch caching', async () => {
  const supabaseClientJs = await readFile(new URL('../src/features/listings/listings-api.js', import.meta.url), 'utf8');
  const partsSearchUiJs = await readFile(new URL('../src/features/listings/parts-search-ui.js', import.meta.url), 'utf8');
  const listingPageHtml = `${await readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')}`;

  // Verify batchImportListings uses bulk .upsert() and listings queries use PostgREST relational joins
  assert.match(supabaseClientJs, /\.upsert\(/, 'supabase-client.js uses bulk PostgREST upsert');
  assert.match(supabaseClientJs, /LISTING_WITH_SELLER_SELECT/, 'supabase-client.js uses relational join select for listings');
  assert.match(supabaseClientJs, /export function invalidateApprovedListingsCache\(\)/, 'supabase-client.js exports cache invalidation');
  assert.match(supabaseClientJs, /dedupeInFlight\('approved-listings'/, 'supabase-client.js deduplicates concurrent approved listings queries');

  // Verify parts-search-ui.js shares a single lightweight fetchAvailableVehicleOptions promise across all search forms
  assert.match(partsSearchUiJs, /const sharedListingsPromise = forms\.length > 0 \? fetchAvailableVehicleOptions\(\) : null;/);

  // Verify listing_page filters already loaded listings on search submit instead of re-querying the database
  assert.match(listingPageHtml, /if \(hasLoadedListings\) \{\s*void filterLoadedListings\(\)\.then/);
});

test('2-level catalog defines 10 exact Main Categories, dynamic position_types, 7 consumables, and SHOW_CONSUMABLES flag', () => {
  assert.equal(SHOW_CONSUMABLES, true);
  assert.deepEqual(
    CATALOG_CATEGORIES.map(c => c.name_ar),
    [
      'محرك وفتيس ونقل حركة',
      'عفشة ودركسيون',
      'فرامل',
      'دورة مياه وتبريد',
      'تكييف',
      'كهرباء وكنترولات',
      'صاج وأجزاء خارجية',
      'فوانيس ومرايات',
      'صالون وداخلية',
      'دورة وقود وفلاتر'
    ]
  );

  // Verify position preset sets
  assert.deepEqual(POSITION_PRESETS['4_corners'].map(p => p.id), [
    'front_right', 'front_left', 'rear_right', 'rear_left', 'front_set', 'rear_set', 'full_set'
  ]);
  assert.deepEqual(POSITION_PRESETS.front_rear.map(p => p.id), ['front', 'rear', 'full_set']);
  assert.deepEqual(POSITION_PRESETS.left_right.map(p => p.id), ['right', 'left', 'pair']);

  // Verify every sub-part carries required metadata fields
  const allowedPositionTypes = new Set(['none', '4_corners', 'front_rear', 'left_right']);
  for (const part of CATALOG_PARTS) {
    assert.ok(part.id && part.category_id && part.name_ar && part.name_en);
    assert.ok(allowedPositionTypes.has(part.position_type), `Invalid position_type on ${part.id}`);
    assert.equal(typeof part.is_consumable, 'boolean');
  }

  // Verify exact consumable items
  const consumables = CATALOG_PARTS.filter(p => p.is_consumable).map(p => p.name_ar).sort();
  assert.deepEqual(consumables, ['بطارية', 'بوجيهات', 'تيل فرامل', 'سير كاتينة', 'فلتر بنزين', 'فلتر زيت', 'فلتر هواء'].sort());

  // Verify formatPartWithPosition helper
  assert.equal(formatPartWithPosition('مساعد', 'front_right', 'ar'), 'مساعد - أمامي يمين');
  assert.equal(formatPartWithPosition('مساعد', 'front_right', 'en'), 'Shock Absorber - Front Right');
  assert.equal(formatPartWithPosition('اسكترا', null, 'ar'), 'اسكترا');
});

test('Smart Set Matching ranks exact position matches before compatible sets and indexes bilingual search_aliases', () => {
  const directionalCatalog = [
    { id: 'shock-full', partName: 'مساعد كامل طقم 4', category: 'عفشة ودركسيون', subcategory: 'مساعد', position: 'full_set', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'shock-rear-r', partName: 'مساعد خلفي يمين', category: 'عفشة ودركسيون', subcategory: 'مساعد', position: 'rear_right', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'shock-front-set', partName: 'طقم مساعدين أمامي', category: 'عفشة ودركسيون', subcategory: 'مساعد', position: 'front_set', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'shock-front-r', partName: 'مساعد أمامي يمين', category: 'عفشة ودركسيون', subcategory: 'مساعد', position: 'front_right', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'shock-rear-set', partName: 'طقم مساعدين خلفي', category: 'عفشة ودركسيون', subcategory: 'مساعد', position: 'rear_set', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'pad-full', partName: 'طقم تيل فرامل كامل', category: 'فرامل', subcategory: 'تيل فرامل', position: 'full_set', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'pad-front', partName: 'تيل فرامل أمامي', category: 'فرامل', subcategory: 'تيل فرامل', position: 'front', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'pad-rear', partName: 'تيل فرامل خلفي', category: 'فرامل', subcategory: 'تيل فرامل', position: 'rear', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'mirror-pair', partName: 'طقم مرايات باب', category: 'فوانيس ومرايات', subcategory: 'مراية باب', position: 'pair', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'mirror-right', partName: 'مراية باب يمين', category: 'فوانيس ومرايات', subcategory: 'مراية باب', position: 'right', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'mirror-left', partName: 'مراية باب شمال', category: 'فوانيس ومرايات', subcategory: 'مراية باب', position: 'left', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'evap-1', partName: 'ثلاجة تكييف (كويل داخلي)', category: 'تكييف', subcategory: 'ثلاجة تكييف (كويل داخلي)', position: null, make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'blower-1', partName: 'مروحة تكييف داخلية (بلاور)', category: 'تكييف', subcategory: 'مروحة تكييف داخلية (بلاور)', position: null, make: 'toyota', model: 'corolla_e170', year: '2018' }
  ];

  // 4_corners Smart Set Matching: front_right -> exact first, then front_set & full_set, excluding rear_right/rear_set
  const shockMatches = filterParts(directionalCatalog, {
    category: 'عفشة ودركسيون',
    part: 'مساعد',
    position: 'front_right'
  });
  assert.deepEqual(ids(shockMatches), ['shock-front-r', 'shock-front-set', 'shock-full']);
  assert.equal(Boolean(shockMatches[0]._isCompatibleSetMatch), false);
  assert.equal(shockMatches[1]._isCompatibleSetMatch, true);
  assert.equal(shockMatches[2]._isCompatibleSetMatch, true);

  // front_rear Smart Set Matching: front -> exact first, then full_set, excluding rear
  const padMatches = filterParts(directionalCatalog, {
    category: 'فرامل',
    part: 'تيل فرامل',
    position: 'front'
  });
  assert.deepEqual(ids(padMatches), ['pad-front', 'pad-full']);
  assert.equal(Boolean(padMatches[0]._isCompatibleSetMatch), false);
  assert.equal(padMatches[1]._isCompatibleSetMatch, true);

  // left_right Smart Set Matching: right -> exact first, then pair, excluding left
  const mirrorMatches = filterParts(directionalCatalog, {
    category: 'فوانيس ومرايات',
    part: 'مراية باب',
    position: 'right'
  });
  assert.deepEqual(ids(mirrorMatches), ['mirror-right', 'mirror-pair']);
  assert.equal(Boolean(mirrorMatches[0]._isCompatibleSetMatch), false);
  assert.equal(mirrorMatches[1]._isCompatibleSetMatch, true);

  // Bilingual & search_aliases matching
  assert.deepEqual(ids(filterParts(directionalCatalog, { queryText: 'evaporator' })), ['evap-1']);
  assert.deepEqual(ids(filterParts(directionalCatalog, { queryText: 'بلاور' })), ['blower-1']);
  assert.deepEqual(ids(filterParts(directionalCatalog, { queryText: 'blower' })), ['blower-1']);
});

test('matches partial Arabic and Egyptian colloquial queries like ذراع مساحات / دراع مساحات and ranks multi-token intent accurately', () => {
  const wiperCatalog = [
    { id: 'w1', partName: 'ذراع مساحات داخلي (عصا) تويوتا كورولا 2018', category: 'كهرباء وكنترولات', subcategory: 'ذراع مساحات داخلي (عصا)', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'w2', partName: 'ذراع مساحات خارجي تويوتا كورولا 2018', category: 'صاج وأجزاء خارجية', subcategory: 'ذراع مساحات خارجي', make: 'toyota', model: 'corolla_e170', year: '2018' },
    { id: 'w3', partName: 'ذراع إشارات تويوتا كورولا 2018', category: 'كهرباء وكنترولات', subcategory: 'ذراع إشارات', make: 'toyota', model: 'corolla_e170', year: '2018' }
  ];

  // Exact and colloquial searches match both wiper stalk and wiper arm, excluding turn signal stalk
  assert.deepEqual(ids(filterParts(wiperCatalog, { queryText: 'ذراع مساحات' })).sort(), ['w1', 'w2']);
  assert.deepEqual(ids(filterParts(wiperCatalog, { queryText: 'دراع مساحات' })).sort(), ['w1', 'w2']);

  // Multi-token intent prefers wiper arm/stalk over turn signal stalk ("ذراع إشارات")
  const intent = extractSearchIntent('ذراع مساحات كورولا 2018', wiperCatalog);
  assert.ok(intent);
  assert.equal(intent.year, '2018');
  assert.ok(intent.part.includes('ذراع مساحات'), `expected wiper stalk/arm intent, got "${intent.part}"`);

  // Autocomplete surfaces matching catalog subcategories even when real DB has 0 rows of that subcategory
  const sugg = buildSearchSuggestions([{ id: 'other', partName: 'كباس تكييف', make: 'kia', model: 'cerato', year: '2018' }], 'ذراع مساحات');
  const suggestedLabels = sugg.categories.map(c => c.label);
  assert.ok(suggestedLabels.includes('ذراع مساحات داخلي (عصا)'));
  assert.ok(suggestedLabels.includes('ذراع مساحات خارجي'));
});


