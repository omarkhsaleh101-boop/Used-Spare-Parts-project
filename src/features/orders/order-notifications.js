/**
 * Order notification helpers for Souq Al-Asli marketplace.
 * Handles normalizing contact numbers, composing seller WhatsApp messages,
 * and building in-app notification payloads.
 */

/**
 * Normalizes phone numbers for WhatsApp messaging (standardizing Egyptian/international numbers).
 * E.g., '01012345678' -> '201012345678', '+201012345678' -> '201012345678'.
 */
export function normalizePhoneForWhatsApp(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('20')) return digits;
  if (digits.startsWith('0')) return `20${digits.replace(/^0+/, '')}`;
  return digits;
}

/**
 * Formats a WhatsApp message notifying the seller of a new order.
 * @param {Object} options
 * @param {Object} options.order - The created order object
 * @param {string} [options.language='ar'] - Language code ('ar' or 'en')
 * @returns {string} The text message
 */
export function formatOrderWhatsAppMessage({ order, language = 'ar', quoteUrl = '' }) {
  if (!order) return '';

  const partName = order.partName || '';
  const quantity = Number(order.quantity) || 1;
  const vehicle = [order.listingMake, order.listingModel, order.listingYear].filter(Boolean).join(' ');
  const buyerName = order.buyerName || '';
  const buyerContact = order.buyerContact || '';
  const price = Number(order.listingPrice) || 0;
  const orderNumber = order.orderNumber || (order.id ? `#${order.id.slice(-6).toUpperCase()}` : '');
  const cleanQuoteUrl = String(quoteUrl || '').trim();

  if (language === 'en') {
    const lines = [
      '🔔 *New Purchase Order Received - Souq Al-Asli*',
      orderNumber ? `Order: ${orderNumber}` : '',
      `Part: ${partName}`,
      vehicle ? `Vehicle: ${vehicle}` : '',
      `Quantity: ${quantity}`,
      price > 0 ? `Price per unit: ${price.toLocaleString()} EGP` : 'Price: Needs quote',
      `Buyer: ${buyerName}`,
      `Buyer Phone: ${buyerContact}`,
      '',
      cleanQuoteUrl
        ? `*Instant Quote & Capture Link* (no login needed)\nTap once to set the price, add photos & size, and submit:\n${cleanQuoteUrl}`
        : 'Please open your Seller Dashboard to accept or respond to the order: https://souqalasli.com/seller_dashboard'
    ].filter(Boolean);
    return lines.join('\n');
  }

  const lines = [
    '🔔 *طلب شراء جديد - سوق الأصلي*',
    orderNumber ? `رقم الطلب: ${orderNumber}` : '',
    `القطعة: ${partName}`,
    vehicle ? `السيارة: ${vehicle}` : '',
    `الكمية: ${quantity} قطعة`,
    price > 0 ? `السعر: ${price.toLocaleString()} ج.م` : 'السعر: مطلوب تسعير القطعة',
    `المشتري: ${buyerName}`,
    `رقم هاتف المشتري: ${buyerContact}`,
    '',
    cleanQuoteUrl
      ? `افتح الرابط المباشر بدون تسجيل دخول لتسعير الطلب وتصوير القطعة واختيار الحجم:\n${cleanQuoteUrl}`
      : 'يرجى فتح لوحة التاجر لمتابعة وقبول الطلب:'
  ].filter(Boolean);
  return lines.join('\n');
}

/**
 * Generates the full WhatsApp link (wa.me) for notifying the seller.
 * @param {Object} options
 * @param {Object} options.order
 * @param {string} options.sellerPhone
 * @param {string} [options.language='ar']
 * @param {string} [options.quoteUrl='']
 * @returns {string} wa.me URL
 */
export function buildSellerWhatsAppNotificationUrl({ order, sellerPhone, language = 'ar', quoteUrl = '' }) {
  const normalizedPhone = normalizePhoneForWhatsApp(sellerPhone || order?.sellerContact || order?.sellerPhone);
  const message = formatOrderWhatsAppMessage({ order, language, quoteUrl });
  if (!normalizedPhone) return '';
  return `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(message)}`;
}

/**
 * Generates a polite WhatsApp reminder link for a buyer to follow up with a seller
 * regarding a pending order without requiring any seller private capability tokens.
 */
export function buildBuyerOrderReminderWhatsAppUrl({ order, sellerPhone, vehicleLabel = '', language = 'ar' } = {}) {
  const normalizedPhone = normalizePhoneForWhatsApp(sellerPhone || order?.sellerPhone || order?.sellerContact);
  if (!normalizedPhone || !order) return '';
  const isEn = String(language || 'ar').toLowerCase().startsWith('en');
  const orderNumber = String(order.orderNumber || '').trim() || (order.id ? `ORD-${String(order.id).slice(-6).toUpperCase()}` : '');
  const partName = String(order.partName || '').trim() || (isEn ? 'Auto Part' : 'قطعة غيار');
  const qty = Math.max(1, Number(order.quantity || 1));
  const vehicle = String(vehicleLabel || [order.listingMake, order.listingModel, order.listingYear].filter(Boolean).join(' ')).trim();

  const lines = isEn
    ? [
        'Hello, following up on my order on Souq Al-Asli:',
        orderNumber ? `Order ID: #${orderNumber}` : '',
        `Part: ${partName}`,
        vehicle ? `Vehicle: ${vehicle}` : '',
        `Quantity: ${qty}`,
        'Could you please confirm availability and respond to the order when ready? Thank you.'
      ]
    : [
        'السلام عليكم، متابعة بخصوص طلبي على سوق الأصلي:',
        orderNumber ? `رقم الطلب: #${orderNumber}` : '',
        `القطعة: ${partName}`,
        vehicle ? `السيارة: ${vehicle}` : '',
        `الكمية: ${qty} قطعة`,
        'برجاء تأكيد توفر القطعة والرد على الطلب عند الجاهزية. شكراً لك.'
      ];

  return `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(lines.filter(Boolean).join('\n'))}`;
}

/**
 * Formats in-app notification payload for new orders.
 * @param {Object} options
 * @param {Array|Object} options.orders
 * @param {string} [options.language='ar']
 * @returns {Object} { title, body, icon, tag, data }
 */
export function buildInAppOrderNotificationPayload({ orders, language = 'ar' }) {
  const orderList = Array.isArray(orders) ? orders : [orders].filter(Boolean);
  const count = orderList.length;
  const firstOrder = orderList[0];

  if (language === 'en') {
    const title = count === 1 ? 'New Purchase Order Received' : `${count} New Purchase Orders`;
    const body = count === 1 && firstOrder?.partName
      ? `New order for "${firstOrder.partName}" (${firstOrder.quantity || 1} pcs) waiting for your response.`
      : `You have ${count} pending orders waiting for your response.`;
    return {
      title,
      body,
      icon: '/seller-app-icon.png',
      badge: '/seller-app-icon.png',
      tag: 'new-seller-orders',
      data: { url: '/seller_dashboard' }
    };
  }

  const title = count === 1 ? 'طلب شراء جديد' : `${count} طلبات شراء جديدة`;
  const body = count === 1 && firstOrder?.partName
    ? `طلب جديد لقطعة "${firstOrder.partName}" (${firstOrder.quantity || 1} قطعة) بانتظار ردك.`
    : `لديك ${count} طلبات جديدة بانتظار ردك.`;

  return {
    title,
    body,
    icon: '/seller-app-icon.png',
    badge: '/seller-app-icon.png',
    tag: 'new-seller-orders',
    data: { url: '/seller_dashboard' }
  };
}
