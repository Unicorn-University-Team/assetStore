import nodemailer from 'nodemailer';
import { env } from './config/env';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  // 'smtp' sends for real, 'log' only prints (no SMTP_URL set).
  kind: 'smtp' | 'log';
  send(email: OutgoingEmail): Promise<void>;
}

// SMTP when SMTP_URL is set, otherwise the e-mails only go to the log, so the whole flow works locally too.
export function createMailer(): Mailer {
  if (!env.smtpUrl) {
    return {
      kind: 'log',
      async send(email) {
        console.log(`[mail not sent, SMTP_URL is empty] to=${email.to} subject="${email.subject}"\n${email.text}`);
      },
    };
  }
  const transport = nodemailer.createTransport(env.smtpUrl);
  return {
    kind: 'smtp',
    async send(email) {
      await transport.sendMail({ from: env.mailFrom, ...email });
    },
  };
}
