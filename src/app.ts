import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { env } from './env.js';
import { createAuthRoutes } from './routes/auth.js';
import { createCompanyRoutes, createPublicCompanyRoutes } from './routes/companies.js';
import { createUploadRoutes } from './routes/uploads.js';
import {
  createAdminOrderRoutes,
  createClientOrderRoutes,
  createPublicOrderRoutes,
} from './routes/orders.js';
import { createAdminPaymentRoutes, createClientPaymentRoutes } from './routes/payments.js';
import { createAdminComplaintRoutes, createClientComplaintRoutes } from './routes/complaints.js';
import { createInvoiceRoutes } from './routes/invoices.js';
import { createNotificationRoutes } from './routes/notifications.js';
import { createFinanceRoutes } from './routes/finance.js';
import { runDeadlineReminders } from './jobs/deadline-reminder.js';
import { DomainError } from './domain/errors.js';
import { auth } from './lib/better-auth.js';
import { rateLimit, safeEqual, securityHeaders } from './lib/security.js';

export type AppVariables = {
  user?: {
    id: string;
    role: 'ADMIN' | 'CLIENT';
    email: string;
    name: string;
  };
  company?: {
    id: string;
    ownerId: string;
    name: string;
    slug: string;
    email: string | null;
  };
};

export function createApp() {
  const app = new Hono<{ Variables: AppVariables }>();

  app.use('*', securityHeaders);

  app.use(
    '/api/*',
    cors({
      origin: env.WEB_APP_URL,
      credentials: true,
      allowHeaders: ['Content-Type', 'Authorization', 'X-Company-Id', 'X-Cron-Secret', 'X-Timezone'],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );

  app.get('/health', (c) => c.json({ status: 'ok' }));

  app.use('/api/auth/sign-in/*', rateLimit({ windowMs: 15 * 60_000, max: 10, key: 'login' }));
  app.use('/api/auth/request-password-reset', rateLimit({ windowMs: 15 * 60_000, max: 5, key: 'reset' }));
  app.use('/api/auth/accept-invite', rateLimit({ windowMs: 15 * 60_000, max: 10, key: 'invite' }));
  app.use('/api/auth/set-password', rateLimit({ windowMs: 15 * 60_000, max: 10, key: 'setpw' }));
  app.use('/api/public/companies/:slug/orders', rateLimit({ windowMs: 10 * 60_000, max: 10, key: 'puborder' }));

  app.route('/api/auth', createAuthRoutes());
  app.on(['POST', 'GET'], '/api/auth/*', (c) => auth.handler(c.req.raw));
  app.route('/api/companies', createCompanyRoutes());
  app.route('/api/public/companies', createPublicCompanyRoutes());
  app.route('/api/public/companies', createPublicOrderRoutes());
  app.route('/api/uploads', createUploadRoutes());

  app.route('/api/admin', createAdminOrderRoutes());
  app.route('/api/admin', createAdminPaymentRoutes());
  app.route('/api/admin', createAdminComplaintRoutes());
  app.route('/api/admin', createNotificationRoutes());
  app.route('/api/admin', createFinanceRoutes());

  app.route('/api/client', createClientOrderRoutes());
  app.route('/api/client', createClientPaymentRoutes());
  app.route('/api/client', createClientComplaintRoutes());

  app.route('/api', createInvoiceRoutes());

  app.post('/api/internal/cron/deadlines', async (c) => {
    const secret = c.req.header('X-Cron-Secret');
    if (!secret || !safeEqual(secret, env.CRON_SECRET)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const result = await runDeadlineReminders();
    return c.json(result);
  });

  app.notFound((c) => c.json({ error: 'Not found' }, 404));

  app.onError((err, c) => {
    const status = err instanceof DomainError ? err.status : 500;
    if (status >= 500) {
      console.error('[API Error]', err);
    }
    return c.json(
      { error: status >= 500 ? 'Internal server error' : err.message },
      status as 400 | 401 | 403 | 404 | 409 | 500,
    );
  });

  return app;
}
