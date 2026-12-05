import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolveShippingVideo } from '../product-detail-helpers.js';

const html = await readFile(new URL('../product_info_page/code.html', import.meta.url), 'utf8');

test('product info page contains buyer-order-success-modal popup with tracking and dismiss actions', () => {
  // Verify modal dialog structure
  assert.ok(html.includes('id="buyer-order-success-modal"'), 'success modal dialog element exists');
  assert.ok(html.includes('id="buyer-order-success-modal-title"'), 'modal title exists');
  assert.ok(html.includes('تم إرسال طلب الشراء بنجاح'), 'modal Arabic title matches');

  // Verify order number container
  assert.ok(html.includes('id="buyer-order-success-modal-number"'), 'order number element exists in modal');

  // Verify action buttons
  assert.ok(html.includes('id="buyer-order-success-track"'), 'track orders button exists');
  assert.ok(html.includes('href="/buyer_account#orders"'), 'track orders links directly to buyer account orders');
  assert.ok(html.includes('متابعة طلباتي'), 'track orders label matches');

  assert.ok(html.includes('id="buyer-order-success-close"'), 'close button exists');
  assert.ok(html.includes('حسناً'), 'close button label matches');

  // Verify optional WhatsApp notification button
  assert.ok(html.includes('id="buyer-order-success-whatsapp"'), 'WhatsApp notification button exists');

  // Verify script triggers successModal.showModal()
  assert.ok(html.includes('successModal.showModal()'), 'script opens success modal via showModal()');
  assert.ok(html.includes('successModalClose?.addEventListener'), 'close event listener is attached');
});

test('product info page hides shipping video banner by default and shows it only when a captured shipping video exists', () => {
  assert.ok(
    !html.includes('تشغيل فيديو فحص التروس والفيشة'),
    'hardcoded static inspection video banner text is removed'
  );
  assert.match(
    html,
    /id="detail-shipping-video-btn"[^>]*class="hidden\b/,
    'shipping video banner is hidden by default until a captured video exists'
  );
  assert.ok(
    html.includes('resolveShippingVideo(item)'),
    'product info page checks resolveShippingVideo(item) before showing the video banner'
  );

  assert.equal(resolveShippingVideo({}), null);
  assert.equal(resolveShippingVideo({ shippingVideoUrl: '' }), null);
  assert.equal(resolveShippingVideo({ shippingVideoUrl: 'javascript:alert(1)' }), null);
  assert.deepEqual(
    resolveShippingVideo({ shippingVideoUrl: 'https://cdn.example.com/shipping-check.mp4', shippingVideoDuration: '0:42' }),
    { url: 'https://cdn.example.com/shipping-check.mp4', duration: '0:42' }
  );
  assert.deepEqual(
    resolveShippingVideo({ shipping_video_url: '/media/shipping-123.mp4' }),
    { url: '/media/shipping-123.mp4', duration: '' }
  );
});

