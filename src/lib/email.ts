import { Resend } from 'resend';
import nodemailer from 'nodemailer';
import { env } from '../env.js';

export type SendEmailInput = {
  to: string;
  subject: string;
  html: string;
};

export type Mailer = (input: SendEmailInput) => Promise<void>;

export async function defaultMailer(input: SendEmailInput): Promise<void> {
  if (env.RESEND_API_KEY) {
    const resend = new Resend(env.RESEND_API_KEY);
    const { error } = await resend.emails.send({
      from: env.EMAIL_FROM,
      to: input.to,
      subject: input.subject,
      html: input.html,
    });
    if (error) {
      throw new Error(error.message);
    }
    return;
  }

  if (env.SMTP_HOST) {
    const transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
    await transporter.sendMail({
      from: env.EMAIL_FROM,
      to: input.to,
      subject: input.subject,
      html: input.html,
    });
    return;
  }

  console.info(`[Email Dev Log] To: ${input.to} | Subject: ${input.subject}`);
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
