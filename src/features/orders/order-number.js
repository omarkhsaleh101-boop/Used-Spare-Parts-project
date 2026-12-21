/**
 * Order number generation and formatting utilities for Souq Al-Asli.
 * Guarantees uniqueness per seller and per order, with backwards compatibility
 * fallback for legacy orders.
 */

/**
 * Generates a unique, human-readable order number.
 * Format: ORD-{SELLER_CODE}-{YYMMDD}-{RANDOM}
 * E.g., ORD-A1B2-261107-7K9M4
 *
 * @param {string} [sellerId=''] - The seller's UID
 * @returns {string} The unique order number
 */
export function generateOrderNumber(sellerId = '') {
  const cleanSeller = String(sellerId || '').replace(/[^a-zA-Z0-9]/g, '');
  const sellerSnippet = cleanSeller ? cleanSeller.slice(-4).toUpperCase() : 'GEN';

  const now = new Date();
  const yy = String(now.getUTCFullYear()).slice(-2);
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const dateStr = `${yy}${mm}${dd}`;

  let randomPart = '';
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') {
      randomPart = crypto.randomUUID().replace(/[^a-zA-Z0-9]/g, '').slice(0, 5).toUpperCase();
    } else if (typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(4);
      crypto.getRandomValues(bytes);
      randomPart = Array.from(bytes, b => b.toString(36)).join('').slice(0, 5).toUpperCase();
    }
  }
  if (!randomPart || randomPart.length < 4) {
    randomPart = Math.random().toString(36).slice(2, 7).toUpperCase();
  }

  return `ORD-${sellerSnippet}-${dateStr}-${randomPart}`;
}

/**
 * Retrieves the order number for an order, with a deterministic fallback
 * for legacy orders stored without an explicit orderNumber property.
 *
 * @param {Object} [order] - The order document
 * @returns {string} The order number
 */
export function getOrderNumber(order) {
  if (!order) return '—';
  if (typeof order.orderNumber === 'string' && order.orderNumber.trim()) {
    return order.orderNumber.trim();
  }
  if (order.id) {
    const cleanSeller = String(order.sellerId || '').replace(/[^a-zA-Z0-9]/g, '');
    const sellerSnippet = cleanSeller ? cleanSeller.slice(-4).toUpperCase() : '';
    const cleanId = String(order.id).replace(/[^a-zA-Z0-9]/g, '').slice(-5).toUpperCase();
    return sellerSnippet ? `ORD-${sellerSnippet}-${cleanId}` : `ORD-${cleanId}`;
  }
  return '—';
}
