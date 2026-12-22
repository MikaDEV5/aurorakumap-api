import { serve } from '@hono/node-server';
import cron from 'node-cron';
import { createApp } from './app.js';
import { env } from './env.js';
import { runDeadlineReminders } from './jobs/deadline-reminder.js';

const app = createApp();

if (env.NODE_ENV !== 'test') {
  cron.schedule('0 8 * * *', () => {
    runDeadlineReminders()
      .then((res) => console.log('[Cron] Deadline reminders completed:', res))
      .catch((err) => console.error('[Cron] Deadline reminders failed:', err));
  });
}

serve(
  {
    fetch: app.fetch,
    port: env.PORT,
  },
  (info) => {
    console.log(`arqisya-api listening on http://localhost:${info.port}`);
  },
);
