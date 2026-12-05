import {
  POSITION_TYPES,
  getCompatibleSetPositions,
  resolveLegacyCategoryAndPart
} from './product-categories.js';

function normalizeTokenText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCompactCode(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function convertLocalizedDigits(value) {
  return String(value || '')
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0));
}

export function formatOemCode(partNumber, { fallback = 'OEM', prefixHash = true } = {}) {
  const raw = String(partNumber ?? '').trim().replace(/^#+/, '').trim();
  const value = raw || String(fallback || '').trim();
  if (!value) return '';
  return prefixHash ? `#${value}` : value;
}

export function buildWhatsAppChatUrl(phone, message = '') {
  const digitsOnly = convertLocalizedDigits(phone).replace(/\D/g, '');
  if (!digitsOnly) return null;

  let normalized = digitsOnly;
  if (normalized.startsWith('0020')) {
    normalized = normalized.slice(2);
  } else if (normalized.startsWith('200') && /^2001[0125]\d{8}$/.test(normalized)) {
    normalized = `20${normalized.slice(3)}`;
  } else if (/^01[0125]\d{8}$/.test(normalized)) {
    normalized = `20${normalized.slice(1)}`;
  } else if (/^1[0125]\d{8}$/.test(normalized)) {
    normalized = `20${normalized}`;
  } else if (normalized.startsWith('00')) {
    normalized = normalized.slice(2);
  }

  if (!/^\d{7,15}$/.test(normalized)) {
    return null;
  }

  const trimmedMessage = String(message || '').trim();
  return trimmedMessage
    ? `https://wa.me/${normalized}?text=${encodeURIComponent(trimmedMessage)}`
    : `https://wa.me/${normalized}`;
}

function isListingOrderable(item) {
  if (!item || !item.id) return false;
  if (String(item.status || '').toLowerCase() !== 'approved') return false;
  if (item.isAvailable !== true) return false;
  if (item.trackInventory === true) {
    const qty = Number(item.quantity ?? 1);
    const reserved = Number(item.reservedQuantity ?? 0);
    if (!Number.isFinite(qty) || qty - Math.max(0, reserved) <= 0) {
      return false;
    }
  }
  return true;
}

export function selectAlternativeOffers(currentListing, allListings, { maxCount = 4 } = {}) {
  if (!currentListing || !Array.isArray(allListings) || maxCount <= 0) {
    return [];
  }

  const currentId = String(currentListing.id || '');
  const currentIsDemo = Boolean(currentListing.isDemoListing);
  const currentPartCode = normalizeCompactCode(currentListing.partNumber);
  const currentMake = normalizeTokenText(currentListing.make);
  const currentModel = normalizeTokenText(currentListing.model);
  const currentResolved = resolveLegacyCategoryAndPart(
    currentListing.category,
    currentListing.subcategory,
    currentListing.position
  );
  const currentCategory = normalizeTokenText(currentResolved.category || currentListing.category);
  const currentSubcategory = normalizeTokenText(currentResolved.subcategory || currentListing.subcategory);
  const currentPosition = currentResolved.position || null;
  const currentPositionType = currentResolved.positionType || POSITION_TYPES.NONE;
  const currentCompatSets = (currentPosition && currentPositionType !== POSITION_TYPES.NONE)
    ? getCompatibleSetPositions(currentPositionType, currentPosition)
    : [];
  const currentNameTokens = new Set(
    normalizeTokenText(currentListing.partName)
      .split(' ')
      .filter(token => token.length > 2)
  );

  const scored = [];

  for (const item of allListings) {
    if (!isListingOrderable(item)) continue;
    if (String(item.id) === currentId) continue;
    if (!currentIsDemo && item.isDemoListing) continue;

    let score = 0;
    const itemPartCode = normalizeCompactCode(item.partNumber);
    if (currentPartCode && itemPartCode && currentPartCode === itemPartCode) {
      score += 100;
    }

    const itemMake = normalizeTokenText(item.make);
    const itemModel = normalizeTokenText(item.model);
    if (currentMake && itemMake && currentMake === itemMake) {
      if (currentModel && itemModel && currentModel === itemModel) {
        score += 50;
      } else {
        score += 15;
      }
    }

    const itemResolved = resolveLegacyCategoryAndPart(item.category, item.subcategory, item.position);
    const itemCategory = normalizeTokenText(itemResolved.category || item.category);
    const itemSubcategory = normalizeTokenText(itemResolved.subcategory || item.subcategory);
    if (currentCategory && itemCategory && currentCategory === itemCategory) {
      score += 25;
      if (currentSubcategory && itemSubcategory && currentSubcategory === itemSubcategory) {
        score += 10;
        if (currentPosition && itemResolved.position) {
          if (itemResolved.position === currentPosition) {
            score += 15;
          } else if (currentCompatSets.includes(itemResolved.position)) {
            score += 8;
          }
        }
      }
    }

    if (currentNameTokens.size > 0) {
      const itemTokens = normalizeTokenText(item.partName)
        .split(' ')
        .filter(token => token.length > 2);
      let sharedCount = 0;
      for (const token of new Set(itemTokens)) {
        if (currentNameTokens.has(token)) sharedCount += 1;
      }
      score += Math.min(sharedCount * 10, 40);
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const priceA = Number(a.item.price) > 0 ? Number(a.item.price) : Number.POSITIVE_INFINITY;
    const priceB = Number(b.item.price) > 0 ? Number(b.item.price) : Number.POSITIVE_INFINITY;
    return priceA - priceB;
  });

  return scored.slice(0, maxCount).map(entry => entry.item);
}

export function buildAlternativeOfferCardData(item) {
  const id = String(item?.id || '').trim();
  const partName = String(item?.partName || 'قطعة غيار أصلية').trim();
  const partNumber = String(item?.partNumber || '').trim();
  const sellerName = String(item?.sellerName || 'تاجر معتمد في سوق الأصلي').trim();
  const sellerLocation = String(item?.sellerLocation || 'القاهرة الكبرى').trim();
  const numericPrice = Number(item?.price);
  const hasPrice = Number.isFinite(numericPrice) && numericPrice > 0;
  const formattedPrice = hasPrice ? numericPrice.toLocaleString('en-US') : '';
  const carDetails = [item?.make, item?.model, item?.year].filter(Boolean).join(' ');
  const waPriceText = hasPrice
    ? `بسعر ${numericPrice} ج.م. هل القطعة متاحة؟`
    : 'ما هو السعر وهل القطعة متاحة؟';
  const waMessage = `السلام عليكم، أستفسر عن قطعة ${partName}${carDetails ? ` المتوافقة مع ${carDetails}` : ''}، ${waPriceText}`;

  const rawWarrantyDays = Number(item?.warrantyDays);
  const warrantyDays = Number.isFinite(rawWarrantyDays) && rawWarrantyDays >= 1
    ? Math.min(365, Math.round(rawWarrantyDays))
    : 14;
  const warrantyPhrase = warrantyDays === 1
    ? 'يوم واحد'
    : (warrantyDays === 2 ? 'يومين' : (warrantyDays <= 10 ? `${warrantyDays} أيام` : `${warrantyDays} يوماً`));
  const warrantyText = `ضمان تجربة ${warrantyPhrase} بالفاتورة`;

  const deliveryText = String(item?.deliveryTerms || 'متاح المعاينة الفورية بمخزن التاجر').trim();
  const photoUrl = Array.isArray(item?.photoUrls) && item.photoUrls.length > 0
    ? String(item.photoUrls[0] || '')
    : '';

  return {
    id,
    partName,
    partNumber,
    category: String(item?.category || '').trim(),
    subcategory: String(item?.subcategory || '').trim(),
    position: item?.position || null,
    oemDisplay: partNumber ? formatOemCode(partNumber, { prefixHash: true }) : '',
    sellerName,
    sellerIsVerified: Boolean(item?.sellerIsVerified),
    sellerLocation,
    price: hasPrice ? numericPrice : 0,
    hasPrice,
    formattedPrice,
    warrantyText,
    deliveryText,
    photoUrl,
    detailUrl: `/product_info_page?id=${encodeURIComponent(id)}`,
    chatUrl: buildWhatsAppChatUrl(item?.sellerContact, waMessage)
  };
}

export function resolveShippingVideo(item) {
  if (!item || typeof item !== 'object') return null;
  const rawUrl = String(
    item.shippingVideoUrl
    || item.shipping_video_url
    || item.inspectionVideoUrl
    || item.inspection_video_url
    || item.videoUrl
    || item.video_url
    || ''
  ).trim();
  if (!rawUrl) return null;

  const isSafeRelative = rawUrl.startsWith('/') && !rawUrl.startsWith('//');
  let isSafeHttp = false;
  if (!isSafeRelative) {
    try {
      const parsed = new URL(rawUrl);
      isSafeHttp = parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      isSafeHttp = false;
    }
  }
  if (!isSafeRelative && !isSafeHttp) return null;

  const duration = String(
    item.shippingVideoDuration
    || item.shipping_video_duration
    || item.videoDuration
    || item.video_duration
    || ''
  ).trim();

  return {
    url: rawUrl,
    duration
  };
}

