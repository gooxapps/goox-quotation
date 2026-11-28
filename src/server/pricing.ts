import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  billingCycles,
  domainExtensions,
  hostingPlans,
  maintenancePlans,
  packageFeatures,
  publishingServices,
  serviceAddons,
  servicePrices,
  services,
  storagePlans,
  taxSettings,
} from '../db/schema.ts';
import { calculateTaxMinor, type CurrencyCode } from '../shared/money.ts';

export interface SelectedPackageInput {
  serviceId: number;
  quantity?: number;
  selectedFeatureIds?: number[];
  featureQuantities?: Record<string, number>;
}

export interface SelectedAddonInput {
  addonId: number;
  quantity?: number;
}

export interface QuotationSelectionInput {
  currency: CurrencyCode;
  packages?: SelectedPackageInput[];
  // Legacy fallback compatibility
  serviceIds?: number[];
  addons?: SelectedAddonInput[];
  addonIds?: number[];
  domainSelection?: {
    domainExtensionId: number;
    domainName?: string;
    years: number;
  } | null;
  hostingPlanId?: number | null;
  storagePlanId?: number | null;
  maintenancePlanId?: number | null;
  publishingServiceIds?: number[];
  proposedWorkmanshipMinor?: number;
  discountMinor?: number;
}

export interface CalculatedLineItem {
  itemKind:
    | 'package'
    | 'feature'
    | 'addon'
    | 'domain'
    | 'hosting'
    | 'storage'
    | 'maintenance'
    | 'publishing'
    | 'workmanship';
  sourceRefId: number | null;
  title: string;
  description: string;
  billingCycleLabel: string | null;
  quantity: number;
  unitAmountMinor: number;
  lineTotalMinor: number;
  currency: CurrencyCode;
  metadata: Record<string, unknown>;
}

export interface ServerQuoteCalculation {
  currency: CurrencyCode;
  projectTypes: string[];
  items: CalculatedLineItem[];
  catalogueSubtotalMinor: number;
  proposedWorkmanshipMinor: number;
  discountMinor: number;
  taxMinor: number;
  taxSnapshot: {
    appliedTaxes: Array<{
      id: number;
      name: string;
      rateBasisPoints: number;
      amountMinor: number;
    }>;
  };
  totalEstimateMinor: number;
}

export async function calculateQuotationFromCatalogue(
  input: QuotationSelectionInput,
): Promise<ServerQuoteCalculation> {
  const currency = input.currency;
  const packageSelections: SelectedPackageInput[] =
    input.packages && input.packages.length > 0
      ? input.packages
      : (input.serviceIds || []).map((serviceId) => ({ serviceId, quantity: 1 }));

  const addonSelections: SelectedAddonInput[] =
    input.addons && input.addons.length > 0
      ? input.addons
      : (input.addonIds || []).map((addonId) => ({ addonId, quantity: 1 }));

  const hasAnyItem =
    packageSelections.length > 0 ||
    addonSelections.length > 0 ||
    Boolean(input.domainSelection) ||
    Boolean(input.hostingPlanId) ||
    Boolean(input.storagePlanId) ||
    Boolean(input.maintenancePlanId) ||
    (input.publishingServiceIds?.length ?? 0) > 0;

  if (!hasAnyItem) {
    throw new Error('Select at least one service package or infrastructure item.');
  }

  const items: CalculatedLineItem[] = [];
  let catalogueSubtotalMinor = 0;
  const projectTypesSet = new Set<string>();

  // 1. Packages + Customizable Package Features
  if (packageSelections.length > 0) {
    const requestedIds = Array.from(new Set(packageSelections.map((p) => p.serviceId)));
    const selectedServices = await db
      .select()
      .from(services)
      .where(and(inArray(services.id, requestedIds), eq(services.isActive, true)));

    if (selectedServices.length !== requestedIds.length) {
      throw new Error('One or more selected service packages are inactive or unavailable.');
    }

    const [priceRows, allFeatureRows] = await Promise.all([
      db
        .select()
        .from(servicePrices)
        .where(
          and(
            inArray(servicePrices.serviceId, requestedIds),
            eq(servicePrices.currency, currency),
            eq(servicePrices.isActive, true),
          ),
        ),
      db
        .select()
        .from(packageFeatures)
        .where(and(inArray(packageFeatures.serviceId, requestedIds), eq(packageFeatures.isActive, true))),
    ]);

    const serviceById = new Map(selectedServices.map((s) => [s.id, s]));
    const priceByServiceId = new Map(priceRows.map((p) => [p.serviceId, p]));

    for (const sel of packageSelections) {
      const svc = serviceById.get(sel.serviceId);
      const price = priceByServiceId.get(sel.serviceId);
      if (!svc || !price) {
        throw new Error(`No ${currency} price configured for selected service.`);
      }

      projectTypesSet.add(svc.serviceType || 'other');

      const pkgQty = svc.isQuantifiable
        ? Math.max(1, Math.min(100, Math.floor(sel.quantity ?? 1)))
        : 1;
      const pkgLineTotal = price.amountMinor * pkgQty;

      const pkgFeatures = allFeatureRows.filter((f) => f.serviceId === svc.id);
      const selectedSet = new Set<number>(
        sel.selectedFeatureIds !== undefined
          ? sel.selectedFeatureIds
          : pkgFeatures.filter((f) => f.isIncludedByDefault || f.isRequired).map((f) => f.id),
      );

      const includedNames: string[] = [];
      const removedNames: string[] = [];
      const extraFeatureItems: CalculatedLineItem[] = [];

      for (const feat of pkgFeatures) {
        const isSelected = feat.isRequired || selectedSet.has(feat.id);
        const featUnitMinor = currency === 'NGN' ? feat.ngnAmountMinor : feat.usdAmountMinor;

        if (isSelected) {
          const rawQty = sel.featureQuantities?.[String(feat.id)] ?? 1;
          const featQty = feat.isQuantifiable ? Math.max(1, Math.min(200, Math.floor(rawQty))) : 1;

          if (featUnitMinor > 0) {
            const featTotal = featUnitMinor * featQty;
            includedNames.push(feat.isQuantifiable && featQty > 1 ? `${feat.name} (x${featQty})` : feat.name);
            extraFeatureItems.push({
              itemKind: 'feature',
              sourceRefId: feat.id,
              title: `${svc.name}: ${feat.name}`,
              description: feat.description || 'Selected optional package feature',
              billingCycleLabel: feat.isQuantifiable ? `${featQty} ${feat.unitLabel}(s)` : 'Selected feature',
              quantity: featQty,
              unitAmountMinor: featUnitMinor,
              lineTotalMinor: featTotal,
              currency,
              metadata: {
                serviceId: svc.id,
                featureId: feat.id,
              },
            });
            catalogueSubtotalMinor += featTotal;
          } else {
            includedNames.push(feat.name);
          }
        } else if (feat.isIncludedByDefault && !feat.isRequired) {
          removedNames.push(feat.name);
        }
      }

      items.push({
        itemKind: 'package',
        sourceRefId: svc.id,
        title: svc.name,
        description:
          includedNames.length > 0
            ? `${svc.summary} | Features: ${includedNames.join(', ')}`
            : svc.summary,
        billingCycleLabel: svc.deliveryTimeline,
        quantity: pkgQty,
        unitAmountMinor: price.amountMinor,
        lineTotalMinor: pkgLineTotal,
        currency,
        metadata: {
          serviceType: svc.serviceType,
          deliveryTimeline: svc.deliveryTimeline,
          includedFeatures: includedNames,
          removedOptionalFeatures: removedNames,
        },
      });
      catalogueSubtotalMinor += pkgLineTotal;

      for (const fItem of extraFeatureItems) {
        items.push(fItem);
      }
    }
  }

  // 2. Global Add-ons (with quantity support)
  if (addonSelections.length > 0) {
    const addonIds = Array.from(new Set(addonSelections.map((a) => a.addonId)));
    const addonRows = await db
      .select()
      .from(serviceAddons)
      .where(and(inArray(serviceAddons.id, addonIds), eq(serviceAddons.isActive, true)));

    if (addonRows.length !== addonIds.length) {
      throw new Error('One or more selected add-ons are invalid or inactive.');
    }
    const addonById = new Map(addonRows.map((a) => [a.id, a]));

    for (const sel of addonSelections) {
      const addon = addonById.get(sel.addonId);
      if (!addon) continue;
      const qty = addon.isQuantifiable
        ? Math.max(1, Math.min(200, Math.floor(sel.quantity ?? 1)))
        : 1;
      const unitMinor = currency === 'NGN' ? addon.ngnAmountMinor : addon.usdAmountMinor;
      const totalMinor = unitMinor * qty;

      items.push({
        itemKind: 'addon',
        sourceRefId: addon.id,
        title: addon.name,
        description: addon.description,
        billingCycleLabel: addon.isQuantifiable ? `${qty} ${addon.unitLabel}(s)` : 'Add-on',
        quantity: qty,
        unitAmountMinor: unitMinor,
        lineTotalMinor: totalMinor,
        currency,
        metadata: { unitLabel: addon.unitLabel },
      });
      catalogueSubtotalMinor += totalMinor;
    }
  }

  // 3. Optional Domain Registration
  if (input.domainSelection) {
    const [dom] = await db
      .select()
      .from(domainExtensions)
      .where(and(eq(domainExtensions.id, input.domainSelection.domainExtensionId), eq(domainExtensions.isActive, true)))
      .limit(1);
    if (!dom) {
      throw new Error('Selected domain extension is unavailable.');
    }
    const years = Math.max(dom.minYears, Math.min(dom.maxYears, Math.floor(input.domainSelection.years)));
    const yearlyMinor = currency === 'NGN' ? dom.ngnYearlyMinor : dom.usdYearlyMinor;
    const totalDomainMinor = yearlyMinor * years;
    const cleanDomain = (input.domainSelection.domainName || `yourdomain${dom.tld}`).trim();

    items.push({
      itemKind: 'domain',
      sourceRefId: dom.id,
      title: `Domain Registration (${cleanDomain})`,
      description: `${dom.tld} registration for ${years} year(s) — ${dom.description}`,
      billingCycleLabel: `${years} year(s)`,
      quantity: years,
      unitAmountMinor: yearlyMinor,
      lineTotalMinor: totalDomainMinor,
      currency,
      metadata: {
        tld: dom.tld,
        domainName: cleanDomain,
        durationDays: 365 * years,
        isRecurring: true,
      },
    });
    catalogueSubtotalMinor += totalDomainMinor;
  }

  const allCycles = await db.select().from(billingCycles);
  const cycleById = new Map(allCycles.map((c) => [c.id, c]));

  // 4. Optional Hosting Plan
  if (input.hostingPlanId) {
    const [plan] = await db
      .select()
      .from(hostingPlans)
      .where(and(eq(hostingPlans.id, input.hostingPlanId), eq(hostingPlans.isActive, true)))
      .limit(1);
    if (!plan) {
      throw new Error('Selected hosting plan is unavailable.');
    }
    const cycle = cycleById.get(plan.billingCycleId);
    const amount = currency === 'NGN' ? plan.ngnAmountMinor : plan.usdAmountMinor;
    items.push({
      itemKind: 'hosting',
      sourceRefId: plan.id,
      title: plan.name,
      description: `${plan.specsSummary}${plan.fairUseTerms ? ` · ${plan.fairUseTerms}` : ''}`,
      billingCycleLabel: cycle?.label ?? 'Recurring',
      quantity: 1,
      unitAmountMinor: amount,
      lineTotalMinor: amount,
      currency,
      metadata: {
        billingCycleId: plan.billingCycleId,
        durationDays: cycle?.durationDays ?? 365,
        isRecurring: true,
      },
    });
    catalogueSubtotalMinor += amount;
  }

  // 5. Optional Storage Plan
  if (input.storagePlanId) {
    const [plan] = await db
      .select()
      .from(storagePlans)
      .where(and(eq(storagePlans.id, input.storagePlanId), eq(storagePlans.isActive, true)))
      .limit(1);
    if (!plan) {
      throw new Error('Selected storage plan is unavailable.');
    }
    const cycle = cycleById.get(plan.billingCycleId);
    const amount = currency === 'NGN' ? plan.ngnAmountMinor : plan.usdAmountMinor;
    items.push({
      itemKind: 'storage',
      sourceRefId: plan.id,
      title: plan.name,
      description: `${plan.capacityLabel}${plan.fairUseTerms ? ` · ${plan.fairUseTerms}` : ''}`,
      billingCycleLabel: cycle?.label ?? 'Recurring',
      quantity: 1,
      unitAmountMinor: amount,
      lineTotalMinor: amount,
      currency,
      metadata: {
        storageType: plan.storageType,
        billingCycleId: plan.billingCycleId,
        durationDays: cycle?.durationDays ?? 30,
        isRecurring: true,
      },
    });
    catalogueSubtotalMinor += amount;
  }

  // 6. Optional Maintenance Plan
  if (input.maintenancePlanId) {
    const [plan] = await db
      .select()
      .from(maintenancePlans)
      .where(and(eq(maintenancePlans.id, input.maintenancePlanId), eq(maintenancePlans.isActive, true)))
      .limit(1);
    if (!plan) {
      throw new Error('Selected maintenance plan is unavailable.');
    }
    const cycle = cycleById.get(plan.billingCycleId);
    const amount = currency === 'NGN' ? plan.ngnAmountMinor : plan.usdAmountMinor;
    items.push({
      itemKind: 'maintenance',
      sourceRefId: plan.id,
      title: plan.name,
      description: plan.slaSummary,
      billingCycleLabel: cycle?.label ?? 'Recurring',
      quantity: 1,
      unitAmountMinor: amount,
      lineTotalMinor: amount,
      currency,
      metadata: {
        billingCycleId: plan.billingCycleId,
        durationDays: cycle?.durationDays ?? 30,
        isRecurring: true,
      },
    });
    catalogueSubtotalMinor += amount;
  }

  // 7. Optional App Publishing Services
  const pubIds = input.publishingServiceIds || [];
  if (pubIds.length > 0) {
    const pubRows = await db
      .select()
      .from(publishingServices)
      .where(and(inArray(publishingServices.id, pubIds), eq(publishingServices.isActive, true)));
    if (pubRows.length !== pubIds.length) {
      throw new Error('One or more selected app publishing services are unavailable.');
    }
    for (const pub of pubRows) {
      const feeMinor = currency === 'NGN' ? pub.serviceFeeNgnMinor : pub.serviceFeeUsdMinor;
      items.push({
        itemKind: 'publishing',
        sourceRefId: pub.id,
        title: pub.name,
        description: `${pub.description} | Note: ${pub.thirdPartyFeeNote}`,
        billingCycleLabel: 'One-time publishing',
        quantity: 1,
        unitAmountMinor: feeMinor,
        lineTotalMinor: feeMinor,
        currency,
        metadata: {
          platform: pub.platform,
          thirdPartyFeeNote: pub.thirdPartyFeeNote,
          customerOwnsAccount: pub.customerOwnsAccount,
        },
      });
      catalogueSubtotalMinor += feeMinor;
    }
  }

  // 8. Optional Workmanship / Custom Engineering Scope (default 0)
  const proposedWorkmanshipMinor = Math.max(0, Math.round(input.proposedWorkmanshipMinor ?? 0));
  if (proposedWorkmanshipMinor > 0) {
    items.push({
      itemKind: 'workmanship',
      sourceRefId: null,
      title: 'Custom Workmanship / Implementation Budget',
      description: 'Additional custom implementation scope (subject to GooxApps review).',
      billingCycleLabel: 'One-time',
      quantity: 1,
      unitAmountMinor: proposedWorkmanshipMinor,
      lineTotalMinor: proposedWorkmanshipMinor,
      currency,
      metadata: {},
    });
  }

  const discountMinor = Math.max(0, Math.min(catalogueSubtotalMinor + proposedWorkmanshipMinor, Math.round(input.discountMinor ?? 0)));
  const taxableBaseMinor = Math.max(0, catalogueSubtotalMinor + proposedWorkmanshipMinor - discountMinor);

  // 9. Applicable Taxes
  const activeTaxes = await db.select().from(taxSettings).where(eq(taxSettings.isActive, true));
  const applicableTaxes = activeTaxes.filter(
    (t) => t.appliesToCurrency === 'ALL' || t.appliesToCurrency === currency,
  );

  let taxMinor = 0;
  const appliedTaxes: Array<{
    id: number;
    name: string;
    rateBasisPoints: number;
    amountMinor: number;
  }> = [];

  for (const tax of applicableTaxes) {
    const base = tax.isCompound ? taxableBaseMinor + taxMinor : taxableBaseMinor;
    const amt = calculateTaxMinor(base, tax.rateBasisPoints);
    taxMinor += amt;
    appliedTaxes.push({
      id: tax.id,
      name: tax.name,
      rateBasisPoints: tax.rateBasisPoints,
      amountMinor: amt,
    });
  }

  return {
    currency,
    projectTypes: projectTypesSet.size > 0 ? Array.from(projectTypesSet) : ['other'],
    items,
    catalogueSubtotalMinor,
    proposedWorkmanshipMinor,
    discountMinor,
    taxMinor,
    taxSnapshot: { appliedTaxes },
    totalEstimateMinor: taxableBaseMinor + taxMinor,
  };
}
