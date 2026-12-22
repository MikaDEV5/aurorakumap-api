import type { OrderStatus, PaymentStatus, PaymentType } from '../db/schema.js';

export type FinanceOrderRow = {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  totalAmount: number;
  paidAmount: number;
  deadlineAt: Date | null;
  createdAt: Date;
  clientName: string;
  institutionName: string | null;
};

export type FinancePaymentRow = {
  id: string;
  orderId: string;
  orderNumber: string;
  clientName: string;
  type: PaymentType;
  amount: number;
  status: PaymentStatus;
  proofUrl: string;
  createdAt: Date;
  verifiedAt: Date | null;
};

export type MonthlyFinanceBucket = {
  month: string;
  billed: number;
  collected: number;
};

export type FinanceSummaryResult = {
  totals: {
    totalRevenue: number;
    totalCollected: number;
    totalOutstanding: number;
    pendingVerificationAmount: number;
    pendingVerificationCount: number;
    paidOrdersCount: number;
    unpaidOrDpOrdersCount: number;
  };
  monthly: MonthlyFinanceBucket[];
  outstandingOrders: Array<{
    id: string;
    orderNumber: string;
    clientName: string;
    institutionName: string | null;
    status: OrderStatus;
    deadlineAt: string | null;
    totalAmount: number;
    paidAmount: number;
    remainingAmount: number;
  }>;
  recentPayments: Array<{
    id: string;
    orderId: string;
    orderNumber: string;
    clientName: string;
    type: PaymentType;
    amount: number;
    status: PaymentStatus;
    proofUrl: string;
    createdAt: string;
  }>;
};

function toYearMonth(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function computeFinanceSummary(input: {
  orders: FinanceOrderRow[];
  payments: FinancePaymentRow[];
}): FinanceSummaryResult {
  const activeOrders = input.orders.filter((o) => o.status !== 'CANCELLED');

  let totalRevenue = 0;
  let totalOutstanding = 0;
  let paidOrdersCount = 0;
  let unpaidOrDpOrdersCount = 0;

  const monthlyMap = new Map<string, MonthlyFinanceBucket>();
  const ensureMonth = (month: string) => {
    const existing = monthlyMap.get(month);
    if (existing) return existing;
    const bucket: MonthlyFinanceBucket = { month, billed: 0, collected: 0 };
    monthlyMap.set(month, bucket);
    return bucket;
  };

  const outstandingOrders: FinanceSummaryResult['outstandingOrders'] = [];

  for (const order of activeOrders) {
    const remaining = Math.max(0, order.totalAmount - order.paidAmount);
    totalRevenue += order.totalAmount;
    totalOutstanding += remaining;

    if (order.totalAmount > 0) {
      if (remaining === 0) paidOrdersCount += 1;
      else unpaidOrDpOrdersCount += 1;
    }

    ensureMonth(toYearMonth(order.createdAt)).billed += order.totalAmount;

    if (remaining > 0) {
      outstandingOrders.push({
        id: order.id,
        orderNumber: order.orderNumber,
        clientName: order.clientName,
        institutionName: order.institutionName,
        status: order.status,
        deadlineAt: order.deadlineAt ? order.deadlineAt.toISOString() : null,
        totalAmount: order.totalAmount,
        paidAmount: order.paidAmount,
        remainingAmount: remaining,
      });
    }
  }

  let totalCollected = 0;
  let pendingVerificationAmount = 0;
  let pendingVerificationCount = 0;

  for (const payment of input.payments) {
    if (payment.status === 'VERIFIED') {
      totalCollected += payment.amount;
      const dateForBucket = payment.verifiedAt ?? payment.createdAt;
      ensureMonth(toYearMonth(dateForBucket)).collected += payment.amount;
    } else if (payment.status === 'PENDING') {
      pendingVerificationAmount += payment.amount;
      pendingVerificationCount += 1;
    }
  }

  const monthly = Array.from(monthlyMap.values()).sort((a, b) =>
    a.month.localeCompare(b.month),
  );

  outstandingOrders.sort((a, b) => b.remainingAmount - a.remainingAmount);

  const recentPayments = [...input.payments]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 25)
    .map((p) => ({
      id: p.id,
      orderId: p.orderId,
      orderNumber: p.orderNumber,
      clientName: p.clientName,
      type: p.type,
      amount: p.amount,
      status: p.status,
      proofUrl: p.proofUrl,
      createdAt: p.createdAt.toISOString(),
    }));

  return {
    totals: {
      totalRevenue,
      totalCollected,
      totalOutstanding,
      pendingVerificationAmount,
      pendingVerificationCount,
      paidOrdersCount,
      unpaidOrDpOrdersCount,
    },
    monthly,
    outstandingOrders,
    recentPayments,
  };
}
