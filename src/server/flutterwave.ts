import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  companySettings,
  customerProjects,
  invoiceItems,
  invoices,
  paymentWebhookEvents,
  payments,
  receipts,
  recurringServices,
  renewalEvents,
} from '../db/schema.ts';
import { recordAuditLog } from './audit.ts';
import { dispatchNotification } from './email.ts';

export interface FlutterwaveConfigStatus {
  hasSecretKey: boolean;
  hasPublicKey: boolean;
  hasEncryptionKey: boolean;
  hasWebhookHash: boolean;
  bankTransferEnabled: boolean;
  enabledCurrencies: string[];
}

export function resolvePublicOrigin(req: {
  protocol?: string;
  get?: (name: string) => string | undefined;
  headers?: Record<string, string | string[] | undefined>;
}): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  const forwardedHostRaw = req.headers?.['x-forwarded-host'];
  const forwardedHost = Array.isArray(forwardedHostRaw) ? forwardedHostRaw[0] : forwardedHostRaw;
  const host = (forwardedHost || req.get?.('host') || '').trim();
  const forwardedProtoRaw = req.headers?.['x-forwarded-proto'];
  const forwardedProto = Array.isArray(forwardedProtoRaw) ? forwardedProtoRaw[0] : forwardedProtoRaw;
  const proto = (forwardedProto || req.protocol || 'https').split(',')[0].trim();

  if (host) {
    return `${proto}://${host}`;
  }
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (vercelHost) {
    return `https://${vercelHost.replace(/^https?:\/\//i, '')}`;
  }
  return 'http://localhost:3000';
}

export function getFlutterwaveRuntimeConfig(settings?: {
  flutterwaveEnabledCurrencies: string[];
  flutterwaveBankTransferEnabled: boolean;
}): FlutterwaveConfigStatus {
  const hasSecretKey = Boolean(process.env.FLUTTERWAVE_SECRET_KEY?.trim());
  const hasPublicKey = Boolean(process.env.FLUTTERWAVE_PUBLIC_KEY?.trim());
  const hasEncryptionKey = Boolean(process.env.FLUTTERWAVE_ENCRYPTION_KEY?.trim());
  const hasWebhookHash = Boolean(process.env.FLUTTERWAVE_WEBHOOK_HASH?.trim());
  const bankTransferEnabled =
    (settings?.flutterwaveBankTransferEnabled ?? true) &&
    process.env.FLUTTERWAVE_BANK_TRANSFER_ENABLED !== 'false';

  return {
    hasSecretKey,
    hasPublicKey,
    hasEncryptionKey,
    hasWebhookHash,
    bankTransferEnabled,
    enabledCurrencies: settings?.flutterwaveEnabledCurrencies ?? ['NGN', 'USD'],
  };
}

export async function initiateFlutterwavePayment(opts: {
  invoiceId: number;
  userId?: number | null;
  customerEmail: string;
  customerName?: string | null;
  customerPhone?: string | null;
  paymentMode: 'full' | 'deposit' | 'balance';
  preferredMethod: 'card' | 'bank_transfer';
  redirectUrl: string;
}) {
  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, opts.invoiceId)).limit(1);
  if (!invoice) {
    throw new Error('Invoice not found.');
  }
  if (invoice.status === 'paid' || invoice.status === 'void' || invoice.status === 'refunded') {
    throw new Error(`Invoice cannot be paid while status is "${invoice.status}".`);
  }

  const [settings] = await db.select().from(companySettings).limit(1);
  const fwConfig = getFlutterwaveRuntimeConfig(settings);

  if (!fwConfig.hasSecretKey) {
    throw new Error(
      'Flutterwave API secret key (FLUTTERWAVE_SECRET_KEY) is not configured on the server. Configure your Flutterwave key in environment secrets to generate real payment links.',
    );
  }

  if (!fwConfig.enabledCurrencies.includes(invoice.currency)) {
    throw new Error(`Currency ${invoice.currency} is not enabled for Flutterwave checkout in settings.`);
  }
  if (opts.preferredMethod === 'bank_transfer' && !fwConfig.bankTransferEnabled) {
    throw new Error('Local bank transfer is disabled in settings.');
  }
  if (opts.preferredMethod === 'bank_transfer' && invoice.currency !== 'NGN') {
    throw new Error('Nigerian bank transfer via Flutterwave is only supported for NGN invoices.');
  }

  const remainingMinor = Math.max(0, invoice.totalMinor - invoice.amountPaidMinor);
  if (remainingMinor <= 0) {
    throw new Error('No balance remains on this invoice.');
  }

  let chargeAmountMinor = remainingMinor;
  if (opts.paymentMode === 'deposit') {
    if (!settings?.enableDepositPayments) {
      throw new Error('Deposit payments are disabled by administrator settings.');
    }
    if (invoice.amountPaidMinor > 0) {
      throw new Error('Initial deposit has already been paid; use balance payment.');
    }
    const pct = invoice.depositPercent || settings.defaultDepositPercent || 50;
    chargeAmountMinor = Math.round((invoice.totalMinor * pct) / 100);
  }

  const txRef = `FLW-${invoice.reference}-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const payRef = `PAY-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  const [paymentRecord] = await db
    .insert(payments)
    .values({
      reference: payRef,
      txRef,
      invoiceId: invoice.id,
      userId: opts.userId ?? invoice.userId ?? null,
      currency: invoice.currency,
      amountMinor: chargeAmountMinor,
      paymentMode: opts.paymentMode,
      paymentMethod: opts.preferredMethod,
      status: 'pending',
    })
    .returning();

  const paymentOptions =
    opts.preferredMethod === 'bank_transfer' && fwConfig.bankTransferEnabled
      ? 'banktransfer'
      : fwConfig.bankTransferEnabled && invoice.currency === 'NGN'
        ? 'card,banktransfer,ussd'
        : 'card';

  const response = await fetch('https://api.flutterwave.com/v3/payments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      tx_ref: txRef,
      amount: Number((chargeAmountMinor / 100).toFixed(2)),
      currency: invoice.currency,
      redirect_url: opts.redirectUrl,
      payment_options: paymentOptions,
      customer: {
        email: opts.customerEmail,
        name: opts.customerName || opts.customerEmail,
        phonenumber: opts.customerPhone || undefined,
      },
      customizations: {
        title: settings?.companyName || 'GooxApps',
        description: `Payment for Invoice ${invoice.reference}`,
      },
      meta: {
        invoiceId: invoice.id,
        invoiceReference: invoice.reference,
        paymentId: paymentRecord.id,
        paymentMode: opts.paymentMode,
      },
    }),
  });

  const data = (await response.json()) as { status?: string; message?: string; data?: { link?: string } };
  if (!response.ok || data.status !== 'success' || !data.data?.link) {
    await db
      .update(payments)
      .set({ status: 'failed', providerStatus: data.message || 'init_failed', updatedAt: new Date() })
      .where(eq(payments.id, paymentRecord.id));
    throw new Error(data.message || 'Flutterwave checkout initialization failed.');
  }

  return {
    mode: 'flutterwave_hosted' as const,
    checkoutUrl: data.data.link,
    txRef,
    payment: paymentRecord,
  };
}

export async function verifyAndSettlePayment(opts: {
  txRef: string;
  transactionId?: string;
  actorEmail?: string;
}) {
  const [payment] = await db.select().from(payments).where(eq(payments.txRef, opts.txRef)).limit(1);
  if (!payment) {
    throw new Error('Payment transaction reference not found.');
  }

  if (payment.status === 'successful') {
    const [existingReceipt] = await db
      .select()
      .from(receipts)
      .where(eq(receipts.paymentId, payment.id))
      .limit(1);
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, payment.invoiceId)).limit(1);
    return { alreadySettled: true, payment, invoice: inv || null, receipt: existingReceipt || null };
  }

  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, payment.invoiceId)).limit(1);
  if (!invoice) {
    throw new Error('Linked invoice not found.');
  }

  const [settings] = await db.select().from(companySettings).limit(1);
  const fwConfig = getFlutterwaveRuntimeConfig(settings);

  if (!fwConfig.hasSecretKey) {
    throw new Error('Flutterwave secret key (FLUTTERWAVE_SECRET_KEY) is required for server-side verification.');
  }
  if (!opts.transactionId) {
    throw new Error('Flutterwave transaction_id is required for server-side verification.');
  }

  const verifyRes = await fetch(
    `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(opts.transactionId)}/verify`,
    {
      headers: {
        Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}`,
      },
    },
  );
  const verifyJson = (await verifyRes.json()) as {
    status?: string;
    message?: string;
    data?: {
      id?: number;
      tx_ref?: string;
      status?: string;
      amount?: number;
      currency?: string;
      payment_type?: string;
    };
  };

  const rawVerification = verifyJson as Record<string, unknown>;
  const vData = verifyJson.data;
  const expectedMajor = Number((payment.amountMinor / 100).toFixed(2));

  if (!verifyRes.ok || verifyJson.status !== 'success' || !vData) {
    throw new Error(verifyJson.message || 'Unable to verify transaction with Flutterwave.');
  }

  const providerTxId = String(vData.id ?? opts.transactionId);
  const providerStatus = String(vData.status || 'unknown').toLowerCase();

  if (providerStatus === 'pending') {
    const [pendingPay] = await db
      .update(payments)
      .set({
        status: 'pending',
        providerTxId,
        providerStatus,
        rawVerification,
        updatedAt: new Date(),
      })
      .where(eq(payments.id, payment.id))
      .returning();
    return { alreadySettled: false, payment: pendingPay, invoice, receipt: null };
  }

  const verifiedSuccess =
    providerStatus === 'successful' &&
    vData.tx_ref === payment.txRef &&
    vData.currency === payment.currency &&
    Number(vData.amount) >= expectedMajor;

  if (!verifiedSuccess) {
    const [failedPay] = await db
      .update(payments)
      .set({
        status: 'failed',
        providerTxId,
        providerStatus,
        rawVerification,
        updatedAt: new Date(),
      })
      .where(eq(payments.id, payment.id))
      .returning();

    if (invoice.amountPaidMinor === 0) {
      await db
        .update(invoices)
        .set({ status: 'failed', updatedAt: new Date() })
        .where(eq(invoices.id, invoice.id));
    }

    return { alreadySettled: false, payment: failedPay, invoice, receipt: null };
  }

  // Atomic settlement inside SQL transaction strictly after Flutterwave server verification
  const settlement = await db.transaction(async (tx) => {
    const [updatedPay] = await tx
      .update(payments)
      .set({
        status: 'successful',
        providerTxId,
        providerStatus: 'successful',
        paymentMethod: vData.payment_type || payment.paymentMethod,
        verifiedAt: new Date(),
        rawVerification,
        updatedAt: new Date(),
      })
      .where(eq(payments.id, payment.id))
      .returning();

    const [updatedInv] = await tx
      .update(invoices)
      .set({
        amountPaidMinor: sql`${invoices.amountPaidMinor} + ${payment.amountMinor}`,
        updatedAt: new Date(),
      })
      .where(eq(invoices.id, invoice.id))
      .returning();

    const isFullyPaid = updatedInv.amountPaidMinor >= updatedInv.totalMinor;
    const finalInvStatus = isFullyPaid ? 'paid' : 'partially_paid';

    const [finalInv] = await tx
      .update(invoices)
      .set({
        status: finalInvStatus,
        paidAt: isFullyPaid ? new Date() : updatedInv.paidAt,
        updatedAt: new Date(),
      })
      .where(eq(invoices.id, invoice.id))
      .returning();

    const receiptNumber = `RCPT-${new Date().getFullYear()}-${String(payment.id).padStart(5, '0')}`;
    const [createdReceipt] = await tx
      .insert(receipts)
      .values({
        receiptNumber,
        paymentId: payment.id,
        invoiceId: invoice.id,
        userId: payment.userId,
        currency: payment.currency,
        amountMinor: payment.amountMinor,
        documentSnapshot: {
          invoiceReference: invoice.reference,
          txRef: payment.txRef,
          providerTxId,
          paymentMethod: updatedPay.paymentMethod,
          customerSnapshot: invoice.customerSnapshot,
          companySnapshot: invoice.companySnapshot,
        },
      })
      .onConflictDoNothing()
      .returning();

    if (isFullyPaid) {
      const items = await tx.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoice.id));
      const existingRecurring = await tx
        .select()
        .from(recurringServices)
        .where(eq(recurringServices.invoiceId, invoice.id));

      if (existingRecurring.length > 0) {
        for (const rec of existingRecurring) {
          const nextEnd = new Date(Math.max(Date.now(), rec.endDate.getTime()));
          nextEnd.setDate(nextEnd.getDate() + rec.durationDays);
          await tx
            .update(recurringServices)
            .set({
              status: 'active',
              endDate: nextEnd,
              renewalDate: nextEnd,
              updatedAt: new Date(),
            })
            .where(eq(recurringServices.id, rec.id));
          await tx.insert(renewalEvents).values({
            recurringServiceId: rec.id,
            invoiceId: invoice.id,
            eventType: 'renewed',
            notes: `Renewed upon verified payment ${payment.reference}`,
          });
        }
      } else {
        for (const item of items) {
          const meta = (item.metadata || {}) as Record<string, unknown>;
          if (meta.isRecurring) {
            const durationDays = Number(meta.durationDays || 365);
            const startDate = new Date();
            const endDate = new Date(startDate.getTime() + durationDays * 86400000);
            const [createdRec] = await tx
              .insert(recurringServices)
              .values({
                userId: invoice.userId,
                customerEmail: invoice.customerEmail,
                quotationId: invoice.quotationId,
                invoiceId: invoice.id,
                serviceKind: item.itemKind,
                title: item.title,
                billingCycleId: typeof meta.billingCycleId === 'number' ? meta.billingCycleId : null,
                billingCycleLabel: item.billingCycleLabel || `${durationDays} days`,
                durationDays,
                currency: item.currency,
                priceSnapshotMinor: item.lineTotalMinor,
                startDate,
                endDate,
                renewalDate: endDate,
                autoRenewAuthorized: false,
                status: 'active',
              })
              .returning();

            await tx.insert(renewalEvents).values({
              recurringServiceId: createdRec.id,
              invoiceId: invoice.id,
              eventType: 'activated',
              notes: `Activated after verified payment ${payment.reference}`,
            });
          }
        }
      }

      if (settings?.enableProjectTracking && invoice.quotationId) {
        const existingProj = await tx
          .select()
          .from(customerProjects)
          .where(eq(customerProjects.invoiceId, invoice.id))
          .limit(1);
        if (existingProj.length === 0) {
          await tx.insert(customerProjects).values({
            quotationId: invoice.quotationId,
            invoiceId: invoice.id,
            userId: invoice.userId,
            title: `Project for ${invoice.reference}`,
            status: 'in_progress',
            milestoneNote: 'Payment verified. Engineering kickoff initiated.',
          });
        }
      }
    }

    return { updatedPay, finalInv, createdReceipt };
  });

  await recordAuditLog({
    actorUserId: payment.userId,
    actorEmail: opts.actorEmail || invoice.customerEmail,
    actorRole: 'system_payment',
    action: 'payment.verified',
    entityType: 'payment',
    entityId: payment.id,
    summary: `Verified payment ${payment.reference} (${payment.currency} ${(payment.amountMinor / 100).toFixed(2)})`,
    changes: { invoiceId: invoice.id, invoiceStatus: settlement.finalInv.status, providerTxId },
  });

  await dispatchNotification({
    userId: invoice.userId,
    recipientEmail: invoice.customerEmail,
    title: `Payment Receipt Issued (${settlement.createdReceipt?.receiptNumber || payment.reference})`,
    message: `Your payment of ${payment.currency} ${(payment.amountMinor / 100).toFixed(2)} for invoice ${invoice.reference} has been verified via Flutterwave.`,
    metadata: { invoiceId: invoice.id, paymentId: payment.id },
  });

  return {
    alreadySettled: false,
    payment: settlement.updatedPay,
    invoice: settlement.finalInv,
    receipt: settlement.createdReceipt,
  };
}

function safeSignatureEquals(received: string | undefined, expected: string): boolean {
  if (!received) return false;
  const a = Buffer.from(received.trim(), 'utf8');
  const b = Buffer.from(expected.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function processFlutterwaveWebhook(opts: {
  signatureHeader: string | undefined;
  payload: Record<string, unknown>;
}) {
  const configuredHash = process.env.FLUTTERWAVE_WEBHOOK_HASH?.trim();
  if (!configuredHash) {
    throw new Error('FLUTTERWAVE_WEBHOOK_HASH is not configured.');
  }
  const signatureValid = safeSignatureEquals(opts.signatureHeader, configuredHash);

  if (!signatureValid) {
    throw new Error('Invalid Flutterwave webhook signature.');
  }

  const data = (opts.payload.data || {}) as Record<string, unknown>;
  const eventType = String(opts.payload.event || 'charge.completed');
  const txRef =
    typeof data.tx_ref === 'string'
      ? data.tx_ref
      : typeof data.txRef === 'string'
        ? data.txRef
        : null;
  const statusStr = String(data.status || '').toLowerCase();
  const eventId = String(opts.payload.id || `${eventType}:${txRef || 'unknown'}:${data.id || statusStr || 'none'}`);

  const inserted = await db
    .insert(paymentWebhookEvents)
    .values({
      eventId,
      txRef,
      eventType,
      signatureValid,
      payload: opts.payload,
    })
    .onConflictDoNothing()
    .returning();

  if (inserted.length === 0) {
    return { duplicate: true, eventId };
  }

  if (eventType === 'charge.completed' && txRef) {
    if (statusStr === 'successful' || statusStr === 'failed') {
      await verifyAndSettlePayment({
        txRef,
        transactionId: data.id ? String(data.id) : undefined,
        actorEmail: 'flutterwave-webhook',
      });
    }
  } else if ((eventType === 'refund.completed' || eventType === 'charge.refunded') && txRef) {
    const [pay] = await db.select().from(payments).where(eq(payments.txRef, txRef)).limit(1);
    if (pay && pay.status === 'successful') {
      await db
        .update(payments)
        .set({ status: 'refunded', providerStatus: 'refunded', updatedAt: new Date() })
        .where(eq(payments.id, pay.id));
      await db
        .update(invoices)
        .set({ status: 'refunded', updatedAt: new Date() })
        .where(eq(invoices.id, pay.invoiceId));
    }
  }

  return { duplicate: false, eventId };
}
