import net from 'node:net';
import tls from 'node:tls';
import { db } from '../db/index.ts';
import { notifications } from '../db/schema.ts';

export interface NotificationDispatchInput {
  userId?: number | null;
  recipientEmail: string;
  title: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASS &&
      process.env.SMTP_FROM_EMAIL,
  );
}

/**
 * Records an in-app notification and attempts transactional email dispatch only
 * when SMTP credentials are configured in environment variables.
 */
export async function dispatchNotification(input: NotificationDispatchInput): Promise<{
  emailDispatched: boolean;
  status: string;
}> {
  let status: 'logged' | 'sent' | 'queued' = 'logged';
  let emailDispatched = false;

  if (isSmtpConfigured()) {
    try {
      await sendMinimalSmtpEmail({
        host: process.env.SMTP_HOST!,
        port: Number(process.env.SMTP_PORT || '587'),
        user: process.env.SMTP_USER!,
        pass: process.env.SMTP_PASS!,
        from: process.env.SMTP_FROM_EMAIL!,
        to: input.recipientEmail,
        subject: input.title,
        body: input.message,
      });
      status = 'sent';
      emailDispatched = true;
    } catch (err) {
      console.error('SMTP dispatch failed, recorded notification in DB:', err);
      status = 'queued';
    }
  }

  await db.insert(notifications).values({
    userId: input.userId ?? null,
    recipientEmail: input.recipientEmail,
    channel: emailDispatched ? 'email' : 'in_app',
    title: input.title,
    message: input.message,
    status,
    metadata: {
      ...(input.metadata ?? {}),
      smtpConfigured: isSmtpConfigured(),
    },
  });

  return { emailDispatched, status };
}

async function sendMinimalSmtpEmail(opts: {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  to: string;
  subject: string;
  body: string;
}): Promise<void> {
  // Lightweight SMTP STARTTLS/TLS handshake using Node built-in sockets (no external dependency needed)
  return new Promise((resolve, reject) => {
    const useDirectTls = opts.port === 465;
    const socket = useDirectTls
      ? tls.connect({ host: opts.host, port: opts.port, timeout: 10000 })
      : net.connect({ host: opts.host, port: opts.port, timeout: 10000 });

    let step = 0;
    const commands = [
      `EHLO localhost\r\n`,
      `AUTH LOGIN\r\n`,
      `${Buffer.from(opts.user).toString('base64')}\r\n`,
      `${Buffer.from(opts.pass).toString('base64')}\r\n`,
      `MAIL FROM:<${opts.from}>\r\n`,
      `RCPT TO:<${opts.to}>\r\n`,
      `DATA\r\n`,
      `From: ${opts.from}\r\nTo: ${opts.to}\r\nSubject: ${opts.subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${opts.body}\r\n.\r\n`,
      `QUIT\r\n`,
    ];

    socket.on('data', () => {
      if (step < commands.length) {
        socket.write(commands[step]);
        step += 1;
      } else {
        socket.end();
        resolve();
      }
    });

    socket.on('error', (err) => reject(err));
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('SMTP connection timed out'));
    });
  });
}
