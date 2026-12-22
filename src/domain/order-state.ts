import { DomainError } from './errors.js';
import type { OrderStatus, PaymentScheme } from '../db/schema.js';

export type DeadlineBucket = 'NONE' | 'OVERDUE' | 'DUE_SOON' | 'ON_TRACK';

const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  REQUESTED: ['AWAITING_PAYMENT', 'CANCELLED'],
  AWAITING_PAYMENT: ['IN_PRODUCTION', 'CANCELLED'],
  IN_PRODUCTION: ['READY_TO_SHIP', 'CANCELLED'],
  READY_TO_SHIP: ['IN_TRANSIT', 'CANCELLED'],
  IN_TRANSIT: ['DELIVERED', 'COMPLAINED'],
  DELIVERED: ['COMPLAINED'],
  COMPLAINED: ['RESOLVED'],
  RESOLVED: ['DELIVERED', 'COMPLAINED'],
  CANCELLED: [],
};

const DEADLINE_ACTIVE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'REQUESTED',
  'AWAITING_PAYMENT',
  'IN_PRODUCTION',
]);

export function assertOrderTransition(input: {
  from: OrderStatus;
  to: OrderStatus;
  paymentScheme: PaymentScheme | null;
  totalAmount: number;
  paidAmount: number;
  deadlineAt: Date | null;
}): void {
  const allowed = ALLOWED_TRANSITIONS[input.from] ?? [];
  if (!allowed.includes(input.to)) {
    throw new DomainError(409, `Invalid status transition from ${input.from} to ${input.to}`);
  }

  if (input.to === 'AWAITING_PAYMENT' && !input.deadlineAt) {
    throw new DomainError(400, 'Deadline is required before requesting payment');
  }

  if (input.to === 'IN_TRANSIT' && input.paidAmount < input.totalAmount) {
    throw new DomainError(
      409,
      'Order cannot be shipped until full payment is verified',
    );
  }
}

export function classifyDeadline(
  deadlineAt: Date | null,
  status: OrderStatus,
  now: Date = new Date(),
): DeadlineBucket {
  if (!deadlineAt || !DEADLINE_ACTIVE_STATUSES.has(status)) {
    return 'NONE';
  }

  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const startOfDeadline = new Date(
    Date.UTC(deadlineAt.getUTCFullYear(), deadlineAt.getUTCMonth(), deadlineAt.getUTCDate()),
  );

  const diffDays = Math.floor(
    (startOfDeadline.getTime() - startOfToday.getTime()) / (1000 * 60 * 60 * 24),
  );

  if (diffDays < 0) return 'OVERDUE';
  if (diffDays <= 3) return 'DUE_SOON';
  return 'ON_TRACK';
}
