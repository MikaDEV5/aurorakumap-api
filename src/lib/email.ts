import nodemailer from 'nodemailer';
import { env } from '../env.js';

export type EmailAttachment = {
  filename: string;
  content: Buffer;
  contentType?: string;
};

export type SendEmailInput = {
  to: string;
  subject: string;
  html: string;
  attachments?: EmailAttachment[];
};

export type Mailer = (input: SendEmailInput) => Promise<void>;

export async function defaultMailer(input: SendEmailInput): Promise<void> {
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) {
    const attachmentNote = input.attachments?.length
      ? ` | Attachments: ${input.attachments.map((a) => a.filename).join(', ')}`
      : '';
    console.info(`[Email Dev Log] To: ${input.to} | Subject: ${input.subject}${attachmentNote}`);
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
    attachments: input.attachments?.map((att) => ({
      filename: att.filename,
      content: att.content,
      contentType: att.contentType ?? 'application/pdf',
    })),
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
