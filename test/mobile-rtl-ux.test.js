import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();

const ALL_PAGES = [
  'home_page/code.html',
  'listing_page/code.html',
  'product_info_page/code.html',
  'seller_dashboard/code.html',
  'seller_product_creation/code.html',
  'seller_product_import/code.html',
  'login/code.html',
  'buyer_account/code.html',
  'seller_account/code.html',
  'account_access/code.html',
];

async function readText(relPath) {
  return fs.readFile(path.join(ROOT, relPath), 'utf8');
}

test('all canonical pages enforce Arabic RTL document direction, viewport meta, and Arabic fonts', async () => {
  for (const page of ALL_PAGES) {
    const html = await readText(page);
    assert.match(html, /<html[^>]*\bdir="rtl"/i, `${page} must declare dir="rtl" on <html>`);
    assert.match(html, /<html[^>]*\blang="ar"/i, `${page} must declare lang="ar" on <html>`);
    assert.match(
      html,
      /<meta[^>]+(?:name="viewport"[^>]+width=device-width|width=device-width[^>]+name="viewport")/i,
      `${page} must declare responsive viewport meta tag`
    );
    assert.match(html, /family=Cairo/i, `${page} must load the Cairo Arabic font`);
    assert.match(html, /family=Tajawal/i, `${page} must load the Tajawal Arabic font`);
  }
});

test('seller-locale.js defines RTL/LTR icon mirroring, sidebar/dropdown flipping, tabular-nums, and borderless ghost EN/AR language toggle', async () => {
  const localeJs = await readText('src/shared/lib/seller-locale.js');
  assert.match(localeJs, /html\[dir="rtl"\]\s+\.rtl-mirror\s*\{\s*transform:\s*scaleX\(-1\);/i);
  assert.match(localeJs, /html\[dir="ltr"\]\s+\.ltr-mirror\s*\{\s*transform:\s*scaleX\(-1\);/i);
  assert.match(localeJs, /html\[dir="ltr"\]\s+#seller-sidebar/i);
  assert.match(localeJs, /html\[dir="ltr"\]\s+#add-part-dropdown-menu/i);
  assert.match(localeJs, /font-variant-numeric:\s*tabular-nums/i);
  assert.match(localeJs, /overflow-x:\s*clip/i);
  assert.match(localeJs, /px-2\.5 py-1\.5 rounded-lg/);
  assert.match(localeJs, /<span id="seller-language-label">EN<\/span>/);
  assert.doesNotMatch(localeJs, />translate<\/span>/);
});

test('home_page wires the mobile navigation menu and replaces window.alert with inline feedback', async () => {
  const html = await readText('home_page/code.html');
  assert.match(html, /id="home-mobile-menu-btn"/);
  assert.match(html, /id="home-mobile-menu"/);
  assert.match(html, /id="custom-request-feedback"/);
  assert.doesNotMatch(html, /\b(?:window\.)?alert\s*\(/, 'home_page must not use native alert()');
  assert.match(html, /id="custom-request-phone"[^>]*dir="ltr"/s);
});

test('listing_page provides a dedicated synced mobile search input and formatted LTR part/price readouts', async () => {
  const html = await readText('listing_page/code.html');
  assert.match(html, /id="mobile-search-form"/);
  assert.match(html, /id="mobile-search-input"/);
  assert.match(html, /tabular-nums/);
});

test('product_info_page and seller_dashboard constrain dialog modals to 90dvh with internal scroll', async () => {
  const productHtml = await readText('product_info_page/code.html');
  assert.match(productHtml, /id="buyer-order-modal"[^>]*max-h-\[90dvh\][^>]*overflow-y-auto/s);
  assert.match(productHtml, /id="buyer-order-success-modal"[^>]*max-h-\[90dvh\][^>]*overflow-y-auto/s);
  assert.match(productHtml, /id="buyer-order-contact"[^>]*dir="ltr"/s);

  const dashboardHtml = await readText('seller_dashboard/code.html');
  assert.match(dashboardHtml, /id="seller-order-confirmation"[^>]*max-h-\[90dvh\][^>]*overflow-y-auto/s);
});

test('seller dropdown menus clamp width within narrow mobile viewports', async () => {
  const sellerPages = [
    'seller_dashboard/code.html',
    'seller_product_creation/code.html',
    'seller_product_import/code.html',
  ];
  for (const page of sellerPages) {
    const html = await readText(page);
    assert.match(
      html,
      /id="add-part-dropdown-menu"[^>]*w-\[min\(18rem,calc\(100vw-2rem\)\)\]/s,
      `${page} must clamp #add-part-dropdown-menu width to viewport`
    );
    assert.match(
      html,
      /id="add-part-dropdown-menu"[^>]*max-sm:fixed[^>]*max-sm:inset-x-3[^>]*max-sm:top-\[calc\(4\.875rem_\+_env\(safe-area-inset-top,0px\)\)\][^>]*max-sm:w-auto/s,
      `${page} must anchor #add-part-dropdown-menu as a viewport-fixed sheet below the 70px header on mobile so it cannot overflow off-canvas from the mid-header button`
    );
  }
  const localeJs = await readText('src/shared/lib/seller-locale.js');
  assert.match(
    localeJs,
    /@media\(min-width:640px\)\{html\[dir="ltr"\] #add-part-dropdown-menu\{left:auto!important;right:0!important\}\}/,
    'seller-locale.js must only flip #add-part-dropdown-menu on >=640px so the mobile fixed sheet keeps its inset-x margins in LTR'
  );
});

test('account and login phone fields enforce LTR input direction and tabular-nums', async () => {
  const checks = [
    ['login/code.html', 'identifier-input'],
    ['buyer_account/code.html', 'buyer-auth-phone'],
    ['buyer_account/code.html', 'buyer-profile-phone'],
    ['seller_account/code.html', 'seller-profile-phone'],
  ];
  for (const [page, id] of checks) {
    const html = await readText(page);
    const inputMatch = html.match(new RegExp(`<input[^>]*\\bid="${id}"[^>]*>`, 'i'));
    assert.ok(inputMatch, `${page} must contain input#${id}`);
    assert.match(inputMatch[0], /\bdir="ltr"/i, `${page} input#${id} must specify dir="ltr"`);
    assert.match(inputMatch[0], /\btabular-nums\b/, `${page} input#${id} must specify tabular-nums`);
  }
});

test('all pages prevent Material Symbols ligature text flash (FOUT) using display=block and icons-ready guard', async () => {
  for (const page of ALL_PAGES) {
    const html = await readText(page);
    if (page === 'listing_page/code.html') {
      // Listing page: display=swap (font diet) is safe because the
      // icons-ready guard below still hides raw ligatures until load.
      assert.match(
        html,
        /Material\+Symbols\+Outlined[^"']*display=swap/i,
        `${page} loads Material Symbols with display=swap`
      );
    } else {
      assert.doesNotMatch(
        html,
        /Material\+Symbols\+Outlined[^"']*display=swap/i,
        `${page} must not load Material Symbols with display=swap (causes raw ligature text flash)`
      );
      assert.match(
        html,
        /Material\+Symbols\+Outlined[^"']*display=block/i,
        `${page} must load Material Symbols with display=block`
      );
    }
    assert.match(
      html,
      /html:not\(\.icons-ready\)\s+\.material-symbols-outlined/,
      `${page} must hide raw icon ligatures until Material Symbols font is loaded`
    );
    assert.match(
      html,
      /icons-ready/,
      `${page} must wire icons-ready class reveal after Material Symbols font loads`
    );
  }
});

test('SEO metadata, JSON-LD, preconnect order, viewport-fit=cover, and noindex directives are properly configured', async () => {
  const publicPages = ['home_page/code.html', 'listing_page/code.html', 'product_info_page/code.html'];
  const privatePages = [
    'login/code.html',
    'account_access/code.html',
    'buyer_account/code.html',
    'seller_account/code.html',
    'seller_dashboard/code.html',
    'seller_product_creation/code.html',
    'seller_product_import/code.html',
  ];

  for (const page of ALL_PAGES) {
    const html = await readText(page);
    assert.match(html, /viewport-fit=cover/i, `${page} must include viewport-fit=cover`);
    const preconnectIdx = html.indexOf('rel="preconnect"');
    const firstGoogleFontCssIdx = html.indexOf('https://fonts.googleapis.com/css2?');
    assert.ok(preconnectIdx !== -1 && firstGoogleFontCssIdx !== -1, `${page} must have preconnect and Google Fonts`);
    assert.ok(preconnectIdx < firstGoogleFontCssIdx, `${page} must place preconnect before Google Fonts stylesheets`);
  }

  for (const page of publicPages) {
    const html = await readText(page);
    assert.match(html, /<meta\s+name="description"\s+content="[^"]{40,}"/i, `${page} must have a descriptive meta description`);
    assert.match(html, /<link\s+rel="canonical"\s+href="\/[^"]*"/i, `${page} must declare a canonical link`);
    assert.match(html, /property="og:title"/i, `${page} must include og:title`);
    assert.match(html, /property="og:description"/i, `${page} must include og:description`);
    assert.match(html, /property="og:image"/i, `${page} must include og:image`);
    assert.match(html, /name="twitter:card"/i, `${page} must include twitter:card`);
    assert.match(html, /type="application\/ld\+json"/i, `${page} must include Schema.org JSON-LD`);
  }

  for (const page of privatePages) {
    const html = await readText(page);
    assert.match(html, /<meta\s+name="robots"\s+content="noindex,\s*nofollow"/i, `${page} must declare noindex, nofollow`);
  }
});

test('mobile UX audit improvements: collapsible filter drawer, LCP eager loading, rem typography, 16px mobile inputs, and thumb-zone nav', async () => {
  const twConfig = await readText('tailwind.config.cjs');
  assert.doesNotMatch(twConfig, /['"]headline-xl['"]:\s*\['\d+px'/, 'tailwind.config.cjs must use rem units instead of fixed px font sizes');
  assert.match(twConfig, /['"]headline-xl['"]:\s*\['[\d.]+rem'/, 'tailwind.config.cjs must define headline-xl in rem');

  const listing = await readText('listing_page/code.html');
  const productCardJs = await readText('src/features/listings/product-card.js');
  assert.match(listing, /id="mobile-filter-open-btn"/, 'listing_page must provide collapsible mobile filter drawer trigger');
  assert.match(listing, /id="listing-filters-aside"[^>]*class="[^"]*hidden\s+lg:block/, 'listing_page filter sidebar must collapse on mobile so products appear above the fold');
  assert.match(listing, /id="listing-mobile-menu-btn"/, 'listing_page must include mobile navigation menu button');
  assert.match(`${listing}\n${productCardJs}`, /loading="eager"\s+fetchpriority="high"/, 'listing_page must load above-the-fold LCP cards eagerly with high priority');
  assert.match(listing, /id="mobile-search-input"[^>]*text-base/, 'listing_page mobile search input must use text-base (16px) to prevent iOS auto-zoom');
  assert.match(listing, /mobile-bottom-nav/, 'listing_page must include thumb-zone mobile bottom navigation');

  const product = await readText('product_info_page/code.html');
  assert.match(product, /id="detail-main-img"[^>]*loading="eager"\s+fetchpriority="high"/, 'product_info_page main image must load eagerly with high priority');
  assert.match(product, /id="product-mobile-menu-btn"/, 'product_info_page must include mobile navigation menu button');
  assert.match(product, /id="product-mobile-search-btn"/, 'product_info_page must include mobile search toggle');
  assert.match(product, /mobile-bottom-nav/, 'product_info_page must include thumb-zone mobile bottom navigation');
  assert.match(product, /id="product-jsonld"/, 'product_info_page must include dynamic Product JSON-LD script');

  const home = await readText('home_page/code.html');
  assert.match(home, /تعرّف على تجارنا/, 'home_page merchants heading uses Egyptian-dialect copy');
  assert.match(home, /mobile-bottom-nav/, 'home_page must include thumb-zone mobile bottom navigation');
  assert.match(home, /id="custom-request-car"[^>]*text-base/, 'home_page custom request inputs must use text-base on mobile');
});

test('global headers render balanced 3-zone layout, Account Dropdown Pill, mobile account drawer, and seller sidebar keeps logout pinned inside 100dvh', async () => {
  const pagesWithAuthNav = [
    'buyer_account/code.html',
    'home_page/code.html',
    'listing_page/code.html',
    'product_info_page/code.html',
    'visual_finder/code.html',
    'sellers_page/code.html',
    'seller_profile/code.html',
    'seller_account/code.html',
    'account_access/code.html',
    'login/code.html',
  ];

  for (const page of pagesWithAuthNav) {
    const html = await readText(page);
    const headerMatch = html.match(/<header[\s\S]*?<\/header>/i);
    assert.ok(headerMatch, `${page} must include a <header>`);
    assert.match(headerMatch[0], /data-guest-actions/, `${page} header must include data-guest-actions`);
    assert.match(headerMatch[0], /data-account-access-link/, `${page} header must include data-account-access-link`);
    assert.match(headerMatch[0], /data-account-menu-trigger[^>]*aria-haspopup="menu"/, `${page} header must include Account Dropdown Pill trigger`);
    assert.match(headerMatch[0], /data-account-dropdown-panel/, `${page} header must include Account Dropdown panel`);
    assert.match(headerMatch[0], /data-buyer-signout/, `${page} header must include sign-out inside dropdown and mobile drawer`);
    assert.match(headerMatch[0], /data-nav-lang-slot/, `${page} header must provide a borderless language toggle slot`);
    assert.match(html, /data-mobile-account-card/, `${page} mobile drawer must include logged-in account card`);
    assert.doesNotMatch(
      headerMatch[0],
      /<div class="flex min-w-0 items-center/,
      `${page} brand container must use shrink-0 instead of min-w-0 so trailing icons never overlap the brand title`
    );
  }

  const homeHtml = await readText('home_page/code.html');
  assert.match(homeHtml, /data-home-header-search/, 'home_page header search container must exist');
  assert.doesNotMatch(homeHtml, /data-home-header-search[^>]*opacity-0/, 'home_page header search must be immediately visible at top of page');

  const dashboard = await readText('seller_dashboard/code.html');
  assert.match(
    dashboard,
    /<aside id="seller-sidebar"[^>]*h-\[100dvh\][^>]*lg:h-screen/i,
    'seller_dashboard sidebar must use h-[100dvh] on mobile instead of h-screen so the bottom logout action stays inside the visible viewport'
  );
  assert.match(
    dashboard,
    /id="seller-sidebar"[\s\S]*?flex flex-1 min-h-0 flex-col[\s\S]*?overflow-y-auto/i,
    'seller_dashboard sidebar upper content must be a flex-1 min-h-0 scrollable region'
  );
  assert.match(
    dashboard,
    /shrink-0[^>]*pb-\[max\(1\.25rem,env\(safe-area-inset-bottom\)\)\][\s\S]*?id="seller-sign-out"/i,
    'seller_dashboard sidebar must pin #seller-sign-out inside a shrink-0 safe-area footer'
  );
  assert.match(dashboard, /id="mobile-nav-close"/, 'seller_dashboard mobile sidebar must include a close button');
  assert.match(dashboard, /data-account-menu-trigger/, 'seller_dashboard header must include Account Dropdown Pill trigger');

  for (const [page, menuId] of [
    ['home_page/code.html', 'home-mobile-menu'],
    ['listing_page/code.html', 'listing-mobile-menu'],
    ['product_info_page/code.html', 'product-mobile-menu'],
  ]) {
    const html = await readText(page);
    const headerMatch = html.match(/<header[\s\S]*?<\/header>/i);
    assert.ok(headerMatch, `${page} must include a <header>`);
    const drawerMatch = headerMatch[0].match(new RegExp(`<nav id="${menuId}"[\\s\\S]*?<\\/nav>`, 'i'));
    assert.ok(drawerMatch, `${page} must include #${menuId}`);
    assert.match(drawerMatch[0], /data-seller-dashboard-link/, `${page} #${menuId} must include Seller Dashboard link`);
    assert.match(drawerMatch[0], /data-seller-profile-link/, `${page} #${menuId} must include Store Profile link`);
    assert.match(drawerMatch[0], /data-buyer-profile-link/, `${page} #${menuId} must include Buyer Profile link`);
    assert.match(drawerMatch[0], /data-mobile-lang-toggle/, `${page} #${menuId} must include language toggle in mobile drawer`);
  }
});

test('compiled app.css includes all critical mobile layout, z-index, safe-area, and viewport utilities', async () => {
  const css = await readText('app.css');
  const requiredTokens = [
    '.grid-cols-4',
    '.z-\\[95\\]',
    '.z-\\[65\\]',
    '.z-\\[70\\]',
    '.h-\\[100dvh\\]',
    '.max-h-\\[88dvh\\]',
    '.overscroll-contain',
    '.safe-bottom',
    '.mobile-bottom-nav',
    '.pb-20',
    '.pb-24',
    '.min-w-\\[48px\\]',
    '.min-w-\\[40px\\]',
    '.bg-zinc-900',
    '.border-zinc-900',
    '.text-zinc-900',
    '.flex-col-reverse',
  ];
  for (const token of requiredTokens) {
    assert.ok(css.includes(token), `Compiled app.css is stale or missing ${token} (run npm run build:css)`);
  }
});

test('mobile touch interactions: drag-safe combobox, visualViewport clamping, ref-counted scroll lock, back-button overlay, and fresh SW', async () => {
  const comboboxJs = await readText('src/features/listings/vehicle-combobox.js');
  assert.match(comboboxJs, /pointermove/, 'vehicle-combobox must track pointermove to avoid selecting options during touch scroll');
  assert.match(comboboxJs, /event\.pointerType === 'mouse'/, 'vehicle-combobox must only preventDefault on mouse pointerdown');
  assert.match(comboboxJs, /visualViewport/, 'vehicle-combobox must account for visualViewport offset and keyboard height');
  assert.match(comboboxJs, /mobile-bottom-nav/, 'vehicle-combobox must clamp above visible mobile bottom navigation');
  assert.match(comboboxJs, /text-base md:text-sm/, 'vehicle-combobox compact input must be 16px on mobile to prevent iOS zoom');

  const htmlUtils = await import('../src/shared/lib/html-utils.js');
  assert.equal(typeof htmlUtils.lockPageScroll, 'function');
  assert.equal(typeof htmlUtils.unlockPageScroll, 'function');
  assert.equal(typeof htmlUtils.isTouchCoarseDevice, 'function');

  // Verify reference-counted page scroll lock with a lightweight mock document
  const prevDoc = globalThis.document;
  try {
    const htmlClasses = new Set();
    const bodyClasses = new Set();
    const htmlStyle = { overflow: '' };
    const makeClassList = set => ({
      add: (...names) => names.forEach(n => set.add(n)),
      remove: (...names) => names.forEach(n => set.delete(n)),
      contains: name => set.has(name),
    });
    globalThis.document = {
      documentElement: { style: htmlStyle, classList: makeClassList(htmlClasses) },
      body: { style: {}, classList: makeClassList(bodyClasses) },
    };
    htmlUtils.lockPageScroll('drawer');
    htmlUtils.lockPageScroll('search');
    assert.equal(htmlClasses.has('overflow-hidden'), true);
    assert.equal(bodyClasses.has('overflow-hidden'), true);
    htmlUtils.unlockPageScroll('drawer');
    assert.equal(htmlClasses.has('overflow-hidden'), true, 'scroll must stay locked while another owner remains active');
    htmlUtils.unlockPageScroll('search');
    assert.equal(htmlClasses.has('overflow-hidden'), false, 'scroll must unlock once all owners release');
    assert.equal(bodyClasses.has('overflow-hidden'), false);
  } finally {
    globalThis.document = prevDoc;
  }

  const searchBarJs = await readText('src/features/listings/search-bar-enhanced.js');
  assert.match(searchBarJs, /lockPageScroll/, 'search-bar-enhanced must use shared lockPageScroll');
  assert.match(searchBarJs, /seller-language-changed/, 'mobile search overlay must sync language on seller-language-changed');
  assert.match(searchBarJs, /popstate/, 'mobile search overlay must close cleanly on hardware/gesture Back');

  const swJs = await readText('sw.js');
  assert.match(swJs, /seller-app-shell-v(?:3[6-9]|[4-9]\d|\d{3,})/, 'sw.js must bump cache version after mobile asset updates');
  assert.match(swJs, /STATIC_CACHE_PATHS\.has[\s\S]*fetchWithTimeout[\s\S]*catch[\s\S]*cache\.match/, 'sw.js must serve static CSS/JS network-first to prevent HTML/CSS skew');

  const localeJs = await readText('src/shared/lib/seller-locale.js');
  assert.doesNotMatch(localeJs, /after:-inset-2/, 'language toggle must not bleed hit area onto adjacent mobile header buttons');
  assert.match(localeJs, /sessionStorage/, 'seller-locale.js must cache English dictionary in sessionStorage to avoid AR-to-EN flash');
  assert.match(localeJs, /form\[role="search"\]\[dir\]/, 'seller-locale.js must flip search form direction in English mode');

  const listingHtml = `${await readText('listing_page/code.html')}\n${await readText('src/features/listings/listing-page.page.js')}`;
  assert.match(listingHtml, /data-mobile-account-link/, 'listing_page bottom nav must use auth-aware data-mobile-account-link');
  assert.match(listingHtml, /lockPageScroll\("listing-filter-drawer"\)/, 'listing_page filter drawer must use ref-counted scroll lock');

  const homeHtml = await readText('home_page/code.html');
  assert.match(homeHtml, /data-mobile-account-link/, 'home_page bottom nav must use auth-aware data-mobile-account-link');

  const productHtml = await readText('product_info_page/code.html');
  assert.match(productHtml, /data-mobile-account-link/, 'product_info_page bottom nav must use auth-aware data-mobile-account-link');
  assert.match(productHtml, /pb-24 md:pb-0/, 'product_info_page footer must clear the mobile bottom nav');

  const loginHtml = await readText('login/code.html');
  assert.doesNotMatch(loginHtml, /border-1\.5|active:scale-98/, 'login page must not use invalid Tailwind classes');
  assert.match(loginHtml, /<div class="flex-1 border-t border-outline-variant"><\/div>\s*<span id="seller-divider-text"/, 'login divider must have balanced lines on both sides');

  const paginationJs = await readText('src/features/orders/order-pagination.js');
  assert.match(paginationJs, /data-pagination-size[^>]*text-base sm:text-xs/, 'pagination size select must use 16px on mobile');
});



