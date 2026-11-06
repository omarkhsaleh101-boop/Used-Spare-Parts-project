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
  assert.equal(elements['google-signin-text'].textContent, 'إنشاء حساب تاجر عبر Google (Firebase Auth)');
  assert.equal(elements['seller-divider-text'].textContent, 'أو بالتسجيل برقم الهاتف وكلمة المرور');
  assert.equal(elements['seller-name-field'].classList.classes.has('hidden'), false);
  assert.equal(elements['seller-password-confirm-field'].classList.classes.has('hidden'), false);
  assert.equal(elements['seller-name-input'].required, true);
  assert.equal(elements['seller-password-confirm'].required, true);
  assert.equal(elements['seller-auth-submit'].spanText, 'إنشاء حساب التاجر');

  setMode('login');
  assert.equal(elements['seller-auth-mode'].value, 'login');
  assert.equal(elements['seller-auth-title'].textContent, 'تسجيل الدخول');
  assert.equal(elements['google-signin-text'].textContent, 'دخول التاجر عبر Google (Firebase Auth)');
  assert.equal(elements['seller-divider-text'].textContent, 'أو برقم الهاتف وكلمة المرور');
  assert.equal(elements['seller-name-field'].classList.classes.has('hidden'), true);
  assert.equal(elements['seller-password-confirm-field'].classList.classes.has('hidden'), true);
  assert.equal(elements['seller-name-input'].required, false);
  assert.equal(elements['seller-password-confirm'].required, false);
  assert.equal(elements['seller-auth-submit'].spanText, 'تسجيل الدخول');
});
