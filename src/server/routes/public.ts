import crypto from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  billingCycles,
  companySettings,
  customers,
  documentTemplates,
  domainExtensions,
  hostingPlans,
  invoiceItems,
  invoices,
  maintenancePlans,
  packageFeatures,
  payments,
  publishingServices,
  quotationItems,
  quotations,
  receipts,
  serviceAddons,
  serviceApplicability,
  serviceCategories,
  servicePrices,
  services,
  storagePlans,
  taxSettings,
  workmanshipProposals,
} from '../../db/schema.ts';
import { ensureSeeded } from '../../db/seed.ts';
import { optionalAuth, rateLimit, type AuthRequest } from '../../middleware/auth.ts';
import { recordAuditLog } from '../audit.ts';
import { dispatchNotification, isSmtpConfigured } from '../email.ts';
import {
  getFlutterwaveRuntimeConfig,
  initiateFlutterwavePayment,
  resolvePublicOrigin,
  verifyAndSettlePayment,
} from '../flutterwave.ts';
import { generateDocumentPdfBuffer } from '../pdf.ts';
import { calculateQuotationFromCatalogue } from '../pricing.ts';

export const publicRouter = Router();

const packageSelectionSchema = z.object({
  serviceId: z.number().int().positive(),
  quantity: z.number().int().min(1).max(100).default(1),
  selectedFeatureIds: z.array(z.number().int().positive()).optional(),
  featureQuantities: z.record(z.string(), z.number().int().min(1).max(200)).optional(),
});

const addonSelectionSchema = z.object({
  addonId: z.number().int().positive(),
  quantity: z.number().int().min(1).max(200).default(1),
});

const estimateSchema = z.object({
  currency: z.enum(['NGN', 'USD']),
  packages: z.array(packageSelectionSchema).optional(),
  serviceIds: z.array(z.number().int().positive()).optional(),
  addons: z.array(addonSelectionSchema).optional(),
  addonIds: z.array(z.number().int().positive()).optional(),
  domainSelection: z
    .object({
      domainExtensionId: z.number().int().positive(),
      domainName: z.string().max(120).optional(),
      years: z.number().int().min(1).max(5).default(1),
    })
    .nullable()
    .optional(),
  hostingPlanId: z.number().int().positive().nullable().optional(),
  storagePlanId: z.number().int().positive().nullable().optional(),
  maintenancePlanId: z.number().int().positive().nullable().optional(),
  publishingServiceIds: z.array(z.number().int().positive()).default([]),
  proposedWorkmanshipMinor: z.number().int().min(0).max(500_000_000_000).default(0),
});

const submitQuotationSchema = estimateSchema.extend({
  customerType: z.enum(['individual', 'business']).default('individual'),
  customerName: z.string().min(2).max(120),
  customerEmail: z.string().email(),
  customerPhone: z.string().min(5).max(40),
  companyName: z.string().max(150).optional().nullable(),
  billingAddress: z.string().max(300).optional().nullable(),
  projectTitle: z.string().min(2).max(160).default('GooxApps Service Quotation'),
  projectRequirements: z.string().max(4000).default('Configured via GooxApps Online Quotation Generator.'),
  timelinePreference: z.string().max(100).default('Standard delivery'),
});

function sha256(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

function authorizePublicAccess(opts: {
  req: AuthRequest;
  userId: number | null;
  customerEmail: string;
  tokenHash: string | null;
  providedToken?: string;
  providedEmail?: string;
}): boolean {
  const isStaff = opts.req.dbUser && ['staff', 'finance', 'admin', 'super_admin'].includes(opts.req.dbUser.role);
  if (isStaff) return true;
  if (opts.req.dbUser && opts.userId && opts.userId === opts.req.dbUser.id) return true;
  if (opts.providedToken && opts.tokenHash && sha256(opts.providedToken.trim()) === opts.tokenHash) {
    return true;
  }
  if (opts.providedEmail && opts.providedEmail.trim().toLowerCase() === opts.customerEmail.toLowerCase()) {
    return true;
  }
  return false;
}

publicRouter.get('/bootstrap', async (_req, res) => {
  try {
    await ensureSeeded();

    const [
      settingsRows,
      categories,
      serviceRows,
      priceRows,
      featureRows,
      addons,
      applicability,
      cycles,
      domains,
      hosting,
      storage,
      maintenance,
      publishing,
      templates,
      taxes,
    ] = await Promise.all([
      db.select().from(companySettings).limit(1),
      db.select().from(serviceCategories).where(eq(serviceCategories.isActive, true)).orderBy(asc(serviceCategories.sortOrder)),
      db.select().from(services).where(eq(services.isActive, true)).orderBy(asc(services.sortOrder)),
      db.select().from(servicePrices).where(eq(servicePrices.isActive, true)),
      db.select().from(packageFeatures).where(eq(packageFeatures.isActive, true)).orderBy(asc(packageFeatures.sortOrder)),
      db.select().from(serviceAddons).where(eq(serviceAddons.isActive, true)).orderBy(asc(serviceAddons.sortOrder)),
      db.select().from(serviceApplicability).orderBy(asc(serviceApplicability.sortOrder)),
      db.select().from(billingCycles).where(eq(billingCycles.isActive, true)).orderBy(asc(billingCycles.sortOrder)),
      db.select().from(domainExtensions).where(eq(domainExtensions.isActive, true)).orderBy(asc(domainExtensions.sortOrder)),
      db.select().from(hostingPlans).where(eq(hostingPlans.isActive, true)).orderBy(asc(hostingPlans.sortOrder)),
      db.select().from(storagePlans).where(eq(storagePlans.isActive, true)).orderBy(asc(storagePlans.sortOrder)),
      db.select().from(maintenancePlans).where(eq(maintenancePlans.isActive, true)).orderBy(asc(maintenancePlans.sortOrder)),
      db.select().from(publishingServices).where(eq(publishingServices.isActive, true)).orderBy(asc(publishingServices.sortOrder)),
      db.select().from(documentTemplates),
      db.select().from(taxSettings).where(eq(taxSettings.isActive, true)),
    ]);

    const settings = settingsRows[0];
    const fwConfig = getFlutterwaveRuntimeConfig(settings);

    const pricesByService = new Map<number, { NGN: number | null; USD: number | null }>();
    for (const p of priceRows) {
      const entry = pricesByService.get(p.serviceId) ?? { NGN: null, USD: null };
      if (p.currency === 'NGN') entry.NGN = p.amountMinor;
      if (p.currency === 'USD') entry.USD = p.amountMinor;
      pricesByService.set(p.serviceId, entry);
    }

    const featuresByService = new Map<number, typeof featureRows>();
    for (const f of featureRows) {
      const list = featuresByService.get(f.serviceId) ?? [];
      list.push(f);
      featuresByService.set(f.serviceId, list);
    }

    const enrichedServices = serviceRows.map((s) => ({
      ...s,
      prices: pricesByService.get(s.id) ?? { NGN: null, USD: null },
      features: featuresByService.get(s.id) ?? [],
    }));

    res.json({
      company: settings,
      categories,
      services: enrichedServices,
      addons,
      applicability,
      billingCycles: cycles,
      domains,
      hostingPlans: hosting,
      storagePlans: storage,
      maintenancePlans: maintenance,
      publishingServices: publishing,
      documentTemplates: templates,
      taxSettings: taxes,
      capabilities: {
        flutterwave: {
          liveConfigured: fwConfig.hasSecretKey,
          publicKeyConfigured: fwConfig.hasPublicKey,
          encryptionKeyConfigured: fwConfig.hasEncryptionKey,
          webhookConfigured: fwConfig.hasWebhookHash,
          bankTransferEnabled: fwConfig.bankTransferEnabled,
          enabledCurrencies: fwConfig.enabledCurrencies,
        },
        smtpConfigured: isSmtpConfigured(),
      },
    });
  } catch (err) {
    console.error('Bootstrap error:', err);
    const pgCode = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
    const hasDbEnv = Boolean(process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim() || process.env.SQL_HOST?.trim());
    if (!hasDbEnv) {
      return res.status(500).json({ error: 'Database connection is not configured. Set DATABASE_URL in environment variables.' });
    }
    if (pgCode === '42P01') {
      return res.status(500).json({ error: 'Database schema is not initialized yet. Run "npm run db:push" against your DATABASE_URL.' });
    }
    res.status(500).json({ error: 'Failed to load GooxApps service catalogue' });
  }
});

publicRouter.post('/estimate', rateLimit('estimate', 120, 60_000), async (req, res) => {
  try {
    await ensureSeeded();
    const parsed = estimateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid quotation selection' });
    }
    const calc = await calculateQuotationFromCatalogue(parsed.data);
    res.json(calc);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to compute quotation total';
    res.status(400).json({ error: message });
  }
});

// Direct PDF Quotation generation without requiring account creation
publicRouter.post('/quotations/preview-pdf', rateLimit('preview_pdf', 30, 60_000), async (req, res) => {
  try {
    await ensureSeeded();
    const parsed = submitQuotationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Complete required customer & service details' });
    }
    const data = parsed.data;
    const calc = await calculateQuotationFromCatalogue(data);
    const [settings] = await db.select().from(companySettings).limit(1);
    const [tpl] = await db
      .select()
      .from(documentTemplates)
      .where(eq(documentTemplates.themeKey, settings?.defaultThemeKey || 'executive'))
      .limit(1);

    const previewRef = `QT-DRAFT-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const validUntil = new Date(Date.now() + (settings?.quoteValidityDays ?? 14) * 86400000);

    const pdf = await generateDocumentPdfBuffer({
      documentType: 'quotation',
      reference: previewRef,
      issueDate: new Date().toISOString().slice(0, 10),
      dueOrValidDate: validUntil.toISOString().slice(0, 10),
      statusLabel: 'QUOTATION PREVIEW',
      currency: calc.currency,
      company: {
        companyName: settings?.companyName || 'GooxApps',
        legalName: settings?.legalName || 'GooxApps Digital Solutions Ltd.',
        email: settings?.email || 'billing@gooxapps.com',
        phone: settings?.phone || '',
        websiteUrl: settings?.websiteUrl || 'https://gooxapps.com',
        addressLine1: settings?.addressLine1 || '',
        addressLine2: settings?.addressLine2 || '',
        city: settings?.city || '',
        country: settings?.country || '',
        taxId: settings?.taxId || '',
        registrationNumber: settings?.registrationNumber || '',
        bankDetailsNote: settings?.bankDetailsNote || '',
        termsAndConditions: settings?.termsAndConditions || '',
      },
      customer: {
        customerType: data.customerType,
        customerName: data.customerName,
        companyName: data.companyName,
        customerEmail: data.customerEmail,
        customerPhone: data.customerPhone,
        billingAddress: data.billingAddress,
      },
      projectTitle: data.projectTitle,
      items: calc.items.map((i) => ({
        title: i.title,
        description: i.description,
        billingCycleLabel: i.billingCycleLabel,
        quantity: i.quantity,
        unitAmountMinor: i.unitAmountMinor,
        lineTotalMinor: i.lineTotalMinor,
        currency: i.currency,
      })),
      subtotalMinor: calc.catalogueSubtotalMinor,
      workmanshipMinor: calc.proposedWorkmanshipMinor,
      taxMinor: calc.taxMinor,
      discountMinor: calc.discountMinor,
      totalMinor: calc.totalEstimateMinor,
      taxBreakdown: calc.taxSnapshot.appliedTaxes,
      paymentTermsText: tpl?.paymentTermsText || '',
      footerLegalText: tpl?.footerLegalText || '',
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="GooxApps-Quotation-${previewRef}.pdf"`);
    res.send(pdf);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to generate PDF quotation';
    res.status(400).json({ error: message });
  }
});

publicRouter.post(
  '/quotations',
  rateLimit('create_quote', 25, 60_000),
  optionalAuth,
  async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const parsed = submitQuotationSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid quotation submission' });
      }
      const data = parsed.data;
      const [settings] = await db.select().from(companySettings).limit(1);
      const calc = await calculateQuotationFromCatalogue(data);

      const reference = `QT-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const rawClaimToken = crypto.randomBytes(16).toString('hex');
      const claimTokenHash = sha256(rawClaimToken);
      const claimExpires = new Date(Date.now() + 90 * 86400000);
      const validUntil = new Date(Date.now() + (settings?.quoteValidityDays ?? 14) * 86400000);
      const cleanEmail = data.customerEmail.trim().toLowerCase();

      const created = await db.transaction(async (tx) => {
        const [customerRow] = await tx
          .insert(customers)
          .values({
            userId: req.dbUser?.id ?? null,
            customerType: data.customerType,
            fullName: data.customerName,
            email: cleanEmail,
            phone: data.customerPhone,
            companyName: data.companyName || null,
            billingAddress: data.billingAddress || null,
          })
          .onConflictDoUpdate({
            target: customers.email,
            set: {
              fullName: data.customerName,
              phone: data.customerPhone,
              companyName: data.companyName || null,
              billingAddress: data.billingAddress || null,
              customerType: data.customerType,
              updatedAt: new Date(),
            },
          })
          .returning();

        const [quote] = await tx
          .insert(quotations)
          .values({
            reference,
            customerId: customerRow.id,
            userId: req.dbUser?.id ?? null,
            guestEmail: cleanEmail,
            guestClaimTokenHash: claimTokenHash,
            guestClaimExpiresAt: claimExpires,
            customerType: data.customerType,
            customerName: data.customerName,
            customerEmail: cleanEmail,
            customerPhone: data.customerPhone,
            companyName: data.companyName || null,
            billingAddress: data.billingAddress || null,
            projectTypes: calc.projectTypes,
            projectTitle: data.projectTitle,
            projectRequirements: data.projectRequirements,
            timelinePreference: data.timelinePreference,
            currency: calc.currency,
            status: 'submitted',
            selectedThemeKey: settings?.defaultThemeKey || 'executive',
            catalogueSubtotalMinor: calc.catalogueSubtotalMinor,
            proposedWorkmanshipMinor: calc.proposedWorkmanshipMinor,
            approvedWorkmanshipMinor: null,
            taxMinor: calc.taxMinor,
            discountMinor: calc.discountMinor,
            totalMinor: calc.totalEstimateMinor,
            taxSnapshot: calc.taxSnapshot,
            companySnapshot: settings ? { ...settings } : {},
            documentSnapshot: {
              items: calc.items,
              calculatedAt: new Date().toISOString(),
            },
            validUntil,
          })
          .returning();

        for (const item of calc.items) {
          await tx.insert(quotationItems).values({
            quotationId: quote.id,
            itemKind: item.itemKind,
            sourceRefId: item.sourceRefId,
            title: item.title,
            description: item.description,
            billingCycleLabel: item.billingCycleLabel,
            quantity: item.quantity,
            unitAmountMinor: item.unitAmountMinor,
            lineTotalMinor: item.lineTotalMinor,
            currency: item.currency,
            metadata: item.metadata,
          });
        }

        if (calc.proposedWorkmanshipMinor > 0) {
          await tx.insert(workmanshipProposals).values({
            quotationId: quote.id,
            actorType: 'customer',
            actorUserId: req.dbUser?.id ?? null,
            proposedAmountMinor: calc.proposedWorkmanshipMinor,
            currency: calc.currency,
            status: 'pending',
            notes: 'Customer submitted custom scope budget.',
          });
        }

        return quote;
      });

      await recordAuditLog({
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: cleanEmail,
        actorRole: req.dbUser?.role || 'customer',
        action: 'quotation.submitted',
        entityType: 'quotation',
        entityId: created.id,
        summary: `Quotation ${created.reference} submitted (${created.currency} ${(created.totalMinor / 100).toFixed(2)})`,
      });

      await dispatchNotification({
        userId: req.dbUser?.id ?? null,
        recipientEmail: cleanEmail,
        title: `GooxApps Quotation ${created.reference} Submitted`,
        message: `Your quotation ${created.reference} has been received by GooxApps.`,
        metadata: { quotationId: created.id, reference: created.reference },
      });

      res.status(201).json({
        quotation: created,
        items: calc.items,
        accessToken: rawClaimToken,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to submit quotation';
      res.status(400).json({ error: message });
    }
  },
);

publicRouter.get('/quotations/:reference/pdf', optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const reference = String(req.params.reference);
    const token = typeof req.query.token === 'string' ? req.query.token : typeof req.query.claimToken === 'string' ? req.query.claimToken : '';
    const email = typeof req.query.email === 'string' ? req.query.email : '';

    const [quote] = await db.select().from(quotations).where(eq(quotations.reference, reference)).limit(1);
    if (!quote) {
      return res.status(404).json({ error: 'Quotation not found' });
    }

    if (
      !authorizePublicAccess({
        req,
        userId: quote.userId,
        customerEmail: quote.customerEmail,
        tokenHash: quote.guestClaimTokenHash,
        providedToken: token,
        providedEmail: email,
      })
    ) {
      return res.status(403).json({ error: 'Provide the matching email or access token to download this quotation.' });
    }

    const items = await db.select().from(quotationItems).where(eq(quotationItems.quotationId, quote.id));
    const [settings] = await db.select().from(companySettings).limit(1);
    const [template] = await db
      .select()
      .from(documentTemplates)
      .where(eq(documentTemplates.themeKey, quote.selectedThemeKey))
      .limit(1);

    const companySnap = (Object.keys(quote.companySnapshot || {}).length > 0
      ? quote.companySnapshot
      : settings) as Record<string, string>;

    const isOfficial = ['approved', 'approved_official', 'invoiced', 'converted_to_invoice'].includes(quote.status);
    const taxSnap = (quote.taxSnapshot || {}) as {
      appliedTaxes?: Array<{ name: string; rateBasisPoints: number; amountMinor: number }>;
    };

    const pdf = await generateDocumentPdfBuffer({
      documentType: isOfficial ? 'official_quotation' : 'quotation',
      reference: quote.reference,
      issueDate: (quote.issuedAt || quote.createdAt).toISOString().slice(0, 10),
      dueOrValidDate: quote.validUntil ? quote.validUntil.toISOString().slice(0, 10) : null,
      statusLabel: quote.status.replace(/_/g, ' ').toUpperCase(),
      currency: quote.currency as 'NGN' | 'USD',
      company: {
        companyName: companySnap.companyName || 'GooxApps',
        legalName: companySnap.legalName || 'GooxApps Digital Solutions Ltd.',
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
        termsAndConditions: companySnap.termsAndConditions || settings?.termsAndConditions || '',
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
        unitAmountMinor: i.unitAmountMinor,
        lineTotalMinor: i.lineTotalMinor,
        currency: i.currency as 'NGN' | 'USD',
      })),
      subtotalMinor: quote.catalogueSubtotalMinor,
      workmanshipMinor: quote.approvedWorkmanshipMinor ?? quote.proposedWorkmanshipMinor,
      taxMinor: quote.taxMinor,
      discountMinor: quote.discountMinor,
      totalMinor: quote.totalMinor,
      taxBreakdown: taxSnap.appliedTaxes || [],
      paymentTermsText: template?.paymentTermsText || '',
      footerLegalText: template?.footerLegalText || '',
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${quote.reference}.pdf"`);
    res.send(pdf);
  } catch (err) {
    console.error('PDF generation failed:', err);
    res.status(500).json({ error: 'Failed to generate quotation PDF' });
  }
});

// No-account Lookup for Quotations & Invoices (via Reference + Email or Reference + Token)
const lookupSchema = z.object({
  reference: z.string().min(3).max(64),
  email: z.string().email().optional(),
  token: z.string().optional(),
});

publicRouter.post('/lookup', rateLimit('lookup', 40, 60_000), optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const parsed = lookupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Enter a valid quotation or invoice reference number.' });
    }
    const ref = parsed.data.reference.trim().toUpperCase();
    const providedEmail = parsed.data.email?.trim().toLowerCase();
    const providedToken = parsed.data.token?.trim();

    if (ref.startsWith('QT-')) {
      const [quote] = await db.select().from(quotations).where(eq(quotations.reference, ref)).limit(1);
      if (!quote) {
        return res.status(404).json({ error: 'Quotation reference not found.' });
      }
      if (
        !authorizePublicAccess({
          req,
          userId: quote.userId,
          customerEmail: quote.customerEmail,
          tokenHash: quote.guestClaimTokenHash,
          providedToken,
          providedEmail,
        })
      ) {
        return res.status(403).json({ error: 'Email address does not match this quotation.' });
      }

      const [items, linkedInvoices] = await Promise.all([
        db.select().from(quotationItems).where(eq(quotationItems.quotationId, quote.id)),
        db.select().from(invoices).where(eq(invoices.quotationId, quote.id)).limit(1),
      ]);

      return res.json({
        kind: 'quotation',
        quotation: quote,
        items,
        linkedInvoice: linkedInvoices[0] || null,
      });
    }

    // Invoice Lookup
    const [inv] = await db.select().from(invoices).where(eq(invoices.reference, ref)).limit(1);
    if (!inv) {
      return res.status(404).json({ error: 'Invoice reference not found.' });
    }
    if (
      !authorizePublicAccess({
        req,
        userId: inv.userId,
        customerEmail: inv.customerEmail,
        tokenHash: inv.accessTokenHash,
        providedToken,
        providedEmail,
      })
    ) {
      return res.status(403).json({ error: 'Provide the matching customer email or valid payment link token.' });
    }

    const [items, payRows, receiptRows] = await Promise.all([
      db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, inv.id)),
      db.select().from(payments).where(eq(payments.invoiceId, inv.id)),
      db.select().from(receipts).where(eq(receipts.invoiceId, inv.id)),
    ]);

    return res.json({
      kind: 'invoice',
      invoice: inv,
      items,
      payments: payRows,
      receipts: receiptRows,
    });
  } catch (err) {
    console.error('Public lookup error:', err);
    res.status(500).json({ error: 'Failed to look up reference' });
  }
});

// Public Invoice PDF Download (authorized via token or matching email)
publicRouter.get('/invoices/:reference/pdf', optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const reference = String(req.params.reference).trim().toUpperCase();
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const email = typeof req.query.email === 'string' ? req.query.email : '';

    const [inv] = await db.select().from(invoices).where(eq(invoices.reference, reference)).limit(1);
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });

    if (
      !authorizePublicAccess({
        req,
        userId: inv.userId,
        customerEmail: inv.customerEmail,
        tokenHash: inv.accessTokenHash,
        providedToken: token,
        providedEmail: email,
      })
    ) {
      return res.status(403).json({ error: 'Authorization required to download this invoice.' });
    }

    const [items, settingsRows, tplRows] = await Promise.all([
      db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, inv.id)),
      db.select().from(companySettings).limit(1),
      db.select().from(documentTemplates).where(eq(documentTemplates.themeKey, inv.selectedThemeKey)).limit(1),
    ]);

    const settings = settingsRows[0];
    const tpl = tplRows[0];
    const companySnap = (Object.keys(inv.companySnapshot || {}).length > 0 ? inv.companySnapshot : settings) as Record<string, string>;
    const custSnap = (inv.customerSnapshot || {}) as Record<string, string>;
    const taxSnap = (inv.taxSnapshot || {}) as {
      appliedTaxes?: Array<{ name: string; rateBasisPoints: number; amountMinor: number }>;
    };

    const origin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const paymentLink = token ? `${origin}/track?ref=${inv.reference}&token=${encodeURIComponent(token)}` : `${origin}/track?ref=${inv.reference}`;

    const pdf = await generateDocumentPdfBuffer({
      documentType: inv.invoiceKind === 'proforma' ? 'proforma_invoice' : 'invoice',
      reference: inv.reference,
      issueDate: inv.issuedAt.toISOString().slice(0, 10),
      dueOrValidDate: inv.dueDate.toISOString().slice(0, 10),
      statusLabel: inv.status.replace(/_/g, ' ').toUpperCase(),
      currency: inv.currency as 'NGN' | 'USD',
      paymentLink: inv.status === 'paid' ? null : paymentLink,
      company: {
        companyName: companySnap.companyName || 'GooxApps',
        legalName: companySnap.legalName || 'GooxApps Digital Solutions Ltd.',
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
        termsAndConditions: companySnap.termsAndConditions || settings?.termsAndConditions || '',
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
        currency: i.currency as 'NGN' | 'USD',
      })),
      subtotalMinor: inv.subtotalMinor,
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
    res.send(pdf);
  } catch (err) {
    console.error('Public invoice PDF error:', err);
    res.status(500).json({ error: 'Failed to generate invoice PDF' });
  }
});

// Public Receipt PDF Download
publicRouter.get('/receipts/:receiptNumber/pdf', optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const receiptNumber = String(req.params.receiptNumber).trim().toUpperCase();
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const email = typeof req.query.email === 'string' ? req.query.email : '';

    const [rcpt] = await db.select().from(receipts).where(eq(receipts.receiptNumber, receiptNumber)).limit(1);
    if (!rcpt) return res.status(404).json({ error: 'Receipt not found' });

    const [inv] = await db.select().from(invoices).where(eq(invoices.id, rcpt.invoiceId)).limit(1);
    const [pay] = await db.select().from(payments).where(eq(payments.id, rcpt.paymentId)).limit(1);
    if (!inv || !pay) return res.status(404).json({ error: 'Receipt records incomplete' });

    if (
      !authorizePublicAccess({
        req,
        userId: inv.userId,
        customerEmail: inv.customerEmail,
        tokenHash: inv.accessTokenHash,
        providedToken: token,
        providedEmail: email,
      })
    ) {
      return res.status(403).json({ error: 'Authorization required to download this receipt.' });
    }

    const [items, settingsRows, tplRows] = await Promise.all([
      db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, inv.id)),
      db.select().from(companySettings).limit(1),
      db.select().from(documentTemplates).where(eq(documentTemplates.themeKey, inv.selectedThemeKey)).limit(1),
    ]);

    const settings = settingsRows[0];
    const tpl = tplRows[0];
    const companySnap = (Object.keys(inv.companySnapshot || {}).length > 0 ? inv.companySnapshot : settings) as Record<string, string>;
    const custSnap = (inv.customerSnapshot || {}) as Record<string, string>;

    const pdf = await generateDocumentPdfBuffer({
      documentType: 'receipt',
      reference: rcpt.receiptNumber,
      issueDate: rcpt.issuedAt.toISOString().slice(0, 10),
      statusLabel: 'PAID & VERIFIED',
      currency: rcpt.currency as 'NGN' | 'USD',
      company: {
        companyName: companySnap.companyName || 'GooxApps',
        legalName: companySnap.legalName || 'GooxApps Digital Solutions Ltd.',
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
        termsAndConditions: companySnap.termsAndConditions || settings?.termsAndConditions || '',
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
        currency: i.currency as 'NGN' | 'USD',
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
    res.send(pdf);
  } catch (err) {
    console.error('Public receipt PDF error:', err);
    res.status(500).json({ error: 'Failed to generate receipt PDF' });
  }
});

// Public Flutterwave Checkout Initiation (no account needed; authorized via invoice token or email)
publicRouter.post(
  '/invoices/:reference/pay/initiate',
  rateLimit('public_pay_init', 15, 60_000),
  optionalAuth,
  async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const reference = String(req.params.reference).trim().toUpperCase();
      const schema = z.object({
        token: z.string().optional(),
        email: z.string().email().optional(),
        paymentMode: z.enum(['full', 'deposit', 'balance']).default('full'),
        preferredMethod: z.enum(['card', 'bank_transfer']).default('card'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid payment initiation request' });
      }

      const [inv] = await db.select().from(invoices).where(eq(invoices.reference, reference)).limit(1);
      if (!inv) return res.status(404).json({ error: 'Invoice not found' });

      if (
        !authorizePublicAccess({
          req,
          userId: inv.userId,
          customerEmail: inv.customerEmail,
          tokenHash: inv.accessTokenHash,
          providedToken: parsed.data.token,
          providedEmail: parsed.data.email,
        })
      ) {
        return res.status(403).json({ error: 'Authorization required to pay this invoice.' });
      }

      const custSnap = (inv.customerSnapshot || {}) as Record<string, string>;
      const origin = resolvePublicOrigin(req);
      const tokenParam = parsed.data.token ? `&token=${encodeURIComponent(parsed.data.token)}` : '';

      const result = await initiateFlutterwavePayment({
        invoiceId: inv.id,
        userId: inv.userId,
        customerEmail: inv.customerEmail,
        customerName: custSnap.customerName || custSnap.companyName || inv.customerEmail,
        customerPhone: custSnap.customerPhone || null,
        paymentMode: parsed.data.paymentMode,
        preferredMethod: parsed.data.preferredMethod,
        redirectUrl: `${origin}/track?ref=${encodeURIComponent(inv.reference)}${tokenParam}&paymentVerify=1`,
      });

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to initialize Flutterwave payment';
      res.status(400).json({ error: message });
    }
  },
);

// Public Flutterwave Redirect Verification (strictly server-side verified against Flutterwave v3 API)
publicRouter.post('/payments/verify', rateLimit('public_pay_verify', 30, 60_000), optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const schema = z.object({
      txRef: z.string().min(5),
      transactionId: z.string().min(1),
      token: z.string().optional(),
      email: z.string().email().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid txRef and Flutterwave transactionId are required.' });
    }

    const [pay] = await db.select().from(payments).where(eq(payments.txRef, parsed.data.txRef)).limit(1);
    if (!pay) return res.status(404).json({ error: 'Payment transaction reference not found.' });

    const [inv] = await db.select().from(invoices).where(eq(invoices.id, pay.invoiceId)).limit(1);
    if (!inv) return res.status(404).json({ error: 'Linked invoice not found.' });

    if (
      !authorizePublicAccess({
        req,
        userId: inv.userId,
        customerEmail: inv.customerEmail,
        tokenHash: inv.accessTokenHash,
        providedToken: parsed.data.token,
        providedEmail: parsed.data.email,
      })
    ) {
      return res.status(403).json({ error: 'Authorization required to verify this payment.' });
    }

    const result = await verifyAndSettlePayment({
      txRef: parsed.data.txRef,
      transactionId: parsed.data.transactionId,
      actorEmail: inv.customerEmail,
    });

    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Payment verification failed';
    res.status(400).json({ error: message });
  }
});
