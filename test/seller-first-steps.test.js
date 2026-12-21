import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CSV_TEMPLATE_HEADERS,
  buildCsvImportTemplate,
  buildSellerFirstSteps,
  buildWhatsAppShareHref,
  isSellerProfileComplete,
  parseSellerFirstStepsState,
  resolveSellerFirstStepsExpanded,
  sellerFirstStepsStorageKey,
  serializeSellerFirstStepsState
} from '../src/features/seller/seller-first-steps.js';
import { mapImportHeader, parseImportRows } from '../src/features/seller/csv-import.js';
import { IMPORT_TEMPLATE_COLUMNS } from '../src/features/seller/server/import-workbook.js';

const completeProfile = {
  storeName: 'الفرسان للاستيراد',
  phone: '01012345678',
  governorate: 'القاهرة',
  address: 'القاهرة، مدينة نصر - شارع مصطفى النحاس'
};

test('checklist shows for a new seller and tracks real completion', () => {
  const fresh = buildSellerFirstSteps({ profile: null, listings: [], sellerId: 's1', origin: 'https://x.test' });
  assert.equal(fresh.show, true);
  assert.equal(fresh.doneCount, 0);
  assert.equal(fresh.progressPercent, 0);
  assert.deepEqual(
    fresh.steps.map((s) => s.id),
    ['profile', 'first-listing', 'import', 'photo', 'share']
  );

  const started = buildSellerFirstSteps({
    profile: completeProfile,
    listings: [{ id: 'l1', photoUrls: [] }],
    sellerId: 's1',
    origin: 'https://x.test'
  });
  assert.equal(started.steps.find((s) => s.id === 'profile').done, true);
  assert.equal(started.steps.find((s) => s.id === 'first-listing').done, true);
  assert.equal(started.steps.find((s) => s.id === 'photo').done, false);
  // Card persists after the first product until every step is done, so the
  // photo/share steps are not lost.
  assert.equal(started.show, true);
  assert.equal(started.allDone, false);

  const incomplete = buildSellerFirstSteps({
    profile: { storeName: 'محل', phone: '', governorate: '' },
    listings: [{ id: 'l1', photoUrls: ['https://img.test/a.jpg'] }]
  });
  assert.equal(incomplete.show, true);
  assert.equal(incomplete.steps.find((s) => s.id === 'photo').done, true);
  assert.equal(isSellerProfileComplete(completeProfile), true);
  assert.equal(isSellerProfileComplete(null), false);
});

test('card persists until all steps done or dismissed; 100% reachable', () => {
  const withPhoto = [{ id: 'l1', photoUrls: ['https://img.test/a.jpg'] }];

  // Existing seller with listings + photo but never shared: still shown.
  const notShared = buildSellerFirstSteps({ profile: completeProfile, listings: withPhoto });
  assert.equal(notShared.show, true);
  assert.equal(notShared.allDone, false);
  assert.equal(notShared.totalCount, 4);
  assert.equal(notShared.doneCount, 3);
  assert.equal(notShared.progressPercent, 75);
  // Import is an alternative to first listing, never blocks completion.
  assert.equal(notShared.steps.find((s) => s.id === 'import').done, true);

  // Share clicked (persisted): all done, completion state, 100%.
  const allDone = buildSellerFirstSteps({
    profile: completeProfile, listings: withPhoto, shareDone: true
  });
  assert.equal(allDone.allDone, true);
  // Already 100% on a fresh load: card is gone, no manual hide needed.
  assert.equal(allDone.show, false);
  // Finished the last step in this view: completion message shows once.
  const justCompleted = buildSellerFirstSteps({
    profile: completeProfile, listings: withPhoto, shareDone: true, completedThisView: true
  });
  assert.equal(justCompleted.show, true);
  assert.equal(allDone.progressPercent, 100);
  assert.equal(allDone.steps.find((s) => s.id === 'share').done, true);

  // Dismissed: hidden regardless of progress, and stays hidden.
  for (const input of [
    { profile: null, listings: [] },
    { profile: completeProfile, listings: withPhoto, shareDone: true }
  ]) {
    const dismissed = buildSellerFirstSteps({ ...input, dismissed: true });
    assert.equal(dismissed.show, false);
    assert.equal(dismissed.dismissed, true);
  }
});

test('persisted onboarding state is per-seller and round-trips', () => {
  assert.equal(sellerFirstStepsStorageKey('s1'), 'seller-first-steps:s1');
  assert.notEqual(sellerFirstStepsStorageKey('s1'), sellerFirstStepsStorageKey('s2'));
  const raw = serializeSellerFirstStepsState({ dismissed: true, shareDone: true, collapsed: true, completedSeen: true });
  assert.deepEqual(parseSellerFirstStepsState(raw), { dismissed: true, shareDone: true, collapsed: true, completedSeen: true });
  assert.deepEqual(parseSellerFirstStepsState(null), { dismissed: false, shareDone: false, collapsed: null, completedSeen: false });
  assert.deepEqual(parseSellerFirstStepsState('not json'), { dismissed: false, shareDone: false, collapsed: null, completedSeen: false });
  assert.deepEqual(
    parseSellerFirstStepsState('{"dismissed":"yes","collapsed":"yes"}'),
    { dismissed: false, shareDone: false, collapsed: null, completedSeen: false }
  );
  // Legacy state from before the compact card keeps working.
  assert.deepEqual(
    parseSellerFirstStepsState('{"dismissed":false,"shareDone":true}'),
    { dismissed: false, shareDone: true, collapsed: null, completedSeen: false }
  );
});

test('CSV template headers match the import parser and template columns', () => {
  for (const header of CSV_TEMPLATE_HEADERS) {
    assert.equal(mapImportHeader(header), header, `parser must accept ${header}`);
  }
  const templateKeys = IMPORT_TEMPLATE_COLUMNS.map((col) => col.key);
  for (const key of templateKeys) {
    assert.ok(CSV_TEMPLATE_HEADERS.includes(key), `CSV template missing ${key}`);
  }

  const csv = buildCsvImportTemplate();
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /مثال — احذف السطر ده/);
  const parsed = parseImportRows(csv.replace(/^\uFEFF/, ''));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].make, 'kia');
});

test('WhatsApp share link is a wa.me deep link with encoded Egyptian text', () => {
  const href = buildWhatsAppShareHref({
    storeName: 'الفرسان & شركاه',
    storeUrl: 'https://x.test/seller_profile?id=s1'
  });
  assert.ok(href.startsWith('https://wa.me/?text='));
  const text = decodeURIComponent(new URL(href).searchParams.get('text'));
  assert.match(text, /الفرسان & شركاه/);
  assert.match(text, /seller_profile\?id=s1/);
  assert.ok(!href.includes('الفرسان'), 'raw Arabic must be percent-encoded');
});

test('dashboard and import page wire the checklist and CSV template', async () => {
  const dashboard = `${await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/dashboard/first-steps.js', import.meta.url), 'utf8')}`;
  assert.match(dashboard, /seller-first-steps/);
  assert.match(dashboard, /buildSellerFirstSteps/);
  assert.match(dashboard, /خطواتك الأولى عشان تبدأ تبيع/);
  // Close (X) button opens a confirm modal — no more «مش دلوقتي» text button.
  assert.match(dashboard, /id="seller-first-steps-dismiss"[^>]*aria-label="إغلاق خطوات البداية"/);
  assert.match(dashboard, /id="seller-first-steps-dismiss"[^>]*min-h-\[44px\][^>]*min-w-\[44px\]/);
  assert.doesNotMatch(dashboard, /مش دلوقتي/);
  assert.match(dashboard, /<dialog id="seller-first-steps-dismiss-confirmation"[^>]*aria-modal="true"/);
  assert.match(dashboard, /تخفي خطوات البداية؟/);
  assert.match(dashboard, /لسه عندك/);
  assert.match(dashboard, /مش هيظهر تاني/);
  assert.match(dashboard, /id="seller-first-steps-dismiss-cancel"[^>]*>لأ، خلّيها</);
  assert.match(dashboard, /id="seller-first-steps-dismiss-confirm"[^>]*bg-black[^>]*>أيوه، اخفيها</);
  // Only the confirm button persists the dismissal; cancel/Escape/backdrop
  // close the dialog and return focus to the X without persisting.
  assert.match(dashboard, /confirmBtn\.onclick = \(\) => \{[^}]*dismissed: true/);
  assert.match(dashboard, /cancelBtn\.onclick = \(\) => dialog\.close\(\)/);
  assert.match(dashboard, /event\.target === dialog/);
  assert.match(dashboard, /dialog\.onclose = \(\) => \{\s*if \(!confirmed\) dismissBtn\.focus\(\);/);
  assert.match(dashboard, /dialog\.showModal\(\)/);
  assert.match(dashboard, /تمام، متجرك جاهز/);
  assert.match(dashboard, /sellerFirstStepsStorageKey\(store\.currentSellerId\)/);
  assert.match(dashboard, /shareDone: true/);
  assert.match(dashboard, /dismissed: true/);
  const importPage = `${await readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')}`;
  assert.match(importPage, /download-csv-template-btn/);
  assert.match(importPage, /buildCsvImportTemplate/);
  const staticAssets = await readFile(new URL('../src/shared/server/static-assets.js', import.meta.url), 'utf8');
  assert.match(staticAssets, /\/src\/features\/seller\/seller-first-steps\.js/);
});

test('compact card: expanded first view, collapsed choice remembered, next-step CTA', async () => {
  // First view (collapsed never set) expands; explicit choices stick.
  assert.equal(resolveSellerFirstStepsExpanded({ collapsed: null }), true);
  assert.equal(resolveSellerFirstStepsExpanded({}), true);
  assert.equal(resolveSellerFirstStepsExpanded({ collapsed: false }), true);
  assert.equal(resolveSellerFirstStepsExpanded({ collapsed: true }), false);
  const roundTrip = parseSellerFirstStepsState(
    serializeSellerFirstStepsState({ collapsed: true })
  );
  assert.equal(resolveSellerFirstStepsExpanded(roundTrip), false);

  // Next step is the first incomplete completable step, never import.
  const fresh = buildSellerFirstSteps({ profile: null, listings: [] });
  assert.equal(fresh.nextStep.id, 'profile');
  assert.equal(fresh.expanded, true);
  const afterProfile = buildSellerFirstSteps({ profile: completeProfile, listings: [] });
  assert.equal(afterProfile.nextStep.id, 'first-listing');
  const afterListing = buildSellerFirstSteps({
    profile: completeProfile,
    listings: [{ id: 'l1', photoUrls: [] }],
    collapsed: true
  });
  assert.equal(afterListing.nextStep.id, 'photo');
  assert.equal(afterListing.expanded, false);
  const allDone = buildSellerFirstSteps({
    profile: completeProfile,
    listings: [{ id: 'l1', photoUrls: ['https://img.test/a.jpg'] }],
    shareDone: true
  });
  assert.equal(allDone.nextStep, null);

  const dashboard = `${await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/dashboard/first-steps.js', import.meta.url), 'utf8')}`;
  assert.match(dashboard, /seller-first-steps-toggle/);
  assert.match(dashboard, /aria-expanded/);
  assert.match(dashboard, /aria-controls="seller-first-steps-body"/);
  assert.match(dashboard, /seller-first-steps-next/);
  assert.match(dashboard, /الخطوة الجاية/);
  assert.match(dashboard, /collapsed: expanded/);
  assert.match(dashboard, /md:grid-cols-2/);
  assert.match(dashboard, /hidden sm:block text-xs/);
});

test('onboarding card loader and CTAs are black, not green', async () => {
  const dashboard = await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8');
  const dashboardJs = await readFile(new URL('../src/features/seller/dashboard/first-steps.js', import.meta.url), 'utf8');
  const cardStart = dashboard.indexOf('id="seller-first-steps"');
  const cardEnd = dashboard.indexOf('id="seller-monthly-roi"');
  assert.ok(cardStart > -1 && cardEnd > cardStart);
  const card = dashboard.slice(cardStart, cardEnd);
  // Only the completion banner is light green; loader/CTAs stay black.
  const cardWithoutBanner = card.replace(/<div id="seller-first-steps-complete"[\s\S]*?<\/div>/, '');
  assert.doesNotMatch(cardWithoutBanner, /emerald|green/);
  assert.match(card, /id="seller-first-steps-progress" class="h-full bg-black/);
  assert.match(card, /id="seller-first-steps-next"[^>]*bg-black text-white[^>]*hover:bg-neutral-800/);
  // Rendered step rows (done state) also carry no green.
  const renderStart = dashboardJs.indexOf('list.innerHTML = state.steps.map');
  const renderEnd = dashboardJs.indexOf("const shareLink = list.querySelector", renderStart);
  assert.ok(renderStart > -1 && renderEnd > renderStart);
  assert.doesNotMatch(dashboardJs.slice(renderStart, renderEnd), /emerald|green/);
});

test('completed card auto-hides on refresh; light-green banner, no emoji, no hide button', async () => {
  const withPhoto = [{ id: 'l1', photoUrls: ['https://img.test/a.jpg'] }];
  const base = { profile: completeProfile, listings: withPhoto, shareDone: true };
  // Fresh load already complete (never seen or seen before): hidden.
  assert.equal(buildSellerFirstSteps(base).show, false);
  assert.equal(buildSellerFirstSteps({ ...base, completedSeen: true }).show, false);
  // Last step finished in this view: shown once, then persisted seen hides it.
  assert.equal(buildSellerFirstSteps({ ...base, completedThisView: true }).show, true);
  const seen = parseSellerFirstStepsState(serializeSellerFirstStepsState({ completedSeen: true }));
  assert.equal(seen.completedSeen, true);
  assert.equal(buildSellerFirstSteps({ ...base, completedSeen: seen.completedSeen }).show, false);
  // Incomplete again (e.g. listing deleted): card returns to help.
  assert.equal(buildSellerFirstSteps({ profile: completeProfile, listings: [], completedSeen: true }).show, true);

  const dashboard = `${await readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/dashboard/first-steps.js', import.meta.url), 'utf8')}`;
  const banner = dashboard.match(/id="seller-first-steps-complete"[^>]*>[^<]*/)[0];
  assert.doesNotMatch(banner, /🎉/);
  assert.match(banner, /bg-emerald-100/);
  assert.match(banner, /text-emerald-900/);
  assert.match(banner, /تمام، متجرك جاهز! خلصت كل خطوات البداية، بالتوفيق في البيع\./);
  assert.match(dashboard, /completedSeen: true/);
  assert.match(dashboard, /sellerFirstStepsCompletedThisView/);
  assert.match(dashboard, /dismissBtn\.classList\.toggle\('hidden', state\.allDone\)/);
  assert.doesNotMatch(dashboard, /state\.allDone \? 'إخفاء'/);
  const locales = await readFile(new URL('../locales/en.json', import.meta.url), 'utf8');
  assert.doesNotMatch(locales, /🎉 تمام، متجرك جاهز/);
  assert.match(locales, /"تمام، متجرك جاهز![^"]*": "All set, your store is ready!/);
});
