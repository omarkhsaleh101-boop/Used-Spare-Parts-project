import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const html = await readFile(new URL('../login/code.html', import.meta.url), 'utf8');
const toggleScript = html.match(/function setSellerAuthMode\(mode\) \{[\s\S]*?\n    \}/)?.[0];
assert.ok(toggleScript, 'setSellerAuthMode function exists');

function createDOM() {
  const elements = {
    'seller-auth-title': { textContent: '' },
    'seller-auth-subtitle': { textContent: '' },
    'google-signin-text': { textContent: '' },
    'seller-divider-text': { textContent: '' },
    'seller-name-field': { classList: { classes: new Set(['hidden']), toggle(cls, force) { if (force) this.classes.add(cls); else this.classes.delete(cls); } } },
    'seller-password-confirm-field': { classList: { classes: new Set(['hidden']), toggle(cls, force) { if (force) this.classes.add(cls); else this.classes.delete(cls); } } },
    'seller-name-input': { required: false },
    'seller-password-confirm': { required: false },
    'password-input': { autocomplete: 'current-password', minLength: 1 },
    'seller-auth-submit': { spanText: '', querySelector(sel) { return sel === 'span' ? { set textContent(t) { elements['seller-auth-submit'].spanText = t; }, get textContent() { return elements['seller-auth-submit'].spanText; } } : null; } },
    'seller-auth-help': { textContent: '' },
    'seller-auth-message': { classList: { classes: new Set(['hidden']), add(cls) { this.classes.add(cls); }, remove(cls) { this.classes.delete(cls); } } },
    'seller-login-mode': { className: '', setAttribute(name, val) { this[name] = val; } },
    'seller-register-mode': { className: '', setAttribute(name, val) { this[name] = val; } },
    'seller-auth-mode': { value: 'login' }
  };
  return elements;
}

test('setSellerAuthMode switches dynamically to register mode with Google signup support', () => {
  const elements = createDOM();
  const context = {
    document: {
      getElementById: id => elements[id]
    }
  };
  const setMode = runInNewContext(`(${toggleScript})`, context);

  setMode('register');
  assert.equal(elements['seller-auth-mode'].value, 'register');
  assert.equal(elements['seller-auth-title'].textContent, 'إنشاء حساب تاجر جديد');
  assert.equal(elements['google-signin-text'].textContent, 'إنشاء حساب تاجر عبر Google');
  assert.equal(elements['seller-divider-text'].textContent, 'أو بالتسجيل برقم الهاتف وكلمة المرور');
  assert.equal(elements['seller-name-field'].classList.classes.has('hidden'), false);
  assert.equal(elements['seller-password-confirm-field'].classList.classes.has('hidden'), false);
  assert.equal(elements['seller-name-input'].required, true);
  assert.equal(elements['seller-password-confirm'].required, true);
  assert.equal(elements['seller-auth-submit'].spanText, 'إنشاء حساب التاجر');

  setMode('login');
  assert.equal(elements['seller-auth-mode'].value, 'login');
  assert.equal(elements['seller-auth-title'].textContent, 'تسجيل الدخول');
  assert.equal(elements['google-signin-text'].textContent, 'دخول التاجر عبر Google');
  assert.equal(elements['seller-divider-text'].textContent, 'أو برقم الهاتف وكلمة المرور');
  assert.equal(elements['seller-name-field'].classList.classes.has('hidden'), true);
  assert.equal(elements['seller-password-confirm-field'].classList.classes.has('hidden'), true);
  assert.equal(elements['seller-name-input'].required, false);
  assert.equal(elements['seller-password-confirm'].required, false);
  assert.equal(elements['seller-auth-submit'].spanText, 'تسجيل الدخول');
});

test('phone login normalization and synthetic email domains reject invalid phones and use .com domains', async () => {
  const {
    normalizeEgyptianPhoneForLogin,
    buyerAuthEmailFromPhone,
    sellerAuthEmailFromPhone,
    mapPhoneAuthError
  } = await import('../supabase-client.js');

  assert.equal(normalizeEgyptianPhoneForLogin('01012345678'), '1012345678');
  assert.equal(normalizeEgyptianPhoneForLogin('+201122334455'), '1122334455');
  assert.equal(normalizeEgyptianPhoneForLogin('٠١٢٣٤٥٦٧٨٩٠'), '1234567890');
  assert.equal(buyerAuthEmailFromPhone('01012345678'), '1012345678@buyer-login.souqalasli.com');
  assert.equal(sellerAuthEmailFromPhone('01012345678'), '1012345678@phone-login.souqalasli.com');

  assert.throws(() => normalizeEgyptianPhoneForLogin('12345'), /رقم هاتف مصريًا صحيحًا/);

  const emailRateErr = mapPhoneAuthError({ message: 'email rate limit exceeded', status: 429 }, 'seller');
  assert.equal(emailRateErr.code, 'auth/rate-limit');
  assert.doesNotMatch(emailRateErr.message, /Supabase Dashboard|Confirm email/i);

  const codeRateErr = mapPhoneAuthError({ message: 'Too many requests', code: 'over_email_send_rate_limit', status: 429 }, 'buyer');
  assert.equal(codeRateErr.code, 'auth/rate-limit');
  assert.doesNotMatch(codeRateErr.message, /Supabase Dashboard|Confirm email/i);

  const genericRateErr = mapPhoneAuthError({ message: 'Request rate limit reached', status: 429 }, 'seller');
  assert.match(genericRateErr.message, /محاولات دخول كثيرة/);

  const invalidEmailErr = mapPhoneAuthError({ message: 'Email address "1012345678@phone-login.souqalasli.invalid" is invalid', code: 'email_address_invalid' }, 'seller');
  assert.equal(invalidEmailErr.code, 'auth/invalid-account');
  assert.doesNotMatch(invalidEmailErr.message, /Supabase/i);

  const alreadyExistsSeller = mapPhoneAuthError({ message: 'User already registered' }, 'seller');
  assert.match(alreadyExistsSeller.message, /مسجل بالفعل كحساب تاجر/);

  const alreadyExistsBuyer = mapPhoneAuthError({ message: 'User already registered' }, 'buyer');
  assert.match(alreadyExistsBuyer.message, /هذا الرقم مسجل بالفعل/);
});

test('login page guards phone submission against OAuth listener races and validates before rate-limiting', async () => {
  const supabaseClientSource = await readFile(new URL('../src/features/auth/auth-api.js', import.meta.url), 'utf8');
  const regSellerBody = supabaseClientSource.match(/export async function registerSellerAccount[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(regSellerBody.indexOf('normalizeEgyptianPhoneForLogin') < regSellerBody.indexOf('authActionLimiter.check'),
    'registerSellerAccount must validate phone before consuming client rate-limit attempts');

  const regBuyerBody = supabaseClientSource.match(/export async function registerBuyerAccount[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(regBuyerBody.indexOf('normalizeEgyptianPhoneForLogin') < regBuyerBody.indexOf('authActionLimiter.check'),
    'registerBuyerAccount must validate phone before consuming client rate-limit attempts');

  assert.match(html, /isPhoneAuthSubmitting/, 'login/code.html must prevent onAuthStateChanged race during phone auth submit');
  assert.match(html, /\/src\/features\/auth\/auth-api\.js['\"]/, 'login/code.html must load auth-api.js at its canonical URL (Phase 5B)');
});

test('seller and buyer login/signup pages wire working show/hide password toggles', async () => {
  const buyerHtml = await readFile(new URL('../buyer_account/code.html', import.meta.url), 'utf8');

  // Verify markup wires data-password-toggle for all password & confirm-password inputs inside overlap-free flex containers
  assert.match(html, /class="password-field-group flex items-center/, 'seller password inputs should use flex password-field-group container');
  assert.match(buyerHtml, /class="password-field-group flex items-center/, 'buyer password inputs should use flex password-field-group container');
  assert.match(html, /data-password-toggle="password-input"/, 'seller password input should have visibility toggle');
  assert.match(html, /data-password-toggle="seller-password-confirm"/, 'seller confirm password input should have visibility toggle');
  assert.match(buyerHtml, /data-password-toggle="buyer-auth-password"/, 'buyer password input should have visibility toggle');
  assert.match(buyerHtml, /data-password-toggle="buyer-auth-confirm"/, 'buyer confirm password input should have visibility toggle');
  assert.doesNotMatch(html, /data-password-toggle="[^"]+"[^>]*class="[^"]*\babsolute\b/, 'seller password toggle should not use absolute positioning');
  assert.doesNotMatch(buyerHtml, /data-password-toggle="[^"]+"[^>]*class="[^"]*\babsolute\b/, 'buyer password toggle should not use absolute positioning');

  // Execute the togglePasswordVisibility function from both pages to verify live behavior
  for (const [label, source] of [['seller', html], ['buyer', buyerHtml]]) {
    const fnMatch = source.match(/function togglePasswordVisibility\(toggleBtn\) \{[\s\S]*?\n    \}/);
    assert.ok(fnMatch, `${label} page defines togglePasswordVisibility`);

    const inputEl = { type: 'password' };
    const iconEl = {
      textContent: 'visibility',
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; }
    };
    const btnEl = {
      attrs: { 'data-password-toggle': 'pw-field', 'aria-pressed': 'false' },
      getAttribute(k) { return this.attrs[k]; },
      setAttribute(k, v) { this.attrs[k] = v; },
      querySelector(sel) { return sel === '.material-symbols-outlined' ? iconEl : null; }
    };
    const toggleFn = runInNewContext(`(${fnMatch[0]})`, {
      document: {
        documentElement: { lang: 'ar' },
        getElementById: id => (id === 'pw-field' ? inputEl : null)
      }
    });

    toggleFn(btnEl);
    assert.equal(inputEl.type, 'text', `${label} first click reveals password`);
    assert.equal(iconEl.textContent, 'visibility_off', `${label} first click switches icon to visibility_off`);
    assert.equal(btnEl.attrs['aria-pressed'], 'true', `${label} first click sets aria-pressed=true`);

    toggleFn(btnEl);
    assert.equal(inputEl.type, 'password', `${label} second click hides password`);
    assert.equal(iconEl.textContent, 'visibility', `${label} second click switches icon back to visibility`);
    assert.equal(btnEl.attrs['aria-pressed'], 'false', `${label} second click sets aria-pressed=false`);
  }
});

test('signInWithGoogle supports iframe popup OAuth via /auth/callback with strict same-origin postMessage verification', async () => {
  const supabaseClientSource = await readFile(new URL('../src/features/auth/auth-api.js', import.meta.url), 'utf8');
  assert.match(supabaseClientSource, /export async function completeOAuthCallback/);
  assert.match(supabaseClientSource, /skipBrowserRedirect:\s*true/);
  assert.match(supabaseClientSource, /\/auth\/callback/);
  assert.match(supabaseClientSource, /event\.origin !== window\.location\.origin/);
  assert.match(supabaseClientSource, /SUPABASE_OAUTH_CALLBACK/);
});



