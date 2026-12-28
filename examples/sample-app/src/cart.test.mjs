import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  calculateTotal,
  canCheckout,
  computeDiscount,
  fetchTaxRate,
  getPageSlice,
  subtract,
} from './cart.mjs';

test('computeDiscount calculates percentage discount', () => {
  assert.equal(computeDiscount(100, 0.2), 20);
  assert.equal(computeDiscount(0, 0.2), 0);
});

test('computeDiscount rejects invalid rate', () => {
  assert.throws(() => computeDiscount(50, 1.5), RangeError);
  assert.throws(() => computeDiscount(50, 0), RangeError);
});

test('subtract returns a - b', () => {
  assert.equal(subtract(10, 3), 7);
});

test('getPageSlice returns exact page items without off-by-one', () => {
  const items = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(getPageSlice(items, 1, 2), ['a', 'b']);
  assert.deepEqual(getPageSlice(items, 2, 2), ['c', 'd']);
  assert.deepEqual(getPageSlice(items, 3, 2), ['e']);
});

test('getPageSlice rejects page < 1', () => {
  assert.throws(() => getPageSlice(['a'], 0, 1), RangeError);
});

test('canCheckout requires non-empty verified cart', () => {
  assert.equal(canCheckout({ items: [{ price: 10, qty: 1 }], isVerified: true }), true);
  assert.equal(canCheckout({ items: [], isVerified: true }), false);
  assert.equal(canCheckout({ items: [{ price: 10, qty: 1 }], isVerified: false }), false);
  assert.equal(canCheckout(null), false);
});

test('fetchTaxRate awaits async lookup and rejects negative rates', async () => {
  const rate = await fetchTaxRate('US-CA', async () => 0.08);
  assert.equal(rate, 0.08);
  await assert.rejects(() => fetchTaxRate('BAD', async () => -0.05));
});

test('calculateTotal combines subtotal, discount, and awaited tax', async () => {
  const total = await calculateTotal(
    { items: [{ price: 50, qty: 2 }] },
    {
      discountRate: 0.1,
      region: 'US-NY',
      lookupTax: async () => 0.1,
    }
  );
  assert.equal(total, 99);
});
