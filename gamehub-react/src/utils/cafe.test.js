import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildSalePayloadItems,
  canIncrementCartItem,
  generateCategoryCode,
  isItemAvailable,
  isItemTracked,
} from './cafe.js';

describe('cafe helpers', () => {
  it('treats trackStock=false items as always available even at zero stock', () => {
    const coffee = { id: 1, name: 'Coffee', stock: 0, trackStock: false, isActive: true };
    const cola = { id: 2, name: 'Cola', stock: 0, trackStock: true, isActive: true };
    const inactiveCoffee = { id: 3, name: 'Tea', stock: 0, trackStock: false, isActive: false };

    assert.equal(isItemTracked(coffee), false);
    assert.equal(isItemTracked(cola), true);
    assert.equal(isItemAvailable(coffee, 5), true);
    assert.equal(isItemAvailable(cola, 0), false);
    assert.equal(isItemAvailable(inactiveCoffee, 0), false);
  });

  it('allows unlimited cart increments for made-to-order and custom items, but enforces tracked stock', () => {
    const coffee = { id: 1, stock: 0, trackStock: false };
    const cola = { id: 2, stock: 2, trackStock: true };

    assert.equal(canIncrementCartItem({ id: 1, quantity: 10, trackStock: false }, coffee), true);
    assert.equal(canIncrementCartItem({ isCustom: true, quantity: 5 }, null), true);
    assert.equal(canIncrementCartItem({ id: 2, quantity: 1, trackStock: true }, cola), true);
    assert.equal(canIncrementCartItem({ id: 2, quantity: 2, trackStock: true }, cola), false);
  });

  it('generates unique category codes for English and Arabic names', () => {
    assert.equal(generateCategoryCode('Hot Drinks', []), 'HOT_DRINKS');
    assert.equal(generateCategoryCode('Hot Drinks', ['HOT_DRINKS']), 'HOT_DRINKS_2');
    assert.equal(generateCategoryCode('مشروبات ساخنة', []), 'CAT');
    assert.equal(generateCategoryCode('مشروبات باردة', ['CAT']), 'CAT_2');
  });

  it('builds clean sale payloads for catalog and custom items with optional notes', () => {
    const payload = buildSalePayloadItems([
      { id: 10, quantity: 2, note: 'No ice' },
      { id: 11, quantity: 1, note: '   ' },
      { isCustom: true, name: 'Special Mix', price: 4.5, cost_price: 1.5, quantity: 2, note: 'Hot' },
    ]);

    assert.deepEqual(payload, [
      { id: 10, quantity: 2, note: 'No ice' },
      { id: 11, quantity: 1 },
      { isCustom: true, name: 'Special Mix', price: 4.5, costPrice: 1.5, quantity: 2, note: 'Hot' },
    ]);
  });
});
