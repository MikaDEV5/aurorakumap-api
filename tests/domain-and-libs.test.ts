import { describe, it, expect } from 'vitest';
import { calculateOrderTotals } from '../src/domain/pricing.js';
import { assertOrderTransition, classifyDeadline } from '../src/domain/order-state.js';
import { sendEmailSafe } from '../src/lib/email.js';
import { createSignedUploadParams, MAX_UPLOAD_BYTES } from '../src/lib/cloudinary.js';
import { generateInvoicePdfBuffer } from '../src/lib/invoice-pdf.js';

describe('pricing calculator', () => {
  it('computes subtotal, discount, shipping, tax, and DP total', () => {
    const result = calculateOrderTotals({
      items: [
        { quantity: 100, unitPrice: 15000 },
        { quantity: 50, unitPrice: 20000 },
      ],
      discountAmount: 100000,
      shippingCost: 50000,
      taxAmount: 245000,
      paymentScheme: 'DP',
      dpAmount: 1000000,
    });

    expect(result.subtotal).toBe(2500000);
    expect(result.totalAmount).toBe(2695000);
    expect(result.dpAmount).toBe(1000000);
    expect(result.itemTotals).toEqual([1500000, 1000000]);
  });

  it('rejects discount exceeding subtotal', () => {
    expect(() =>
      calculateOrderTotals({
        items: [{ quantity: 10, unitPrice: 10000 }],
        discountAmount: 150000,
        shippingCost: 0,
        taxAmount: 0,
        paymentScheme: 'FULL',
        dpAmount: 0,
      }),
    ).toThrow(/Discount cannot exceed subtotal/);
  });

  it('rejects invalid DP amount', () => {
    expect(() =>
      calculateOrderTotals({
        items: [{ quantity: 10, unitPrice: 10000 }],
        discountAmount: 0,
        shippingCost: 0,
        taxAmount: 0,
        paymentScheme: 'DP',
        dpAmount: 0,
      }),
    ).toThrow(/DP amount must be greater than zero/);

    expect(() =>
      calculateOrderTotals({
        items: [{ quantity: 10, unitPrice: 10000 }],
        discountAmount: 0,
        shippingCost: 0,
        taxAmount: 0,
        paymentScheme: 'DP',
        dpAmount: 29999,
      }),
    ).toThrow(/at least 30%/);

    expect(
      calculateOrderTotals({
        items: [{ quantity: 10, unitPrice: 10000 }],
        discountAmount: 0,
        shippingCost: 0,
        taxAmount: 0,
        paymentScheme: 'DP',
        dpAmount: 30000,
      }).dpAmount,
    ).toBe(30000);

    expect(() =>
      calculateOrderTotals({
        items: [{ quantity: 10, unitPrice: 10000 }],
        discountAmount: 0,
        shippingCost: 0,
        taxAmount: 0,
        paymentScheme: 'DP',
        dpAmount: 200000,
      }),
    ).toThrow(/DP amount cannot exceed total amount/);
  });
});

describe('order state machine & deadline classifier', () => {
  it('blocks READY_TO_SHIP -> IN_TRANSIT when paidAmount < totalAmount', () => {
    expect(() =>
      assertOrderTransition({
        from: 'READY_TO_SHIP',
        to: 'IN_TRANSIT',
        paymentScheme: 'DP',
        totalAmount: 1000000,
        paidAmount: 500000,
        deadlineAt: new Date(),
      }),
    ).toThrow(/full payment/);
  });

  it('allows READY_TO_SHIP -> IN_TRANSIT when fully paid', () => {
    expect(() =>
      assertOrderTransition({
        from: 'READY_TO_SHIP',
        to: 'IN_TRANSIT',
        paymentScheme: 'DP',
        totalAmount: 1000000,
        paidAmount: 1000000,
        deadlineAt: new Date(),
      }),
    ).not.toThrow();
  });

  it('allows complaints from both IN_TRANSIT and DELIVERED, blocks from IN_PRODUCTION', () => {
    expect(() =>
      assertOrderTransition({
        from: 'IN_TRANSIT',
        to: 'COMPLAINED',
        paymentScheme: 'FULL',
        totalAmount: 1000,
        paidAmount: 1000,
        deadlineAt: new Date(),
      }),
    ).not.toThrow();

    expect(() =>
      assertOrderTransition({
        from: 'DELIVERED',
        to: 'COMPLAINED',
        paymentScheme: 'FULL',
        totalAmount: 1000,
        paidAmount: 1000,
        deadlineAt: new Date(),
      }),
    ).not.toThrow();

    expect(() =>
      assertOrderTransition({
        from: 'IN_PRODUCTION',
        to: 'COMPLAINED',
        paymentScheme: 'FULL',
        totalAmount: 1000,
        paidAmount: 1000,
        deadlineAt: new Date(),
      }),
    ).toThrow(/Invalid status transition/);
  });

  it('classifies deadlines accurately', () => {
    const now = new Date('2026-12-22T10:00:00Z');
    expect(classifyDeadline(new Date('2026-12-21T00:00:00Z'), 'IN_PRODUCTION', now)).toBe('OVERDUE');
    expect(classifyDeadline(new Date('2026-12-24T00:00:00Z'), 'IN_PRODUCTION', now)).toBe('DUE_SOON');
    expect(classifyDeadline(new Date('2026-12-30T00:00:00Z'), 'IN_PRODUCTION', now)).toBe('ON_TRACK');
    expect(classifyDeadline(new Date('2026-12-21T00:00:00Z'), 'DELIVERED', now)).toBe('NONE');
  });
});

describe('email safety, cloudinary signatures & invoice pdf', () => {
  it('sendEmailSafe does not throw when mailer fails', async () => {
    const ok = await sendEmailSafe(
      { to: 'a@b.com', subject: 'Hi', html: '<p>Hi</p>' },
      async () => {
        throw new Error('Resend outage');
      },
    );
    expect(ok).toBe(false);
  });

  it('creates scoped Cloudinary signature params', () => {
    const params = createSignedUploadParams({
      companyId: 'comp-123',
      category: 'payments',
      timestamp: 1700000000,
    });
    expect(params.folder).toBe('arqisya/comp-123/payments');
    expect(params.maxBytes).toBe(MAX_UPLOAD_BYTES);
    expect(params.signature.length).toBeGreaterThan(10);
  });

  it('generates a valid PDF invoice buffer', async () => {
    const buffer = await generateInvoicePdfBuffer({
      company: {
        name: 'Arqisya Map Company',
        address: 'Jl. Percetakan No. 1',
        phone: '08123456789',
        email: 'halo@arqisya.id',
        bankName: 'BCA',
        bankAccountNumber: '1234567890',
        bankAccountHolder: 'PT Arqisya',
      },
      client: {
        name: 'Budi',
        institutionName: 'SMAN 1 Nusantara',
        address: 'Jl. Sekolah No. 2',
        email: 'budi@sman1.sch.id',
        phone: '08111111111',
      },
      order: {
        orderNumber: 'INV-202612-0001',
        issuedAt: new Date('2026-12-22'),
        deadlineAt: new Date('2026-12-30'),
        paymentScheme: 'DP',
        subtotal: 1500000,
        discountAmount: 100000,
        shippingCost: 50000,
        taxAmount: 159500,
        totalAmount: 1609500,
        dpAmount: 500000,
        paidAmount: 500000,
      },
      items: [
        {
          productType: 'Map Ijazah',
          title: 'Map Ijazah Foil Emas',
          specification: 'F4, kulit sintetis biru dongker, hotprint emas',
          quantity: 100,
          unitPrice: 15000,
          lineTotal: 1500000,
        },
      ],
    });

    expect(buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });
});
