import { describe, it, expect } from 'vitest';
import * as schema from '../src/db/schema.js';
import { createApp } from '../src/app.js';

describe('schema & health check', () => {
  it('exports all required tables and order pricing columns', () => {
    expect(schema.users).toBeDefined();
    expect(schema.sessions).toBeDefined();
    expect(schema.accounts).toBeDefined();
    expect(schema.verifications).toBeDefined();
    expect(schema.adminInvites).toBeDefined();
    expect(schema.passwordTokens).toBeDefined();
    expect(schema.companies).toBeDefined();
    expect(schema.companyClients).toBeDefined();
    expect(schema.orders).toBeDefined();
    expect(schema.orderItems).toBeDefined();
    expect(schema.orderPayments).toBeDefined();
    expect(schema.orderComplaints).toBeDefined();
    expect(schema.complaintAttachments).toBeDefined();
    expect(schema.orderStatusLogs).toBeDefined();
    expect(schema.notifications).toBeDefined();

    expect(schema.orders.discountAmount).toBeDefined();
    expect(schema.orders.shippingCost).toBeDefined();
    expect(schema.orders.taxAmount).toBeDefined();
    expect(schema.orders.paymentPreference).toBeDefined();
    expect(schema.orders.paymentScheme).toBeDefined();
  });

  it('GET /health returns status ok', async () => {
    const app = createApp();
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });
});
