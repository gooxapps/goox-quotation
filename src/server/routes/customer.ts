import crypto from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  companySettings,
  customerProjects,
  documentTemplates,
  invoiceItems,
  invoices,
  notifications,
  payments,
  quotationApprovals,
  quotationItems,
  quotations,
  receipts,
  recurringServices,
  taxSettings,
  users,
  workmanshipProposals,
} from '../../db/schema.ts';
import { ensureSeeded } from '../../db/seed.ts';
import { rateLimit, requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import { calculateTaxMinor, type CurrencyCode } from '../../shared/money.ts';
import { recordAuditLog } from '../audit.ts';
import { dispatchNotification } from '../email.ts';
import { initiateFlutterwavePayment, verifyAndSettlePayment } from '../flutterwave.ts';
import { generateDocumentPdfBuffer, type DocumentThemeKey } from '../pdf.ts';

export const customerRouter = Router();

customerRouter.use(requireAuth);

customerRouter.get('/me', async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const superAdmins = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, 'super_admin'))
      .limit(1);

    res.json({
      user: req.dbUser,
      permissions: req.permissions || [],
      hasSuperAdminInSystem: superAdmins.length > 0,
    });
  } catch (err) {
    console.error('GET /me error:', err);
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

// First-run atomic Super Admin claim when no super_admin exists yet
customerRouter.post('/me/claim-initial-admin', async (req: AuthRequest, res) => {
  try {
    const existingSuperAdmins = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, 'super_admin'))
      .limit(1);

    if (existingSuperAdmins.length > 0) {
      return res.status(409).json({
        error: 'An initial Super Administrator has already been claimed. Contact an existing administrator for role assignment.',
      });
    }

    const [updated] = await db
      .update(users)
      .set({ role: 'super_admin', updatedAt: new Date() })
      .where(eq(users.id, req.dbUser!.id))
      .returning();

    await recordAuditLog({
      actorUserId: updated.id,
      actorEmail: updated.email,
      actorRole: 'super_admin',
      action: 'admin.bootstrap_claimed',
      entityType: 'user',
      entityId: updated.id,
      summary: `${updated.email} claimed initial Super Administrator role`,
    });

    res.json({ user: updated, permissions: ['*'] });
  } catch (err) {
    console.error('Claim initial admin error:', err);
    res.status(500).json({ error: 'Failed to claim administrator role' });
  }
});

const profileUpdateSchema = z.object({
  fullName: z.string().max(120).nullable().optional(),
  phone: z.string().max(40).nullable().optional(),
  companyName: z.string().max(150).nullable().optional(),
  billingAddress: z.string().max(300).nullable().optional(),
  customerType: z.enum(['individual', 'business']).optional(),
});

customerRouter.patch('/me', async (req: AuthRequest, res) => {
  try {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile fields' });
    }
    const [updated] = await db
      .update(users)
      .set({
        fullName: parsed.data.fullName ?? req.dbUser!.fullName,
        phone: parsed.data.phone ?? req.dbUser!.phone,
        companyName: parsed.data.companyName ?? req.dbUser!.companyName,
        billingAddress: parsed.data.billingAddress ?? req.dbUser!.billingAddress,
        customerType: parsed.data.customerType ?? req.dbUser!.customerType,
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.dbUser!.id))
      .returning();

    res.json({ user: updated });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

customerRouter.delete('/me', async (req: AuthRequest, res) => {
  try {
    const anonymizedEmail = `deleted-user-${req.dbUser!.id}@anonymized.invalid`;
    await db
      .update(users)
      .set({
        email: anonymizedEmail,
        fullName: 'Deleted Account',
        phone: null,
        companyName: null,
        billingAddress: null,
        isActive: false,
        deletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.dbUser!.id));

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      actorRole: req.dbUser!.role,
      action: 'account.deleted',
      entityType: 'user',
      entityId: req.dbUser!.id,
      summary: `User ${req.dbUser!.id} requested privacy account deletion and PII anonymization`,
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Account deletion error:', err);
    res.status(500).json({ error: 'Failed to process account deletion' });
  }
});

customerRouter.get('/customer/dashboard', async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const uid = req.dbUser!.id;

    const [myQuotes, myInvoices, myPayments, myReceipts, myProjects, myRecurring, myNotifications] =
      await Promise.all([
        db.select().from(quotations).where(eq(quotations.userId, uid)).orderBy(desc(quotations.createdAt)),
        db.select().from(invoices).where(eq(invoices.userId, uid)).orderBy(desc(invoices.createdAt)),
        db.select().from(payments).where(eq(payments.userId, uid)).orderBy(desc(payments.createdAt)),
        db.select().from(receipts).where(eq(receipts.userId, uid)).orderBy(desc(receipts.issuedAt)),
        db.select().from(customerProjects).where(eq(customerProjects.userId, uid)).orderBy(desc(customerProjects.createdAt)),
        db.select().from(recurringServices).where(eq(recurringServices.userId, uid)).orderBy(desc(recurringServices.renewalDate)),
        db.select().from(notifications).where(eq(notifications.userId, uid)).orderBy(desc(notifications.createdAt)),
      ]);

    const quoteIds = myQuotes.map((q) => q.id);
    const items = quoteIds.length
      ? await db.select().from(quotationItems).where(inArray(quotationItems.quotationId, quoteIds))
      : [];
    const proposals = quoteIds.length
      ? await db
          .select()
          .from(workmanshipProposals)
          .where(inArray(workmanshipProposals.quotationId, quoteIds))
          .orderBy(desc(workmanshipProposals.createdAt))
      : [];

    const invoiceIds = myInvoices.map((i) => i.id);
    const invItems = invoiceIds.length
      ? await db.select().from(invoiceItems).where(inArray(invoiceItems.invoiceId, invoiceIds))
      : [];

    res.json({
      quotations: myQuotes.map((q) => ({
        ...q,
        items: items.filter((i) => i.quotationId === q.id),
        proposals: proposals.filter((p) => p.quotationId === q.id),
      })),
      invoices: myInvoices.map((inv) => ({
        ...inv,
        items: invItems.filter((i) => i.invoiceId === inv.id),
      })),
      payments: myPayments,
      receipts: myReceipts,
      projects: myProjects,
      recurringServices: myRecurring,
      notifications: myNotifications,
    });
  } catch (err) {
    console.error('Customer dashboard error:', err);
    res.status(500).json({ error: 'Failed to load customer dashboard' });
  }
});

const claimGuestSchema = z.object({
  reference: z.string().min(3),
  claimToken: z.string().optional(),
});

customerRouter.post('/customer/claim-guest-quotation', async (req: AuthRequest, res) => {
  try {
    const parsed = claimGuestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid quotation reference is required' });
    }
    const [quote] = await db
      .select()
      .from(quotations)
      .where(eq(quotations.reference, parsed.data.reference.trim()))
      .limit(1);

    if (!quote) {
      return res.status(404).json({ error: 'Quotation reference not found' });
    }
    if (quote.userId && quote.userId !== req.dbUser!.id) {
      return res.status(403).json({ error: 'Quotation already belongs to another account' });
    }

    const emailMatches =
      Boolean(req.firebaseUser?.email_verified) &&
      quote.customerEmail.toLowerCase() === req.dbUser!.email.toLowerCase();

    let tokenMatches = false;
    if (parsed.data.claimToken && quote.guestClaimTokenHash) {
      const hash = crypto.createHash('sha256').update(parsed.data.claimToken.trim()).digest('hex');
      tokenMatches =
        hash === quote.guestClaimTokenHash &&
        (!quote.guestClaimExpiresAt || quote.guestClaimExpiresAt.getTime() > Date.now());
    }

    if (!emailMatches && !tokenMatches) {
      return res.status(403).json({
        error: 'Provide the valid guest claim token or sign in with the verified email used for this quotation.',
      });
    }

    const [updated] = await db
      .update(quotations)
      .set({
        userId: req.dbUser!.id,
        guestClaimTokenHash: null,
        updatedAt: new Date(),
      })
      .where(eq(quotations.id, quote.id))
      .returning();

    await db
      .update(invoices)
      .set({ userId: req.dbUser!.id, updatedAt: new Date() })
      .where(eq(invoices.quotationId, quote.id));

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      actorRole: req.dbUser!.role,
      action: 'quotation.claimed',
      entityType: 'quotation',
      entityId: quote.id,
      summary: `Customer ${req.dbUser!.email} claimed guest quotation ${quote.reference}`,
    });

    res.json({ quotation: updated });
  } catch (err) {
    console.error('Claim guest quotation error:', err);
    res.status(500).json({ error: 'Failed to claim guest quotation' });
  }
});

const respondQuotationSchema = z.object({
  action: z.enum(['accept', 'decline', 'counter_workmanship']),
  proposedWorkmanshipMinor: z.number().int().min(0).optional(),
  notes: z.string().max(1000).optional(),
  selectedThemeKey: z.enum(['minimalist', 'corporate', 'executive', 'modern_technology']).optional(),
});

customerRouter.post('/customer/quotations/:id/respond', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const parsed = respondQuotationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid quotation response payload' });
    }

    const [quote] = await db
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, id), eq(quotations.userId, req.dbUser!.id)))
      .limit(1);

    if (!quote) {
      return res.status(404).json({ error: 'Quotation not found for your account' });
    }

    const [settings] = await db.select().from(companySettings).limit(1);
    let nextTheme = quote.selectedThemeKey;
    if (parsed.data.selectedThemeKey && settings?.allowCustomerThemeChoice) {
      const [tpl] = await db
        .select()
        .from(documentTemplates)
        .where(eq(documentTemplates.themeKey, parsed.data.selectedThemeKey))
        .limit(1);
      if (tpl?.customerSelectable) {
        nextTheme = parsed.data.selectedThemeKey;
      }
    }

    if (parsed.data.action === 'accept') {
      if (quote.status !== 'approved_official') {
        return res.status(400).json({ error: 'Only an approved official quotation can be accepted.' });
      }
      const [updated] = await db
        .update(quotations)
        .set({
          status: 'customer_accepted',
          selectedThemeKey: nextTheme,
          customerRespondedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(quotations.id, quote.id))
        .returning();

      await db.insert(quotationApprovals).values({
        quotationId: quote.id,
        actorUserId: req.dbUser!.id,
        action: 'customer_accept',
        notes: parsed.data.notes || 'Customer accepted official quotation',
      });

      return res.json({ quotation: updated });
    }

    if (parsed.data.action === 'decline') {
      if (!['approved_official', 'counter_proposed'].includes(quote.status)) {
        return res.status(400).json({ error: 'Quotation cannot be declined in its current state.' });
      }
      const [updated] = await db
        .update(quotations)
        .set({
          status: 'customer_declined',
          customerRespondedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(quotations.id, quote.id))
        .returning();

      await db.insert(quotationApprovals).values({
        quotationId: quote.id,
        actorUserId: req.dbUser!.id,
        action: 'customer_decline',
        notes: parsed.data.notes || 'Customer declined quotation',
      });

      return res.json({ quotation: updated });
    }

    // Counter workmanship proposal
    if (typeof parsed.data.proposedWorkmanshipMinor !== 'number') {
      return res.status(400).json({ error: 'Proposed workmanship amount is required' });
    }
    if (!['submitted', 'counter_proposed', 'under_review'].includes(quote.status)) {
      return res.status(400).json({ error: 'Workmanship cannot be countered after official approval.' });
    }

    const newWorkMinor = parsed.data.proposedWorkmanshipMinor;
    const taxRows = await db.select().from(taxSettings).where(eq(taxSettings.isActive, true));
    const applicable = taxRows.filter((t) => t.appliesToCurrency === 'ALL' || t.appliesToCurrency === quote.currency);
    const taxableBase = quote.catalogueSubtotalMinor + newWorkMinor;
    let taxMinor = 0;
    for (const tx of applicable) {
      taxMinor += calculateTaxMinor(tx.isCompound ? taxableBase + taxMinor : taxableBase, tx.rateBasisPoints);
    }

    const [updated] = await db
      .update(quotations)
      .set({
        proposedWorkmanshipMinor: newWorkMinor,
        taxMinor,
        totalMinor: taxableBase + taxMinor - quote.discountMinor,
        status: 'submitted',
        updatedAt: new Date(),
      })
      .where(eq(quotations.id, quote.id))
      .returning();

    await db.insert(workmanshipProposals).values({
      quotationId: quote.id,
      actorType: 'customer',
      actorUserId: req.dbUser!.id,
      proposedAmountMinor: newWorkMinor,
      currency: quote.currency,
      status: 'pending',
      notes: parsed.data.notes || 'Customer submitted updated workmanship proposal',
    });

    res.json({ quotation: updated });
  } catch (err) {
    console.error('Customer quotation respond error:', err);
    res.status(500).json({ error: 'Failed to update quotation response' });
  }
});

customerRouter.post('/customer/quotations/:id/convert-to-invoice', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const kind = req.body?.invoiceKind === 'proforma' ? 'proforma' : 'invoice';

    const [quote] = await db
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, id), eq(quotations.userId, req.dbUser!.id)))
      .limit(1);

    if (!quote) {
      return res.status(404).json({ error: 'Quotation not found' });
    }
    if (!['approved_official', 'customer_accepted'].includes(quote.status)) {
      return res.status(400).json({ error: 'Only an approved or accepted official quotation can be converted to an invoice.' });
    }

    const existingInv = await db.select().from(invoices).where(eq(invoices.quotationId, quote.id)).limit(1);
    if (existingInv.length > 0) {
      return res.json({ invoice: existingInv[0] });
    }

    const [settings] = await db.select().from(companySettings).limit(1);
    const qItems = await db.select().from(quotationItems).where(eq(quotationItems.quotationId, quote.id));
    const approvedWorkMinor = quote.approvedWorkmanshipMinor ?? quote.proposedWorkmanshipMinor;
    const subtotalPlusWork = quote.catalogueSubtotalMinor + approvedWorkMinor;

    const invRef = `${kind === 'proforma' ? 'PRF' : 'INV'}-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const dueDate = new Date(Date.now() + 7 * 86400000);

    const createdInvoice = await db.transaction(async (tx) => {
      const [inv] = await tx
        .insert(invoices)
        .values({
          reference: invRef,
          quotationId: quote.id,
          userId: quote.userId,
          customerEmail: quote.customerEmail,
          invoiceKind: kind,
          currency: quote.currency,
          status: 'unpaid',
          subtotalMinor: subtotalPlusWork,
          taxMinor: quote.taxMinor,
          discountMinor: quote.discountMinor,
          totalMinor: quote.totalMinor,
          amountPaidMinor: 0,
          depositPercent: settings?.defaultDepositPercent ?? 50,
          dueDate,
          selectedThemeKey: quote.selectedThemeKey,
          customerSnapshot: {
            customerType: quote.customerType,
            customerName: quote.customerName,
            companyName: quote.companyName,
            customerEmail: quote.customerEmail,
            customerPhone: quote.customerPhone,
            billingAddress: quote.billingAddress,
          },
          companySnapshot: quote.companySnapshot,
          taxSnapshot: quote.taxSnapshot,
        })
        .returning();

      for (const item of qItems) {
        const unitMinor = item.itemKind === 'workmanship' ? approvedWorkMinor : item.unitAmountMinor;
        const lineMinor = item.itemKind === 'workmanship' ? approvedWorkMinor : item.lineTotalMinor;
        await tx.insert(invoiceItems).values({
          invoiceId: inv.id,
          itemKind: item.itemKind,
          title: item.itemKind === 'workmanship' ? 'Approved Engineering Workmanship' : item.title,
          description: item.description,
          billingCycleLabel: item.billingCycleLabel,
          quantity: item.quantity,
          unitAmountMinor: unitMinor,
          lineTotalMinor: lineMinor,
          currency: item.currency,
          metadata: item.metadata,
        });
      }

      await tx
        .update(quotations)
        .set({ status: 'converted_to_invoice', updatedAt: new Date() })
        .where(eq(quotations.id, quote.id));

      return inv;
    });

    await dispatchNotification({
      userId: req.dbUser!.id,
      recipientEmail: quote.customerEmail,
      title: `${kind === 'proforma' ? 'Proforma Invoice' : 'Invoice'} ${createdInvoice.reference} Ready`,
      message: `Invoice ${createdInvoice.reference} has been generated for ${quote.projectTitle}.`,
      metadata: { invoiceId: createdInvoice.id },
    });

    res.status(201).json({ invoice: createdInvoice });
  } catch (err) {
    console.error('Convert to invoice error:', err);
    res.status(500).json({ error: 'Failed to generate invoice' });
  }
});

const initiatePaymentSchema = z.object({
  paymentMode: z.enum(['full', 'deposit', 'balance']).default('full'),
  preferredMethod: z.enum(['card', 'bank_transfer']).default('card'),
});

customerRouter.post(
  '/customer/invoices/:id/pay/initiate',
  rateLimit('pay_init', 15, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const invoiceId = Number(req.params.id);
      const parsed = initiatePaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid payment initiation request' });
      }

      const [inv] = await db
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, invoiceId), eq(invoices.userId, req.dbUser!.id)))
        .limit(1);

      if (!inv) {
        return res.status(404).json({ error: 'Invoice not found for your account' });
      }

      const origin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
      const result = await initiateFlutterwavePayment({
        invoiceId: inv.id,
        userId: req.dbUser!.id,
        customerEmail: req.dbUser!.email,
        customerName: req.dbUser!.fullName,
        customerPhone: req.dbUser!.phone,
        paymentMode: parsed.data.paymentMode,
        preferredMethod: parsed.data.preferredMethod,
        redirectUrl: `${origin}/track?ref=${encodeURIComponent(inv.reference)}&paymentVerify=1`,
      });

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to initiate payment';
      res.status(400).json({ error: message });
    }
  },
);

const verifyPaymentSchema = z.object({
  txRef: z.string().min(5),
  transactionId: z.string().min(1),
});

customerRouter.post('/customer/payments/verify', async (req: AuthRequest, res) => {
  try {
    const parsed = verifyPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid txRef and transactionId are required' });
    }

    const [payment] = await db
      .select()
      .from(payments)
      .where(and(eq(payments.txRef, parsed.data.txRef), eq(payments.userId, req.dbUser!.id)))
      .limit(1);

    if (!payment) {
      return res.status(404).json({ error: 'Payment record not found for your account' });
    }

    const result = await verifyAndSettlePayment({
      txRef: parsed.data.txRef,
      transactionId: parsed.data.transactionId,
      actorEmail: req.dbUser!.email,
    });

    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Payment verification failed';
    res.status(400).json({ error: message });
  }
});

customerRouter.patch('/customer/recurring/:id/auto-renew', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const authorized = Boolean(req.body?.autoRenewAuthorized);
    const [rec] = await db
      .select()
      .from(recurringServices)
      .where(and(eq(recurringServices.id, id), eq(recurringServices.userId, req.dbUser!.id)))
      .limit(1);

    if (!rec) {
      return res.status(404).json({ error: 'Recurring service not found' });
    }
    const [updated] = await db
      .update(recurringServices)
      .set({ autoRenewAuthorized: authorized, updatedAt: new Date() })
      .where(eq(recurringServices.id, id))
      .returning();

    res.json({ recurringService: updated });
  } catch (err) {
    console.error('Auto-renew consent update error:', err);
    res.status(500).json({ error: 'Failed to update renewal consent' });
  }
});

// Authenticated Document PDF downloads (strict ownership or staff check)
customerRouter.get('/documents/:kind/:id/pdf', async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const kind = String(req.params.kind);
    const id = Number(req.params.id);
    const requestedTheme = typeof req.query.theme === 'string' ? req.query.theme : null;
    const isStaff = ['staff', 'finance', 'admin', 'super_admin'].includes(req.dbUser!.role);

    const [settings] = await db.select().from(companySettings).limit(1);
    const templates = await db.select().from(documentTemplates);
    const tplByKey = new Map(templates.map((t) => [t.themeKey, t]));

    const resolveTheme = (defaultKey: string): DocumentThemeKey => {
      if (
        requestedTheme &&
        (isStaff || settings?.allowCustomerThemeChoice) &&
        tplByKey.has(requestedTheme) &&
        (isStaff || tplByKey.get(requestedTheme)?.customerSelectable)
      ) {
        return requestedTheme as DocumentThemeKey;
      }
      return (defaultKey as DocumentThemeKey) || 'corporate';
    };

    if (kind === 'quotation') {
      const [quote] = await db.select().from(quotations).where(eq(quotations.id, id)).limit(1);
      if (!quote) return res.status(404).json({ error: 'Quotation not found' });
      if (!isStaff && quote.userId !== req.dbUser!.id) {
        return res.status(403).json({ error: 'Access denied to this quotation' });
      }
      const items = await db.select().from(quotationItems).where(eq(quotationItems.quotationId, quote.id));
      const themeKey = resolveTheme(quote.selectedThemeKey);
      const tpl = tplByKey.get(themeKey);
      const companySnap = (Object.keys(quote.companySnapshot || {}).length > 0
        ? quote.companySnapshot
        : settings) as Record<string, string>;
      const isOfficial = [
        'approved_official',
        'customer_accepted',
        'customer_declined',
        'converted_to_invoice',
      ].includes(quote.status);
      const taxSnap = (quote.taxSnapshot || {}) as {
        appliedTaxes?: Array<{ name: string; rateBasisPoints: number; amountMinor: number }>;
      };

      const pdf = await generateDocumentPdfBuffer({
        documentType: isOfficial ? 'official_quotation' : 'quotation',
        themeKey,
        reference: quote.reference,
        issueDate: (quote.issuedAt || quote.createdAt).toISOString().slice(0, 10),
        dueOrValidDate: quote.validUntil ? quote.validUntil.toISOString().slice(0, 10) : null,
        statusLabel: quote.status.replace(/_/g, ' ').toUpperCase(),
        currency: quote.currency as CurrencyCode,
        company: {
          companyName: companySnap.companyName || '',
          legalName: companySnap.legalName || '',
          email: companySnap.email || '',
          phone: companySnap.phone || '',
          websiteUrl: companySnap.websiteUrl || '',
          addressLine1: companySnap.addressLine1 || '',
          addressLine2: companySnap.addressLine2 || '',
          city: companySnap.city || '',
          country: companySnap.country || '',
          taxId: companySnap.taxId || '',
          registrationNumber: companySnap.registrationNumber || '',
          bankDetailsNote: companySnap.bankDetailsNote || '',
        },
        customer: {
          customerType: quote.customerType,
          customerName: quote.customerName,
          companyName: quote.companyName,
          customerEmail: quote.customerEmail,
          customerPhone: quote.customerPhone,
          billingAddress: quote.billingAddress,
        },
        projectTitle: quote.projectTitle,
        items: items.map((i) => ({
          title: i.title,
          description: i.description,
          billingCycleLabel: i.billingCycleLabel,
          quantity: i.quantity,
          unitAmountMinor:
            i.itemKind === 'workmanship'
              ? quote.approvedWorkmanshipMinor ?? quote.proposedWorkmanshipMinor
              : i.unitAmountMinor,
          lineTotalMinor:
            i.itemKind === 'workmanship'
              ? quote.approvedWorkmanshipMinor ?? quote.proposedWorkmanshipMinor
              : i.lineTotalMinor,
          currency: i.currency as CurrencyCode,
        })),
        subtotalMinor: quote.catalogueSubtotalMinor,
        workmanshipMinor: quote.approvedWorkmanshipMinor ?? quote.proposedWorkmanshipMinor,
        taxMinor: quote.taxMinor,
        discountMinor: quote.discountMinor,
        totalMinor: quote.totalMinor,
        taxBreakdown: taxSnap.appliedTaxes || [],
        paymentTermsText: tpl?.paymentTermsText || '',
        footerLegalText: tpl?.footerLegalText || '',
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${quote.reference}.pdf"`);
      return res.send(pdf);
    }

    if (kind === 'invoice') {
      const [inv] = await db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
      if (!inv) return res.status(404).json({ error: 'Invoice not found' });
      if (!isStaff && inv.userId !== req.dbUser!.id) {
        return res.status(403).json({ error: 'Access denied to this invoice' });
      }
      const items = await db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, inv.id));
      const themeKey = resolveTheme(inv.selectedThemeKey);
      const tpl = tplByKey.get(themeKey);
      const companySnap = (Object.keys(inv.companySnapshot || {}).length > 0
        ? inv.companySnapshot
        : settings) as Record<string, string>;
      const custSnap = (inv.customerSnapshot || {}) as Record<string, string>;
      const taxSnap = (inv.taxSnapshot || {}) as {
        appliedTaxes?: Array<{ name: string; rateBasisPoints: number; amountMinor: number }>;
      };

      const pdf = await generateDocumentPdfBuffer({
        documentType: inv.invoiceKind === 'proforma' ? 'proforma_invoice' : 'invoice',
        themeKey,
        reference: inv.reference,
        issueDate: inv.issuedAt.toISOString().slice(0, 10),
        dueOrValidDate: inv.dueDate.toISOString().slice(0, 10),
        statusLabel: inv.status.replace(/_/g, ' ').toUpperCase(),
        currency: inv.currency as CurrencyCode,
        company: {
          companyName: companySnap.companyName || '',
          legalName: companySnap.legalName || '',
          email: companySnap.email || '',
          phone: companySnap.phone || '',
          websiteUrl: companySnap.websiteUrl || '',
          addressLine1: companySnap.addressLine1 || '',
          addressLine2: companySnap.addressLine2 || '',
          city: companySnap.city || '',
          country: companySnap.country || '',
          taxId: companySnap.taxId || '',
          registrationNumber: companySnap.registrationNumber || '',
          bankDetailsNote: companySnap.bankDetailsNote || '',
        },
        customer: {
          customerType: custSnap.customerType || 'individual',
          customerName: custSnap.customerName || null,
          companyName: custSnap.companyName || null,
          customerEmail: custSnap.customerEmail || inv.customerEmail,
          customerPhone: custSnap.customerPhone || null,
          billingAddress: custSnap.billingAddress || null,
        },
        items: items.map((i) => ({
          title: i.title,
          description: i.description,
          billingCycleLabel: i.billingCycleLabel,
          quantity: i.quantity,
          unitAmountMinor: i.unitAmountMinor,
          lineTotalMinor: i.lineTotalMinor,
          currency: i.currency as CurrencyCode,
        })),
        subtotalMinor: inv.subtotalMinor,
        workmanshipMinor: null,
        taxMinor: inv.taxMinor,
        discountMinor: inv.discountMinor,
        totalMinor: inv.totalMinor,
        amountPaidMinor: inv.amountPaidMinor,
        balanceDueMinor: Math.max(0, inv.totalMinor - inv.amountPaidMinor),
        taxBreakdown: taxSnap.appliedTaxes || [],
        paymentTermsText: tpl?.paymentTermsText || '',
        footerLegalText: tpl?.footerLegalText || '',
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${inv.reference}.pdf"`);
      return res.send(pdf);
    }

    if (kind === 'receipt') {
      const [rcpt] = await db.select().from(receipts).where(eq(receipts.id, id)).limit(1);
      if (!rcpt) return res.status(404).json({ error: 'Receipt not found' });
      if (!isStaff && rcpt.userId !== req.dbUser!.id) {
        return res.status(403).json({ error: 'Access denied to this receipt' });
      }
      const [inv] = await db.select().from(invoices).where(eq(invoices.id, rcpt.invoiceId)).limit(1);
      const [pay] = await db.select().from(payments).where(eq(payments.id, rcpt.paymentId)).limit(1);
      if (!inv || !pay) return res.status(404).json({ error: 'Receipt records incomplete' });

      const items = await db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, inv.id));
      const themeKey = resolveTheme(inv.selectedThemeKey);
      const tpl = tplByKey.get(themeKey);
      const companySnap = (Object.keys(inv.companySnapshot || {}).length > 0
        ? inv.companySnapshot
        : settings) as Record<string, string>;
      const custSnap = (inv.customerSnapshot || {}) as Record<string, string>;

      const pdf = await generateDocumentPdfBuffer({
        documentType: 'receipt',
        themeKey,
        reference: rcpt.receiptNumber,
        issueDate: rcpt.issuedAt.toISOString().slice(0, 10),
        statusLabel: 'PAID & VERIFIED',
        currency: rcpt.currency as CurrencyCode,
        company: {
          companyName: companySnap.companyName || '',
          legalName: companySnap.legalName || '',
          email: companySnap.email || '',
          phone: companySnap.phone || '',
          websiteUrl: companySnap.websiteUrl || '',
          addressLine1: companySnap.addressLine1 || '',
          addressLine2: companySnap.addressLine2 || '',
          city: companySnap.city || '',
          country: companySnap.country || '',
          taxId: companySnap.taxId || '',
          registrationNumber: companySnap.registrationNumber || '',
          bankDetailsNote: companySnap.bankDetailsNote || '',
        },
        customer: {
          customerType: custSnap.customerType || 'individual',
          customerName: custSnap.customerName || null,
          companyName: custSnap.companyName || null,
          customerEmail: custSnap.customerEmail || inv.customerEmail,
          customerPhone: custSnap.customerPhone || null,
          billingAddress: custSnap.billingAddress || null,
        },
        items: items.map((i) => ({
          title: i.title,
          description: i.description,
          billingCycleLabel: i.billingCycleLabel,
          quantity: i.quantity,
          unitAmountMinor: i.unitAmountMinor,
          lineTotalMinor: i.lineTotalMinor,
          currency: i.currency as CurrencyCode,
        })),
        subtotalMinor: inv.subtotalMinor,
        taxMinor: inv.taxMinor,
        discountMinor: inv.discountMinor,
        totalMinor: inv.totalMinor,
        amountPaidMinor: inv.amountPaidMinor,
        balanceDueMinor: Math.max(0, inv.totalMinor - inv.amountPaidMinor),
        paymentTermsText: tpl?.paymentTermsText || '',
        footerLegalText: tpl?.footerLegalText || '',
        receiptTransaction: {
          paymentReference: pay.reference,
          txRef: pay.txRef,
          providerTxId: pay.providerTxId,
          paymentMethod: pay.paymentMethod,
          verifiedAt: (pay.verifiedAt || rcpt.issuedAt).toISOString().slice(0, 16).replace('T', ' '),
        },
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${rcpt.receiptNumber}.pdf"`);
      return res.send(pdf);
    }

    res.status(400).json({ error: 'Unsupported document type' });
  } catch (err) {
    console.error('Customer PDF error:', err);
    res.status(500).json({ error: 'Failed to generate PDF document' });
  }
});
