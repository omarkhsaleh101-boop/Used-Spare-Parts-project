import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('buyer order confirmation modal exists in product info page', async () => {
  const codeHtml = await readFile(new URL('../product_info_page/code.html', import.meta.url), 'utf8');
  const indexHtml = await readFile(new URL('../product_info_page/index.html', import.meta.url), 'utf8');

  for (const [name, content] of [['code.html', codeHtml], ['index.html', indexHtml]]) {
    assert.ok(
      content.includes('id="buyer-order-success-modal"'),
      `${name} contains buyer-order-success-modal dialog`
    );
    assert.ok(
      content.includes('id="buyer-order-success-title"'),
      `${name} contains buyer-order-success-title`
    );
    assert.ok(
      content.includes('id="buyer-order-success-message"'),
      `${name} contains buyer-order-success-message`
    );
    assert.ok(
      content.includes('id="buyer-order-success-close"'),
      `${name} contains buyer-order-success-close button`
    );
    assert.ok(
      content.includes('href="/buyer_account#orders"'),
      `${name} contains link to view orders in buyer account`
    );
    assert.ok(
      content.includes('orderSuccessModal.showModal()') || content.includes('orderSuccessModal?.showModal'),
      `${name} displays success modal on successful order submit`
    );
  }
});
