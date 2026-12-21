import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolveShippingVideo } from '../src/features/listings/product-detail-helpers.js';

const html = `${await readFile(new URL('../product_info_page/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/listings/product-info.page.js', import.meta.url), 'utf8')}`;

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

test('guest order confirmation shows Sign Up / Login as primary CTA and Track My Orders as secondary CTA', () => {
  assert.ok(html.includes('id="buyer-order-success-auth-actions"'), 'logged-in order actions row exists');
  assert.ok(html.includes('id="buyer-order-success-guest-actions"'), 'guest order actions row exists');
  assert.ok(html.includes('id="buyer-order-success-dismiss-x"'), 'top dismiss button exists for guest confirmation modal');

  const guestSectionStart = html.indexOf('id="buyer-order-success-guest-actions"');
  const guestSectionEnd = html.indexOf('</div>', guestSectionStart);
  const guestSection = html.slice(guestSectionStart, guestSectionEnd);
  const signupIdx = guestSection.indexOf('id="buyer-order-success-signup"');
  const guestTrackIdx = guestSection.indexOf('id="buyer-order-success-guest-track"');
  assert.ok(signupIdx > 0 && guestTrackIdx > signupIdx, 'guest primary CTA (Sign Up / Login) precedes secondary Track My Orders CTA');
  assert.ok(guestSection.includes('إنشاء حساب / تسجيل الدخول'), 'guest primary CTA has Sign Up / Login label');
  assert.ok(guestSection.includes('متابعة طلباتي'), 'guest secondary CTA has Track My Orders label');
  assert.ok(guestSection.includes('bg-[#0F172A]'), 'guest primary CTA uses dark solid primary styling');
  assert.ok(html.includes('successGuestActions.classList.toggle("hidden", isSignedInOrder)'), 'guest actions toggle based on sign-in state');
});

test('seller WhatsApp and direct call require sign-in/registration on product page and seller profile without leaking static contact links', async () => {
  const sellerProfileHtml = await readFile(new URL('../seller_profile/code.html', import.meta.url), 'utf8');
  const buyerAccountHtml = await readFile(new URL('../buyer_account/code.html', import.meta.url), 'utf8');

  // Product page: no hardcoded static wa.me or tel: hrefs on seller buttons
  assert.ok(!html.includes('href="https://wa.me/'), 'product page must not expose static wa.me href');
  assert.ok(!html.includes('href="tel:'), 'product page must not expose static tel: href');
  assert.ok(html.includes('id="seller-contact-auth-modal"'), 'product page includes seller contact auth modal');
  assert.ok(html.includes('openSellerContactAuthModal'), 'product page opens contact auth modal for unauthenticated clicks');
  assert.ok(html.includes('syncSellerContactAccess'), 'product page syncs contact links with auth state');

  // Seller profile page: gates WhatsApp and direct call behind sign-in modal
  assert.ok(sellerProfileHtml.includes('id="seller-contact-auth-modal"'), 'seller profile includes seller contact auth modal');
  assert.ok(sellerProfileHtml.includes('openProfileContactAuthModal'), 'seller profile opens contact auth modal for unauthenticated clicks');
  assert.ok(sellerProfileHtml.includes('syncProfileContactAccess'), 'seller profile syncs contact links with auth state');

  // Buyer account page: handles reason=seller_contact plus phone/name prefill
  assert.ok(buyerAccountHtml.includes('id="buyer-auth-reason-banner"'), 'buyer account renders seller-contact reason banner');
  assert.ok(buyerAccountHtml.includes('reason") === "seller_contact"'), 'buyer account displays banner for seller_contact reason');
  assert.ok(buyerAccountHtml.includes('initialPageParams.get("phone")'), 'buyer account prefills phone from URL');
  assert.ok(buyerAccountHtml.includes('initialPageParams.get("name")'), 'buyer account prefills name from URL');
});
