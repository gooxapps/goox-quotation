import crypto from 'node:crypto';
import { asc, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  billingCycles,
  companySettings,
  customerProjects,
  documentTemplates,
  domainExtensions,
  hostingPlans,
  invoiceItems,
  invoices,
  maintenancePlans,
  notificationTemplates,
  packageFeatures,
  paymentWebhookEvents,
  payments,
  publishingServices,
  quotationApprovals,
  quotationItems,
  quotations,
  receipts,
  recurringServices,
  renewalEvents,
  roles,
  serviceAddons,
  serviceApplicability,
  serviceCategories,
  servicePrices,
  services,
  staffMemberships,
  storagePlans,
  taxSettings,
  users,
} from '../../db/schema.ts';
import { ensureSeeded } from '../../db/seed.ts';
import { requireAuth, requirePermission, requireStaff, type AuthRequest } from '../../middleware/auth.ts';
import { calculateTaxMinor, type CurrencyCode } from '../../shared/money.ts';
import { recordAuditLog } from '../audit.ts';
import { dispatchNotification, isSmtpConfigured } from '../email.ts';
import { getFlutterwaveRuntimeConfig } from '../flutterwave.ts';
import { generateDocumentPdfBuffer } from '../pdf.ts';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireStaff);

function csvCell(val: unknown): string {
  const raw = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function sha256(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

adminRouter.get('/overview', async (_req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const [
      allQuotes,
      allInvoices,
      allPayments,
      allCategories,
      allPackages,
      allAddons,
      recentAudits,
      settingsRows,
    ] = await Promise.all([
      db.select().from(quotations).orderBy(desc(quotations.createdAt)),
      db.select().from(invoices).orderBy(desc(invoices.createdAt)),
      db.select().from(payments).orderBy(desc(payments.createdAt)),
      db.select().from(serviceCategories).where(eq(serviceCategories.isActive, true)),
      db.select().from(services).where(eq(services.isActive, true)),
      db.select().from(serviceAddons).where(eq(serviceAddons.isActive, true)),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(25),
      db.select().from(companySettings).limit(1),
    ]);

    const settings = settingsRows[0];
    const fwConfig = getFlutterwaveRuntimeConfig(settings);

    const revenueNgnMinor = allPayments
      .filter((p) => p.status === 'successful' && p.currency === 'NGN')
      .reduce((sum, p) => sum + p.amountMinor, 0);
    const revenueUsdMinor = allPayments
      .filter((p) => p.status === 'successful' && p.currency === 'USD')
      .reduce((sum, p) => sum + p.amountMinor, 0);

    res.json({
      metrics: {
        totalQuotations: allQuotes.length,
        pendingQuotationsCount: allQuotes.filter((q) => ['submitted', 'under_review'].includes(q.status)).length,
        totalInvoices: allInvoices.length,
        unpaidInvoicesCount: allInvoices.filter((i) => ['unpaid', 'partially_paid', 'failed'].includes(i.status)).length,
        revenueNgnMinor,
        revenueUsdMinor,
        activeServicesCount: allCategories.length,
        activePackagesCount: allPackages.length,
        activeAddonsCount: allAddons.length,
      },
      checklist: {
        companyConfigured: Boolean(settings && !settings.isDemoCompanyPlaceholder),
        flutterwaveLiveConfigured: fwConfig.hasSecretKey,
        flutterwavePublicKeyConfigured: fwConfig.hasPublicKey,
        flutterwaveEncryptionKeyConfigured: fwConfig.hasEncryptionKey,
        flutterwaveWebhookConfigured: fwConfig.hasWebhookHash,
        bankTransferEnabled: fwConfig.bankTransferEnabled,
        smtpConfigured: isSmtpConfigured(),
      },
      recentAuditLogs: recentAudits,
    });
  } catch (err) {
    console.error('Admin overview error:', err);
    res.status(500).json({ error: 'Failed to load admin overview' });
  }
});

// Full Catalogue (Services/Categories, Packages + Package Features, Add-ons, Domains/Hosting/Storage/Maintenance/Publishing)
adminRouter.get('/catalogue', requirePermission('catalogue:manage'), async (_req, res) => {
  try {
    await ensureSeeded();
    const [
      categories,
      allServices,
      prices,
      features,
      addons,
      applicability,
      cycles,
      domains,
      hosting,
      storage,
      maintenance,
      publishing,
    ] = await Promise.all([
      db.select().from(serviceCategories).orderBy(asc(serviceCategories.sortOrder)),
      db.select().from(services).orderBy(asc(services.sortOrder)),
      db.select().from(servicePrices),
      db.select().from(packageFeatures).orderBy(asc(packageFeatures.sortOrder)),
      db.select().from(serviceAddons).orderBy(asc(serviceAddons.sortOrder)),
      db.select().from(serviceApplicability).orderBy(asc(serviceApplicability.sortOrder)),
      db.select().from(billingCycles).orderBy(asc(billingCycles.sortOrder)),
      db.select().from(domainExtensions).orderBy(asc(domainExtensions.sortOrder)),
      db.select().from(hostingPlans).orderBy(asc(hostingPlans.sortOrder)),
      db.select().from(storagePlans).orderBy(asc(storagePlans.sortOrder)),
      db.select().from(maintenancePlans).orderBy(asc(maintenancePlans.sortOrder)),
      db.select().from(publishingServices).orderBy(asc(publishingServices.sortOrder)),
    ]);

    const priceMap = new Map<number, { NGN: number | null; USD: number | null }>();
    for (const p of prices) {
      const entry = priceMap.get(p.serviceId) ?? { NGN: null, USD: null };
      if (p.currency === 'NGN') entry.NGN = p.amountMinor;
      if (p.currency === 'USD') entry.USD = p.amountMinor;
      priceMap.set(p.serviceId, entry);
    }

    const featMap = new Map<number, typeof features>();
    for (const f of features) {
      const arr = featMap.get(f.serviceId) ?? [];
      arr.push(f);
      featMap.set(f.serviceId, arr);
    }

    res.json({
      categories,
      services: allServices.map((s) => ({
        ...s,
        prices: priceMap.get(s.id) ?? { NGN: null, USD: null },
        features: featMap.get(s.id) ?? [],
      })),
      addons,
      applicability,
      billingCycles: cycles,
      domains,
      hostingPlans: hosting,
      storagePlans: storage,
      maintenancePlans: maintenance,
      publishingServices: publishing,
    });
  } catch (err) {
    console.error('Admin catalogue error:', err);
    res.status(500).json({ error: 'Failed to load catalogue' });
  }
});

// 1. Service Categories CRUD ("Services")
const categorySchema = z.object({
  name: z.string().min(2).max(120),
  slug: z.string().min(2).max(120).optional(),
  description: z.string().min(3).max(500),
  sortOrder: z.number().int().default(0),
  isActive: z.boolean().default(true),
});

adminRouter.post('/categories', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const parsed = categorySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const slug =
      parsed.data.slug ||
      `${parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${Date.now().toString(36)}`;
    const [created] = await db.insert(serviceCategories).values({ ...parsed.data, slug }).returning();
    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      actorRole: req.dbUser!.role,
      action: 'category.created',
      entityType: 'service_category',
      entityId: created.id,
      summary: `Created service category: ${created.name}`,
    });
    res.status(201).json({ category: created });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: 'Failed to create service category' });
  }
});

adminRouter.put('/categories/:id', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const parsed = categorySchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid category payload' });
    const [updated] = await db
      .update(serviceCategories)
      .set({
        ...parsed.data,
        archivedAt: parsed.data.isActive === false ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(serviceCategories.id, id))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Service category not found' });
    res.json({ category: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update service category' });
  }
});

adminRouter.delete('/categories/:id', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const linked = await db.select({ id: services.id }).from(services).where(eq(services.categoryId, id)).limit(1);
    if (linked.length > 0) {
      return res.status(400).json({
        error: 'This service category has packages assigned. Deactivate it or delete/reassign its packages first.',
      });
    }
    const [deleted] = await db.delete(serviceCategories).where(eq(serviceCategories.id, id)).returning();
    if (!deleted) return res.status(404).json({ error: 'Service category not found' });
    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      actorRole: req.dbUser!.role,
      action: 'category.deleted',
      entityType: 'service_category',
      entityId: id,
      summary: `Deleted service category: ${deleted.name}`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete service category' });
  }
});

// 2. Packages CRUD & Package Features CRUD ("Packages")
const packageInputSchema = z.object({
  categoryId: z.number().int().positive(),
  name: z.string().min(2).max(160),
  slug: z.string().min(2).max(160).optional(),
  serviceType: z
    .enum(['website', 'web_app', 'pwa', 'android_app', 'ios_app', 'cross_platform_app', 'other'])
    .default('website'),
  summary: z.string().min(3).max(800),
  specifications: z.array(z.string()).default([]),
  deliveryTimeline: z.string().min(2).max(80).default('2-4 weeks'),
  isQuantifiable: z.boolean().default(false),
  unitLabel: z.string().min(1).max(40).default('package'),
  ngnAmountMinor: z.number().int().min(0),
  usdAmountMinor: z.number().int().min(0),
  sortOrder: z.number().int().default(0),
  isActive: z.boolean().default(true),
});

adminRouter.post('/services', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const parsed = packageInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const d = parsed.data;
    const slug = d.slug || `${d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;

    const [created] = await db
      .insert(services)
      .values({
        categoryId: d.categoryId,
        slug,
        name: d.name,
        serviceType: d.serviceType,
        summary: d.summary,
        specifications: d.specifications,
        deliveryTimeline: d.deliveryTimeline,
        isQuantifiable: d.isQuantifiable,
        unitLabel: d.unitLabel,
        sortOrder: d.sortOrder,
        isActive: d.isActive,
        isDemoData: false,
      })
      .returning();

    await db.insert(servicePrices).values([
      { serviceId: created.id, currency: 'NGN', amountMinor: d.ngnAmountMinor, isActive: true },
      { serviceId: created.id, currency: 'USD', amountMinor: d.usdAmountMinor, isActive: true },
    ]);

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      actorRole: req.dbUser!.role,
      action: 'package.created',
      entityType: 'service',
      entityId: created.id,
      summary: `Created package "${created.name}"`,
    });

    res.status(201).json({ service: created });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: 'Failed to create package' });
  }
});

adminRouter.put('/services/:id', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const parsed = packageInputSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const d = parsed.data;

    const [updated] = await db
      .update(services)
      .set({
        ...(d.categoryId !== undefined ? { categoryId: d.categoryId } : {}),
        ...(d.name !== undefined ? { name: d.name } : {}),
        ...(d.serviceType !== undefined ? { serviceType: d.serviceType } : {}),
        ...(d.summary !== undefined ? { summary: d.summary } : {}),
        ...(d.specifications !== undefined ? { specifications: d.specifications } : {}),
        ...(d.deliveryTimeline !== undefined ? { deliveryTimeline: d.deliveryTimeline } : {}),
        ...(d.isQuantifiable !== undefined ? { isQuantifiable: d.isQuantifiable } : {}),
        ...(d.unitLabel !== undefined ? { unitLabel: d.unitLabel } : {}),
        ...(d.sortOrder !== undefined ? { sortOrder: d.sortOrder } : {}),
        ...(d.isActive !== undefined
          ? { isActive: d.isActive, archivedAt: d.isActive ? null : new Date() }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(services.id, id))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Package not found' });

    if (typeof d.ngnAmountMinor === 'number') {
      await db
        .insert(servicePrices)
        .values({ serviceId: id, currency: 'NGN', amountMinor: d.ngnAmountMinor, isActive: true })
        .onConflictDoUpdate({
          target: [servicePrices.serviceId, servicePrices.currency],
          set: { amountMinor: d.ngnAmountMinor, effectiveFrom: new Date(), updatedAt: new Date() },
        });
    }
    if (typeof d.usdAmountMinor === 'number') {
      await db
        .insert(servicePrices)
        .values({ serviceId: id, currency: 'USD', amountMinor: d.usdAmountMinor, isActive: true })
        .onConflictDoUpdate({
          target: [servicePrices.serviceId, servicePrices.currency],
          set: { amountMinor: d.usdAmountMinor, effectiveFrom: new Date(), updatedAt: new Date() },
        });
    }

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      actorRole: req.dbUser!.role,
      action: 'package.updated',
      entityType: 'service',
      entityId: id,
      summary: `Updated package "${updated.name}" (active=${updated.isActive})`,
    });

    res.json({ service: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update package' });
  }
});

adminRouter.delete('/services/:id', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const [deleted] = await db.delete(services).where(eq(services.id, id)).returning();
    if (!deleted) return res.status(404).json({ error: 'Package not found' });
    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      actorRole: req.dbUser!.role,
      action: 'package.deleted',
      entityType: 'service',
      entityId: id,
      summary: `Deleted package "${deleted.name}"`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete package' });
  }
});

// Package Features CRUD
const featureSchema = z.object({
  name: z.string().min(2).max(160),
  description: z.string().max(400).default(''),
  isIncludedByDefault: z.boolean().default(true),
  isRequired: z.boolean().default(false),
  isQuantifiable: z.boolean().default(false),
  unitLabel: z.string().min(1).max(40).default('unit'),
  ngnAmountMinor: z.number().int().min(0).default(0),
  usdAmountMinor: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

adminRouter.post('/services/:serviceId/features', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const serviceId = Number(req.params.serviceId);
    const parsed = featureSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const [created] = await db
      .insert(packageFeatures)
      .values({ ...parsed.data, serviceId })
      .returning();
    res.status(201).json({ feature: created });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: 'Failed to add package feature' });
  }
});

adminRouter.put('/features/:featureId', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const featureId = Number(req.params.featureId);
    const parsed = featureSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid feature payload' });
    const [updated] = await db
      .update(packageFeatures)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(packageFeatures.id, featureId))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Package feature not found' });
    res.json({ feature: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update package feature' });
  }
});

adminRouter.delete('/features/:featureId', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const featureId = Number(req.params.featureId);
    const [deleted] = await db.delete(packageFeatures).where(eq(packageFeatures.id, featureId)).returning();
    if (!deleted) return res.status(404).json({ error: 'Package feature not found' });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete package feature' });
  }
});

// 3. Add-ons CRUD
const addonSchema = z.object({
  name: z.string().min(2).max(160),
  description: z.string().min(3).max(500),
  applicableTypes: z.array(z.string()).default(['website', 'web_app', 'pwa', 'android_app', 'ios_app', 'other']),
  isQuantifiable: z.boolean().default(false),
  unitLabel: z.string().min(1).max(40).default('item'),
  ngnAmountMinor: z.number().int().min(0),
  usdAmountMinor: z.number().int().min(0),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

adminRouter.post('/addons', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const parsed = addonSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const slug = `${parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const [created] = await db
      .insert(serviceAddons)
      .values({ ...parsed.data, slug, isDemoData: false })
      .returning();
    res.status(201).json({ addon: created });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: 'Failed to create add-on' });
  }
});

adminRouter.put('/addons/:id', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const parsed = addonSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid add-on payload' });
    const [updated] = await db
      .update(serviceAddons)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(serviceAddons.id, id))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Add-on not found' });
    res.json({ addon: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update add-on' });
  }
});

adminRouter.delete('/addons/:id', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const [deleted] = await db.delete(serviceAddons).where(eq(serviceAddons.id, id)).returning();
    if (!deleted) return res.status(404).json({ error: 'Add-on not found' });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete add-on' });
  }
});

// Infrastructure Plans Updates (Domains, Hosting, Storage, Maintenance, Publishing)
adminRouter.put('/domains/:id', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      description: z.string().optional(),
      ngnYearlyMinor: z.number().int().min(0).optional(),
      usdYearlyMinor: z.number().int().min(0).optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid domain update' });
    const [updated] = await db
      .update(domainExtensions)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(domainExtensions.id, id))
      .returning();
    res.json({ domain: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update domain extension' });
  }
});

adminRouter.put('/hosting/:id', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      name: z.string().optional(),
      specsSummary: z.string().optional(),
      ngnAmountMinor: z.number().int().min(0).optional(),
      usdAmountMinor: z.number().int().min(0).optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid hosting update' });
    const [updated] = await db
      .update(hostingPlans)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(hostingPlans.id, id))
      .returning();
    res.json({ hostingPlan: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update hosting plan' });
  }
});

adminRouter.put('/storage/:id', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      name: z.string().optional(),
      ngnAmountMinor: z.number().int().min(0).optional(),
      usdAmountMinor: z.number().int().min(0).optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid storage update' });
    const [updated] = await db
      .update(storagePlans)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(storagePlans.id, id))
      .returning();
    res.json({ storagePlan: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update storage plan' });
  }
});

adminRouter.put('/maintenance/:id', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      name: z.string().optional(),
      slaSummary: z.string().optional(),
      ngnAmountMinor: z.number().int().min(0).optional(),
      usdAmountMinor: z.number().int().min(0).optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid maintenance update' });
    const [updated] = await db
      .update(maintenancePlans)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(maintenancePlans.id, id))
      .returning();
    res.json({ maintenancePlan: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update maintenance plan' });
  }
});

adminRouter.put('/publishing/:id', requirePermission('catalogue:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      name: z.string().optional(),
      description: z.string().optional(),
      serviceFeeNgnMinor: z.number().int().min(0).optional(),
      serviceFeeUsdMinor: z.number().int().min(0).optional(),
      thirdPartyFeeNote: z.string().optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid publishing update' });
    const [updated] = await db
      .update(publishingServices)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(publishingServices.id, id))
      .returning();
    res.json({ publishingService: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update publishing service' });
  }
});

// 4. Quotations Review, Approval, Scope/Discount Adjustment & Invoice Issuance
adminRouter.get('/quotations', requirePermission('quotations:manage'), async (_req, res) => {
  try {
    const [allQuotes, allItems, allApprovals, allInvoices] = await Promise.all([
      db.select().from(quotations).orderBy(desc(quotations.createdAt)),
      db.select().from(quotationItems),
      db.select().from(quotationApprovals).orderBy(desc(quotationApprovals.createdAt)),
      db.select().from(invoices),
    ]);

    const invByQuoteId = new Map(allInvoices.filter((i) => i.quotationId).map((i) => [i.quotationId!, i]));

    res.json({
      quotations: allQuotes.map((q) => ({
        ...q,
        items: allItems.filter((i) => i.quotationId === q.id),
        approvals: allApprovals.filter((a) => a.quotationId === q.id),
        linkedInvoice: invByQuoteId.get(q.id) || null,
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load quotations' });
  }
});

adminRouter.post('/quotations/:id/review', requirePermission('quotations:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      decision: z.enum(['approve', 'reject', 'adjust']),
      discountMinor: z.number().int().min(0).optional(),
      approvedWorkmanshipMinor: z.number().int().min(0).optional(),
      adminNotes: z.string().max(1000).optional(),
      validityDays: z.number().int().min(1).max(180).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });

    const [quote] = await db.select().from(quotations).where(eq(quotations.id, id)).limit(1);
    if (!quote) return res.status(404).json({ error: 'Quotation not found' });

    const [settings] = await db.select().from(companySettings).limit(1);
    const d = parsed.data;
    const workMinor =
      typeof d.approvedWorkmanshipMinor === 'number'
        ? d.approvedWorkmanshipMinor
        : quote.approvedWorkmanshipMinor ?? quote.proposedWorkmanshipMinor;
    const discountMinor =
      typeof d.discountMinor === 'number'
        ? Math.min(quote.catalogueSubtotalMinor + workMinor, d.discountMinor)
        : quote.discountMinor;

    const taxes = await db.select().from(taxSettings).where(eq(taxSettings.isActive, true));
    const applicable = taxes.filter((t) => t.appliesToCurrency === 'ALL' || t.appliesToCurrency === quote.currency);
    const taxableBase = Math.max(0, quote.catalogueSubtotalMinor + workMinor - discountMinor);
    let taxMinor = 0;
    const appliedTaxes: Array<{ id: number; name: string; rateBasisPoints: number; amountMinor: number }> = [];
    for (const tx of applicable) {
      const amt = calculateTaxMinor(tx.isCompound ? taxableBase + taxMinor : taxableBase, tx.rateBasisPoints);
      taxMinor += amt;
      appliedTaxes.push({ id: tx.id, name: tx.name, rateBasisPoints: tx.rateBasisPoints, amountMinor: amt });
    }

    const nextStatus =
      d.decision === 'approve'
        ? 'approved'
        : d.decision === 'reject'
          ? 'rejected'
          : quote.status === 'submitted'
            ? 'under_review'
            : quote.status;

    const validUntil = d.validityDays
      ? new Date(Date.now() + d.validityDays * 86400000)
      : quote.validUntil || new Date(Date.now() + (settings?.quoteValidityDays ?? 14) * 86400000);

    const [updated] = await db
      .update(quotations)
      .set({
        approvedWorkmanshipMinor: workMinor,
        discountMinor,
        taxMinor,
        taxSnapshot: { appliedTaxes },
        totalMinor: taxableBase + taxMinor,
        adminNotes: d.adminNotes !== undefined ? d.adminNotes : quote.adminNotes,
        companySnapshot: settings ? { ...settings } : quote.companySnapshot,
        status: nextStatus,
        validUntil,
        issuedAt: d.decision === 'approve' ? new Date() : quote.issuedAt,
        updatedAt: new Date(),
      })
      .where(eq(quotations.id, quote.id))
      .returning();

    await db.insert(quotationApprovals).values({
      quotationId: quote.id,
      actorUserId: req.dbUser!.id,
      action: d.decision,
      notes: d.adminNotes || `Admin marked quotation as ${nextStatus}`,
    });

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      actorRole: req.dbUser!.role,
      action: `quotation.${d.decision}`,
      entityType: 'quotation',
      entityId: quote.id,
      summary: `Quotation ${quote.reference} ${d.decision} (${quote.currency} ${(updated.totalMinor / 100).toFixed(2)})`,
    });

    res.json({ quotation: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update quotation review' });
  }
});

// Issue Official Invoice with Payment Link & Due Date
adminRouter.post('/quotations/:id/create-invoice', requirePermission('invoices:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const kind = req.body?.invoiceKind === 'proforma' ? 'proforma' : 'invoice';
    const dueDays = typeof req.body?.dueDays === 'number' && req.body.dueDays >= 1 ? Math.min(180, req.body.dueDays) : 7;

    const [quote] = await db.select().from(quotations).where(eq(quotations.id, id)).limit(1);
    if (!quote) return res.status(404).json({ error: 'Quotation not found' });

    const [settings] = await db.select().from(companySettings).limit(1);
    const qItems = await db.select().from(quotationItems).where(eq(quotationItems.quotationId, quote.id));
    const approvedWorkMinor = quote.approvedWorkmanshipMinor ?? quote.proposedWorkmanshipMinor;
    const subtotalPlusWork = quote.catalogueSubtotalMinor + approvedWorkMinor;
    const invRef = `${kind === 'proforma' ? 'PRF' : 'INV'}-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const dueDate = new Date(Date.now() + dueDays * 86400000);
    const accessToken = crypto.randomBytes(16).toString('hex');
    const accessTokenHash = sha256(accessToken);

    const createdInvoice = await db.transaction(async (tx) => {
      const [inv] = await tx
        .insert(invoices)
        .values({
          reference: invRef,
          quotationId: quote.id,
          customerId: quote.customerId,
          userId: quote.userId,
          customerEmail: quote.customerEmail,
          accessTokenHash,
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
          companySnapshot: settings ? { ...settings } : quote.companySnapshot,
          taxSnapshot: quote.taxSnapshot,
        })
        .returning();

      for (const item of qItems) {
        const unitMinor = item.itemKind === 'workmanship' ? approvedWorkMinor : item.unitAmountMinor;
        const lineMinor = item.itemKind === 'workmanship' ? approvedWorkMinor : item.lineTotalMinor;
        await tx.insert(invoiceItems).values({
          invoiceId: inv.id,
          itemKind: item.itemKind,
          title: item.title,
          description: item.description,
          billingCycleLabel: item.billingCycleLabel,
          quantity: item.quantity,
          unitAmountMinor: unitMinor,
          lineTotalMinor: lineMinor,
          currency: item.currency,
          metadata: item.metadata,
        });
      }

      if (kind === 'invoice') {
        await tx
          .update(quotations)
          .set({ status: 'invoiced', issuedAt: quote.issuedAt || new Date(), updatedAt: new Date() })
          .where(eq(quotations.id, quote.id));
      }

      return inv;
    });

    const origin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const paymentLink = `${origin}/track?ref=${encodeURIComponent(createdInvoice.reference)}&token=${encodeURIComponent(accessToken)}`;

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      actorRole: req.dbUser!.role,
      action: `invoice.created_${kind}`,
      entityType: 'invoice',
      entityId: createdInvoice.id,
      summary: `Issued ${kind} ${createdInvoice.reference} from quotation ${quote.reference}`,
    });

    await dispatchNotification({
      userId: quote.userId,
      recipientEmail: quote.customerEmail,
      title: `GooxApps Invoice ${createdInvoice.reference} Issued`,
      message: `Your official GooxApps invoice ${createdInvoice.reference} is ready. Access and pay online via Flutterwave: ${paymentLink}`,
      metadata: { invoiceId: createdInvoice.id, reference: createdInvoice.reference },
    });

    res.status(201).json({ invoice: createdInvoice, paymentLink, accessToken });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to issue official invoice' });
  }
});

// 5. Invoices, Payments, Receipts & Webhook Logs
adminRouter.get('/finance', requirePermission('invoices:manage'), async (_req, res) => {
  try {
    const [allInvoices, allInvoiceItems, allPayments, allReceipts, webhookLogs] = await Promise.all([
      db.select().from(invoices).orderBy(desc(invoices.createdAt)),
      db.select().from(invoiceItems),
      db.select().from(payments).orderBy(desc(payments.createdAt)),
      db.select().from(receipts).orderBy(desc(receipts.issuedAt)),
      db.select().from(paymentWebhookEvents).orderBy(desc(paymentWebhookEvents.createdAt)).limit(50),
    ]);
    res.json({
      invoices: allInvoices.map((inv) => ({
        ...inv,
        items: allInvoiceItems.filter((i) => i.invoiceId === inv.id),
      })),
      payments: allPayments,
      receipts: allReceipts,
      webhookLogs,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load financial records' });
  }
});

adminRouter.post('/invoices/:id/regenerate-link', requirePermission('invoices:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });

    const accessToken = crypto.randomBytes(16).toString('hex');
    await db
      .update(invoices)
      .set({ accessTokenHash: sha256(accessToken), updatedAt: new Date() })
      .where(eq(invoices.id, id));

    const origin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const paymentLink = `${origin}/track?ref=${encodeURIComponent(inv.reference)}&token=${encodeURIComponent(accessToken)}`;
    res.json({ paymentLink, accessToken });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to regenerate payment link' });
  }
});

adminRouter.post('/payments/:id/status', requirePermission('payments:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({ status: z.enum(['refunded', 'failed']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid payment status' });
    const [updated] = await db
      .update(payments)
      .set({ status: parsed.data.status, updatedAt: new Date() })
      .where(eq(payments.id, id))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Payment not found' });

    if (parsed.data.status === 'refunded') {
      await db
        .update(invoices)
        .set({ status: 'refunded', updatedAt: new Date() })
        .where(eq(invoices.id, updated.invoiceId));
    }

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      actorRole: req.dbUser!.role,
      action: 'payment.reconciled',
      entityType: 'payment',
      entityId: id,
      summary: `Marked payment ${updated.reference} as ${parsed.data.status}`,
    });

    res.json({ payment: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update payment status' });
  }
});

// 6. Settings, Taxes, Staff & Reports
adminRouter.get('/settings', requirePermission('settings:manage'), async (_req, res) => {
  const [settingsRows, taxes, notifTemplates, templates] = await Promise.all([
    db.select().from(companySettings).limit(1),
    db.select().from(taxSettings).orderBy(asc(taxSettings.id)),
    db.select().from(notificationTemplates).orderBy(asc(notificationTemplates.id)),
    db.select().from(documentTemplates),
  ]);
  const fw = getFlutterwaveRuntimeConfig(settingsRows[0]);
  res.json({
    company: settingsRows[0],
    taxes,
    notificationTemplates: notifTemplates,
    templates,
    flutterwaveConfig: fw,
  });
});

adminRouter.put('/company-settings', requirePermission('settings:manage'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      companyName: z.string().min(2).max(160),
      legalName: z.string().min(2).max(180),
      tagline: z.string().max(240),
      email: z.string().email(),
      phone: z.string().min(4).max(60),
      websiteUrl: z.string().max(200),
      addressLine1: z.string().min(2).max(200),
      addressLine2: z.string().max(200).optional(),
      city: z.string().min(2).max(80),
      country: z.string().min(2).max(80),
      taxId: z.string().min(2).max(80),
      registrationNumber: z.string().min(2).max(80),
      bankDetailsNote: z.string().max(800),
      termsAndConditions: z.string().max(3000),
      defaultCurrency: z.enum(['NGN', 'USD']),
      enableDepositPayments: z.boolean(),
      defaultDepositPercent: z.number().int().min(10).max(90),
      quoteValidityDays: z.number().int().min(1).max(180),
      flutterwaveEnabledCurrencies: z.array(z.enum(['NGN', 'USD'])).min(1),
      flutterwaveBankTransferEnabled: z.boolean(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });

    const [current] = await db.select().from(companySettings).limit(1);
    const [updated] = await db
      .update(companySettings)
      .set({ ...parsed.data, isDemoCompanyPlaceholder: false, updatedAt: new Date() })
      .where(eq(companySettings.id, current.id))
      .returning();

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      actorRole: req.dbUser!.role,
      action: 'settings.company_updated',
      entityType: 'company_settings',
      entityId: updated.id,
      summary: 'Updated GooxApps company settings and quotation terms',
    });

    res.json({ company: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

adminRouter.post('/taxes', requirePermission('settings:manage'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      name: z.string().min(2).max(120),
      rateBasisPoints: z.number().int().min(0).max(5000),
      appliesToCurrency: z.enum(['ALL', 'NGN', 'USD']),
      isActive: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid tax payload' });
    const [created] = await db.insert(taxSettings).values({ ...parsed.data, isDemoData: false }).returning();
    res.status(201).json({ tax: created });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: 'Failed to create tax rule' });
  }
});

adminRouter.put('/taxes/:id', requirePermission('settings:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      name: z.string().min(2).max(120),
      rateBasisPoints: z.number().int().min(0).max(5000),
      appliesToCurrency: z.enum(['ALL', 'NGN', 'USD']),
      isActive: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid tax settings' });
    const [updated] = await db
      .update(taxSettings)
      .set({ ...parsed.data, isDemoData: false, updatedAt: new Date() })
      .where(eq(taxSettings.id, id))
      .returning();
    res.json({ tax: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update tax configuration' });
  }
});

adminRouter.get('/people', requirePermission('customers:read'), async (_req, res) => {
  const [allUsers, allRoles, memberships] = await Promise.all([
    db.select().from(users).orderBy(desc(users.createdAt)),
    db.select().from(roles).orderBy(asc(roles.id)),
    db.select().from(staffMemberships),
  ]);
  res.json({ users: allUsers, roles: allRoles, memberships });
});

adminRouter.post('/staff/assign-role', async (req: AuthRequest, res) => {
  try {
    if (req.dbUser!.role !== 'super_admin' && !(req.permissions || []).includes('*')) {
      return res.status(403).json({ error: 'Only Super Administrator can assign staff roles' });
    }
    const schema = z.object({
      userId: z.number().int().positive(),
      roleSlug: z.enum(['customer', 'staff', 'finance', 'admin', 'super_admin']),
      department: z.string().max(80).default('Operations'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid role assignment payload' });

    const [updatedUser] = await db
      .update(users)
      .set({ role: parsed.data.roleSlug, updatedAt: new Date() })
      .where(eq(users.id, parsed.data.userId))
      .returning();
    if (!updatedUser) return res.status(404).json({ error: 'User not found' });

    if (parsed.data.roleSlug !== 'customer') {
      const [roleRow] = await db.select().from(roles).where(eq(roles.slug, parsed.data.roleSlug)).limit(1);
      if (roleRow) {
        await db.delete(staffMemberships).where(eq(staffMemberships.userId, updatedUser.id));
        await db.insert(staffMemberships).values({
          userId: updatedUser.id,
          roleId: roleRow.id,
          department: parsed.data.department,
          invitedById: req.dbUser!.id,
        });
      }
    }

    res.json({ user: updatedUser });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to assign role' });
  }
});

adminRouter.get('/audit-logs', async (_req, res) => {
  const logs = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(200);
  res.json({ logs });
});

adminRouter.get('/reports/export.csv', requirePermission('reports:read'), async (req: AuthRequest, res) => {
  try {
    const type = req.query.type === 'quotations' ? 'quotations' : 'invoices';
    if (type === 'quotations') {
      const rows = await db.select().from(quotations).orderBy(desc(quotations.createdAt));
      const lines = [
        ['Reference', 'Email', 'Project Title', 'Currency', 'Subtotal', 'Discount', 'Tax', 'Total', 'Status', 'Created At']
          .map(csvCell)
          .join(','),
        ...rows.map((r) =>
          [
            r.reference,
            r.customerEmail,
            r.projectTitle,
            r.currency,
            (r.catalogueSubtotalMinor / 100).toFixed(2),
            (r.discountMinor / 100).toFixed(2),
            (r.taxMinor / 100).toFixed(2),
            (r.totalMinor / 100).toFixed(2),
            r.status,
            r.createdAt.toISOString(),
          ]
            .map(csvCell)
            .join(','),
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="gooxapps-quotations.csv"');
      return res.send(lines.join('\n'));
    }

    const rows = await db.select().from(invoices).orderBy(desc(invoices.createdAt));
    const lines = [
      ['Reference', 'Customer Email', 'Currency', 'Subtotal', 'Discount', 'Tax', 'Total', 'Paid', 'Status', 'Due Date']
        .map(csvCell)
        .join(','),
      ...rows.map((r) =>
        [
          r.reference,
          r.customerEmail,
          r.currency,
          (r.subtotalMinor / 100).toFixed(2),
          (r.discountMinor / 100).toFixed(2),
          (r.taxMinor / 100).toFixed(2),
          (r.totalMinor / 100).toFixed(2),
          (r.amountPaidMinor / 100).toFixed(2),
          r.status,
          r.dueDate.toISOString(),
        ]
          .map(csvCell)
          .join(','),
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="gooxapps-invoices.csv"');
    res.send(lines.join('\n'));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to export CSV report' });
  }
});

// Keep admin sample PDF preview endpoint functional
adminRouter.get('/templates/:themeKey/preview-pdf', async (_req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const [settings] = await db.select().from(companySettings).limit(1);
    const pdf = await generateDocumentPdfBuffer({
      documentType: 'official_quotation',
      reference: 'QT-SAMPLE-001',
      issueDate: new Date().toISOString().slice(0, 10),
      dueOrValidDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
      statusLabel: 'APPROVED',
      currency: (settings?.defaultCurrency as CurrencyCode) || 'NGN',
      company: {
        companyName: settings?.companyName || 'GooxApps',
        legalName: settings?.legalName || 'GooxApps Digital Solutions Ltd.',
        email: settings?.email || '',
        phone: settings?.phone || '',
        websiteUrl: settings?.websiteUrl || '',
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
        customerType: 'business',
        customerName: 'Sample Client',
        companyName: 'Sample Organization Ltd.',
        customerEmail: 'client@example.com',
      },
      projectTitle: 'Professional Business Website Package',
      items: [
        {
          title: 'Professional Business Website Package',
          description: 'Up to 12 custom pages with CMS and technical SEO',
          billingCycleLabel: '2-3 weeks',
          quantity: 1,
          unitAmountMinor: 48000000,
          lineTotalMinor: 48000000,
          currency: 'NGN',
        },
      ],
      subtotalMinor: 48000000,
      taxMinor: 3600000,
      discountMinor: 0,
      totalMinor: 51600000,
      paymentTermsText: settings?.bankDetailsNote || '',
      footerLegalText: 'Official GooxApps Sample Document.',
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="gooxapps-sample.pdf"');
    res.send(pdf);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to generate preview PDF' });
  }
});
