import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { refundablePaidEstimate, saleRefundState } from './refunds.js';

describe('refund helpers', () => {
  it('returns the base amount when paid in the base currency', () => {
    const sale = { paid_amount: '4.00', total_price: '4.00', payment_currency: 'USD', refunded_paid_amount: '0' };
    assert.equal(refundablePaidEstimate(sale, 1, 'USD'), 1);
  });

  it('returns a share of what was paid in another currency', () => {
    const sale = { paid_amount: '217.39', total_price: '3000000.00', payment_currency: 'USD', refunded_paid_amount: '0' };
    assert.equal(refundablePaidEstimate(sale, 1000000, 'SYP'), 72.46);
  });

  it('never offers more than is left to give back', () => {
    const sale = { paid_amount: '217.39', total_price: '3000000.00', payment_currency: 'USD', refunded_paid_amount: '144.93' };
    assert.equal(refundablePaidEstimate(sale, 2000000, 'SYP'), 72.46);
  });

  it('is zero when nothing is chosen', () => {
    assert.equal(refundablePaidEstimate({ paid_amount: '5' }, 0, 'USD'), 0);
  });

  it('describes how much of a sale was refunded', () => {
    assert.equal(saleRefundState({ refunds: [] }), 'none');
    assert.equal(saleRefundState({ refunds: [{}], is_fully_refunded: false }), 'partial');
    assert.equal(saleRefundState({ refunds: [{}], is_fully_refunded: true }), 'full');
  });
});
