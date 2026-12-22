import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  addToCartItems,
  cartItemsMissingEngineCC,
  favouriteSellerButtonHtml,
  normalizeCartItem
} from '../src/features/seller/workshop-trade.js';
import { renderTrustedSellerCard } from '../src/features/seller/home-trusted-sellers.js';
import { isListingEngineCCSensitive } from '../src/shared/lib/product-categories.js';

const read = (rel) => readFile(new URL(rel, import.meta.url), 'utf8');

test('favourite-seller toggle lives inside the seller card, not standalone', async () => {
  const detail = `${await read('../product_info_page/code.html')}\n${await read('../src/features/listings/product-info.page.js')}`;
  // Exactly one slot, inside the merchant trust card (after its heading,
  // before the location block) and no longer in the CTA cluster.
  assert.equal(detail.split('detail-favourite-seller-slot').length - 1, 2); // slot + JS lookup
  const slotAt = detail.indexOf('id="detail-favourite-seller-slot"');
  assert.ok(slotAt > detail.indexOf('MERCHANT TRUST CARD'));
  assert.ok(slotAt < detail.indexOf('Merchant Yard Location'));
  assert.ok(slotAt > detail.indexOf('id="detail-add-to-cart"'));

  const profile = await read('../seller_profile/code.html');
  const profileSlotAt = profile.indexOf('id="profile-favourite-slot"');
  assert.ok(profileSlotAt > profile.indexOf('SELLER HERO PROFILE CARD'));
  // In the hero card CTA column, not squeezed into the store-name row.
  assert.ok(profileSlotAt > profile.indexOf('lg:w-[270px]'));
  assert.match(profile, /data-seller-card-favourite/);

  const sellers = await read('../sellers_page/code.html');
  assert.match(sellers, /favouriteSellerButtonHtml\(\{[^}]*\}, \{ className: "w-full" \}\)/);

  // Landing trusted-seller card carries the toggle inside the card.
  const card = renderTrustedSellerCard({
    id: 'seller-1',
    storeName: 'مركز النور',
    governorate: 'القاهرة',
    isVerified: true,
    ratingSummary: { average: 0, count: 0 }
  });
  assert.match(card, /data-favourite-seller/);
  assert.match(card, /ضيفه للتجار المفضلين/);
  assert.ok(card.indexOf('data-favourite-seller') < card.indexOf('</article>'));
  assert.ok(card.indexOf('شوف مخزن التاجر') < card.indexOf('data-favourite-seller'));

  const home = await read('../home_page/code.html');
  assert.match(home, /mountFavouriteSellers/);
});

test('favourite button: 44px, aria state labels, escaped', () => {
  const html = favouriteSellerButtonHtml({ sellerId: 's1', storeName: 'تاجر "x"' });
  assert.match(html, /min-h-\[44px\]/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /aria-label="ضيفه للتجار المفضلين"/);
  assert.doesNotMatch(html, /تاجر "x"/);
  assert.equal(favouriteSellerButtonHtml({}), '');
});

const gearbox = {
  id: 'listing-gearbox',
  partName: 'فتيس أوتوماتيك',
  category: 'محرك وفتيس ونقل حركة',
  subcategory: 'فتيس أوتوماتيك',
  make: 'hyundai',
  model: 'elantra',
  engineCC: 'all'
};

test('cart engine CC: sensitive line without a choice is flagged, choice clears it', () => {
  assert.equal(isListingEngineCCSensitive(gearbox), true);
  const item = normalizeCartItem({
    listingId: gearbox.id,
    partName: gearbox.partName,
    category: gearbox.category,
    subcategory: gearbox.subcategory,
    needsEngineCC: true
  });
  const byId = new Map([[gearbox.id, gearbox]]);
  assert.equal(cartItemsMissingEngineCC([item], byId, isListingEngineCCSensitive).length, 1);

  const chosen = { ...item, engineCC: '1600' };
  assert.equal(cartItemsMissingEngineCC([chosen], byId, isListingEngineCCSensitive).length, 0);

  // Listing pinning a specific CC needs no buyer choice.
  const pinned = new Map([[gearbox.id, { ...gearbox, engineCC: '1600' }]]);
  assert.equal(cartItemsMissingEngineCC([item], pinned, isListingEngineCCSensitive).length, 0);

  // Non-sensitive part never asks.
  const bumper = { id: 'listing-bumper', partName: 'إكصدام أمامي', category: 'صاج وأجزاء خارجية', subcategory: 'إكصدام أمامي' };
  const bumperItem = normalizeCartItem({ listingId: bumper.id, partName: bumper.partName });
  assert.equal(
    cartItemsMissingEngineCC([bumperItem], new Map([[bumper.id, bumper]]), isListingEngineCCSensitive).length,
    0
  );

  // Junk CC values are dropped, valid ones persist through add/merge.
  assert.equal(normalizeCartItem({ listingId: 'x', engineCC: 'banana' }).engineCC, '');
  const merged = addToCartItems([{ ...item, engineCC: '1600' }], { listingId: gearbox.id, quantity: 1 });
  assert.equal(merged[0].engineCC, '1600');
  assert.equal(merged[0].quantity, 2);
});

test('cart UI: inline engine selector, pre-submit validation, payload', async () => {
  const cartUi = await read('../src/features/cart/cart-ui.js');
  assert.match(cartUi, /data-cart-engine/);
  assert.match(cartUi, /سعة محرك عربيتك \(CC\)/);
  assert.match(cartUi, /getEngineCCOptionsForModel\(item\.make, item\.model/);
  assert.match(cartUi, /cartItemsMissingEngineCC\(items, byId, isListingEngineCCSensitive\)/);
  // Missing CC stops checkout before any order is sent (no partials).
  const missingAt = cartUi.indexOf('stillMissing.length > 0');
  const sendAt = cartUi.indexOf('await createOrderRequest(');
  assert.ok(missingAt > -1 && sendAt > missingAt);
  // Chosen CC travels with the order request; prefill from last vehicle.
  assert.match(cartUi, /engineCC: normalizeCartEngineCC\(item\.engineCC\)/);
  assert.match(cartUi, /souq_last_vehicle_v1/);
  // Selection persists on the cart item via the change delegate.
  assert.match(cartUi, /addEventListener\('change'/);
  assert.match(cartUi, /engineErrorIds\.delete\(id\)/);

  const client = `${await read('../src/features/orders/orders-api.js')}\n${await read('../src/features/seller/seller-api.js')}`;
  assert.match(client, /engineCC = ''/);
  assert.match(client, /\.\.\.\(engineCC \? \{ engineCC \} : \{\}\)/);
  assert.match(client, /engine_cc: item\.engineCC \|\| null/);
  assert.match(client, /isMissingCartEngineColumnError/);

  const migration = await read('../supabase/migrations/039_cart_item_engine_cc.sql');
  assert.match(migration, /ADD COLUMN IF NOT EXISTS engine_cc TEXT/);
});
