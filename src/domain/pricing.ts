import { DomainError } from './errors.js';
import type { PaymentScheme } from '../db/schema.js';

export type PricingItemInput = {
  quantity: number;
  unitPrice: number;
};

export type PricingInput = {
  items: PricingItemInput[];
  discountAmount: number;
  shippingCost: number;
  taxAmount: number;
  paymentScheme: PaymentScheme;
  dpAmount: number;
};

export type PricingResult = {
  subtotal: number;
  totalAmount: number;
  dpAmount: number;
  itemTotals: number[];
};

export const MIN_DP_PERCENTAGE = 0.3;

export function calculateMinimumDp(totalAmount: number): number {
  if (totalAmount <= 0) return 0;
  return Math.ceil(totalAmount * MIN_DP_PERCENTAGE);
}

export function calculateOrderTotals(input: PricingInput): PricingResult {
  if (input.items.length === 0) {
    throw new DomainError(400, 'Order must contain at least one item');
  }

  const itemTotals = input.items.map((item) => {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new DomainError(400, 'Item quantity must be a positive integer');
    }
    if (!Number.isFinite(item.unitPrice) || item.unitPrice < 0) {
      throw new DomainError(400, 'Item unit price must be non-negative');
    }
    return Math.round(item.quantity * item.unitPrice);
  });

  const subtotal = itemTotals.reduce((sum, line) => sum + line, 0);

  if (input.discountAmount < 0 || input.shippingCost < 0 || input.taxAmount < 0) {
    throw new DomainError(400, 'Discount, shipping, and tax must be non-negative');
  }

  if (input.discountAmount > subtotal) {
    throw new DomainError(400, 'Discount cannot exceed subtotal');
  }

  const totalAmount = Math.round(subtotal - input.discountAmount + input.shippingCost + input.taxAmount);

  let dpAmount = 0;
  if (input.paymentScheme === 'DP') {
    if (!Number.isFinite(input.dpAmount) || input.dpAmount <= 0) {
      throw new DomainError(400, 'DP amount must be greater than zero');
    }
    const minDp = calculateMinimumDp(totalAmount);
    if (Math.round(input.dpAmount) < minDp) {
      throw new DomainError(
        400,
        `DP amount must be at least 30% of total amount (minimum Rp ${minDp.toLocaleString('id-ID')})`,
      );
    }
    if (input.dpAmount > totalAmount) {
      throw new DomainError(400, 'DP amount cannot exceed total amount');
    }
    dpAmount = Math.round(input.dpAmount);
  } else {
    dpAmount = totalAmount;
  }

  return { subtotal, totalAmount, dpAmount, itemTotals };
}
