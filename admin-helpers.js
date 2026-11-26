// Pure, deterministic helper functions for the Souq Al-Asli Admin Control Center.
// Decoupled from DOM / Supabase network calls so they can be unit-tested directly.

export const DEFAULT_TRENDING_CHIPS = Object.freeze([
  'اسكترا كورولا 2015',
  'كباس تكييف كيا سيراتو',
  'فتيس نيسان صني سوبر صالون',
  'مساعدين هيونداي MD'
]);

/**
 * Neutralizes CSV formula-injection characters (=, +, -, @, tab, CR) and quotes safely.
 */
export function escapeCsvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  text = text.replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Serializes marketplace orders into a safe UTF-8 CSV string with BOM for Excel compatibility.
 */
export function buildOrdersCsv(orders = []) {
  const headers = [
    'Order Number',
    'Status',
    'Part Name',
    'Part Number',
    'Quantity',
    'Unit Price (EGP)',
    'Total (EGP)',
    'Buyer Name',
    'Buyer Phone',
    'Seller Store',
    'Created At'
  ];

  const rows = (Array.isArray(orders) ? orders : []).map(order => {
    const qty = Math.max(1, Number(order.quantity || 1));
    const unitPrice = Number(order.listingPrice ?? order.listing_price ?? 0);
    const total = qty * (Number.isFinite(unitPrice) ? unitPrice : 0);
    return [
      order.orderNumber || order.order_number || order.id || '',
      order.status || 'pending',
      order.partName || order.part_name || '',
      order.partNumber || order.part_number || '',
      qty,
      Number.isFinite(unitPrice) ? unitPrice.toFixed(2) : '0.00',
      total.toFixed(2),
      order.buyerName || order.buyer_name || '',
      order.buyerContact || order.buyer_contact || '',
      order.sellerName || order.seller_name || '',
      order.createdAt || order.created_at || ''
    ].map(escapeCsvCell).join(',');
  });

  return `\uFEFF${headers.map(escapeCsvCell).join(',')}\n${rows.join('\n')}`;
}

/**
 * Normalizes an Egyptian or international phone number into digits for wa.me links.
 */
export function normalizeWhatsAppDigits(rawPhone) {
  const digits = String(rawPhone || '')
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('20') && digits.length >= 11) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `20${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('1')) return `20${digits}`;
  return digits;
}

/**
 * Builds a safe WhatsApp wa.me link with an English outreach message for a custom part request.
 */
export function buildAdminWhatsAppLink(request = {}) {
  const phoneDigits = normalizeWhatsAppDigits(request.whatsapp_phone || request.whatsappPhone || '');
  if (!phoneDigits) return '';
  const name = String(request.requester_name || request.requesterName || '').trim();
  const car = String(request.car_details || request.carDetails || 'your vehicle').trim();
  const part = String(request.part_description || request.partDescription || 'your requested spare part').trim();
  const greeting = name ? `Hello ${name},` : 'Hello,';
  const text = `${greeting} this is the Souq Al-Asli operations team following up on your custom spare-part request for ${car} (${part}).`;
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(text)}`;
}

/**
 * Computes Overview KPI metrics from loaded marketplace collections.
 */
export function computeAdminOverviewKpis({
  listings = [],
  customRequests = [],
  orders = [],
  sellers = [],
  buyers = []
} = {}) {
  const pendingListings = listings.filter(l => String(l.status || 'pending').toLowerCase() === 'pending').length;
  const pendingRequests = customRequests.filter(r => String(r.status || 'pending').toLowerCase() === 'pending').length;
  const totalOrders = orders.length;

  let deliveredGmv = 0;
  for (const order of orders) {
    const status = String(order.status || '').toLowerCase();
    if (status === 'delivered' || status === 'completed') {
      const price = Number(order.listing_price ?? order.listingPrice ?? 0);
      const qty = Math.max(1, Number(order.quantity || 1));
      if (Number.isFinite(price)) {
        deliveredGmv += price * qty;
      }
    }
  }

  return {
    pendingListings,
    pendingRequests,
    totalOrders,
    deliveredGmv,
    totalSellers: sellers.length,
    totalBuyers: buyers.length
  };
}

/**
 * Formats currency values in English tabular format (e.g. "6,850 EGP").
 */
export function formatEgpAmount(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '0 EGP';
  return `${Math.round(num).toLocaleString('en-US')} EGP`;
}

/**
 * Formats ISO timestamps concisely in English (e.g. "Nov 26, 2026, 14:30").
 */
export function formatAdminTimestamp(isoValue) {
  if (!isoValue) return '—';
  const date = new Date(isoValue);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

/**
 * Normalizes and deduplicates trending search chips (max 12, trimmed, non-empty).
 */
export function sanitizeTrendingChips(rawChips) {
  if (!Array.isArray(rawChips)) return [...DEFAULT_TRENDING_CHIPS];
  const seen = new Set();
  const out = [];
  for (const item of rawChips) {
    const trimmed = String(item || '').trim().slice(0, 80);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 12) break;
  }
  return out;
}
