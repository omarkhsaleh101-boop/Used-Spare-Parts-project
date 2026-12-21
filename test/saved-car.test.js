import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  AUTH_STORAGE_KEY,
  SAVED_CAR_FILTER_PARAM,
  SAVED_CAR_STORAGE_KEY,
  clearSavedCar,
  filterListingsForSavedCar,
  isSameSavedCar,
  hasLoggedInSession,
  listingFitsSavedCar,
  loadSavedCar,
  loadSavedCarForLoggedInUser,
  normalizeSavedCar,
  normalizeSavedCarFilterFlag,
  parseSavedCar,
  saveSavedCar,
  savedCarDraftFromLastSearch,
  savedCarLabel,
  savedCarPrefill
} from '../src/features/visual-finder/saved-car.js';
import { parseVisualFinderUrlState } from '../src/features/visual-finder/visual-diagrams.js';

function mockStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
    data
  };
}

const ELANTRA_MD_2013 = { make: 'hyundai', model: 'elantra_md', year: '2013' };

test('normalizeSavedCar canonicalizes Arabic names and Arabic digits to slugs', () => {
  assert.deepEqual(
    normalizeSavedCar({ make: 'هيونداي', model: 'إلنترا MD', year: '٢٠١٣' }),
    ELANTRA_MD_2013
  );
  assert.deepEqual(
    normalizeSavedCar({ make: 'Hyundai', model: 'Elantra MD', year: 2013 }),
    ELANTRA_MD_2013
  );
});

test('normalizeSavedCar refines a legacy family model using the saved year', () => {
  assert.deepEqual(
    normalizeSavedCar({ make: 'hyundai', model: 'النترا', year: '2013' }),
    ELANTRA_MD_2013
  );
  // Without a year the generic family slug is kept, so it still matches
  // every generation in the compatibility filter.
  assert.deepEqual(
    normalizeSavedCar({ make: 'hyundai', model: 'النترا' }),
    { make: 'hyundai', model: 'elantra', year: '' }
  );
});

test('normalizeSavedCar rejects unknown makes, foreign models and bad years', () => {
  assert.equal(normalizeSavedCar(null), null);
  assert.equal(normalizeSavedCar({}), null);
  assert.equal(normalizeSavedCar({ make: 'not-a-make', model: 'x', year: '2013' }), null);
  // Corolla is a Toyota model, not a Hyundai one.
  assert.equal(normalizeSavedCar({ make: 'hyundai', model: 'corolla_e170', year: '2016' }), null);
  assert.equal(normalizeSavedCar({ make: 'hyundai', model: 'elantra_md', year: '2014-2019' }), null);
  assert.equal(normalizeSavedCar({ make: 'hyundai', model: 'elantra_md', year: '1970' }), null);
  assert.equal(normalizeSavedCar({ make: 'hyundai', model: 'elantra_md', year: 'abcd' }), null);
  // Model and year are optional on their own.
  assert.deepEqual(normalizeSavedCar({ make: 'kia' }), { make: 'kia', model: '', year: '' });
});

test('saved car storage round-trips and survives corrupt data', () => {
  const storage = mockStorage();
  assert.equal(loadSavedCar(storage), null);

  const saved = saveSavedCar({ make: 'هيونداي', model: 'إلنترا MD', year: '2013' }, storage);
  assert.deepEqual(saved, ELANTRA_MD_2013);
  assert.deepEqual(JSON.parse(storage.data.get(SAVED_CAR_STORAGE_KEY)), ELANTRA_MD_2013);
  assert.deepEqual(loadSavedCar(storage), ELANTRA_MD_2013);

  // Invalid input writes nothing.
  assert.equal(saveSavedCar({ make: 'nope' }, storage), null);
  assert.deepEqual(loadSavedCar(storage), ELANTRA_MD_2013);

  clearSavedCar(storage);
  assert.equal(loadSavedCar(storage), null);

  assert.equal(parseSavedCar('{broken json'), null);
  assert.equal(parseSavedCar('"just a string"'), null);
  assert.equal(parseSavedCar('{"make":"not-a-make"}'), null);
  assert.deepEqual(parseSavedCar(JSON.stringify(ELANTRA_MD_2013)), ELANTRA_MD_2013);
  assert.equal(loadSavedCar(null), null);
  assert.equal(loadSavedCar({ getItem() { throw new Error('blocked'); } }), null);
});

test('savedCarLabel renders Egyptian Arabic and English labels', () => {
  assert.equal(savedCarLabel(ELANTRA_MD_2013, 'ar'), 'هيونداي إلنترا MD 2013');
  assert.equal(savedCarLabel(ELANTRA_MD_2013, 'en'), 'Hyundai Elantra MD 2013');
  assert.equal(savedCarLabel(null, 'ar'), '');
  assert.ok(isSameSavedCar(ELANTRA_MD_2013, { make: 'هيونداي', model: 'إلنترا MD', year: '٢٠١٣' }));
  assert.equal(isSameSavedCar(ELANTRA_MD_2013, { make: 'kia', model: 'cerato', year: '2013' }), false);
});

test('savedCarPrefill fills blanks but never overrides an explicit choice', () => {
  assert.deepEqual(savedCarPrefill(ELANTRA_MD_2013, {}), ELANTRA_MD_2013);
  assert.deepEqual(
    savedCarPrefill(ELANTRA_MD_2013, { make: 'hyundai' }),
    ELANTRA_MD_2013
  );
  // Explicit different vehicle stays untouched (saved model/year do not leak).
  assert.deepEqual(
    savedCarPrefill(ELANTRA_MD_2013, { make: 'toyota', model: 'corolla_e170', year: '2016' }),
    { make: 'toyota', model: 'corolla_e170', year: '2016' }
  );
  assert.deepEqual(
    savedCarPrefill(ELANTRA_MD_2013, { make: 'toyota' }),
    { make: 'toyota', model: '', year: '' }
  );
  assert.deepEqual(savedCarPrefill(null, { make: 'kia' }), { make: 'kia', model: '', year: '' });
});

const LISTINGS = [
  { id: 'exact', make: 'hyundai', model: 'elantra_md', year: '2013' },
  { id: 'range', make: 'هيونداي', model: 'إلنترا MD', year: '2012-2016' },
  { id: 'legacy-model', make: 'hyundai', model: 'elantra', year: '2013, 2014' },
  { id: 'wrong-year', make: 'hyundai', model: 'elantra_md', year: '2018' },
  { id: 'wrong-gen', make: 'hyundai', model: 'elantra_ad', year: '2013' },
  { id: 'wrong-make', make: 'kia', model: 'cerato', year: '2013' },
  { id: 'no-year', make: 'hyundai', model: 'elantra_md', year: '' },
  { id: 'no-model', make: 'hyundai', model: '', year: '2013' }
];

test('listingFitsSavedCar uses make/model/year compatibility incl. year ranges', () => {
  const fits = LISTINGS.filter(item => listingFitsSavedCar(item, ELANTRA_MD_2013)).map(i => i.id);
  assert.deepEqual(fits, ['exact', 'range', 'legacy-model']);
  assert.equal(listingFitsSavedCar(null, ELANTRA_MD_2013), false);
  assert.equal(listingFitsSavedCar(LISTINGS[0], null), false);
});

test('filterListingsForSavedCar reports matched/total and is a no-op without a car', () => {
  const result = filterListingsForSavedCar(LISTINGS, ELANTRA_MD_2013);
  assert.equal(result.applied, true);
  assert.equal(result.matched, 3);
  assert.equal(result.total, LISTINGS.length);
  assert.deepEqual(result.listings.map(i => i.id), ['exact', 'range', 'legacy-model']);

  const noCar = filterListingsForSavedCar(LISTINGS, null);
  assert.equal(noCar.applied, false);
  assert.equal(noCar.matched, LISTINGS.length);
  assert.equal(noCar.listings, LISTINGS);

  // Partial car (no year saved) only constrains make + model.
  const noYear = filterListingsForSavedCar(LISTINGS, { make: 'hyundai', model: 'elantra_md' });
  assert.deepEqual(
    noYear.listings.map(i => i.id),
    ['exact', 'range', 'legacy-model', 'wrong-year', 'no-year']
  );
});

test('saved-car filter flag normalization', () => {
  assert.equal(SAVED_CAR_FILTER_PARAM, 'myCar');
  for (const raw of ['1', 'true', 'yes', true, 1]) {
    assert.equal(normalizeSavedCarFilterFlag(raw), true, String(raw));
  }
  for (const raw of ['', '0', 'false', null, undefined]) {
    assert.equal(normalizeSavedCarFilterFlag(raw), false, String(raw));
  }
});

const LOGGED_IN = JSON.stringify({
  user: { email: '01012345678@buyer-login.souqalasli.com', is_anonymous: false },
  expires_at: 4102444800
});

test('explorer diagram context falls back to the saved car before last vehicle (logged in)', () => {
  const storage = mockStorage({
    [AUTH_STORAGE_KEY]: LOGGED_IN,
    [SAVED_CAR_STORAGE_KEY]: JSON.stringify(ELANTRA_MD_2013),
    souq_last_vehicle_v1: JSON.stringify({ make: 'kia', model: 'cerato', year: '2015' })
  });
  const state = parseVisualFinderUrlState('', { storage });
  assert.equal(state.make, 'hyundai');
  assert.equal(state.model, 'elantra_md');
  assert.equal(state.year, '2013');

  // An explicit URL vehicle still wins over the saved car.
  const explicit = parseVisualFinderUrlState('?make=toyota&model=corolla_e170&year=2016', { storage });
  assert.equal(explicit.make, 'toyota');

  // Explicitly cleared vehicle stays cleared.
  const cleared = parseVisualFinderUrlState('?vehicle=all', { storage });
  assert.equal(cleared.make, '');
});

test('saved car is logged-in only: guests get no prefill/filter, data kept', () => {
  const guest = mockStorage({ [SAVED_CAR_STORAGE_KEY]: JSON.stringify(ELANTRA_MD_2013) });
  assert.equal(hasLoggedInSession(guest), false);
  assert.equal(loadSavedCarForLoggedInUser(guest), null);
  // Stored car is not deleted for guests — it works again after login.
  assert.deepEqual(loadSavedCar(guest), ELANTRA_MD_2013);

  const anon = mockStorage({
    [AUTH_STORAGE_KEY]: JSON.stringify({ user: { is_anonymous: true } }),
    [SAVED_CAR_STORAGE_KEY]: JSON.stringify(ELANTRA_MD_2013)
  });
  assert.equal(loadSavedCarForLoggedInUser(anon), null);

  const expired = mockStorage({
    [AUTH_STORAGE_KEY]: JSON.stringify({ user: { is_anonymous: false }, expires_at: 1000 }),
    [SAVED_CAR_STORAGE_KEY]: JSON.stringify(ELANTRA_MD_2013)
  });
  assert.equal(hasLoggedInSession(expired), false);
  assert.equal(loadSavedCarForLoggedInUser(expired), null);

  const loggedIn = mockStorage({
    [AUTH_STORAGE_KEY]: LOGGED_IN,
    [SAVED_CAR_STORAGE_KEY]: JSON.stringify(ELANTRA_MD_2013)
  });
  assert.equal(hasLoggedInSession(loggedIn), true);
  assert.deepEqual(loadSavedCarForLoggedInUser(loggedIn), ELANTRA_MD_2013);

  // Diagram: guest falls back to last vehicle, never the saved car.
  const guestDiagram = mockStorage({
    [SAVED_CAR_STORAGE_KEY]: JSON.stringify(ELANTRA_MD_2013),
    souq_last_vehicle_v1: JSON.stringify({ make: 'kia', model: 'cerato', year: '2015' })
  });
  const state = parseVisualFinderUrlState('', { storage: guestDiagram });
  assert.equal(state.make, 'kia');
});

test('add-car draft prefills from last search without saving', () => {
  assert.deepEqual(
    savedCarDraftFromLastSearch({ make: 'هيونداي', model: 'إلنترا MD', year: '2013' }),
    ELANTRA_MD_2013
  );
  assert.deepEqual(savedCarDraftFromLastSearch({ make: 'kia' }), { make: 'kia', model: '', year: '' });
  assert.equal(savedCarDraftFromLastSearch(null), null);
  assert.equal(savedCarDraftFromLastSearch({ make: 'not-a-make' }), null);
});

test('placement: no home bar, listing bar auth-gated, profile section present', async () => {
  const [home, listing, buyer, enLocaleRaw, sw] = await Promise.all([
    readFile(new URL('../home_page/code.html', import.meta.url), 'utf8'),
    Promise.all([readFile(new URL('../listing_page/code.html', import.meta.url), 'utf8'), readFile(new URL('../src/features/listings/listing-page.page.js', import.meta.url), 'utf8')]).then(parts => parts.join('\n')),
    readFile(new URL('../buyer_account/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../locales/en.json', import.meta.url), 'utf8'),
    readFile(new URL('../sw.js', import.meta.url), 'utf8')
  ]);
  const enLocale = JSON.parse(enLocaleRaw);

  // Home: bar gone entirely; request prefill is logged-in only.
  assert.doesNotMatch(home, /home-saved-car/);
  assert.doesNotMatch(home, /mountSavedCarBar/);
  assert.match(home, /loadSavedCarForLoggedInUser/);

  // Listing: bar + toggle kept, but mounted only for logged-in users.
  assert.match(listing, /id="listing-saved-car"/);
  assert.match(listing, /mountSavedCarBar/);
  assert.match(listing, /hasLoggedInSession\(\) \? mountSavedCarBar/);
  assert.match(listing, /fitsMyCar/);
  assert.match(listing, /savedCar: activeFilters\.fitsMyCar \? loadSavedCarForLoggedInUser\(\) : null/);
  assert.doesNotMatch(listing, /[^a-zA-Z]loadSavedCar\(\)/);

  // Buyer account/profile page: عربيتي section, draft from last search.
  assert.match(buyer, /id="buyer-saved-car-panel"/);
  assert.match(buyer, /id="buyer-saved-car"/);
  assert.match(buyer, /variant: 'profile'/);
  assert.match(buyer, /savedCarDraftFromLastSearch\(loadLastVehicle\(\)\)/);
  assert.match(buyer, /hasLoggedInSession/);

  for (const arabic of ['عربيتي', 'يناسب عربيتي', 'احفظ عربيتك', 'شيل عربيتي', 'إلغاء الفلتر']) {
    assert.ok(enLocale[arabic], `locales/en.json missing English for ${arabic}`);
  }
  assert.match(sw, /seller-app-shell-v175/);
  assert.match(sw, /\/src\/features\/visual-finder\/saved-car\.js/);
  assert.match(sw, /\/src\/features\/visual-finder\/saved-car-ui\.js/);
});
