import { describe, it, expect } from 'vitest';
import { computeFinanceSummary } from '../src/domain/finance.js';

describe('computeFinanceSummary', () => {
  it('excludes cancelled orders, aggregates collected vs pending vs outstanding, and groups monthly', () => {
    const result = computeFinanceSummary({
      orders: [
        {
          id: 'o1',
          orderNumber: 'INV-1',
          status: 'IN_PRODUCTION',
          totalAmount: 1000000,
          paidAmount: 400000,
          deadlineAt: new Date('2026-12-30T00:00:00Z'),
          createdAt: new Date('2026-11-10T00:00:00Z'),
          clientName: 'Budi',
          institutionName: 'SMAN 1',
        },
        {
          id: 'o2',
          orderNumber: 'INV-2',
          status: 'DELIVERED',
          totalAmount: 500000,
          paidAmount: 500000,
          deadlineAt: new Date('2026-12-15T00:00:00Z'),
          createdAt: new Date('2026-12-01T00:00:00Z'),
          clientName: 'Siti',
          institutionName: null,
        },
        {
          id: 'o3',
          orderNumber: 'INV-3',
          status: 'CANCELLED',
          totalAmount: 999999,
          paidAmount: 0,
          deadlineAt: null,
          createdAt: new Date('2026-12-02T00:00:00Z'),
          clientName: 'Cancelled Client',
          institutionName: null,
        },
      ],
      payments: [
        {
          id: 'p1',
          orderId: 'o1',
          orderNumber: 'INV-1',
          clientName: 'Budi',
          type: 'DP',
          amount: 400000,
          status: 'VERIFIED',
          proofUrl: 'https://res.cloudinary.com/demo/p1.jpg',
          createdAt: new Date('2026-11-11T00:00:00Z'),
          verifiedAt: new Date('2026-11-12T00:00:00Z'),
        },
        {
          id: 'p2',
          orderId: 'o2',
          orderNumber: 'INV-2',
          clientName: 'Siti',
          type: 'FULL',
          amount: 500000,
          status: 'VERIFIED',
          proofUrl: 'https://res.cloudinary.com/demo/p2.jpg',
          createdAt: new Date('2026-12-01T00:00:00Z'),
          verifiedAt: new Date('2026-12-02T00:00:00Z'),
        },
        {
          id: 'p3',
          orderId: 'o1',
          orderNumber: 'INV-1',
          clientName: 'Budi',
          type: 'FINAL',
          amount: 600000,
          status: 'PENDING',
          proofUrl: 'https://res.cloudinary.com/demo/p3.jpg',
          createdAt: new Date('2026-12-20T00:00:00Z'),
          verifiedAt: null,
        },
      ],
    });

    expect(result.totals.totalRevenue).toBe(1500000);
    expect(result.totals.totalCollected).toBe(900000);
    expect(result.totals.totalOutstanding).toBe(600000);
    expect(result.totals.pendingVerificationAmount).toBe(600000);
    expect(result.totals.pendingVerificationCount).toBe(1);
    expect(result.totals.paidOrdersCount).toBe(1);
    expect(result.totals.unpaidOrDpOrdersCount).toBe(1);

    expect(result.monthly).toEqual([
      { month: '2026-11', billed: 1000000, collected: 400000 },
      { month: '2026-12', billed: 500000, collected: 500000 },
    ]);

    expect(result.outstandingOrders).toHaveLength(1);
    expect(result.outstandingOrders[0].orderNumber).toBe('INV-1');
    expect(result.outstandingOrders[0].remainingAmount).toBe(600000);
    expect(result.recentPayments[0].id).toBe('p3');
  });
});
