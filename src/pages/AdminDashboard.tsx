import {
  Check,
  Copy,
  Download,
  FileText,
  Layers,
  LayoutDashboard,
  Package,
  Plus,
  Receipt,
  Settings,
  Shield,
  Sliders,
  Trash2,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest, downloadAuthorizedFile } from '../lib/api.ts';
import { formatMoney, majorToMinor, minorToMajor, type CurrencyCode } from '../shared/money.ts';
import type {
  BootstrapData,
  CatalogueService,
  PackageFeature,
  ServiceAddon,
  ServiceCategory,
} from '../types/platform.ts';

interface Props {
  bootstrap: BootstrapData | null;
  onBootstrapRefresh: () => Promise<void>;
  onNavigate: (path: string) => void;
}

type AdminTab =
  | 'overview'
  | 'services'
  | 'packages'
  | 'addons'
  | 'quotations'
  | 'invoices'
  | 'payments'
  | 'settings';

export function AdminDashboard({ bootstrap, onBootstrapRefresh, onNavigate }: Props) {
  const {
    profile,
    idToken,
    loading: authLoading,
    signInWithGoogle,
    logout,
    hasSuperAdminInSystem,
    claimInitialAdmin,
    isStaff,
  } = useAuth();

  const [tab, setTab] = useState<AdminTab>('overview');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Admin datasets
  const [overview, setOverview] = useState<{
    metrics: Record<string, number>;
    checklist: Record<string, boolean>;
    recentAuditLogs: Array<{ id: number; actorEmail: string; action: string; summary: string; createdAt: string }>;
  } | null>(null);

  const [catalogue, setCatalogue] = useState<{
    categories: ServiceCategory[];
    services: CatalogueService[];
    addons: ServiceAddon[];
    domains: BootstrapData['domains'];
    hostingPlans: BootstrapData['hostingPlans'];
    storagePlans: BootstrapData['storagePlans'];
    maintenancePlans: BootstrapData['maintenancePlans'];
    publishingServices: BootstrapData['publishingServices'];
  } | null>(null);

  const [quotations, setQuotations] = useState<
    Array<{
      id: number;
      reference: string;
      customerName: string | null;
      customerEmail: string;
      customerPhone: string;
      companyName: string | null;
      projectTitle: string;
      currency: CurrencyCode;
      status: string;
      catalogueSubtotalMinor: number;
      proposedWorkmanshipMinor: number;
      approvedWorkmanshipMinor: number | null;
      discountMinor: number;
      taxMinor: number;
      totalMinor: number;
      adminNotes: string | null;
      createdAt: string;
      linkedInvoice?: { id: number; reference: string; status: string } | null;
      items: Array<{ id: number; title: string; quantity: number; lineTotalMinor: number; currency: CurrencyCode }>;
    }>
  >([]);

  const [finance, setFinance] = useState<{
    invoices: Array<{
      id: number;
      reference: string;
      customerEmail: string;
      currency: CurrencyCode;
      status: string;
      totalMinor: number;
      amountPaidMinor: number;
      dueDate: string;
      createdAt: string;
    }>;
    payments: Array<{
      id: number;
      reference: string;
      txRef: string;
      providerTxId: string | null;
      invoiceId: number;
      currency: CurrencyCode;
      amountMinor: number;
      paymentMethod: string;
      status: string;
      createdAt: string;
    }>;
    receipts: Array<{
      id: number;
      receiptNumber: string;
      paymentId: number;
      invoiceId: number;
      currency: CurrencyCode;
      amountMinor: number;
      issuedAt: string;
    }>;
  } | null>(null);

  const [settingsData, setSettingsData] = useState<{
    company: BootstrapData['company'];
    taxes: BootstrapData['taxSettings'];
    flutterwaveConfig: { hasSecretKey: boolean; hasPublicKey: boolean; hasWebhookHash: boolean };
  } | null>(null);

  const [peopleData, setPeopleData] = useState<{
    users: Array<{ id: number; email: string; fullName: string | null; role: string }>;
  } | null>(null);

  // Forms: Categories ("Services")
  const [newCat, setNewCat] = useState({ name: '', description: '', sortOrder: 10 });
  const [editingCat, setEditingCat] = useState<ServiceCategory | null>(null);

  // Forms: Packages
  const [newPkg, setNewPkg] = useState({
    categoryId: 0,
    name: '',
    serviceType: 'website',
    summary: '',
    deliveryTimeline: '2-3 weeks',
    ngnMajor: '350000',
    usdMajor: '300',
  });
  const [editingPkg, setEditingPkg] = useState<{
    id: number;
    categoryId: number;
    name: string;
    summary: string;
    deliveryTimeline: string;
    ngnMajor: string;
    usdMajor: string;
    isActive: boolean;
  } | null>(null);
  const [expandedPkgId, setExpandedPkgId] = useState<number | null>(null);
  const [newFeature, setNewFeature] = useState({
    name: '',
    description: '',
    isIncludedByDefault: true,
    isRequired: false,
    isQuantifiable: false,
    unitLabel: 'unit',
    ngnMajor: '0',
    usdMajor: '0',
  });

  // Forms: Add-ons
  const [newAddon, setNewAddon] = useState({
    name: '',
    description: '',
    isQuantifiable: false,
    unitLabel: 'item',
    ngnMajor: '50000',
    usdMajor: '45',
  });
  const [editingAddon, setEditingAddon] = useState<{
    id: number;
    name: string;
    description: string;
    isQuantifiable: boolean;
    unitLabel: string;
    ngnMajor: string;
    usdMajor: string;
    isActive: boolean;
  } | null>(null);

  // Forms: Quotations Review & Payment Links
  const [quoteEdits, setQuoteEdits] = useState<
    Record<number, { discountMajor: string; adminNotes: string; dueDays: string }>
  >({});
  const [issuedLinks, setIssuedLinks] = useState<Record<number, string>>({});

  // Forms: Settings
  const [companyForm, setCompanyForm] = useState<BootstrapData['company'] | null>(null);

  const loadAll = useCallback(async () => {
    if (!idToken || !isStaff) return;
    setError(null);
    try {
      const [ov, cat, qRes, fin, setRes, ppl] = await Promise.all([
        apiRequest<typeof overview>('/api/admin/overview', { token: idToken }),
        apiRequest<typeof catalogue>('/api/admin/catalogue', { token: idToken }),
        apiRequest<{ quotations: typeof quotations }>('/api/admin/quotations', { token: idToken }),
        apiRequest<typeof finance>('/api/admin/finance', { token: idToken }),
        apiRequest<typeof settingsData>('/api/admin/settings', { token: idToken }),
        apiRequest<typeof peopleData>('/api/admin/people', { token: idToken }),
      ]);
      setOverview(ov);
      setCatalogue(cat);
      setQuotations(qRes.quotations);
      setFinance(fin);
      setSettingsData(setRes);
      setPeopleData(ppl);
      if (setRes?.company) setCompanyForm(setRes.company);
      if (cat?.categories.length && !newPkg.categoryId) {
        setNewPkg((prev) => ({ ...prev, categoryId: cat.categories[0].id }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load admin data');
    }
  }, [idToken, isStaff]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const copyLink = async (key: string, val: string) => {
    await navigator.clipboard.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  if (authLoading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center text-sm text-slate-600">
        Verifying GooxApps administrator session...
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="max-w-md mx-auto px-4 py-16">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-5">
          <div className="mx-auto w-12 h-12 rounded-xl bg-slate-900 text-amber-400 flex items-center justify-center">
            <Shield className="w-6 h-6" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900">
              GooxApps Admin Sign-In
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Sign in with your authorized Google account to manage GooxApps services, packages, quotations, invoices, and payments.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            className="w-full px-5 py-3 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  if (!isStaff) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-5">
          <h1 className="font-display text-xl font-bold text-slate-900">
            Administrator Access Required
          </h1>
          <p className="text-sm text-slate-600">
            Signed in as <strong>{profile.email}</strong> (role: <span className="font-mono">{profile.role}</span>).
          </p>
          {!hasSuperAdminInSystem ? (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg space-y-3">
              <p className="text-xs text-amber-900">
                No Super Administrator has been claimed yet. Claim initial administrator ownership for this workspace to unlock the GooxApps dashboard.
              </p>
              <button
                type="button"
                onClick={() => void claimInitialAdmin()}
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer"
              >
                Claim Initial Super Administrator
              </button>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Ask an existing GooxApps Super Administrator to assign your account an Admin or Finance role.
            </p>
          )}
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
            >
              Return to Quote Generator
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="px-4 py-2 text-xs font-semibold text-rose-700 border border-rose-200 rounded-lg cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const navTabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'services', label: 'Services', icon: <Layers className="w-4 h-4" /> },
    { id: 'packages', label: 'Packages', icon: <Package className="w-4 h-4" /> },
    { id: 'addons', label: 'Add-ons', icon: <Sliders className="w-4 h-4" /> },
    { id: 'quotations', label: 'Quotations', icon: <FileText className="w-4 h-4" /> },
    { id: 'invoices', label: 'Invoices', icon: <Receipt className="w-4 h-4" /> },
    { id: 'payments', label: 'Payments', icon: <Check className="w-4 h-4" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
  ];

  const refreshEverything = async (msg: string) => {
    setNotice(msg);
    await Promise.all([loadAll(), onBootstrapRefresh()]);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="flex flex-col lg:flex-row gap-8 items-start">
        {/* Admin Sidebar */}
        <aside className="w-full lg:w-64 shrink-0 bg-slate-900 text-white rounded-xl p-4 space-y-4">
          <div className="px-2 pb-3 border-b border-slate-800">
            <div className="text-xs font-semibold text-amber-400">GooxApps Admin</div>
            <div className="text-xs text-slate-300 truncate mt-0.5">{profile.email}</div>
          </div>

          <nav className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-1 gap-1">
            {navTabs.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setNotice(null);
                  setError(null);
                }}
                className={`flex items-center gap-2.5 px-3 py-2.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer text-left ${
                  tab === item.id
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={() => void logout()}
            className="w-full px-3 py-2 text-xs font-medium text-slate-400 hover:text-white border border-slate-800 rounded-lg cursor-pointer"
          >
            Sign Out
          </button>
        </aside>

        {/* Main Admin Workspace */}
        <div className="flex-1 w-full space-y-6">
          {notice && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-lg">
              {notice}
            </div>
          )}
          {error && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg">
              {error}
            </div>
          )}

          {/* 1. OVERVIEW */}
          {tab === 'overview' && overview && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">Admin Overview</h1>
                <p className="text-xs text-slate-500 mt-1">
                  Live database metrics from Cloud SQL PostgreSQL.
                </p>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Service Categories</div>
                  <div className="font-mono text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                    {overview.metrics.activeServicesCount}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Active Packages</div>
                  <div className="font-mono text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                    {overview.metrics.activePackagesCount}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Quotations</div>
                  <div className="font-mono text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                    {overview.metrics.totalQuotations}
                  </div>
                  <div className="text-xs text-amber-700 mt-0.5 tabular-nums">
                    {overview.metrics.pendingQuotationsCount} awaiting review
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Verified Revenue (NGN / USD)</div>
                  <div className="font-mono text-sm font-bold text-slate-900 mt-1 tabular-nums">
                    {formatMoney(overview.metrics.revenueNgnMinor, 'NGN')}
                  </div>
                  <div className="font-mono text-xs text-slate-600 tabular-nums">
                    {formatMoney(overview.metrics.revenueUsdMinor, 'USD')}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h2 className="font-display text-sm font-bold text-slate-900">Gateway Readiness</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="font-semibold text-slate-900">Flutterwave Secret Key</div>
                    <div className="text-slate-600 mt-1">
                      {overview.checklist.flutterwaveLiveConfigured
                        ? 'Configured (Server API active)'
                        : 'Missing FLUTTERWAVE_SECRET_KEY'}
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="font-semibold text-slate-900">Flutterwave Webhook Hash</div>
                    <div className="text-slate-600 mt-1">
                      {overview.checklist.flutterwaveWebhookConfigured
                        ? 'Configured'
                        : 'Missing FLUTTERWAVE_WEBHOOK_HASH'}
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="font-semibold text-slate-900">Email SMTP Dispatch</div>
                    <div className="text-slate-600 mt-1">
                      {overview.checklist.smtpConfigured ? 'Configured' : 'Optional SMTP not set'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h2 className="font-display text-sm font-bold text-slate-900">Recent Audit Activity</h2>
                {overview.recentAuditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">No activity recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {overview.recentAuditLogs.slice(0, 10).map((log) => (
                      <div key={log.id} className="py-2 flex justify-between gap-4">
                        <div>
                          <span className="font-mono font-semibold text-slate-900">{log.action}</span>
                          <span className="text-slate-600 ml-2">{log.summary}</span>
                        </div>
                        <span className="text-slate-400 font-mono shrink-0">
                          {log.createdAt.slice(0, 10)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. SERVICES (Categories CRUD) */}
          {tab === 'services' && catalogue && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">Service Categories</h1>
                <p className="text-xs text-slate-500 mt-1">
                  Create, edit, activate, deactivate, or delete GooxApps service categories.
                </p>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/api/admin/categories', {
                      method: 'POST',
                      token: idToken,
                      body: newCat,
                    });
                    setNewCat({ name: '', description: '', sortOrder: catalogue.categories.length + 1 });
                    await refreshEverything('Service category created.');
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Create failed');
                  }
                }}
                className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
              >
                <div className="md:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Category Name</label>
                  <input
                    required
                    value={newCat.name}
                    onChange={(e) => setNewCat((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. SaaS Platform"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-6">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
                  <input
                    required
                    value={newCat.description}
                    onChange={(e) => setNewCat((p) => ({ ...p, description: e.target.value }))}
                    placeholder="Brief scope summary"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Service
                  </button>
                </div>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {catalogue.categories.map((cat) => (
                  <div key={cat.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    {editingCat?.id === cat.id ? (
                      <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          value={editingCat.name}
                          onChange={(e) => setEditingCat({ ...editingCat, name: e.target.value })}
                          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                        />
                        <input
                          value={editingCat.description}
                          onChange={(e) => setEditingCat({ ...editingCat, description: e.target.value })}
                          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg sm:col-span-2"
                        />
                      </div>
                    ) : (
                      <div>
                        <div className="text-sm font-bold text-slate-900">
                          {cat.name}{' '}
                          <span className="text-xs font-normal text-slate-500">
                            · {cat.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600">{cat.description}</div>
                      </div>
                    )}

                    <div className="flex items-center gap-2 shrink-0">
                      {editingCat?.id === cat.id ? (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/admin/categories/${cat.id}`, {
                                method: 'PUT',
                                token: idToken,
                                body: { name: editingCat.name, description: editingCat.description },
                              });
                              setEditingCat(null);
                              await refreshEverything('Service category updated.');
                            }}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 rounded-lg cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCat(null)}
                            className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg cursor-pointer"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setEditingCat(cat)}
                            className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/admin/categories/${cat.id}`, {
                                method: 'PUT',
                                token: idToken,
                                body: { isActive: !cat.isActive },
                              });
                              await refreshEverything('Category status updated.');
                            }}
                            className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                          >
                            {cat.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiRequest(`/api/admin/categories/${cat.id}`, {
                                  method: 'DELETE',
                                  token: idToken,
                                });
                                await refreshEverything('Category deleted.');
                              } catch (err) {
                                setError(err instanceof Error ? err.message : 'Delete failed');
                              }
                            }}
                            className="p-1.5 text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer"
                            aria-label="Delete category"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. PACKAGES & PACKAGE FEATURES CRUD */}
          {tab === 'packages' && catalogue && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Packages &amp; Customizable Features
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Manage fixed NGN &amp; USD package prices and per-package optional/quantifiable features.
                </p>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/api/admin/services', {
                      method: 'POST',
                      token: idToken,
                      body: {
                        categoryId: newPkg.categoryId || catalogue.categories[0]?.id,
                        name: newPkg.name,
                        serviceType: newPkg.serviceType,
                        summary: newPkg.summary,
                        deliveryTimeline: newPkg.deliveryTimeline,
                        ngnAmountMinor: majorToMinor(newPkg.ngnMajor),
                        usdAmountMinor: majorToMinor(newPkg.usdMajor),
                      },
                    });
                    setNewPkg((p) => ({ ...p, name: '', summary: '' }));
                    await refreshEverything('Package created.');
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Failed to create package');
                  }
                }}
                className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
              >
                <div className="md:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Service Category</label>
                  <select
                    value={newPkg.categoryId}
                    onChange={(e) => setNewPkg((p) => ({ ...p, categoryId: Number(e.target.value) }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {catalogue.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Package Name</label>
                  <input
                    required
                    value={newPkg.name}
                    onChange={(e) => setNewPkg((p) => ({ ...p, name: e.target.value }))}
                    placeholder="Package name"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">NGN Price</label>
                  <input
                    required
                    type="number"
                    min="0"
                    value={newPkg.ngnMajor}
                    onChange={(e) => setNewPkg((p) => ({ ...p, ngnMajor: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">USD Price</label>
                  <input
                    required
                    type="number"
                    min="0"
                    value={newPkg.usdMajor}
                    onChange={(e) => setNewPkg((p) => ({ ...p, usdMajor: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    className="w-full px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    + Add Package
                  </button>
                </div>
                <div className="md:col-span-8">
                  <input
                    required
                    value={newPkg.summary}
                    onChange={(e) => setNewPkg((p) => ({ ...p, summary: e.target.value }))}
                    placeholder="Package scope summary..."
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-4">
                  <input
                    value={newPkg.deliveryTimeline}
                    onChange={(e) => setNewPkg((p) => ({ ...p, deliveryTimeline: e.target.value }))}
                    placeholder="Timeline e.g. 2-3 weeks"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </form>

              <div className="space-y-4">
                {catalogue.services.map((svc) => {
                  const isEditing = editingPkg?.id === svc.id;
                  const isExpanded = expandedPkgId === svc.id;
                  const catName =
                    catalogue.categories.find((c) => c.id === svc.categoryId)?.name || 'Service';

                  return (
                    <div key={svc.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                      {isEditing ? (
                        <div className="grid grid-cols-1 md:grid-cols-6 gap-3">
                          <input
                            value={editingPkg.name}
                            onChange={(e) => setEditingPkg({ ...editingPkg, name: e.target.value })}
                            className="md:col-span-2 px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                          <input
                            type="number"
                            value={editingPkg.ngnMajor}
                            onChange={(e) => setEditingPkg({ ...editingPkg, ngnMajor: e.target.value })}
                            className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                            placeholder="NGN"
                          />
                          <input
                            type="number"
                            value={editingPkg.usdMajor}
                            onChange={(e) => setEditingPkg({ ...editingPkg, usdMajor: e.target.value })}
                            className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                            placeholder="USD"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/admin/services/${svc.id}`, {
                                method: 'PUT',
                                token: idToken,
                                body: {
                                  name: editingPkg.name,
                                  summary: editingPkg.summary,
                                  deliveryTimeline: editingPkg.deliveryTimeline,
                                  ngnAmountMinor: majorToMinor(editingPkg.ngnMajor),
                                  usdAmountMinor: majorToMinor(editingPkg.usdMajor),
                                },
                              });
                              setEditingPkg(null);
                              await refreshEverything('Package updated.');
                            }}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 rounded-lg cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingPkg(null)}
                            className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg cursor-pointer"
                          >
                            Cancel
                          </button>
                          <input
                            value={editingPkg.summary}
                            onChange={(e) => setEditingPkg({ ...editingPkg, summary: e.target.value })}
                            className="md:col-span-6 px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div>
                            <div className="text-xs text-slate-500">
                              {catName} · {svc.deliveryTimeline} · {svc.isActive ? 'Active' : 'Inactive'}
                            </div>
                            <h3 className="font-display text-base font-bold text-slate-900">
                              {svc.name}
                            </h3>
                            <p className="text-xs text-slate-600 mt-0.5">{svc.summary}</p>
                            <div className="font-mono text-xs font-semibold text-slate-800 mt-1 tabular-nums">
                              NGN: {svc.prices.NGN !== null ? formatMoney(svc.prices.NGN, 'NGN') : 'N/A'} · USD:{' '}
                              {svc.prices.USD !== null ? formatMoney(svc.prices.USD, 'USD') : 'N/A'}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setExpandedPkgId(isExpanded ? null : svc.id)}
                              className="px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg cursor-pointer"
                            >
                              Features ({svc.features.length})
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingPkg({
                                  id: svc.id,
                                  categoryId: svc.categoryId,
                                  name: svc.name,
                                  summary: svc.summary,
                                  deliveryTimeline: svc.deliveryTimeline,
                                  ngnMajor: minorToMajor(svc.prices.NGN ?? 0),
                                  usdMajor: minorToMajor(svc.prices.USD ?? 0),
                                  isActive: svc.isActive,
                                })
                              }
                              className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/api/admin/services/${svc.id}`, {
                                  method: 'PUT',
                                  token: idToken,
                                  body: { isActive: !svc.isActive },
                                });
                                await refreshEverything('Package status updated.');
                              }}
                              className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg cursor-pointer"
                            >
                              {svc.isActive ? 'Deactivate' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/api/admin/services/${svc.id}`, {
                                  method: 'DELETE',
                                  token: idToken,
                                });
                                await refreshEverything('Package deleted.');
                              }}
                              className="p-1.5 text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      )}

                      {isExpanded && (
                        <div className="border-t border-slate-200 pt-4 space-y-3">
                          <div className="text-xs font-bold text-slate-900">
                            Customizable Package Features
                          </div>
                          <div className="divide-y divide-slate-100">
                            {svc.features.map((f: PackageFeature) => (
                              <div key={f.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                                <div>
                                  <span className="font-semibold text-slate-900">{f.name}</span>
                                  <span className="text-slate-500 ml-2">
                                    {f.isRequired
                                      ? 'Required Core'
                                      : f.isIncludedByDefault
                                        ? 'Included (Removable)'
                                        : 'Optional Add-on'}
                                    {f.isQuantifiable ? ` · Quantifiable (${f.unitLabel})` : ''}
                                  </span>
                                </div>
                                <div className="flex items-center gap-3 shrink-0">
                                  <span className="font-mono tabular-nums">
                                    {formatMoney(f.ngnAmountMinor, 'NGN')} / {formatMoney(f.usdAmountMinor, 'USD')}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await apiRequest(`/api/admin/features/${f.id}`, {
                                        method: 'DELETE',
                                        token: idToken,
                                      });
                                      await refreshEverything('Feature removed.');
                                    }}
                                    className="text-rose-700 hover:text-rose-900 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 pt-2 bg-slate-50 p-3 rounded-lg">
                            <input
                              value={newFeature.name}
                              onChange={(e) => setNewFeature((p) => ({ ...p, name: e.target.value }))}
                              placeholder="New feature name"
                              className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                            />
                            <input
                              type="number"
                              min="0"
                              value={newFeature.ngnMajor}
                              onChange={(e) => setNewFeature((p) => ({ ...p, ngnMajor: e.target.value }))}
                              placeholder="NGN"
                              className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                            />
                            <input
                              type="number"
                              min="0"
                              value={newFeature.usdMajor}
                              onChange={(e) => setNewFeature((p) => ({ ...p, usdMajor: e.target.value }))}
                              placeholder="USD"
                              className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                            />
                            <label className="flex items-center gap-1.5 text-xs text-slate-700">
                              <input
                                type="checkbox"
                                checked={newFeature.isQuantifiable}
                                onChange={(e) =>
                                  setNewFeature((p) => ({ ...p, isQuantifiable: e.target.checked }))
                                }
                              />
                              Qty?
                            </label>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!newFeature.name.trim()) return;
                                await apiRequest(`/api/admin/services/${svc.id}/features`, {
                                  method: 'POST',
                                  token: idToken,
                                  body: {
                                    name: newFeature.name,
                                    description: newFeature.description,
                                    isIncludedByDefault: newFeature.isIncludedByDefault,
                                    isRequired: newFeature.isRequired,
                                    isQuantifiable: newFeature.isQuantifiable,
                                    unitLabel: newFeature.unitLabel,
                                    ngnAmountMinor: majorToMinor(newFeature.ngnMajor),
                                    usdAmountMinor: majorToMinor(newFeature.usdMajor),
                                  },
                                });
                                setNewFeature({
                                  name: '',
                                  description: '',
                                  isIncludedByDefault: false,
                                  isRequired: false,
                                  isQuantifiable: false,
                                  unitLabel: 'unit',
                                  ngnMajor: '0',
                                  usdMajor: '0',
                                });
                                await refreshEverything('Feature added to package.');
                              }}
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg cursor-pointer"
                            >
                              Add Feature
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. ADD-ONS CRUD */}
          {tab === 'addons' && catalogue && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Optional Add-ons &amp; Infrastructure Pricing
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Create, edit, activate/deactivate, or delete optional add-ons and update domain, hosting, storage, maintenance, or publishing prices.
                </p>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiRequest('/api/admin/addons', {
                    method: 'POST',
                    token: idToken,
                    body: {
                      name: newAddon.name,
                      description: newAddon.description,
                      isQuantifiable: newAddon.isQuantifiable,
                      unitLabel: newAddon.unitLabel,
                      ngnAmountMinor: majorToMinor(newAddon.ngnMajor),
                      usdAmountMinor: majorToMinor(newAddon.usdMajor),
                    },
                  });
                  setNewAddon({
                    name: '',
                    description: '',
                    isQuantifiable: false,
                    unitLabel: 'item',
                    ngnMajor: '50000',
                    usdMajor: '45',
                  });
                  await refreshEverything('Add-on created.');
                }}
                className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
              >
                <div className="md:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Add-on Name</label>
                  <input
                    required
                    value={newAddon.name}
                    onChange={(e) => setNewAddon((p) => ({ ...p, name: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
                  <input
                    required
                    value={newAddon.description}
                    onChange={(e) => setNewAddon((p) => ({ ...p, description: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">NGN Price</label>
                  <input
                    required
                    type="number"
                    min="0"
                    value={newAddon.ngnMajor}
                    onChange={(e) => setNewAddon((p) => ({ ...p, ngnMajor: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">USD Price</label>
                  <input
                    required
                    type="number"
                    min="0"
                    value={newAddon.usdMajor}
                    onChange={(e) => setNewAddon((p) => ({ ...p, usdMajor: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    className="w-full px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg cursor-pointer"
                  >
                    + Add Add-on
                  </button>
                </div>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {catalogue.addons.map((a) => (
                  <div key={a.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    {editingAddon?.id === a.id ? (
                      <div className="flex-1 grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <input
                          value={editingAddon.name}
                          onChange={(e) => setEditingAddon({ ...editingAddon, name: e.target.value })}
                          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                        />
                        <input
                          value={editingAddon.description}
                          onChange={(e) => setEditingAddon({ ...editingAddon, description: e.target.value })}
                          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                        />
                        <input
                          type="number"
                          value={editingAddon.ngnMajor}
                          onChange={(e) => setEditingAddon({ ...editingAddon, ngnMajor: e.target.value })}
                          className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                        <input
                          type="number"
                          value={editingAddon.usdMajor}
                          onChange={(e) => setEditingAddon({ ...editingAddon, usdMajor: e.target.value })}
                          className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                      </div>
                    ) : (
                      <div>
                        <div className="text-sm font-bold text-slate-900">
                          {a.name}{' '}
                          <span className="text-xs font-normal text-slate-500">
                            · {a.isActive ? 'Active' : 'Inactive'}
                            {a.isQuantifiable ? ` · Per ${a.unitLabel}` : ''}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600">{a.description}</div>
                        <div className="font-mono text-xs font-semibold text-slate-800 mt-0.5 tabular-nums">
                          {formatMoney(a.ngnAmountMinor, 'NGN')} / {formatMoney(a.usdAmountMinor, 'USD')}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-2 shrink-0">
                      {editingAddon?.id === a.id ? (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/admin/addons/${a.id}`, {
                                method: 'PUT',
                                token: idToken,
                                body: {
                                  name: editingAddon.name,
                                  description: editingAddon.description,
                                  ngnAmountMinor: majorToMinor(editingAddon.ngnMajor),
                                  usdAmountMinor: majorToMinor(editingAddon.usdMajor),
                                },
                              });
                              setEditingAddon(null);
                              await refreshEverything('Add-on updated.');
                            }}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 rounded-lg cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingAddon(null)}
                            className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg cursor-pointer"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingAddon({
                                id: a.id,
                                name: a.name,
                                description: a.description,
                                isQuantifiable: a.isQuantifiable,
                                unitLabel: a.unitLabel,
                                ngnMajor: minorToMajor(a.ngnAmountMinor),
                                usdMajor: minorToMajor(a.usdAmountMinor),
                                isActive: a.isActive,
                              })
                            }
                            className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/admin/addons/${a.id}`, {
                                method: 'PUT',
                                token: idToken,
                                body: { isActive: !a.isActive },
                              });
                              await refreshEverything('Add-on status updated.');
                            }}
                            className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg cursor-pointer"
                          >
                            {a.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/admin/addons/${a.id}`, {
                                method: 'DELETE',
                                token: idToken,
                              });
                              await refreshEverything('Add-on deleted.');
                            }}
                            className="p-1.5 text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. QUOTATIONS REVIEW & INVOICE ISSUANCE */}
          {tab === 'quotations' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-slate-900">Quotations Inbox</h1>
                  <p className="text-xs text-slate-500 mt-1">
                    Review customer submissions, approve or reject, adjust discounts, and issue official invoices with Flutterwave payment links.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthorizedFile(
                      '/api/admin/reports/export.csv?type=quotations',
                      'gooxapps-quotations.csv',
                      idToken,
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Export CSV
                </button>
              </div>

              {quotations.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                  No customer quotations submitted yet. Quotations created in the Quote Generator will appear here.
                </div>
              ) : (
                <div className="space-y-4">
                  {quotations.map((q) => {
                    const edit = quoteEdits[q.id] || {
                      discountMajor: minorToMajor(q.discountMinor),
                      adminNotes: q.adminNotes || '',
                      dueDays: '7',
                    };
                    const paymentLink = issuedLinks[q.id];

                    return (
                      <div key={q.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-3">
                          <div>
                            <div className="text-xs font-semibold text-amber-700">
                              {q.reference} · {q.status.toUpperCase()}
                            </div>
                            <h3 className="font-display text-base font-bold text-slate-900 mt-0.5">
                              {q.projectTitle}
                            </h3>
                            <p className="text-xs text-slate-600">
                              {q.customerName || 'Client'} ({q.customerEmail} · {q.customerPhone})
                              {q.companyName ? ` · ${q.companyName}` : ''}
                            </p>
                          </div>

                          <div className="text-right">
                            <div className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                              {formatMoney(q.totalMinor, q.currency)}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                downloadAuthorizedFile(
                                  `/api/public/quotations/${encodeURIComponent(q.reference)}/pdf`,
                                  `${q.reference}.pdf`,
                                  idToken,
                                )
                              }
                              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-900 mt-1 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" /> PDF
                            </button>
                          </div>
                        </div>

                        <div className="text-xs text-slate-600 space-y-1">
                          {q.items.map((it) => (
                            <div key={it.id} className="flex justify-between">
                              <span>
                                {it.title} {it.quantity > 1 ? `× ${it.quantity}` : ''}
                              </span>
                              <span className="font-mono tabular-nums">
                                {formatMoney(it.lineTotalMinor, it.currency)}
                              </span>
                            </div>
                          ))}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-slate-100 items-end">
                          <div className="md:col-span-2">
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              Discount ({q.currency})
                            </label>
                            <input
                              type="number"
                              min="0"
                              value={edit.discountMajor}
                              onChange={(e) =>
                                setQuoteEdits((prev) => ({
                                  ...prev,
                                  [q.id]: { ...edit, discountMajor: e.target.value },
                                }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div className="md:col-span-4">
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              Admin Notes
                            </label>
                            <input
                              value={edit.adminNotes}
                              onChange={(e) =>
                                setQuoteEdits((prev) => ({
                                  ...prev,
                                  [q.id]: { ...edit, adminNotes: e.target.value },
                                }))
                              }
                              placeholder="Optional note to client"
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div className="md:col-span-6 flex flex-wrap gap-2 justify-end">
                            <button
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/api/admin/quotations/${q.id}/review`, {
                                  method: 'POST',
                                  token: idToken,
                                  body: {
                                    decision: 'approve',
                                    discountMinor: majorToMinor(edit.discountMajor),
                                    adminNotes: edit.adminNotes,
                                  },
                                });
                                await refreshEverything(`Quotation ${q.reference} approved.`);
                              }}
                              className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                            >
                              Approve Quote
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/api/admin/quotations/${q.id}/review`, {
                                  method: 'POST',
                                  token: idToken,
                                  body: {
                                    decision: 'reject',
                                    adminNotes: edit.adminNotes,
                                  },
                                });
                                await refreshEverything(`Quotation ${q.reference} rejected.`);
                              }}
                              className="px-3 py-2 text-xs font-semibold text-rose-700 border border-rose-200 hover:bg-rose-50 rounded-lg cursor-pointer"
                            >
                              Reject
                            </button>
                            {!q.linkedInvoice ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await apiRequest<{
                                    invoice: { reference: string };
                                    paymentLink: string;
                                  }>(`/api/admin/quotations/${q.id}/create-invoice`, {
                                    method: 'POST',
                                    token: idToken,
                                    body: { invoiceKind: 'invoice', dueDays: Number(edit.dueDays) || 7 },
                                  });
                                  setIssuedLinks((p) => ({ ...p, [q.id]: res.paymentLink }));
                                  await refreshEverything(
                                    `Issued official invoice ${res.invoice.reference} with payment link.`,
                                  );
                                }}
                                className="px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer"
                              >
                                Issue Official Invoice
                              </button>
                            ) : (
                              <span className="px-3 py-2 text-xs font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
                                Invoiced: {q.linkedInvoice.reference}
                              </span>
                            )}
                          </div>
                        </div>

                        {paymentLink && (
                          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="truncate font-mono text-amber-950">{paymentLink}</div>
                            <button
                              type="button"
                              onClick={() => void copyLink(`q-${q.id}`, paymentLink)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-amber-300 rounded font-semibold text-amber-900 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              {copiedKey === `q-${q.id}` ? 'Copied' : 'Copy Payment Link'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 6. INVOICES */}
          {tab === 'invoices' && finance && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-slate-900">Issued Invoices</h1>
                  <p className="text-xs text-slate-500 mt-1">
                    Manage official invoices, due dates, PDF downloads, and customer Flutterwave payment links.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthorizedFile(
                      '/api/admin/reports/export.csv?type=invoices',
                      'gooxapps-invoices.csv',
                      idToken,
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Export CSV
                </button>
              </div>

              {finance.invoices.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                  No invoices issued yet. Approve a quotation in the Quotations tab to issue an invoice.
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                        <th className="py-3 px-4 font-semibold">Invoice</th>
                        <th className="py-3 px-4 font-semibold">Customer</th>
                        <th className="py-3 px-4 font-semibold">Due Date</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                        <th className="py-3 px-4 font-semibold text-right">Total</th>
                        <th className="py-3 px-4 font-semibold text-right">Paid</th>
                        <th className="py-3 px-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {finance.invoices.map((inv) => (
                        <tr key={inv.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono font-bold text-slate-900">{inv.reference}</td>
                          <td className="py-3 px-4 text-slate-700">{inv.customerEmail}</td>
                          <td className="py-3 px-4 font-mono text-slate-600">{inv.dueDate.slice(0, 10)}</td>
                          <td className="py-3 px-4 font-semibold">{inv.status.toUpperCase()}</td>
                          <td className="py-3 px-4 font-mono text-right tabular-nums">
                            {formatMoney(inv.totalMinor, inv.currency)}
                          </td>
                          <td className="py-3 px-4 font-mono text-right tabular-nums">
                            {formatMoney(inv.amountPaidMinor, inv.currency)}
                          </td>
                          <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                downloadAuthorizedFile(
                                  `/api/public/invoices/${encodeURIComponent(inv.reference)}/pdf`,
                                  `${inv.reference}.pdf`,
                                  idToken,
                                )
                              }
                              className="px-2.5 py-1 border border-slate-200 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              PDF
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await apiRequest<{ paymentLink: string }>(
                                  `/api/admin/invoices/${inv.id}/regenerate-link`,
                                  { method: 'POST', token: idToken },
                                );
                                await copyLink(`inv-${inv.id}`, res.paymentLink);
                                setNotice(`Copied payment link for ${inv.reference}: ${res.paymentLink}`);
                              }}
                              className="px-2.5 py-1 bg-amber-50 border border-amber-200 text-amber-900 rounded hover:bg-amber-100 cursor-pointer"
                            >
                              {copiedKey === `inv-${inv.id}` ? 'Copied!' : 'Copy Pay Link'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 7. PAYMENTS */}
          {tab === 'payments' && finance && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Payments &amp; Verified Receipts
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Real Flutterwave transactions and receipts. Invoices are marked paid strictly after server-side Flutterwave verification.
                </p>
              </div>

              {finance.payments.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                  No payment transactions recorded yet.
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                        <th className="py-3 px-4 font-semibold">Reference</th>
                        <th className="py-3 px-4 font-semibold">TxRef</th>
                        <th className="py-3 px-4 font-semibold">Method</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                        <th className="py-3 px-4 font-semibold text-right">Amount</th>
                        <th className="py-3 px-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {finance.payments.map((p) => {
                        const rcpt = finance.receipts.find((r) => r.paymentId === p.id);
                        return (
                          <tr key={p.id}>
                            <td className="py-3 px-4 font-mono font-semibold">{p.reference}</td>
                            <td className="py-3 px-4 font-mono text-slate-600">{p.txRef}</td>
                            <td className="py-3 px-4">{p.paymentMethod}</td>
                            <td className="py-3 px-4 font-semibold">{p.status.toUpperCase()}</td>
                            <td className="py-3 px-4 font-mono text-right tabular-nums">
                              {formatMoney(p.amountMinor, p.currency)}
                            </td>
                            <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                              {rcpt && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadAuthorizedFile(
                                      `/api/public/receipts/${encodeURIComponent(rcpt.receiptNumber)}/pdf`,
                                      `${rcpt.receiptNumber}.pdf`,
                                      idToken,
                                    )
                                  }
                                  className="px-2.5 py-1 border border-emerald-200 bg-emerald-50 text-emerald-900 rounded cursor-pointer"
                                >
                                  Receipt PDF
                                </button>
                              )}
                              {p.status === 'successful' && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiRequest(`/api/admin/payments/${p.id}/status`, {
                                      method: 'POST',
                                      token: idToken,
                                      body: { status: 'refunded' },
                                    });
                                    await refreshEverything(`Payment ${p.reference} marked refunded.`);
                                  }}
                                  className="px-2.5 py-1 border border-rose-200 text-rose-700 rounded cursor-pointer"
                                >
                                  Mark Refunded
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 8. SETTINGS */}
          {tab === 'settings' && companyForm && settingsData && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">GooxApps Settings</h1>
                <p className="text-xs text-slate-500 mt-1">
                  Configure company branding, PDF quotation terms &amp; conditions, tax rates, and administrator roles.
                </p>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiRequest('/api/admin/company-settings', {
                    method: 'PUT',
                    token: idToken,
                    body: companyForm,
                  });
                  await refreshEverything('GooxApps settings saved.');
                }}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Brand Name</label>
                    <input
                      value={companyForm.companyName}
                      onChange={(e) => setCompanyForm({ ...companyForm, companyName: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Legal Entity Name</label>
                    <input
                      value={companyForm.legalName}
                      onChange={(e) => setCompanyForm({ ...companyForm, legalName: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Billing Email</label>
                    <input
                      type="email"
                      value={companyForm.email}
                      onChange={(e) => setCompanyForm({ ...companyForm, email: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Phone</label>
                    <input
                      value={companyForm.phone}
                      onChange={(e) => setCompanyForm({ ...companyForm, phone: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Default Currency</label>
                    <select
                      value={companyForm.defaultCurrency}
                      onChange={(e) =>
                        setCompanyForm({ ...companyForm, defaultCurrency: e.target.value as CurrencyCode })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="NGN">NGN</option>
                      <option value="USD">USD</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Quote Validity (Days)</label>
                    <input
                      type="number"
                      min="1"
                      max="180"
                      value={companyForm.quoteValidityDays}
                      onChange={(e) =>
                        setCompanyForm({ ...companyForm, quoteValidityDays: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Quotation &amp; Invoice Terms &amp; Conditions
                    </label>
                    <textarea
                      rows={4}
                      value={companyForm.termsAndConditions}
                      onChange={(e) =>
                        setCompanyForm({ ...companyForm, termsAndConditions: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Save Company Settings
                </button>
              </form>

              {/* Flutterwave Webhook & Environment Readiness */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Flutterwave V3 &amp; Webhook Configuration
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Set API keys exclusively as server environment variables (Vercel Environment Variables or AI Studio Secrets) and paste this webhook endpoint into your Flutterwave Dashboard.
                  </p>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-slate-700 mb-0.5">Webhook URL</div>
                    <div className="font-mono text-slate-900 break-all">
                      {`${window.location.origin}/api/webhooks/flutterwave`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void copyLink(
                        'fw-webhook-url',
                        `${window.location.origin}/api/webhooks/flutterwave`,
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-semibold text-slate-800 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedKey === 'fw-webhook-url' ? 'Copied' : 'Copy Webhook URL'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  {[
                    {
                      env: 'FLUTTERWAVE_SECRET_KEY',
                      ok: Boolean(bootstrap?.capabilities.flutterwave.liveConfigured),
                    },
                    {
                      env: 'FLUTTERWAVE_PUBLIC_KEY',
                      ok: Boolean(bootstrap?.capabilities.flutterwave.publicKeyConfigured),
                    },
                    {
                      env: 'FLUTTERWAVE_ENCRYPTION_KEY',
                      ok: Boolean(bootstrap?.capabilities.flutterwave.encryptionKeyConfigured),
                    },
                    {
                      env: 'FLUTTERWAVE_WEBHOOK_HASH',
                      ok: Boolean(bootstrap?.capabilities.flutterwave.webhookConfigured),
                    },
                  ].map((item) => (
                    <div
                      key={item.env}
                      className={`p-3 rounded-lg border ${
                        item.ok
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <div className="font-mono font-semibold truncate">{item.env}</div>
                      <div className="mt-1 font-medium">
                        {item.ok ? 'Configured' : 'Set in Environment Secrets'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Tax Rules */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="font-display text-base font-bold text-slate-900">Tax Configuration</h2>
                <div className="divide-y divide-slate-100 text-xs">
                  {settingsData.taxes.map((t) => (
                    <div key={t.id} className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <span className="font-semibold text-slate-900">{t.name}</span>
                        <span className="text-slate-500 ml-2">
                          · {(t.rateBasisPoints / 100).toFixed(2)}% · Currency: {t.appliesToCurrency}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/admin/taxes/${t.id}`, {
                            method: 'PUT',
                            token: idToken,
                            body: {
                              name: t.name,
                              rateBasisPoints: t.rateBasisPoints,
                              appliesToCurrency: t.appliesToCurrency,
                              isActive: !t.isActive,
                            },
                          });
                          await refreshEverything('Tax rule updated.');
                        }}
                        className={`px-3 py-1.5 font-semibold rounded-lg border cursor-pointer ${
                          t.isActive
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-slate-50 border-slate-200 text-slate-600'
                        }`}
                      >
                        {t.isActive ? 'Enabled' : 'Disabled'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Staff Roles */}
              {peopleData && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-base font-bold text-slate-900">Administrator Roles</h2>
                  <div className="divide-y divide-slate-100 text-xs">
                    {peopleData.users.map((u) => (
                      <div key={u.id} className="py-3 flex items-center justify-between gap-4">
                        <div>
                          <div className="font-semibold text-slate-900">{u.email}</div>
                          <div className="text-slate-500">{u.fullName || 'GooxApps User'}</div>
                        </div>
                        <select
                          value={u.role}
                          onChange={async (e) => {
                            try {
                              await apiRequest('/api/admin/staff/assign-role', {
                                method: 'POST',
                                token: idToken,
                                body: { userId: u.id, roleSlug: e.target.value },
                              });
                              await refreshEverything(`Updated role for ${u.email}.`);
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'Role update failed');
                            }
                          }}
                          className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="customer">customer</option>
                          <option value="staff">staff</option>
                          <option value="finance">finance</option>
                          <option value="admin">admin</option>
                          <option value="super_admin">super_admin</option>
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
