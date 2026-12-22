import nodemailer from 'nodemailer';
import { env } from '../env.js';

export type SendEmailInput = {
  to: string;
  subject: string;
  html: string;
};

export type Mailer = (input: SendEmailInput) => Promise<void>;

export async function defaultMailer(input: SendEmailInput): Promise<void> {
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) {
    console.info(`[Email Dev Log] To: ${input.to} | Subject: ${input.subject}`);
    return;
  }

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: env.GMAIL_USER,
      pass: env.GMAIL_APP_PASSWORD,
    },
  });

  await transporter.sendMail({
    from: env.EMAIL_FROM || env.GMAIL_USER,
    to: input.to,
    subject: input.subject,
    html: input.html,
  });
}

export async function sendEmailSafe(
  input: SendEmailInput,
  mailer: Mailer = defaultMailer,
): Promise<boolean> {
  try {
    await mailer(input);
    return true;
  } catch (err) {
    console.error('[Email Error] Failed to send email:', {
      to: input.to,
      subject: input.subject,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
