import {
  Check,
  Download,
  FileText,
  Minus,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { apiRequest, downloadAuthorizedFile, downloadPostPdf } from '../lib/api.ts';
import { formatMoney, type CurrencyCode } from '../shared/money.ts';
import type { BootstrapData, CatalogueService } from '../types/platform.ts';

interface Props {
  bootstrap: BootstrapData | null;
  onNavigate: (path: string) => void;
}

interface PackageConfigState {
  serviceId: number;
  quantity: number;
  selectedFeatureIds: number[];
  featureQuantities: Record<string, number>;
}

interface ServerCalculation {
  currency: CurrencyCode;
  items: Array<{
    itemKind: string;
    sourceRefId: number | null;
    title: string;
    description: string;
    billingCycleLabel: string | null;
    quantity: number;
    unitAmountMinor: number;
    lineTotalMinor: number;
    currency: CurrencyCode;
  }>;
  catalogueSubtotalMinor: number;
  proposedWorkmanshipMinor: number;
  discountMinor: number;
  taxMinor: number;
  taxSnapshot: {
    appliedTaxes: Array<{ id: number; name: string; rateBasisPoints: number; amountMinor: number }>;
  };
  totalEstimateMinor: number;
}

export function QuotationGenerator({ bootstrap, onNavigate }: Props) {
  const [currency, setCurrency] = useState<CurrencyCode>('NGN');
  const [activeCategoryId, setActiveCategoryId] = useState<number | 'all'>('all');
  const [selectedPackages, setSelectedPackages] = useState<PackageConfigState[]>([]);
  const [addonQuantities, setAddonQuantities] = useState<Record<number, number>>({});
  const [includeDomain, setIncludeDomain] = useState(false);
  const [domainExtId, setDomainExtId] = useState<number | null>(null);
  const [domainName, setDomainName] = useState('');
  const [domainYears, setDomainYears] = useState(1);
  const [hostingPlanId, setHostingPlanId] = useState<number | null>(null);
  const [storagePlanId, setStoragePlanId] = useState<number | null>(null);
  const [maintenancePlanId, setMaintenancePlanId] = useState<number | null>(null);
  const [publishingIds, setPublishingIds] = useState<number[]>([]);

  // Customer Contact Form
  const [customerType, setCustomerType] = useState<'individual' | 'business'>('individual');
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [billingAddress, setBillingAddress] = useState('');
  const [projectTitle, setProjectTitle] = useState('');
  const [projectRequirements, setProjectRequirements] = useState('');

  // Live server calculation & submission state
  const [estimate, setEstimate] = useState<ServerCalculation | null>(null);
  const [calcLoading, setCalcLoading] = useState(false);
  const [calcError, setCalcError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<'pdf' | 'submit' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedQuote, setSubmittedQuote] = useState<{
    reference: string;
    accessToken: string;
    totalMinor: number;
    currency: CurrencyCode;
    email: string;
  } | null>(null);

  useEffect(() => {
    if (bootstrap) {
      setCurrency((bootstrap.company.defaultCurrency as CurrencyCode) || 'NGN');
      if (bootstrap.domains.length > 0 && !domainExtId) {
        setDomainExtId(bootstrap.domains[0].id);
      }
      if (bootstrap.services.length > 0 && selectedPackages.length === 0) {
        const first = bootstrap.services[0];
        setSelectedPackages([
          {
            serviceId: first.id,
            quantity: 1,
            selectedFeatureIds: first.features
              .filter((f) => f.isIncludedByDefault || f.isRequired)
              .map((f) => f.id),
            featureQuantities: {},
          },
        ]);
      }
    }
  }, [bootstrap]);

  const serviceById = useMemo(
    () => new Map((bootstrap?.services || []).map((s) => [s.id, s])),
    [bootstrap],
  );

  const visibleServices = useMemo(() => {
    if (!bootstrap) return [];
    if (activeCategoryId === 'all') return bootstrap.services;
    return bootstrap.services.filter((s) => s.categoryId === activeCategoryId);
  }, [bootstrap, activeCategoryId]);

  const payloadForApi = useMemo(() => {
    const addons = Object.entries(addonQuantities)
      .filter(([, qty]) => qty > 0)
      .map(([id, quantity]) => ({ addonId: Number(id), quantity }));

    return {
      currency,
      packages: selectedPackages,
      addons,
      domainSelection:
        includeDomain && domainExtId
          ? { domainExtensionId: domainExtId, domainName: domainName.trim() || undefined, years: domainYears }
          : null,
      hostingPlanId,
      storagePlanId,
      maintenancePlanId,
      publishingServiceIds: publishingIds,
      proposedWorkmanshipMinor: 0,
    };
  }, [
    currency,
    selectedPackages,
    addonQuantities,
    includeDomain,
    domainExtId,
    domainName,
    domainYears,
    hostingPlanId,
    storagePlanId,
    maintenancePlanId,
    publishingIds,
  ]);

  const hasSelection =
    selectedPackages.length > 0 ||
    Object.values(addonQuantities).some((q) => q > 0) ||
    includeDomain ||
    Boolean(hostingPlanId) ||
    Boolean(storagePlanId) ||
    Boolean(maintenancePlanId) ||
    publishingIds.length > 0;

  useEffect(() => {
    if (!bootstrap || !hasSelection) {
      setEstimate(null);
      return;
    }
    const timer = setTimeout(async () => {
      setCalcLoading(true);
      setCalcError(null);
      try {
        const calc = await apiRequest<ServerCalculation>('/api/public/estimate', {
          method: 'POST',
          body: payloadForApi,
        });
        setEstimate(calc);
      } catch (err) {
        setCalcError(err instanceof Error ? err.message : 'Unable to calculate estimate');
      } finally {
        setCalcLoading(false);
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [bootstrap, hasSelection, payloadForApi]);

  const togglePackage = (svc: CatalogueService) => {
    setSelectedPackages((prev) => {
      const exists = prev.find((p) => p.serviceId === svc.id);
      if (exists) {
        return prev.filter((p) => p.serviceId !== svc.id);
      }
      return [
        ...prev,
        {
          serviceId: svc.id,
          quantity: 1,
          selectedFeatureIds: svc.features
            .filter((f) => f.isIncludedByDefault || f.isRequired)
            .map((f) => f.id),
          featureQuantities: {},
        },
      ];
    });
  };

  const togglePackageFeature = (serviceId: number, featureId: number, isRequired: boolean) => {
    if (isRequired) return;
    setSelectedPackages((prev) =>
      prev.map((pkg) => {
        if (pkg.serviceId !== serviceId) return pkg;
        const exists = pkg.selectedFeatureIds.includes(featureId);
        return {
          ...pkg,
          selectedFeatureIds: exists
            ? pkg.selectedFeatureIds.filter((id) => id !== featureId)
            : [...pkg.selectedFeatureIds, featureId],
        };
      }),
    );
  };

  const setPackageFeatureQuantity = (serviceId: number, featureId: number, delta: number) => {
    setSelectedPackages((prev) =>
      prev.map((pkg) => {
        if (pkg.serviceId !== serviceId) return pkg;
        const curr = pkg.featureQuantities[String(featureId)] ?? 1;
        const next = Math.max(1, Math.min(200, curr + delta));
        return {
          ...pkg,
          featureQuantities: { ...pkg.featureQuantities, [String(featureId)]: next },
        };
      }),
    );
  };

  const toggleAddon = (addonId: number) => {
    setAddonQuantities((prev) => {
      const next = { ...prev };
      if (next[addonId]) {
        delete next[addonId];
      } else {
        next[addonId] = 1;
      }
      return next;
    });
  };

  const adjustAddonQty = (addonId: number, delta: number) => {
    setAddonQuantities((prev) => {
      const curr = prev[addonId] || 1;
      const nextVal = Math.max(1, Math.min(200, curr + delta));
      return { ...prev, [addonId]: nextVal };
    });
  };

  const buildCustomerPayload = () => {
    const firstPkg = selectedPackages[0] ? serviceById.get(selectedPackages[0].serviceId) : null;
    return {
      ...payloadForApi,
      customerType,
      customerName: customerName.trim(),
      customerEmail: customerEmail.trim(),
      customerPhone: customerPhone.trim(),
      companyName: companyName.trim() || null,
      billingAddress: billingAddress.trim() || null,
      projectTitle: projectTitle.trim() || firstPkg?.name || 'GooxApps Digital Service Quotation',
      projectRequirements:
        projectRequirements.trim() || 'Configured using the GooxApps Online Quotation Generator.',
      timelinePreference: firstPkg?.deliveryTimeline || 'Standard delivery',
    };
  };

  const validateBeforeAction = (): string | null => {
    if (!hasSelection) return 'Select at least one service package or infrastructure item.';
    if (customerName.trim().length < 2) return 'Enter your full name.';
    if (!customerEmail.includes('@')) return 'Enter a valid email address.';
    if (customerPhone.trim().length < 5) return 'Enter a valid phone number.';
    return null;
  };

  const handleDownloadPreviewPdf = async () => {
    const err = validateBeforeAction();
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    setActionLoading('pdf');
    try {
      await downloadPostPdf(
        '/api/public/quotations/preview-pdf',
        buildCustomerPayload(),
        `GooxApps-Quotation-${new Date().toISOString().slice(0, 10)}.pdf`,
      );
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to generate PDF quotation');
    } finally {
      setActionLoading(null);
    }
  };

  const handleSubmitQuotation = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateBeforeAction();
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    setActionLoading('submit');
    try {
      const res = await apiRequest<{
        quotation: { reference: string; totalMinor: number; currency: CurrencyCode; customerEmail: string };
        accessToken: string;
      }>('/api/public/quotations', {
        method: 'POST',
        body: buildCustomerPayload(),
      });
      setSubmittedQuote({
        reference: res.quotation.reference,
        accessToken: res.accessToken,
        totalMinor: res.quotation.totalMinor,
        currency: res.quotation.currency,
        email: res.quotation.customerEmail,
      });
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Failed to submit quotation');
    } finally {
      setActionLoading(null);
    }
  };

  if (!bootstrap) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-6">
        <div className="h-10 w-80 bg-slate-200 rounded animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 h-96 bg-slate-200 rounded-xl animate-pulse" />
          <div className="h-96 bg-slate-200 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (submittedQuote) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-6">
          <div className="space-y-2 border-b border-slate-200 pb-6">
            <div className="text-xs font-semibold text-amber-700">Quotation Submitted to GooxApps</div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Reference {submittedQuote.reference}
            </h1>
            <p className="text-sm text-slate-600">
              Your quotation has been logged for review. Download your PDF quotation below or track your invoice status anytime using your reference number and email.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-5 text-sm">
            <div>
              <div className="text-xs text-slate-500">Quotation Number</div>
              <div className="font-mono font-semibold text-slate-900 mt-1">{submittedQuote.reference}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Quoted Total</div>
              <div className="font-mono font-semibold text-slate-900 mt-1 tabular-nums">
                {formatMoney(submittedQuote.totalMinor, submittedQuote.currency)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Customer Email</div>
              <div className="font-medium text-slate-900 mt-1">{submittedQuote.email}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Access Token</div>
              <div className="font-mono text-xs text-slate-700 mt-1 break-all">{submittedQuote.accessToken}</div>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() =>
                downloadAuthorizedFile(
                  `/api/public/quotations/${encodeURIComponent(submittedQuote.reference)}/pdf?token=${encodeURIComponent(submittedQuote.accessToken)}`,
                  `${submittedQuote.reference}.pdf`,
                )
              }
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Download PDF Quotation
            </button>
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  `/track?ref=${encodeURIComponent(submittedQuote.reference)}&token=${encodeURIComponent(submittedQuote.accessToken)}`,
                )
              }
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              Track Status &amp; Invoice
            </button>
            <button
              type="button"
              onClick={() => setSubmittedQuote(null)}
              className="px-4 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg cursor-pointer"
            >
              Create Another Quote
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Focused Utility Header + Currency Switch */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 text-balance">
            GooxApps Service Quotation Generator
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Select packages, customize included or optional features, review live totals, download your PDF quotation, or submit directly — no account required.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg shrink-0 self-start">
          {(['NGN', 'USD'] as CurrencyCode[]).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCurrency(c)}
              className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                currency === c
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              {c === 'NGN' ? 'NGN (Naira)' : 'USD (Dollar)'}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Workspace: Service Selection, Feature Customization, Add-ons, Infrastructure & Contact Info */}
        <div className="lg:col-span-8 space-y-8">
          {/* 1. Service Category Filter & Packages */}
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-display text-lg font-bold text-slate-900">
                01. Select Service Categories &amp; Packages
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {selectedPackages.length} selected
              </span>
            </div>

            {/* Category Filter Tabs */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setActiveCategoryId('all')}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                  activeCategoryId === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                }`}
              >
                All Categories ({bootstrap.categories.length})
              </button>
              {bootstrap.categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategoryId(cat.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                    activeCategoryId === cat.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            {/* Packages Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {visibleServices.map((svc) => {
                const pkgConfig = selectedPackages.find((p) => p.serviceId === svc.id);
                const selected = Boolean(pkgConfig);
                const priceMinor = currency === 'NGN' ? svc.prices.NGN : svc.prices.USD;
                const catName =
                  bootstrap.categories.find((c) => c.id === svc.categoryId)?.name || 'Service';

                return (
                  <div
                    key={svc.id}
                    className={`bg-white rounded-xl border p-5 transition-colors flex flex-col justify-between gap-4 ${
                      selected ? 'border-amber-600 ring-1 ring-amber-600' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs text-slate-500">
                            {catName} · {svc.deliveryTimeline}
                          </div>
                          <h3 className="font-display text-base font-bold text-slate-900 mt-0.5">
                            {svc.name}
                          </h3>
                        </div>
                        <div className="font-mono text-sm font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {priceMinor !== null ? formatMoney(priceMinor, currency) : 'N/A'}
                        </div>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{svc.summary}</p>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                      <span className="text-xs text-slate-500">
                        {svc.features.length} customizable features
                      </span>
                      <button
                        type="button"
                        onClick={() => togglePackage(svc)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                          selected
                            ? 'bg-amber-600 text-white hover:bg-amber-700'
                            : 'bg-slate-900 text-white hover:bg-slate-800'
                        }`}
                      >
                        {selected ? (
                          <>
                            <Check className="w-3.5 h-3.5" /> Selected
                          </>
                        ) : (
                          'Select Package'
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 2. Package Feature Customization */}
          {selectedPackages.length > 0 && (
            <section className="space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900">
                02. Customize Selected Package Features
              </h2>
              <div className="space-y-4">
                {selectedPackages.map((pkg) => {
                  const svc = serviceById.get(pkg.serviceId);
                  if (!svc) return null;

                  return (
                    <div key={svc.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-3">
                        <div>
                          <h3 className="font-display text-base font-bold text-slate-900">{svc.name}</h3>
                          <p className="text-xs text-slate-500">
                            Toggle optional features on/off or adjust quantities. Core deliverables are included.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => togglePackage(svc)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-rose-700 hover:text-rose-900 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Remove Package
                        </button>
                      </div>

                      <div className="divide-y divide-slate-100">
                        {svc.features.map((feat) => {
                          const isSelected = feat.isRequired || pkg.selectedFeatureIds.includes(feat.id);
                          const unitPrice = currency === 'NGN' ? feat.ngnAmountMinor : feat.usdAmountMinor;
                          const qty = pkg.featureQuantities[String(feat.id)] ?? 1;

                          return (
                            <div
                              key={feat.id}
                              className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <label className="flex items-start gap-3 cursor-pointer flex-1">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  disabled={feat.isRequired}
                                  onChange={() =>
                                    togglePackageFeature(svc.id, feat.id, feat.isRequired)
                                  }
                                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-600"
                                />
                                <div>
                                  <div className="text-sm font-medium text-slate-900">
                                    {feat.name}
                                    {feat.isRequired && (
                                      <span className="ml-2 text-xs text-slate-500 font-normal">
                                        (Core Included)
                                      </span>
                                    )}
                                  </div>
                                  {feat.description && (
                                    <div className="text-xs text-slate-500">{feat.description}</div>
                                  )}
                                </div>
                              </label>

                              <div className="flex items-center gap-4 shrink-0 pl-7 sm:pl-0">
                                {feat.isQuantifiable && isSelected && (
                                  <div className="flex items-center border border-slate-200 rounded-lg">
                                    <button
                                      type="button"
                                      onClick={() => setPackageFeatureQuantity(svc.id, feat.id, -1)}
                                      className="p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
                                      aria-label="Decrease quantity"
                                    >
                                      <Minus className="w-3.5 h-3.5" />
                                    </button>
                                    <span className="px-2.5 text-xs font-mono tabular-nums">
                                      {qty} {feat.unitLabel}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setPackageFeatureQuantity(svc.id, feat.id, 1)}
                                      className="p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
                                      aria-label="Increase quantity"
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}

                                <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums min-w-[90px] text-right">
                                  {unitPrice === 0
                                    ? 'Included'
                                    : formatMoney(unitPrice * (isSelected ? qty : 1), currency)}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 3. Optional Add-ons (with Quantity Controls) */}
          <section className="space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              03. Optional Add-on Services
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {bootstrap.addons.map((addon) => {
                const qty = addonQuantities[addon.id] || 0;
                const active = qty > 0;
                const unitPrice = currency === 'NGN' ? addon.ngnAmountMinor : addon.usdAmountMinor;

                return (
                  <div
                    key={addon.id}
                    className={`bg-white border rounded-xl p-4 flex flex-col justify-between gap-3 ${
                      active ? 'border-amber-600 ring-1 ring-amber-600' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">{addon.name}</h3>
                        <p className="text-xs text-slate-600 mt-1">{addon.description}</p>
                      </div>
                      <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                        {formatMoney(unitPrice, currency)}
                        {addon.isQuantifiable ? ` / ${addon.unitLabel}` : ''}
                      </span>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => toggleAddon(addon.id)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                          active
                            ? 'bg-amber-600 text-white hover:bg-amber-700'
                            : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                        }`}
                      >
                        {active ? 'Added' : 'Add Service'}
                      </button>

                      {active && addon.isQuantifiable && (
                        <div className="flex items-center border border-slate-200 rounded-lg">
                          <button
                            type="button"
                            onClick={() => adjustAddonQty(addon.id, -1)}
                            className="p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="px-2.5 text-xs font-mono tabular-nums">
                            {qty} {addon.unitLabel}
                          </span>
                          <button
                            type="button"
                            onClick={() => adjustAddonQty(addon.id, 1)}
                            className="p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 4. Domain, Hosting, Storage, Maintenance & App Publishing */}
          <section className="space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              04. Domain, Hosting, Storage, Maintenance &amp; App Publishing
            </h2>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              {/* Domain */}
              <div className="space-y-3 border-b border-slate-100 pb-4">
                <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeDomain}
                    onChange={(e) => setIncludeDomain(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-amber-600"
                  />
                  Include Domain Name Registration
                </label>
                {includeDomain && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pl-6">
                    <input
                      type="text"
                      value={domainName}
                      onChange={(e) => setDomainName(e.target.value)}
                      placeholder="e.g. yourbusiness.com"
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <select
                      value={domainExtId || ''}
                      onChange={(e) => setDomainExtId(Number(e.target.value))}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {bootstrap.domains.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.tld} —{' '}
                          {formatMoney(currency === 'NGN' ? d.ngnYearlyMinor : d.usdYearlyMinor, currency)}/yr
                        </option>
                      ))}
                    </select>
                    <select
                      value={domainYears}
                      onChange={(e) => setDomainYears(Number(e.target.value))}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {[1, 2, 3, 4, 5].map((yr) => (
                        <option key={yr} value={yr}>
                          {yr} Year{yr > 1 ? 's' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Hosting, Storage & Maintenance Selectors */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Cloud Hosting Plan
                  </label>
                  <select
                    value={hostingPlanId ?? ''}
                    onChange={(e) => setHostingPlanId(e.target.value ? Number(e.target.value) : null)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None</option>
                    {bootstrap.hostingPlans.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name} ({formatMoney(currency === 'NGN' ? h.ngnAmountMinor : h.usdAmountMinor, currency)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Cloud Storage / Backups
                  </label>
                  <select
                    value={storagePlanId ?? ''}
                    onChange={(e) => setStoragePlanId(e.target.value ? Number(e.target.value) : null)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None</option>
                    {bootstrap.storagePlans.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({formatMoney(currency === 'NGN' ? s.ngnAmountMinor : s.usdAmountMinor, currency)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Maintenance Plan
                  </label>
                  <select
                    value={maintenancePlanId ?? ''}
                    onChange={(e) =>
                      setMaintenancePlanId(e.target.value ? Number(e.target.value) : null)
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None</option>
                    {bootstrap.maintenancePlans.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({formatMoney(currency === 'NGN' ? m.ngnAmountMinor : m.usdAmountMinor, currency)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* App Publishing */}
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  Optional App Store Publishing Services
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {bootstrap.publishingServices.map((pub) => {
                    const checked = publishingIds.includes(pub.id);
                    const fee = currency === 'NGN' ? pub.serviceFeeNgnMinor : pub.serviceFeeUsdMinor;
                    return (
                      <label
                        key={pub.id}
                        className={`p-3 rounded-lg border text-xs cursor-pointer flex items-start gap-2.5 ${
                          checked ? 'border-amber-600 bg-amber-50/40' : 'border-slate-200'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setPublishingIds((prev) =>
                              prev.includes(pub.id)
                                ? prev.filter((id) => id !== pub.id)
                                : [...prev, pub.id],
                            )
                          }
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-amber-600"
                        />
                        <div>
                          <div className="font-semibold text-slate-900">{pub.name}</div>
                          <div className="font-mono text-slate-700 mt-0.5">{formatMoney(fee, currency)}</div>
                          <div className="text-slate-500 mt-1">{pub.thirdPartyFeeNote}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* 5. Customer Information Form */}
          <section className="space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              05. Customer &amp; Billing Information
            </h2>
            <form onSubmit={handleSubmitQuotation} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-3">
                {(['individual', 'business'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setCustomerType(t)}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                      customerType === t
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    {t === 'individual' ? 'Individual Client' : 'Company / Organization'}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Jane Doe"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder="client@company.com"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone / WhatsApp Number *
                  </label>
                  <input
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="+234 800 000 0000"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Company Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="Acme Enterprises Ltd."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Project Name / Reference Note (Optional)
                  </label>
                  <input
                    type="text"
                    value={projectTitle}
                    onChange={(e) => setProjectTitle(e.target.value)}
                    placeholder="e.g. Company Storefront & Mobile App"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Billing Address (Optional)
                  </label>
                  <input
                    type="text"
                    value={billingAddress}
                    onChange={(e) => setBillingAddress(e.target.value)}
                    placeholder="Street, City, Country"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Additional Project Notes (Optional)
                  </label>
                  <textarea
                    rows={3}
                    value={projectRequirements}
                    onChange={(e) => setProjectRequirements(e.target.value)}
                    placeholder="Describe any specific integration, design, or timeline preferences..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {formError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg">
                  {formError}
                </div>
              )}

              <div className="flex flex-wrap gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleDownloadPreviewPdf}
                  disabled={actionLoading !== null || !hasSelection}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  {actionLoading === 'pdf' ? 'Generating PDF...' : 'Download PDF Quotation'}
                </button>
                <button
                  type="submit"
                  disabled={actionLoading !== null || !hasSelection}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  {actionLoading === 'submit' ? 'Submitting...' : 'Submit Quotation to GooxApps'}
                </button>
              </div>
            </form>
          </section>
        </div>

        {/* Right Sticky Summary Sidebar: Live Server-Recalculated Quotation Preview */}
        <aside className="lg:col-span-4 lg:sticky lg:top-24 bg-slate-900 text-white rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div>
              <div className="text-xs font-semibold text-amber-400">Live Quotation Preview</div>
              <div className="font-display text-lg font-bold mt-0.5">GooxApps Summary</div>
            </div>
            <span className="font-mono text-xs text-slate-300">{currency}</span>
          </div>

          {!hasSelection ? (
            <p className="text-xs text-slate-400">
              Select at least one service package or infrastructure item on the left to calculate pricing.
            </p>
          ) : calcLoading && !estimate ? (
            <div className="space-y-2 py-4">
              <div className="h-4 bg-slate-800 rounded animate-pulse" />
              <div className="h-4 bg-slate-800 rounded animate-pulse w-3/4" />
            </div>
          ) : calcError ? (
            <div className="p-3 bg-rose-950/60 border border-rose-800 text-rose-200 text-xs rounded-lg">
              {calcError}
            </div>
          ) : estimate ? (
            <>
              <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1 divide-y divide-slate-800">
                {estimate.items.map((item, idx) => (
                  <div key={`${item.itemKind}-${idx}`} className="pt-2.5 first:pt-0 flex justify-between gap-3 text-xs">
                    <div>
                      <div className="font-medium text-white">
                        {item.title}
                        {item.quantity > 1 ? ` × ${item.quantity}` : ''}
                      </div>
                      <div className="text-slate-400 mt-0.5">{item.billingCycleLabel}</div>
                    </div>
                    <div className="font-mono font-semibold text-amber-300 tabular-nums shrink-0">
                      {formatMoney(item.lineTotalMinor, item.currency)}
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-slate-800 pt-4 space-y-2 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(estimate.catalogueSubtotalMinor, estimate.currency)}
                  </span>
                </div>
                {estimate.discountMinor > 0 && (
                  <div className="flex justify-between text-emerald-400">
                    <span>Discount</span>
                    <span className="font-mono tabular-nums">
                      -{formatMoney(estimate.discountMinor, estimate.currency)}
                    </span>
                  </div>
                )}
                {estimate.taxSnapshot.appliedTaxes.map((tx) => (
                  <div key={tx.id} className="flex justify-between text-slate-300">
                    <span>{tx.name}</span>
                    <span className="font-mono tabular-nums">
                      {formatMoney(tx.amountMinor, estimate.currency)}
                    </span>
                  </div>
                ))}
                <div className="border-t border-slate-700 pt-3 flex justify-between items-baseline">
                  <span className="font-display text-sm font-bold text-white">Total Quotation</span>
                  <span className="font-mono text-xl font-bold text-amber-400 tabular-nums">
                    {formatMoney(estimate.totalEstimateMinor, estimate.currency)}
                  </span>
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  onClick={handleDownloadPreviewPdf}
                  disabled={actionLoading !== null}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-900 bg-white hover:bg-slate-100 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-4 h-4" />
                  {actionLoading === 'pdf' ? 'Generating PDF...' : 'Download PDF Quotation'}
                </button>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Fixed catalogue pricing enforced. Enter your contact details below to generate a PDF or submit to GooxApps.
                </p>
              </div>
            </>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
