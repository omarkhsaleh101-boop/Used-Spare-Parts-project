import test from 'node:test';
import assert from 'node:assert/strict';
import { formatOrderDate } from '../order-date.js';

test('formats order creation date and time in the selected language and local timezone', () => {
  const timestamp = '2026-11-06T15:04:00.000Z';
  for (const [language, locale] of [['ar', 'ar-EG'], ['en', 'en-GB']]) {
    const expected = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp));
    assert.equal(formatOrderDate(timestamp, language), expected);
  }
});

test('shows an unavailable marker for absent or invalid timestamps', () => {
  for (const value of [undefined, null, '', 'not a date', 0]) {
    assert.equal(formatOrderDate(value), '—');
  }
});
