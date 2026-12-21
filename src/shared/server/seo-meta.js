// Server-side SEO / share-preview helpers for Souq Al-Asli.
//
// Pure functions only: building escaped meta tags, JSON-LD and the sitemap
// from REAL public rows (approved + available listings from verified,
// non-suspended sellers). Anything missing, draft, suspended or dummy falls
// back to honest site defaults — never invented prices, photos or ratings.

import {
  VEHICLE_YEAR_MAX,
  VEHICLE_YEAR_MIN,
  formatVehicleDisplay,
  getMakeLabel,
  resolveCanonicalMake,
  resolveCanonicalModel
} from '../../features/listings/vehicle-catalog.js';
import { getCategoryRecord, getPartRecord } from '../../../product-categories.js';

export const SEO_SITE_NAME = 'سوق الأصلي';
export const SEO_DEFAULT_IMAGE_PATH = '/seller-app-icon.png';
export const SITEMAP_LISTING_CAP = 5000;
export const SITEMAP_SELLER_CAP = 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Virtual demo catalog ids (src/features/listings/dummy-catalog.js) must never be indexed
// or previewed as if they were real stock.
const DUMMY_ID_PREFIX = 'dummy-v2__';

export function isSeoUuid(value) {
  return UUID_RE.test(String(value || '').trim());
}

export function cleanSeoText(value, maxLength = 300) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// XML text/attribute escaping is the same set for our sitemap output.
export const escapeXml = escapeHtml;

function isPrivateAiStudioDevOrigin(urlValue) {
  try {
    const host = new URL(String(urlValue || '').trim()).hostname.toLowerCase();
    return host.startsWith('ais-dev-') && host.endsWith('.run.app');
  } catch {
    return false;
  }
}

function validEnvOrigin(value) {
  const trimmed = typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
  return /^https?:\/\/[^/\s]+$/i.test(trimmed) ? trimmed : '';
}

// A request Host is only trusted when it is a plain hostname[:port] —
// no userinfo, path, whitespace or header-injection characters.
export function isValidRequestHost(host) {
  const value = String(host || '').trim().toLowerCase();
  if (!value || value.length > 253) return false;
  const match = value.match(/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)(?::(\d{1,5}))?$/);
  if (!match) return false;
  if (match[2] && Number(match[2]) > 65535) return false;
  return true;
}

/**
 * Absolute origin for canonical/OG/sitemap URLs: configured public origin
 * first (PUBLIC_APP_URL / SHARED_APP_URL / non-dev APP_URL), then a validated
 * request host. The Origin header is deliberately not trusted here —
 * crawlers and WhatsApp's fetcher do not send a meaningful one.
 */
export function resolveSeoOrigin(req, env = process.env) {
  for (const candidate of [env?.PUBLIC_APP_URL, env?.SHARED_APP_URL]) {
    const origin = validEnvOrigin(candidate);
    if (origin) return origin;
  }
  const appUrl = validEnvOrigin(env?.APP_URL);
  if (appUrl && !isPrivateAiStudioDevOrigin(appUrl)) return appUrl;

  const host = String(
    (req && typeof req.get === 'function' ? req.get('host') : '') ||
    req?.headers?.host ||
    ''
  ).split(',')[0].trim();
  if (isValidRequestHost(host)) {
    const proto = String(req?.protocol || '').toLowerCase() === 'http' ? 'http' : 'https';
    return `${proto}://${host.toLowerCase()}`;
  }
  if (appUrl) return appUrl;
  return 'https://localhost';
}

export function absoluteSeoUrl(origin, pathOrUrl) {
  const value = String(pathOrUrl || '').trim();
  if (!value) return '';
  if (/^https?:\/\/[^/\s]+/i.test(value)) {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : '';
    } catch {
      return '';
    }
  }
  if (value.startsWith('/') && !value.startsWith('//')) {
    return `${String(origin || '').replace(/\/+$/, '')}${value}`;
  }
  return '';
}

/** Real uploaded photo only — placeholders/icons are not listing photos. */
export function pickListingPhoto(listing, origin) {
  const urls = Array.isArray(listing?.photo_urls) ? listing.photo_urls : [];
  for (const raw of urls) {
    const url = absoluteSeoUrl(origin, raw);
    if (!url) continue;
    if (url.includes('/assets/part-placeholders/')) continue;
    if (url.endsWith(SEO_DEFAULT_IMAGE_PATH)) continue;
    return url;
  }
  return '';
}

export function isPublicSellerRow(row) {
  return Boolean(
    row &&
    isSeoUuid(row.id) &&
    row.is_verified === true &&
    row.is_suspended !== true
  );
}

/**
 * A listing is public for SEO/share previews only when it is approved,
 * available, in stock (when inventory is tracked), not a dummy/demo row,
 * and — when the verified-seller set is known — owned by a verified seller.
 */
export function isPublicListingRow(row, verifiedSellerIds = null) {
  if (!row || !isSeoUuid(row.id)) return false;
  if (String(row.id).startsWith(DUMMY_ID_PREFIX)) return false;
  if (String(row.status || '').toLowerCase() !== 'approved') return false;
  if (row.is_available !== true) return false;
  if (row.track_inventory) {
    const available = (Number(row.quantity ?? 1) || 0) - (Number(row.reserved_quantity) || 0);
    if (available <= 0) return false;
  }
  if (verifiedSellerIds) {
    const ownerIds = [row.seller_profile_id, row.seller_id]
      .map(id => String(id || '').trim())
      .filter(Boolean);
    if (!ownerIds.some(id => verifiedSellerIds.has(id))) return false;
  }
  return true;
}

export function formatPriceEgp(price) {
  const value = Number(price);
  if (!Number.isFinite(value) || value <= 0) return '';
  return `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })} جنيه`;
}

function sellerDisplayName(seller, listing = null) {
  return cleanSeoText(
    seller?.store_name || seller?.seller_name || listing?.seller_name || '',
    80
  );
}

function sellerGovernorate(seller, listing = null) {
  return cleanSeoText(seller?.governorate || '', 60) ||
    cleanSeoText(String(listing?.seller_location || '').split(/[،,-]/)[0], 60);
}

export function buildListingSeo({ listing, seller = null, origin }) {
  const partName = cleanSeoText(listing?.part_name, 90) || 'قطعة غيار أصلية';
  const vehicle = cleanSeoText(
    formatVehicleDisplay({ make: listing?.make, model: listing?.model, year: listing?.year, lang: 'ar' }),
    70
  );
  const priceLabel = formatPriceEgp(listing?.price);
  const storeName = sellerDisplayName(seller, listing);
  const governorate = sellerGovernorate(seller, listing);
  const canonical = `${origin}/product_info_page?id=${encodeURIComponent(String(listing.id))}`;
  const image = pickListingPhoto(listing, origin) || `${origin}${SEO_DEFAULT_IMAGE_PATH}`;

  const title = cleanSeoText(
    `${partName}${vehicle ? ` ${vehicle}` : ''}${priceLabel ? ` بـ${priceLabel}` : ''} | ${SEO_SITE_NAME}`,
    110
  );
  const descriptionParts = [
    `${partName}${vehicle ? ` متوافقة مع ${vehicle}` : ''}`,
    priceLabel ? `بسعر ${priceLabel}` : '',
    storeName ? `عند ${storeName}${governorate ? ` في ${governorate}` : ''}` : '',
    cleanSeoText(listing?.fitment_evidence, 90),
    `شوف الصور واطلبها من ${SEO_SITE_NAME}`
  ].filter(Boolean);
  const description = cleanSeoText(descriptionParts.join(' — '), 175);

  const price = Number(listing?.price);
  const offer = {
    '@type': 'Offer',
    url: canonical,
    priceCurrency: 'EGP',
    availability: 'https://schema.org/InStock'
  };
  if (Number.isFinite(price) && price > 0) offer.price = String(price);
  if (storeName) {
    offer.seller = { '@type': 'Organization', name: storeName };
    if (governorate) {
      offer.seller.address = {
        '@type': 'PostalAddress',
        addressRegion: governorate,
        addressCountry: 'EG'
      };
    }
  }

  const product = {
    '@type': 'Product',
    name: partName,
    description,
    url: canonical,
    offers: offer
  };
  const photo = pickListingPhoto(listing, origin);
  if (photo) product.image = [photo];
  const partNumber = cleanSeoText(listing?.part_number, 60);
  if (partNumber) product.sku = partNumber;
  const brand = cleanSeoText(getMakeLabel(listing?.make, 'ar') || listing?.make, 60);
  if (brand) product.brand = { '@type': 'Brand', name: brand };
  const category = cleanSeoText(listing?.category, 60);
  if (category) product.category = category;

  return {
    title,
    description,
    canonical,
    image,
    type: 'product',
    price: Number.isFinite(price) && price > 0 ? String(price) : '',
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        product,
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'الرئيسية', item: `${origin}/` },
            { '@type': 'ListItem', position: 2, name: 'قطع الغيار', item: `${origin}/listing_page` },
            { '@type': 'ListItem', position: 3, name: partName, item: canonical }
          ]
        }
      ]
    }
  };
}

export function buildSellerSeo({ seller, origin, activeListingsCount = null }) {
  const storeName = sellerDisplayName(seller) || 'تاجر معتمد';
  const governorate = sellerGovernorate(seller);
  const area = cleanSeoText(seller?.area, 60);
  const place = [governorate, area].filter(Boolean).join('، ');
  const canonical = `${origin}/seller_profile?id=${encodeURIComponent(String(seller.id))}`;
  const image = `${origin}${SEO_DEFAULT_IMAGE_PATH}`;

  const title = cleanSeoText(
    `${storeName}${place ? ` — قطع غيار أصلية في ${place}` : ''} | ${SEO_SITE_NAME}`,
    110
  );
  const count = Number(activeListingsCount);
  const description = cleanSeoText([
    `${storeName} تاجر معتمد على ${SEO_SITE_NAME}${place ? ` في ${place}` : ''}`,
    Number.isFinite(count) && count > 0
      ? `عنده ${count.toLocaleString('en-US')} قطعة غيار أصلية متاحة دلوقتي`
      : 'شوف قطع الغيار الأصلية المتاحة عنده',
    'واطلب بصور وفيديو القطعة الفعلية قبل الشحن'
  ].join(' — '), 175);

  const store = {
    '@type': 'AutoPartsStore',
    name: storeName,
    description,
    url: canonical
  };
  if (place || governorate) {
    store.address = {
      '@type': 'PostalAddress',
      ...(area ? { addressLocality: area } : {}),
      ...(governorate ? { addressRegion: governorate } : {}),
      addressCountry: 'EG'
    };
  }

  return { title, description, canonical, image, type: 'profile', price: '', jsonLd: { '@context': 'https://schema.org', ...store } };
}

/** Honest site defaults when the id is missing / not found / not public. */
export function buildFallbackSeo({ origin, kind = 'product' }) {
  const isSeller = kind === 'seller';
  const path = isSeller ? '/seller_profile' : '/product_info_page';
  return {
    title: isSeller
      ? `ملف التاجر | ${SEO_SITE_NAME}`
      : `تفاصيل قطعة الغيار الأصلية | ${SEO_SITE_NAME}`,
    description: isSeller
      ? `تعرّف على التجار المعتمدين وقطع الغيار الأصلية المتاحة عندهم على ${SEO_SITE_NAME}.`
      : `قطع غيار سيارات أصلية من تجار معتمدين في مصر على ${SEO_SITE_NAME} — شوف الصور والسعر واطلب بثقة.`,
    canonical: `${origin}${path}`,
    image: `${origin}${SEO_DEFAULT_IMAGE_PATH}`,
    type: isSeller ? 'profile' : 'product',
    price: '',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: SEO_SITE_NAME,
      url: `${origin}/`
    }
  };
}

// Only these listing filters describe an indexable collection; everything
// else (free-text q, sort, page, price bounds, seller, myCar, favourites,
// governorate, year ranges, …) is dropped from the canonical URL so search
// engines see one stable page per make/model/year/category/part.
export const LISTING_COLLECTION_CANONICAL_PARAMS = Object.freeze([
  'category',
  'make',
  'model',
  'part',
  'year'
]);

function collectionQueryValue(query, ...names) {
  for (const name of names) {
    let value = '';
    if (query instanceof URLSearchParams) value = query.get(name) || '';
    else if (typeof query === 'string') value = new URLSearchParams(query).get(name) || '';
    else if (query && typeof query === 'object') value = query[name] ?? '';
    const cleaned = cleanSeoText(value, 80);
    if (cleaned && cleaned.toLowerCase() !== 'all') return cleaned;
  }
  return '';
}

function collectionYear(value) {
  const text = String(value ?? '').replace(/[٠-٩۰-۹]/g, ch => '٠١٢٣٤٥٦٧٨٩'.indexOf(ch) >= 0
    ? String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch))
    : String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch))).trim();
  if (!/^\d{4}$/.test(text)) return '';
  const year = Number(text);
  return year >= VEHICLE_YEAR_MIN && year <= VEHICLE_YEAR_MAX ? text : '';
}

function humanizeTaxonomyFallback(value) {
  const text = cleanSeoText(value, 60);
  if (/^[a-z0-9_\-\s]+$/i.test(text)) {
    return text.replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, ch => ch.toUpperCase());
  }
  return text;
}

/**
 * SEO for a filtered listing collection (/listing_page?make=…&model=…).
 *
 * `query` may be a URLSearchParams, a query string, or a plain object with
 * make/model/year/yearFrom/yearTo/category/part/q/governorate (categoryId /
 * partId aliases accepted). Title/description are built only from the
 * filters actually present — no invented location or warranty claims:
 * the copy invites comparing prices, photos and the seller warranty as
 * stated on each listing. Same return shape as buildListingSeo, with
 * type 'website' and no price, so injectSeoMeta works unchanged.
 */
export function buildListingCollectionSeo({ origin, query } = {}) {
  const base = String(origin || '').replace(/\/+$/, '');

  const rawMake = collectionQueryValue(query, 'make');
  const rawModel = collectionQueryValue(query, 'model');
  const rawCategory = collectionQueryValue(query, 'category', 'categoryId');
  const rawPart = collectionQueryValue(query, 'part', 'partId');
  const year = collectionYear(collectionQueryValue(query, 'year'));
  const yearFrom = collectionYear(collectionQueryValue(query, 'yearFrom', 'year_from'));
  const yearTo = collectionYear(collectionQueryValue(query, 'yearTo', 'year_to'));
  const searchText = collectionQueryValue(query, 'q', 'query');
  const governorate = collectionQueryValue(query, 'governorate');

  // Canonical values: catalog slugs/ids when the filter resolves, so
  // ?make=هيونداي and ?make=hyundai share one canonical URL.
  const makeEntry = resolveCanonicalMake(rawMake);
  const modelRes = resolveCanonicalModel(makeEntry ? makeEntry.slug : rawMake, rawModel);
  const categoryRecord = rawCategory ? getCategoryRecord(rawCategory) : null;
  const partRecord = rawPart ? getPartRecord(rawPart, rawCategory) : null;

  const canonicalValues = {
    category: categoryRecord ? categoryRecord.id : rawCategory,
    make: makeEntry ? makeEntry.slug : rawMake,
    model: modelRes
      ? (modelRes.isLegacyFamily ? modelRes.family.legacySlugs[0] : modelRes.model.slug)
      : rawModel,
    part: partRecord ? partRecord.id : rawPart,
    year
  };
  const canonicalParams = new URLSearchParams();
  for (const name of LISTING_COLLECTION_CANONICAL_PARAMS) {
    if (canonicalValues[name]) canonicalParams.set(name, canonicalValues[name]);
  }
  const canonicalQuery = canonicalParams.toString();
  const canonical = `${base}/listing_page${canonicalQuery ? `?${canonicalQuery}` : ''}`;

  const partLabel = partRecord
    ? cleanSeoText(partRecord.name_ar, 60)
    : humanizeTaxonomyFallback(rawPart);
  const categoryLabel = categoryRecord
    ? cleanSeoText(categoryRecord.name_ar, 60)
    : humanizeTaxonomyFallback(rawCategory);
  const vehicle = cleanSeoText(
    formatVehicleDisplay({ make: rawMake, model: rawModel, year, lang: 'ar' }),
    70
  );
  const yearRange = !year && (yearFrom || yearTo)
    ? (yearFrom && yearTo
      ? (yearFrom === yearTo ? `موديل ${yearFrom}` : `من ${yearFrom} لـ${yearTo}`)
      : yearFrom ? `من ${yearFrom}` : `لحد ${yearTo}`)
    : '';

  // Subject phrase, most specific first. Free-text q only headlines the
  // page when no structured filter does.
  let subject;
  if (partLabel) subject = partLabel;
  else if (categoryLabel) subject = `قطع غيار ${categoryLabel}`;
  else if (vehicle || yearRange) subject = 'قطع غيار';
  else if (searchText) subject = `قطع غيار ${cleanSeoText(searchText, 50)}`;
  else subject = 'قطع غيار سيارات أصلية';

  const heading = cleanSeoText(
    [subject, vehicle, yearRange, governorate ? `في ${governorate}` : '']
      .filter(Boolean)
      .join(' '),
    95
  );
  const title = cleanSeoText(`${heading} | ${SEO_SITE_NAME}`, 110);
  const description = cleanSeoText(
    `تصفح ${heading} على ${SEO_SITE_NAME}، وقارن الأسعار والصور وضمان البائع المكتوب في كل إعلان قبل ما تطلب.`,
    175
  );

  const breadcrumbItems = [
    { '@type': 'ListItem', position: 1, name: 'الرئيسية', item: `${base}/` },
    { '@type': 'ListItem', position: 2, name: 'قطع الغيار', item: `${base}/listing_page` }
  ];
  if (canonicalQuery) {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 3,
      name: heading,
      item: canonical
    });
  }

  return {
    title,
    description,
    canonical,
    image: `${base}${SEO_DEFAULT_IMAGE_PATH}`,
    type: 'website',
    price: '',
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'CollectionPage',
          name: heading,
          description,
          url: canonical,
          isPartOf: { '@type': 'WebSite', name: SEO_SITE_NAME, url: `${base}/` }
        },
        { '@type': 'BreadcrumbList', itemListElement: breadcrumbItems }
      ]
    }
  };
}

function replaceMetaContent(html, attr, key, value) {
  const pattern = new RegExp(
    `(<meta\\b[^>]*\\b${attr}=["']${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*\\bcontent=["'])[^"']*(["'])`,
    'i'
  );
  if (pattern.test(html)) return html.replace(pattern, `$1${escapeHtml(value)}$2`);
  const reverse = new RegExp(
    `(<meta\\b[^>]*\\bcontent=["'])[^"']*(["'][^>]*\\b${attr}=["']${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'])`,
    'i'
  );
  if (reverse.test(html)) return html.replace(reverse, `$1${escapeHtml(value)}$2`);
  return html;
}

function upsertHeadTag(html, tag, markerPattern) {
  if (markerPattern.test(html)) return html.replace(markerPattern, tag);
  return html.replace(/<\/head>/i, `${tag}\n</head>`);
}

/**
 * Inject SEO meta into a static page template. Every interpolated value is
 * HTML-escaped; JSON-LD is serialized with `<` escaped so a part name can
 * never break out of the script element.
 */
export function injectSeoMeta(html, seo, { noindex = false } = {}) {
  let out = String(html || '');
  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(seo.title)}</title>`);
  out = replaceMetaContent(out, 'name', 'description', seo.description);
  out = replaceMetaContent(out, 'property', 'og:type', seo.type);
  out = replaceMetaContent(out, 'property', 'og:title', seo.title);
  out = replaceMetaContent(out, 'property', 'og:description', seo.description);
  out = replaceMetaContent(out, 'property', 'og:image', seo.image);
  out = replaceMetaContent(out, 'name', 'twitter:title', seo.title);
  out = replaceMetaContent(out, 'name', 'twitter:description', seo.description);
  out = replaceMetaContent(out, 'name', 'twitter:image', seo.image);

  out = upsertHeadTag(
    out,
    `<link rel="canonical" href="${escapeHtml(seo.canonical)}">`,
    /<link\b[^>]*\brel=["']canonical["'][^>]*>/i
  );
  out = upsertHeadTag(
    out,
    `<meta property="og:url" content="${escapeHtml(seo.canonical)}">`,
    /<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/i
  );
  if (seo.price) {
    out = upsertHeadTag(
      out,
      `<meta property="product:price:amount" content="${escapeHtml(seo.price)}">\n<meta property="product:price:currency" content="EGP">`,
      /<meta\b[^>]*\bproperty=["']product:price:amount["'][^>]*>(?:\s*<meta\b[^>]*\bproperty=["']product:price:currency["'][^>]*>)?/i
    );
  } else {
    // Collection/seller/fallback pages carry no price: strip any stale
    // product-price tags baked into the template so previews never show
    // a price this page does not have.
    out = out.replace(/\s*<meta\b[^>]*\bproperty=["']product:price:(?:amount|currency)["'][^>]*>/gi, '');
  }
  if (noindex) {
    out = upsertHeadTag(
      out,
      '<meta name="robots" content="noindex, follow">',
      /<meta\b[^>]*\bname=["']robots["'][^>]*>/i
    );
  }

  const jsonLd = JSON.stringify(seo.jsonLd).replace(/</g, '\\u003c');
  const jsonLdPattern = /(<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>)[\s\S]*?(<\/script>)/i;
  if (jsonLdPattern.test(out)) {
    out = out.replace(jsonLdPattern, `$1${jsonLd}$2`);
  } else {
    out = out.replace(/<\/head>/i, `<script type="application/ld+json">${jsonLd}</script>\n</head>`);
  }
  return out;
}

function sitemapLastmod(row) {
  const raw = row?.updated_at || row?.created_at;
  const time = Date.parse(String(raw || ''));
  if (!Number.isFinite(time)) return '';
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * Dynamic sitemap: static pages + public listings + verified sellers.
 * Rows are re-filtered here (defense in depth) and capped.
 */
export function buildSitemapXml({ origin, listings = [], sellers = [] }) {
  const verifiedSellerIds = new Set(
    (sellers || []).filter(isPublicSellerRow).map(row => String(row.id))
  );
  const entries = [
    { loc: `${origin}/`, changefreq: 'daily', priority: '1.0' },
    { loc: `${origin}/listing_page`, changefreq: 'hourly', priority: '0.9' },
    { loc: `${origin}/sellers`, changefreq: 'daily', priority: '0.85' },
    { loc: `${origin}/product_info_page`, changefreq: 'daily', priority: '0.8' }
  ];

  const publicListings = (listings || [])
    .filter(row => isPublicListingRow(row, verifiedSellerIds))
    .slice(0, SITEMAP_LISTING_CAP);
  for (const row of publicListings) {
    entries.push({
      loc: `${origin}/product_info_page?id=${encodeURIComponent(String(row.id))}`,
      lastmod: sitemapLastmod(row),
      changefreq: 'daily',
      priority: '0.7'
    });
  }

  const publicSellers = (sellers || []).filter(isPublicSellerRow).slice(0, SITEMAP_SELLER_CAP);
  for (const row of publicSellers) {
    entries.push({
      loc: `${origin}/seller_profile?id=${encodeURIComponent(String(row.id))}`,
      lastmod: sitemapLastmod(row),
      changefreq: 'weekly',
      priority: '0.6'
    });
  }

  const urls = entries.map(entry => [
    '  <url>',
    `    <loc>${escapeXml(entry.loc)}</loc>`,
    entry.lastmod ? `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>` : '',
    `    <changefreq>${entry.changefreq}</changefreq>`,
    `    <priority>${entry.priority}</priority>`,
    '  </url>'
  ].filter(Boolean).join('\n')).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
