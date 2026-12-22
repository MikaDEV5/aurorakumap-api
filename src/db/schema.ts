import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const userRoleEnum = pgEnum('user_role', ['ADMIN', 'CLIENT']);
export const orderSourceEnum = pgEnum('order_source', ['LANDING_PAGE', 'MANUAL']);
export const orderStatusEnum = pgEnum('order_status', [
  'REQUESTED',
  'AWAITING_PAYMENT',
  'IN_PRODUCTION',
  'READY_TO_SHIP',
  'IN_TRANSIT',
  'DELIVERED',
  'COMPLAINED',
  'RESOLVED',
  'CANCELLED',
]);
export const paymentSchemeEnum = pgEnum('payment_scheme', ['FULL', 'DP']);
export const paymentTypeEnum = pgEnum('payment_type', ['DP', 'FINAL', 'FULL']);
export const paymentStatusEnum = pgEnum('payment_status', ['PENDING', 'VERIFIED', 'REJECTED']);
export const complaintStatusEnum = pgEnum('complaint_status', [
  'OPEN',
  'IN_REVIEW',
  'RESOLVED',
  'REJECTED',
]);
export const notificationTypeEnum = pgEnum('notification_type', [
  'NEW_ORDER',
  'PAYMENT_UPLOADED',
  'DEADLINE_SOON',
  'DEADLINE_OVERDUE',
  'COMPLAINT_CREATED',
]);

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: userRoleEnum('role').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const adminInvites = pgTable('admin_invites', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull(),
  token: text('token').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const passwordTokens = pgTable('password_tokens', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const companies = pgTable('companies', {
  id: uuid('id').defaultRandom().primaryKey(),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  logoUrl: text('logo_url'),
  address: text('address'),
  phone: text('phone'),
  email: text('email'),
  bankName: text('bank_name'),
  bankAccountNumber: text('bank_account_number'),
  bankAccountHolder: text('bank_account_holder'),
  landingDescription: text('landing_description'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const companyClients = pgTable(
  'company_clients',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    institutionName: text('institution_name'),
    address: text('address'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    companyEmailIdx: uniqueIndex('company_clients_company_email_idx').on(
      table.companyId,
      table.email,
    ),
  }),
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    clientId: uuid('client_id')
      .notNull()
      .references(() => companyClients.id, { onDelete: 'restrict' }),
    orderNumber: text('order_number').notNull(),
    source: orderSourceEnum('source').notNull(),
    status: orderStatusEnum('status').notNull().default('REQUESTED'),
    deadlineAt: timestamp('deadline_at', { withTimezone: true }),
    notes: text('notes'),
    subtotal: integer('subtotal').notNull().default(0),
    discountAmount: integer('discount_amount').notNull().default(0),
    shippingCost: integer('shipping_cost').notNull().default(0),
    taxAmount: integer('tax_amount').notNull().default(0),
    totalAmount: integer('total_amount').notNull().default(0),
    dpAmount: integer('dp_amount').notNull().default(0),
    paidAmount: integer('paid_amount').notNull().default(0),
    paymentPreference: paymentSchemeEnum('payment_preference'),
    paymentScheme: paymentSchemeEnum('payment_scheme'),
    finishedProofUrl: text('finished_proof_url'),
    deliveryProofUrl: text('delivery_proof_url'),
    shippedAt: timestamp('shipped_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    companyOrderNumberIdx: uniqueIndex('orders_company_order_number_idx').on(
      table.companyId,
      table.orderNumber,
    ),
  }),
);

export const orderItems = pgTable('order_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  productType: text('product_type').notNull(),
  title: text('title').notNull(),
  specification: text('specification').notNull(),
  quantity: integer('quantity').notNull(),
  unitPrice: integer('unit_price').notNull().default(0),
  lineTotal: integer('line_total').notNull().default(0),
});

export const orderPayments = pgTable('order_payments', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  type: paymentTypeEnum('type').notNull(),
  amount: integer('amount').notNull(),
  proofUrl: text('proof_url').notNull(),
  status: paymentStatusEnum('status').notNull().default('PENDING'),
  rejectionReason: text('rejection_reason'),
  verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const orderComplaints = pgTable('order_complaints', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  description: text('description').notNull(),
  status: complaintStatusEnum('status').notNull().default('OPEN'),
  resolutionNote: text('resolution_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
});

export const complaintAttachments = pgTable('complaint_attachments', {
  id: uuid('id').defaultRandom().primaryKey(),
  complaintId: uuid('complaint_id')
    .notNull()
    .references(() => orderComplaints.id, { onDelete: 'cascade' }),
  imageUrl: text('image_url').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const orderStatusLogs = pgTable('order_status_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  fromStatus: orderStatusEnum('from_status'),
  toStatus: orderStatusEnum('to_status').notNull(),
  actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  note: text('note'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: uuid('id').defaultRandom().primaryKey(),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  type: notificationTypeEnum('type').notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export type OrderStatus = (typeof orderStatusEnum.enumValues)[number];
export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type PaymentScheme = (typeof paymentSchemeEnum.enumValues)[number];
export type PaymentType = (typeof paymentTypeEnum.enumValues)[number];
export type PaymentStatus = (typeof paymentStatusEnum.enumValues)[number];
export type ComplaintStatus = (typeof complaintStatusEnum.enumValues)[number];
