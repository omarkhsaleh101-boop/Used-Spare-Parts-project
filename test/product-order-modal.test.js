import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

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
