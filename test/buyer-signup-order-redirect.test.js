import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const supabaseClient = readFileSync(new URL('../supabase-client.js', import.meta.url), 'utf-8');
const buyerAccount = readFileSync(new URL('../buyer_account/code.html', import.meta.url), 'utf-8');
const productInfo = readFileSync(new URL('../product_info_page/code.html', import.meta.url), 'utf-8');

test('registerBuyerAccount persists buyer profile before notifying auth listeners and exports waitForInitialAuthSession', () => {
  assert.match(supabaseClient, /export async function waitForInitialAuthSession\(\)/);
  const regBody = supabaseClient.match(/export async function registerBuyerAccount[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(regBody.length > 0, 'registerBuyerAccount must exist');
  const saveIdx = regBody.indexOf('await saveBuyerProfile(');
  const notifyIdx = regBody.indexOf('notifyAuthListeners(normalizedUser)');
  assert.ok(saveIdx > 0 && notifyIdx > 0, 'registerBuyerAccount must save profile and notify listeners');
  assert.ok(saveIdx < notifyIdx, 'saveBuyerProfile must complete before notifyAuthListeners');
});

test('buyer_account prevents auth listener race during signup and redirects to safe returnTo URL immediately', () => {
  assert.match(buyerAccount, /let authSubmitInProgress = false;/);
  assert.match(buyerAccount, /if \(authSubmitInProgress\) return;/);
  assert.match(buyerAccount, /const returnUrl = safeReturnUrl\(\);[\s\S]{0,220}window\.location\.assign\(returnUrl\);/);
  assert.match(buyerAccount, /await showAccount\(user,\s*\{\s*forceRefresh:\s*true\s*\}\)/);
});

test('product_info_page awaits auth session hydration before auto-opening order modal on ?order=1 return', () => {
  assert.match(productInfo, /waitForInitialAuthSession/);
  assert.match(productInfo, /returnParams\.set\("order",\s*"1"\)/);
  assert.match(productInfo, /async function openOrderModal\(\)[\s\S]{0,250}await waitForInitialAuthSession\(\);/);
  assert.match(productInfo, /if \(params\.get\("order"\) === "1"\)[\s\S]{0,450}await openOrderModal\(\);/);
  assert.match(productInfo, /if \(orderModal && !orderModal\.open\)\s*\{\s*orderModal\.showModal\(\);\s*\}/);
});
