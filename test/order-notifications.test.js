import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePhoneForWhatsApp,
  formatOrderWhatsAppMessage,
  buildSellerWhatsAppNotificationUrl,
  buildInAppOrderNotificationPayload
} from '../src/features/orders/order-notifications.js';

test('normalizePhoneForWhatsApp standardizes Egyptian and international phone numbers', () => {
  assert.equal(normalizePhoneForWhatsApp('01012345678'), '201012345678');
  assert.equal(normalizePhoneForWhatsApp('+201012345678'), '201012345678');
  assert.equal(normalizePhoneForWhatsApp('201012345678'), '201012345678');
  assert.equal(normalizePhoneForWhatsApp('011 9876 5432'), '201198765432');
  assert.equal(normalizePhoneForWhatsApp(''), '');
  assert.equal(normalizePhoneForWhatsApp(null), '');
});

test('formatOrderWhatsAppMessage generates Arabic notification with order details', () => {
  const order = {
    id: 'ord_12345678',
    partName: 'مساعدين أمامية تويوتا كورولا',
    quantity: 2,
    listingMake: 'Toyota',
    listingModel: 'Corolla',
    listingYear: '2019',
    listingPrice: 3500,
    buyerName: 'أحمد محمود',
    buyerContact: '01011122233'
  };

  const message = formatOrderWhatsAppMessage({ order, language: 'ar' });
  assert.match(message, /طلب شراء جديد - سوق الأصلي/);
  assert.match(message, /مساعدين أمامية تويوتا كورولا/);
  assert.match(message, /Toyota Corolla 2019/);
  assert.match(message, /2 قطعة/);
  assert.match(message, /3,500 ج\.م/);
  assert.match(message, /أحمد محمود/);
  assert.match(message, /01011122233/);
});

test('formatOrderWhatsAppMessage includes unique orderNumber when present', () => {
  const order = {
    id: 'ord_12345678',
    orderNumber: 'ORD-A1B2-261107-7K9M4',
    partName: 'طلمبة بنزين',
    quantity: 1,
    buyerName: 'محمود',
    buyerContact: '01012345678'
  };

  const arMsg = formatOrderWhatsAppMessage({ order, language: 'ar' });
  assert.match(arMsg, /رقم الطلب: ORD-A1B2-261107-7K9M4/);

  const enMsg = formatOrderWhatsAppMessage({ order, language: 'en' });
  assert.match(enMsg, /Order: ORD-A1B2-261107-7K9M4/);
});

test('formatOrderWhatsAppMessage generates English notification when requested', () => {
  const order = {
    id: 'ord_abcdef',
    partName: 'Front Brake Pads',
    quantity: 1,
    listingMake: 'Hyundai',
    listingModel: 'Elantra',
    listingYear: '2021',
    listingPrice: 1200,
    buyerName: 'John Doe',
    buyerContact: '01234567890'
  };

  const message = formatOrderWhatsAppMessage({ order, language: 'en' });
  assert.match(message, /New Purchase Order Received - Souq Al-Asli/);
  assert.match(message, /Front Brake Pads/);
  assert.match(message, /Hyundai Elantra 2021/);
  assert.match(message, /Quantity: 1/);
  assert.match(message, /John Doe/);
});

test('buildSellerWhatsAppNotificationUrl builds valid wa.me URL', () => {
  const order = {
    partName: 'دينامو تويوتا ياريس',
    quantity: 1,
    listingMake: 'Toyota',
    listingModel: 'Yaris',
    listingYear: '2018',
    listingPrice: 2800,
    buyerName: 'طارق علي',
    buyerContact: '01055566677'
  };

  const url = buildSellerWhatsAppNotificationUrl({
    order,
    sellerPhone: '01099988877',
    language: 'ar'
  });

  assert.ok(url.startsWith('https://wa.me/201099988877?text='));
  const decodedText = decodeURIComponent(url.split('text=')[1]);
  assert.match(decodedText, /دينامو تويوتا ياريس/);
  assert.match(decodedText, /طارق علي/);
});

test('buildInAppOrderNotificationPayload formats single and batch orders correctly', () => {
  const single = buildInAppOrderNotificationPayload({
    orders: [{ partName: 'ردياتير مياه', quantity: 1 }],
    language: 'ar'
  });
  assert.equal(single.title, 'طلب شراء جديد');
  assert.match(single.body, /ردياتير مياه/);
  assert.equal(single.data.url, '/seller_dashboard');

  const multiple = buildInAppOrderNotificationPayload({
    orders: [
      { partName: 'ردياتير مياه', quantity: 1 },
      { partName: 'فوانيس أمامية', quantity: 2 }
    ],
    language: 'ar'
  });
  assert.equal(multiple.title, '2 طلبات شراء جديدة');
  assert.match(multiple.body, /2 طلبات جديدة/);
});

test('formatOrderWhatsAppMessage and buildSellerWhatsAppNotificationUrl include instant quoteUrl when provided', () => {
  const order = {
    orderNumber: 'ORD-QUOTE-100',
    partName: 'كشاف أمامي يمين',
    quantity: 1,
    listingMake: 'Kia',
    listingModel: 'Cerato',
    listingYear: '2020',
    listingPrice: 0,
    buyerName: 'سعيد حسن',
    buyerContact: '01022233344',
    governorate: 'الجيزة'
  };
  const quoteUrl = 'https://souqalasli.example/order_capture?token=magic123';

  const msgAr = formatOrderWhatsAppMessage({ order, language: 'ar', quoteUrl });
  assert.match(msgAr, /ORD-QUOTE-100/);
  assert.match(msgAr, /مطلوب تسعير القطعة/);
  assert.match(msgAr, /https:\/\/souqalasli\.example\/order_capture\?token=magic123/);

  const msgEn = formatOrderWhatsAppMessage({ order, language: 'en', quoteUrl });
  assert.match(msgEn, /Instant Quote & Capture Link/);
  assert.match(msgEn, /https:\/\/souqalasli\.example\/order_capture\?token=magic123/);

  const waUrl = buildSellerWhatsAppNotificationUrl({
    order,
    sellerPhone: '01099988877',
    language: 'ar',
    quoteUrl
  });
  assert.ok(waUrl.startsWith('https://wa.me/201099988877?text='));
  const decoded = decodeURIComponent(waUrl.split('text=')[1]);
  assert.ok(decoded.includes(quoteUrl));
});

