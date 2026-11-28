import { count } from 'drizzle-orm';
import { db } from './index.ts';
import {
  billingCycles,
  companySettings,
  documentTemplates,
  domainExtensions,
  hostingPlans,
  maintenancePlans,
  notificationTemplates,
  packageFeatures,
  publishingServices,
  roles,
  serviceAddons,
  serviceApplicability,
  serviceCategories,
  servicePrices,
  services,
  storagePlans,
  taxSettings,
} from './schema.ts';

let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeed().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

interface FeatureSeed {
  name: string;
  description: string;
  isIncludedByDefault: boolean;
  isRequired: boolean;
  isQuantifiable?: boolean;
  unitLabel?: string;
  ngnAmountMinor: number;
  usdAmountMinor: number;
}

interface PackageSeed {
  categorySlug: string;
  slug: string;
  name: string;
  serviceType: string;
  summary: string;
  specifications: string[];
  deliveryTimeline: string;
  isQuantifiable?: boolean;
  unitLabel?: string;
  ngnMinor: number;
  usdMinor: number;
  features: FeatureSeed[];
}

async function runSeed(): Promise<void> {
  const existingCompanies = await db.select({ value: count() }).from(companySettings);
  if ((existingCompanies[0]?.value ?? 0) === 0) {
    await db.insert(companySettings).values({
      companyName: 'GooxApps',
      legalName: 'GooxApps Digital Solutions Ltd.',
      tagline: 'Online Service Quotation & Invoice Generator',
      email: 'billing@gooxapps.com',
      phone: '+234 800 466 9277',
      websiteUrl: 'https://gooxapps.com',
      addressLine1: '14 Admiralty Way, Lekki Phase 1',
      addressLine2: 'Suite 302',
      city: 'Lagos',
      country: 'Nigeria',
      taxId: 'TIN-GOOXAPPS-001',
      registrationNumber: 'RC-GOOXAPPS',
      bankDetailsNote:
        'Pay securely online via Flutterwave (Card / Bank Transfer / USSD) using the official payment link on your invoice.',
      termsAndConditions:
        '1. Quotations remain valid until the stated validity date. 2. Scope or feature additions after approval require a revised quotation. 3. Domain registration, hosting, cloud storage, ongoing maintenance, and third-party Google Play / Apple App Store developer account fees are billed separately unless explicitly included as line items. 4. Invoices are marked paid only upon verified Flutterwave settlement.',
      defaultCurrency: 'NGN',
      defaultThemeKey: 'executive',
      allowCustomerThemeChoice: false,
      allowGuestQuotations: true,
      enableProjectTracking: true,
      enableDepositPayments: true,
      defaultDepositPercent: 50,
      autoApproveWithinCatalogue: false,
      quoteValidityDays: 14,
      renewalReminderDaysBefore: 14,
      flutterwaveTestMode: false,
      flutterwaveEnabledCurrencies: ['NGN', 'USD'],
      flutterwaveBankTransferEnabled: true,
      isDemoCompanyPlaceholder: false,
    });
  }

  const existingRoles = await db.select({ value: count() }).from(roles);
  if ((existingRoles[0]?.value ?? 0) === 0) {
    await db.insert(roles).values([
      {
        slug: 'super_admin',
        name: 'Super Administrator',
        description: 'Full access across services, packages, add-ons, quotations, invoices, payments, and settings.',
        permissions: ['*'],
      },
      {
        slug: 'admin',
        name: 'Operations Administrator',
        description: 'Manage services, packages, add-ons, quotations, invoices, and settings.',
        permissions: [
          'catalogue:manage',
          'quotations:manage',
          'invoices:manage',
          'payments:manage',
          'renewals:manage',
          'customers:read',
          'projects:manage',
          'settings:manage',
          'reports:read',
        ],
      },
      {
        slug: 'finance',
        name: 'Finance Officer',
        description: 'Manage invoices, payment verification, receipts, and tax configuration.',
        permissions: ['invoices:manage', 'payments:manage', 'renewals:manage', 'reports:read'],
      },
      {
        slug: 'staff',
        name: 'Quotation Coordinator',
        description: 'Review incoming quotations and coordinate approvals.',
        permissions: ['quotations:manage', 'projects:manage', 'renewals:manage'],
      },
    ]);
  }

  const existingTemplates = await db.select({ value: count() }).from(documentTemplates);
  if ((existingTemplates[0]?.value ?? 0) === 0) {
    await db.insert(documentTemplates).values([
      {
        themeKey: 'executive',
        name: 'GooxApps Executive (Navy & Gold)',
        description: 'Official GooxApps navy charcoal header with gold accents and itemized scope matrix.',
        accentHex: '#B45309',
        isDefault: true,
        customerSelectable: true,
        footerLegalText:
          'Official GooxApps quotation/invoice document. Prices reflect snapshot at issue time. Third-party app store developer fees are paid directly by the client to Google or Apple.',
        paymentTermsText:
          'Settle approved invoices online via the official Flutterwave payment link. Receipts are generated automatically upon verified payment confirmation.',
      },
      {
        themeKey: 'corporate',
        name: 'GooxApps Corporate',
        description: 'Structured navy corporate layout with itemized package features and totals.',
        accentHex: '#0F172A',
        isDefault: false,
        customerSelectable: true,
        footerLegalText:
          'Please reference the unique quotation or invoice number on all inquiries.',
        paymentTermsText:
          'Payment due on or before the invoice due date via Flutterwave.',
      },
      {
        themeKey: 'minimalist',
        name: 'GooxApps Clean White',
        description: 'Minimal monochrome layout with crisp hairline dividers.',
        accentHex: '#0F172A',
        isDefault: false,
        customerSelectable: true,
        footerLegalText:
          'All selected services, customizable package features, and applicable taxes are itemized above.',
        paymentTermsText:
          'Payable via Flutterwave checkout link.',
      },
      {
        themeKey: 'modern_technology',
        name: 'GooxApps Technical Spec',
        description: 'Structured technical breakdown layout.',
        accentHex: '#1E293B',
        isDefault: false,
        customerSelectable: true,
        footerLegalText:
          'Deliverables follow the approved package feature specification.',
        paymentTermsText:
          'Receipts issue strictly upon verified transaction settlement.',
      },
    ]);
  }

  const existingTaxes = await db.select({ value: count() }).from(taxSettings);
  if ((existingTaxes[0]?.value ?? 0) === 0) {
    await db.insert(taxSettings).values([
      {
        name: 'VAT (7.5%)',
        rateBasisPoints: 750,
        appliesToCurrency: 'NGN',
        isCompound: false,
        isActive: true,
        isDemoData: false,
      },
      {
        name: 'Digital Services Tax (0%)',
        rateBasisPoints: 0,
        appliesToCurrency: 'USD',
        isCompound: false,
        isActive: false,
        isDemoData: false,
      },
    ]);
  }

  const existingApplicability = await db.select({ value: count() }).from(serviceApplicability);
  if ((existingApplicability[0]?.value ?? 0) === 0) {
    await db.insert(serviceApplicability).values([
      {
        projectType: 'website',
        label: 'Website & E-commerce',
        description: 'Business websites, e-commerce storefronts, and custom web portals.',
        allowDomain: true,
        allowHosting: true,
        allowStorage: true,
        allowMaintenance: true,
        allowPlayStore: false,
        allowAppStore: false,
        allowDeveloperAssist: false,
        sortOrder: 1,
      },
      {
        projectType: 'web_app',
        label: 'Custom Web Application',
        description: 'Full-stack browser platforms, enterprise software, and SaaS systems.',
        allowDomain: true,
        allowHosting: true,
        allowStorage: true,
        allowMaintenance: true,
        allowPlayStore: false,
        allowAppStore: false,
        allowDeveloperAssist: false,
        sortOrder: 2,
      },
      {
        projectType: 'pwa',
        label: 'Progressive Web App (PWA)',
        description: 'Offline-capable installable web software with optional Play Store packaging.',
        allowDomain: true,
        allowHosting: true,
        allowStorage: true,
        allowMaintenance: true,
        allowPlayStore: true,
        allowAppStore: false,
        allowDeveloperAssist: true,
        sortOrder: 3,
      },
      {
        projectType: 'android_app',
        label: 'Android Application',
        description: 'Native Android mobile application targeting Google Play.',
        allowDomain: false,
        allowHosting: true,
        allowStorage: true,
        allowMaintenance: true,
        allowPlayStore: true,
        allowAppStore: false,
        allowDeveloperAssist: true,
        sortOrder: 4,
      },
      {
        projectType: 'ios_app',
        label: 'iOS Application',
        description: 'Native iOS mobile application targeting Apple App Store.',
        allowDomain: false,
        allowHosting: true,
        allowStorage: true,
        allowMaintenance: true,
        allowPlayStore: false,
        allowAppStore: true,
        allowDeveloperAssist: true,
        sortOrder: 5,
      },
      {
        projectType: 'other',
        label: 'UI/UX, Chrome Extensions & Custom Software',
        description: 'Interface design, browser extensions, and bespoke software systems.',
        allowDomain: true,
        allowHosting: true,
        allowStorage: true,
        allowMaintenance: true,
        allowPlayStore: false,
        allowAppStore: false,
        allowDeveloperAssist: false,
        sortOrder: 6,
      },
    ]);
  }

  const existingCycles = await db.select({ value: count() }).from(billingCycles);
  const cycleMap = new Map<string, number>();
  if ((existingCycles[0]?.value ?? 0) === 0) {
    const insertedCycles = await db
      .insert(billingCycles)
      .values([
        { slug: 'monthly', label: 'Monthly (30 days)', durationDays: 30, monthsCount: 1, sortOrder: 1 },
        { slug: 'quarterly', label: 'Quarterly (90 days)', durationDays: 90, monthsCount: 3, sortOrder: 2 },
        { slug: 'semi_annual', label: 'Semi-Annual (180 days)', durationDays: 180, monthsCount: 6, sortOrder: 3 },
        { slug: 'annual', label: 'Annual (365 days)', durationDays: 365, monthsCount: 12, sortOrder: 4 },
      ])
      .returning();
    for (const c of insertedCycles) {
      cycleMap.set(c.slug, c.id);
    }
  } else {
    const allCycles = await db.select().from(billingCycles);
    for (const c of allCycles) {
      cycleMap.set(c.slug, c.id);
    }
  }

  const existingCats = await db.select({ value: count() }).from(serviceCategories);
  if ((existingCats[0]?.value ?? 0) === 0) {
    const cats = await db
      .insert(serviceCategories)
      .values([
        {
          slug: 'basic-business-website',
          name: 'Basic Business Website',
          description: 'Clean, responsive brochure websites for startups, professionals, and small businesses.',
          sortOrder: 1,
        },
        {
          slug: 'professional-business-website',
          name: 'Professional Business Website',
          description: 'Multi-page corporate websites with CMS workflows, analytics, and lead capture.',
          sortOrder: 2,
        },
        {
          slug: 'standard-ecommerce-website',
          name: 'Standard E-commerce Website',
          description: 'Online storefront with product catalogue, shopping cart, and online payment integration.',
          sortOrder: 3,
        },
        {
          slug: 'premium-ecommerce-website',
          name: 'Premium E-commerce Website',
          description: 'High-volume multi-category commerce platform with inventory, coupons, and order tracking.',
          sortOrder: 4,
        },
        {
          slug: 'large-custom-enterprise-platform',
          name: 'Large Custom Enterprise Platform',
          description: 'Mission-critical multi-module enterprise web architecture, RBAC, and API integrations.',
          sortOrder: 5,
        },
        {
          slug: 'custom-web-applications',
          name: 'Custom Web Applications',
          description: 'Database-driven web portals, SaaS dashboards, booking systems, and client workspaces.',
          sortOrder: 6,
        },
        {
          slug: 'progressive-web-apps',
          name: 'Progressive Web Apps',
          description: 'Installable, offline-capable web applications engineered for desktop and mobile browsers.',
          sortOrder: 7,
        },
        {
          slug: 'android-applications',
          name: 'Android Applications',
          description: 'Native Android mobile apps built with Kotlin and Jetpack Compose for Google Play.',
          sortOrder: 8,
        },
        {
          slug: 'ios-applications',
          name: 'iOS Applications',
          description: 'Native iPhone and iPad apps built with Swift and SwiftUI for Apple App Store.',
          sortOrder: 9,
        },
        {
          slug: 'ui-ux-design',
          name: 'UI/UX Design',
          description: 'Wireframing, clickable Figma prototypes, design systems, and user flow architecture.',
          sortOrder: 10,
        },
        {
          slug: 'chrome-extensions',
          name: 'Chrome Extensions',
          description: 'Manifest V3 Chrome browser extensions, productivity tools, and automation popups.',
          sortOrder: 11,
        },
        {
          slug: 'custom-software-development',
          name: 'Custom Software Development',
          description: 'Bespoke backend APIs, automation pipelines, desktop tools, and enterprise integrations.',
          sortOrder: 12,
        },
      ])
      .returning();

    const catBySlug = new Map(cats.map((c) => [c.slug, c.id]));

    const packagesSeed: PackageSeed[] = [
      {
        categorySlug: 'basic-business-website',
        slug: 'basic-business-starter',
        name: 'Basic Business Website Package',
        serviceType: 'website',
        summary: 'Up to 5 responsive pages with modern layout, mobile optimization, and contact inquiry form.',
        specifications: ['Up to 5 responsive pages', 'Mobile & tablet layout', 'Contact form notification', 'Basic on-page SEO'],
        deliveryTimeline: '7-10 business days',
        ngnMinor: 25000000,
        usdMinor: 22000,
        features: [
          { name: '5 Core Responsive Pages (Home, Services, Contact)', description: 'Included core website architecture', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Mobile-First & Cross-Browser Layout', description: 'Tested across mobile and desktop viewports', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'WhatsApp & Contact Inquiry Routing', description: 'Direct customer inquiry form & WhatsApp button', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 2500000, usdAmountMinor: 2000 },
          { name: 'Extra Content Pages', description: 'Additional custom informational page', isIncludedByDefault: false, isRequired: false, isQuantifiable: true, unitLabel: 'page', ngnAmountMinor: 2000000, usdAmountMinor: 1800 },
          { name: 'Google Analytics & Search Console Setup', description: 'Traffic & search indexing setup', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 2500000, usdAmountMinor: 2200 },
        ],
      },
      {
        categorySlug: 'professional-business-website',
        slug: 'professional-business-suite',
        name: 'Professional Business Website Package',
        serviceType: 'website',
        summary: 'Up to 12 custom-designed pages, dynamic content sections, speed optimization, and lead capture.',
        specifications: ['Up to 12 responsive pages', 'CMS-ready content sections', 'Technical SEO & schema', 'Lead capture & CRM webhook'],
        deliveryTimeline: '2-3 weeks',
        ngnMinor: 48000000,
        usdMinor: 42000,
        features: [
          { name: 'Up to 12 Custom Responsive Pages', description: 'Structured multi-page corporate website', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Technical SEO & Performance Optimization', description: 'Meta tags, sitemap, fast asset delivery', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Dynamic Content Editor (CMS)', description: 'Edit pages and portfolio items independently', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 7500000, usdAmountMinor: 6500 },
          { name: 'Multi-Language Localization', description: 'Support for additional site language', isIncludedByDefault: false, isRequired: false, isQuantifiable: true, unitLabel: 'language', ngnAmountMinor: 6500000, usdAmountMinor: 5500 },
          { name: 'Appointment Booking Widget', description: 'Calendar slot booking on site', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 5500000, usdAmountMinor: 5000 },
        ],
      },
      {
        categorySlug: 'standard-ecommerce-website',
        slug: 'standard-ecommerce-store',
        name: 'Standard E-commerce Website Package',
        serviceType: 'website',
        summary: 'Complete online storefront with product catalog, cart, customer checkout, and Flutterwave payments.',
        specifications: ['Up to 100 initial products', 'Shopping cart & checkout', 'Flutterwave payment integration', 'Admin order management'],
        deliveryTimeline: '3-4 weeks',
        ngnMinor: 75000000,
        usdMinor: 65000,
        features: [
          { name: 'Storefront, Product Catalog & Cart', description: 'Core catalog browsing, search, and shopping cart', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Flutterwave Online Checkout', description: 'Card & bank transfer checkout integration', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Customer Order Tracking & Email Alerts', description: 'Order confirmation & status updates', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 6000000, usdAmountMinor: 5000 },
          { name: 'Discount Coupon & Promo Engine', description: 'Percentage & fixed-amount promo codes', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 5000000, usdAmountMinor: 4500 },
          { name: 'Product Upload Batch (50 SKUs)', description: 'Managed product entry & image sizing', isIncludedByDefault: false, isRequired: false, isQuantifiable: true, unitLabel: 'batch', ngnAmountMinor: 4000000, usdAmountMinor: 3500 },
        ],
      },
      {
        categorySlug: 'premium-ecommerce-website',
        slug: 'premium-ecommerce-platform',
        name: 'Premium E-commerce Website Package',
        serviceType: 'web_app',
        summary: 'Enterprise storefront with multi-currency pricing, inventory tracking, wishlists, and analytics.',
        specifications: ['Unlimited catalog capacity', 'Inventory & SKU variants', 'Multi-currency (NGN/USD)', 'Sales & fulfillment dashboard'],
        deliveryTimeline: '4-6 weeks',
        ngnMinor: 135000000,
        usdMinor: 115000,
        features: [
          { name: 'Advanced Storefront & Variant Inventory', description: 'Sizes, colors, stock alerts & categories', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Multi-Currency & Automated Invoicing', description: 'Independent currency support & PDF receipts', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Multi-Vendor Seller Portal', description: 'Vendor onboarding, payouts, and commission rules', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 25000000, usdAmountMinor: 22000 },
          { name: 'Shipping Carrier Rate Calculator', description: 'Dynamic zone & weight shipping rules', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 8500000, usdAmountMinor: 7500 },
          { name: 'Abandoned Cart Recovery Automation', description: 'Automated email reminders for unpaid carts', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 7000000, usdAmountMinor: 6000 },
        ],
      },
      {
        categorySlug: 'large-custom-enterprise-platform',
        slug: 'large-enterprise-platform',
        name: 'Large Custom Enterprise Platform',
        serviceType: 'web_app',
        summary: 'High-availability enterprise architecture with role-based permissions, audit logs, and API integrations.',
        specifications: ['Multi-role RBAC & SSO', 'PostgreSQL relational architecture', 'Immutable audit logging', 'Custom API integrations'],
        deliveryTimeline: '8-12 weeks',
        ngnMinor: 320000000,
        usdMinor: 280000,
        features: [
          { name: 'Enterprise Architecture & Database Design', description: 'Normalized PostgreSQL schema and core services', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Role-Based Access Control (RBAC) & Audit Trail', description: 'Granular staff permissions and compliance logs', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Automated PDF & CSV Reporting Suite', description: 'Server-generated branded documents & exports', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 18000000, usdAmountMinor: 15000 },
          { name: 'Additional Micro-Module / Department Portal', description: 'Dedicated workflow module or sub-portal', isIncludedByDefault: false, isRequired: false, isQuantifiable: true, unitLabel: 'module', ngnAmountMinor: 45000000, usdAmountMinor: 38000 },
          { name: 'Dedicated Staging & CI/CD Deployment Pipeline', description: 'Automated test and release pipeline', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 22000000, usdAmountMinor: 19000 },
        ],
      },
      {
        categorySlug: 'custom-web-applications',
        slug: 'custom-web-app-core',
        name: 'Custom Business Web Application',
        serviceType: 'web_app',
        summary: 'Tailored full-stack web application with authentication, customer dashboards, and REST APIs.',
        specifications: ['User authentication & profiles', 'Custom workflows & dashboards', 'PostgreSQL data persistence', 'Responsive React UI'],
        deliveryTimeline: '4-7 weeks',
        ngnMinor: 160000000,
        usdMinor: 140000,
        features: [
          { name: 'Core Full-Stack Application & Auth', description: 'Frontend SPA + Express/Node backend + database', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Admin Management Dashboard', description: 'Internal management tables and CRUD forms', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Online Payment Gateway Integration', description: 'Server-verified Flutterwave checkout & webhooks', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 15000000, usdAmountMinor: 13000 },
          { name: 'Custom REST Webhook / External API Connector', description: 'Per third-party API integration', isIncludedByDefault: false, isRequired: false, isQuantifiable: true, unitLabel: 'integration', ngnAmountMinor: 18000000, usdAmountMinor: 15500 },
        ],
      },
      {
        categorySlug: 'progressive-web-apps',
        slug: 'progressive-web-app-suite',
        name: 'Installable Progressive Web App (PWA)',
        serviceType: 'pwa',
        summary: 'App-shell architecture with offline service worker, web app manifest, and install prompts.',
        specifications: ['Offline caching & sync', 'Home-screen installability', 'Push-ready service worker', 'Low-bandwidth performance'],
        deliveryTimeline: '4-6 weeks',
        ngnMinor: 125000000,
        usdMinor: 110000,
        features: [
          { name: 'PWA App Shell, Manifest & Service Worker', description: 'Installable across Chrome, Edge, Android, iOS Safari', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Offline Queue & IndexedDB Sync', description: 'Works reliably under unstable network connections', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 18000000, usdAmountMinor: 15000 },
          { name: 'Web Push Notifications', description: 'Re-engagement notifications on supported browsers', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 12000000, usdAmountMinor: 10000 },
          { name: 'Trusted Web Activity (TWA) Android Wrapper', description: 'Package PWA as signed Android AAB for Play Store', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 14000000, usdAmountMinor: 12000 },
        ],
      },
      {
        categorySlug: 'android-applications',
        slug: 'native-android-app',
        name: 'Native Android Application Package',
        serviceType: 'android_app',
        summary: 'Dedicated Kotlin/Jetpack Compose Android application engineered for smooth mobile performance.',
        specifications: ['Kotlin + Jetpack Compose', 'Secure API & token storage', 'Push notifications', 'Signed AAB release build'],
        deliveryTimeline: '6-9 weeks',
        ngnMinor: 210000000,
        usdMinor: 185000,
        features: [
          { name: 'Core Android App & Navigation Architecture', description: 'Kotlin + Jetpack Compose UI & REST networking', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Signed Release AAB Build', description: 'Production-signed Android App Bundle', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Firebase Cloud Messaging (Push Alerts)', description: 'Real-time push notification support', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 12000000, usdAmountMinor: 10500 },
          { name: 'Biometric Fingerprint / Face Unlock', description: 'AndroidX Biometric prompt security', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 10000000, usdAmountMinor: 9000 },
          { name: 'Additional Custom App Screen', description: 'Extra designed & wired mobile screen', isIncludedByDefault: false, isRequired: false, isQuantifiable: true, unitLabel: 'screen', ngnAmountMinor: 3500000, usdAmountMinor: 3000 },
        ],
      },
      {
        categorySlug: 'ios-applications',
        slug: 'native-ios-app',
        name: 'Native iOS Application Package',
        serviceType: 'ios_app',
        summary: 'Dedicated Swift/SwiftUI iPhone & iPad application built to Apple Human Interface guidelines.',
        specifications: ['Swift + SwiftUI', 'Keychain secure storage', 'APNs push support', 'TestFlight release build'],
        deliveryTimeline: '6-9 weeks',
        ngnMinor: 240000000,
        usdMinor: 210000,
        features: [
          { name: 'Core SwiftUI iOS Application', description: 'Native iPhone/iPad navigation & API integration', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'TestFlight Beta Distribution Build', description: 'Pre-release testing build via Apple TestFlight', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Apple Push Notification Service (APNs)', description: 'Transactional & alert push integration', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 14000000, usdAmountMinor: 12000 },
          { name: 'Face ID / Touch ID Authentication', description: 'LocalAuthentication Keychain unlock', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 11000000, usdAmountMinor: 9500 },
          { name: 'Additional Custom App Screen', description: 'Extra designed & wired SwiftUI screen', isIncludedByDefault: false, isRequired: false, isQuantifiable: true, unitLabel: 'screen', ngnAmountMinor: 4000000, usdAmountMinor: 3500 },
        ],
      },
      {
        categorySlug: 'ui-ux-design',
        slug: 'ui-ux-design-system',
        name: 'UI/UX Product Design Package',
        serviceType: 'other',
        summary: 'User flows, high-fidelity Figma screens, interactive prototype, and reusable component system.',
        specifications: ['Up to 15 high-fidelity screens', 'Interactive Figma prototype', 'Design tokens & typography', 'Developer handoff specs'],
        deliveryTimeline: '1-2 weeks',
        ngnMinor: 32000000,
        usdMinor: 28000,
        features: [
          { name: '15 High-Fidelity Responsive UI Screens', description: 'Desktop & mobile core screens in Figma', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Interactive Clickable Prototype', description: 'Shareable flow walkthrough for stakeholders', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 6000000, usdAmountMinor: 5000 },
          { name: 'Component & Design System Library', description: 'Reusable buttons, inputs, tables, color & type tokens', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 8000000, usdAmountMinor: 7000 },
          { name: 'Extra UI Screen Design', description: 'Per additional Figma screen (desktop + mobile)', isIncludedByDefault: false, isRequired: false, isQuantifiable: true, unitLabel: 'screen', ngnAmountMinor: 2500000, usdAmountMinor: 2200 },
        ],
      },
      {
        categorySlug: 'chrome-extensions',
        slug: 'chrome-extension-manifest-v3',
        name: 'Chrome Extension Development Package',
        serviceType: 'other',
        summary: 'Custom Manifest V3 Chrome extension with popup/sidepanel UI, background worker, and storage sync.',
        specifications: ['Manifest V3 compliant', 'Popup or Side Panel UI', 'Chrome Storage Sync', 'Chrome Web Store package'],
        deliveryTimeline: '2-3 weeks',
        ngnMinor: 55000000,
        usdMinor: 48000,
        features: [
          { name: 'Manifest V3 Architecture & Popup UI', description: 'Core extension scaffold, permissions & UI', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'Content Script & DOM Automation', description: 'Page interaction & extraction logic', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 9000000, usdAmountMinor: 8000 },
          { name: 'Chrome Web Store Listing Package', description: 'Signed ZIP bundle & store submission graphics', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 6000000, usdAmountMinor: 5500 },
          { name: 'External API / OAuth2 Integration', description: 'Authenticated sync with your web backend', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 12000000, usdAmountMinor: 10500 },
        ],
      },
      {
        categorySlug: 'custom-software-development',
        slug: 'custom-software-engineering',
        name: 'Custom Software & API Engineering',
        serviceType: 'other',
        summary: 'Bespoke backend services, desktop utilities, workflow automation, and data migration tools.',
        specifications: ['Dedicated technical specification', 'REST / GraphQL APIs', 'Automated tests & docs', 'Deployment documentation'],
        deliveryTimeline: '4-8 weeks',
        ngnMinor: 185000000,
        usdMinor: 165000,
        features: [
          { name: 'Core Software Architecture & Implementation', description: 'Backend/desktop engine and unit test coverage', isIncludedByDefault: true, isRequired: true, ngnAmountMinor: 0, usdAmountMinor: 0 },
          { name: 'OpenAPI / Swagger Technical Documentation', description: 'Full endpoint and data contract documentation', isIncludedByDefault: true, isRequired: false, ngnAmountMinor: 8000000, usdAmountMinor: 7000 },
          { name: 'Legacy Data Import / Migration Script', description: 'One-time ETL validation & import pipeline', isIncludedByDefault: false, isRequired: false, ngnAmountMinor: 15000000, usdAmountMinor: 13000 },
          { name: 'Dedicated Engineering Day Block', description: 'Additional custom engineering sprint unit', isIncludedByDefault: false, isRequired: false, isQuantifiable: true, unitLabel: 'day', ngnAmountMinor: 12000000, usdAmountMinor: 10000 },
        ],
      },
    ];

    for (let i = 0; i < packagesSeed.length; i++) {
      const item = packagesSeed[i];
      const catId = catBySlug.get(item.categorySlug);
      if (!catId) continue;

      const [insertedService] = await db
        .insert(services)
        .values({
          categoryId: catId,
          slug: item.slug,
          name: item.name,
          serviceType: item.serviceType,
          summary: item.summary,
          specifications: item.specifications,
          deliveryTimeline: item.deliveryTimeline,
          isQuantifiable: item.isQuantifiable ?? false,
          unitLabel: item.unitLabel ?? 'package',
          isDemoData: false,
          isActive: true,
          sortOrder: i + 1,
        })
        .returning();

      await db.insert(servicePrices).values([
        { serviceId: insertedService.id, currency: 'NGN', amountMinor: item.ngnMinor, isActive: true },
        { serviceId: insertedService.id, currency: 'USD', amountMinor: item.usdMinor, isActive: true },
      ]);

      if (item.features.length > 0) {
        await db.insert(packageFeatures).values(
          item.features.map((f, idx) => ({
            serviceId: insertedService.id,
            name: f.name,
            description: f.description,
            isIncludedByDefault: f.isIncludedByDefault,
            isRequired: f.isRequired,
            isQuantifiable: f.isQuantifiable ?? false,
            unitLabel: f.unitLabel ?? 'unit',
            ngnAmountMinor: f.ngnAmountMinor,
            usdAmountMinor: f.usdAmountMinor,
            isActive: true,
            sortOrder: idx + 1,
          })),
        );
      }
    }
  }

  const existingAddons = await db.select({ value: count() }).from(serviceAddons);
  if ((existingAddons[0]?.value ?? 0) === 0) {
    await db.insert(serviceAddons).values([
      {
        slug: 'payment-gateway-setup',
        name: 'Flutterwave Payment Gateway Setup',
        description: 'Live checkout integration, webhook verification, and automatic receipt dispatch.',
        applicableTypes: ['website', 'web_app', 'pwa', 'android_app', 'ios_app', 'other'],
        isQuantifiable: false,
        unitLabel: 'integration',
        ngnAmountMinor: 12000000,
        usdAmountMinor: 10500,
        isDemoData: false,
        sortOrder: 1,
      },
      {
        slug: 'business-email-accounts',
        name: 'Custom Domain Business Email Setup',
        description: 'Professional branded workspace email accounts (SPF/DKIM/DMARC configured).',
        applicableTypes: ['website', 'web_app', 'pwa', 'other'],
        isQuantifiable: true,
        unitLabel: 'mailbox',
        ngnAmountMinor: 2500000,
        usdAmountMinor: 2200,
        isDemoData: false,
        sortOrder: 2,
      },
      {
        slug: 'logo-brand-kit',
        name: 'Brand Identity & Logo Starter Kit',
        description: 'Vector logo marks, color palette, and social/favicon export bundle.',
        applicableTypes: ['website', 'web_app', 'pwa', 'android_app', 'ios_app', 'other'],
        isQuantifiable: false,
        unitLabel: 'kit',
        ngnAmountMinor: 8500000,
        usdAmountMinor: 7500,
        isDemoData: false,
        sortOrder: 3,
      },
      {
        slug: 'copywriting-per-page',
        name: 'Conversion Copywriting Service',
        description: 'Professional marketing and product copy written per page.',
        applicableTypes: ['website', 'web_app', 'pwa'],
        isQuantifiable: true,
        unitLabel: 'page',
        ngnAmountMinor: 2000000,
        usdAmountMinor: 1800,
        isDemoData: false,
        sortOrder: 4,
      },
      {
        slug: 'express-priority-delivery',
        name: 'Priority Accelerated Delivery Track',
        description: 'Dedicated sprint allocation reducing standard delivery timeline by ~40%.',
        applicableTypes: ['website', 'web_app', 'pwa', 'android_app', 'ios_app', 'other'],
        isQuantifiable: false,
        unitLabel: 'sprint',
        ngnAmountMinor: 15000000,
        usdAmountMinor: 13500,
        isDemoData: false,
        sortOrder: 5,
      },
      {
        slug: 'staff-training-session',
        name: 'Live Admin & Team Training Session',
        description: 'Guided 90-minute recorded handover training session for your team.',
        applicableTypes: ['website', 'web_app', 'pwa', 'android_app', 'ios_app', 'other'],
        isQuantifiable: true,
        unitLabel: 'session',
        ngnAmountMinor: 4500000,
        usdAmountMinor: 4000,
        isDemoData: false,
        sortOrder: 6,
      },
    ]);
  }

  const existingDomains = await db.select({ value: count() }).from(domainExtensions);
  if ((existingDomains[0]?.value ?? 0) === 0) {
    await db.insert(domainExtensions).values([
      { tld: '.com', description: 'Global commercial domain', minYears: 1, maxYears: 5, ngnYearlyMinor: 2500000, usdYearlyMinor: 1800, isDemoData: false, sortOrder: 1 },
      { tld: '.com.ng', description: 'Nigerian commercial domain', minYears: 1, maxYears: 5, ngnYearlyMinor: 1200000, usdYearlyMinor: 1000, isDemoData: false, sortOrder: 2 },
      { tld: '.ng', description: 'Premium Nigerian country domain', minYears: 1, maxYears: 5, ngnYearlyMinor: 2800000, usdYearlyMinor: 2000, isDemoData: false, sortOrder: 3 },
      { tld: '.org', description: 'Organization & institutional domain', minYears: 1, maxYears: 5, ngnYearlyMinor: 2600000, usdYearlyMinor: 1900, isDemoData: false, sortOrder: 4 },
      { tld: '.io', description: 'Tech & SaaS product domain', minYears: 1, maxYears: 5, ngnYearlyMinor: 8200000, usdYearlyMinor: 5500, isDemoData: false, sortOrder: 5 },
      { tld: '.app', description: 'HTTPS-enforced application domain', minYears: 1, maxYears: 5, ngnYearlyMinor: 3400000, usdYearlyMinor: 2400, isDemoData: false, sortOrder: 6 },
    ]);
  }

  const existingHosting = await db.select({ value: count() }).from(hostingPlans);
  if ((existingHosting[0]?.value ?? 0) === 0) {
    const monthlyId = cycleMap.get('monthly')!;
    const quarterlyId = cycleMap.get('quarterly')!;
    const annualId = cycleMap.get('annual')!;

    await db.insert(hostingPlans).values([
      {
        slug: 'goox-cloud-starter-annual',
        name: 'Managed Business Hosting (Annual)',
        specsSummary: '2 vCPU, 2 GB RAM, 50 GB NVMe SSD, SSL certificate, daily backups',
        fairUseTerms: 'Includes 2 TB outbound bandwidth/month and 50 GB SSD cap.',
        isUnlimitedClaim: false,
        billingCycleId: annualId,
        ngnAmountMinor: 11000000,
        usdAmountMinor: 9500,
        isDemoData: false,
        sortOrder: 1,
      },
      {
        slug: 'goox-vps-growth-quarterly',
        name: 'Dedicated App VPS (Quarterly)',
        specsSummary: '4 vCPU, 8 GB RAM, 160 GB NVMe SSD, isolated container runtime',
        fairUseTerms: 'Includes 5 TB outbound bandwidth/month.',
        isUnlimitedClaim: false,
        billingCycleId: quarterlyId,
        ngnAmountMinor: 13500000,
        usdAmountMinor: 11500,
        isDemoData: false,
        sortOrder: 2,
      },
      {
        slug: 'goox-enterprise-cluster-monthly',
        name: 'Enterprise High-Availability Node (Monthly)',
        specsSummary: '8 vCPU, 16 GB RAM, 320 GB NVMe SSD, load-balanced failover',
        fairUseTerms: 'Includes 10 TB monthly egress allowance.',
        isUnlimitedClaim: false,
        billingCycleId: monthlyId,
        ngnAmountMinor: 9500000,
        usdAmountMinor: 8500,
        isDemoData: false,
        sortOrder: 3,
      },
    ]);
  }

  const existingStorage = await db.select({ value: count() }).from(storagePlans);
  if ((existingStorage[0]?.value ?? 0) === 0) {
    const monthlyId = cycleMap.get('monthly')!;
    const annualId = cycleMap.get('annual')!;

    await db.insert(storagePlans).values([
      {
        slug: 'goox-media-100gb-monthly',
        name: 'Cloud Media & Object Storage (100 GB)',
        storageType: 'S3 Object Storage',
        capacityLabel: '100 GB NVMe Object Storage',
        fairUseTerms: 'Up to 100 GB stored media + 500 GB/month CDN transfer.',
        isUnlimitedClaim: false,
        billingCycleId: monthlyId,
        ngnAmountMinor: 1800000,
        usdAmountMinor: 1500,
        isDemoData: false,
        sortOrder: 1,
      },
      {
        slug: 'goox-db-vault-100gb-annual',
        name: 'Managed Database Backup Vault (100 GB)',
        storageType: 'Managed PostgreSQL Backups',
        capacityLabel: '100 GB Encrypted Snapshot Vault',
        fairUseTerms: 'Daily automated snapshots retained for 30 days.',
        isUnlimitedClaim: false,
        billingCycleId: annualId,
        ngnAmountMinor: 15000000,
        usdAmountMinor: 13000,
        isDemoData: false,
        sortOrder: 2,
      },
    ]);
  }

  const existingMaintenance = await db.select({ value: count() }).from(maintenancePlans);
  if ((existingMaintenance[0]?.value ?? 0) === 0) {
    const monthlyId = cycleMap.get('monthly')!;
    const quarterlyId = cycleMap.get('quarterly')!;
    const annualId = cycleMap.get('annual')!;

    await db.insert(maintenancePlans).values([
      {
        slug: 'goox-care-monthly',
        name: 'Essential Care & Security Updates (Monthly)',
        slaSummary: 'Security patches, uptime monitoring, weekly backups, 48h SLA.',
        billingCycleId: monthlyId,
        ngnAmountMinor: 4500000,
        usdAmountMinor: 4000,
        isDemoData: false,
        sortOrder: 1,
      },
      {
        slug: 'goox-growth-quarterly',
        name: 'Growth Maintenance Retainer (Quarterly)',
        slaSummary: 'Up to 10 hrs/quarter updates, speed audits, 24h SLA.',
        billingCycleId: quarterlyId,
        ngnAmountMinor: 16500000,
        usdAmountMinor: 14500,
        isDemoData: false,
        sortOrder: 2,
      },
      {
        slug: 'goox-enterprise-annual',
        name: 'Enterprise Continuity SLA (Annual)',
        slaSummary: 'Priority 4h incident SLA, staging releases, security audits.',
        billingCycleId: annualId,
        ngnAmountMinor: 68000000,
        usdAmountMinor: 60000,
        isDemoData: false,
        sortOrder: 3,
      },
    ]);
  }

  const existingPublishing = await db.select({ value: count() }).from(publishingServices);
  if ((existingPublishing[0]?.value ?? 0) === 0) {
    await db.insert(publishingServices).values([
      {
        slug: 'google-play-publishing',
        name: 'Google Play Store App Publishing',
        platform: 'google_play',
        description:
          'Play Console listing setup, privacy/data-safety compliance, screenshots packaging, and production rollout on your Google Play account.',
        serviceFeeNgnMinor: 6500000,
        serviceFeeUsdMinor: 6000,
        thirdPartyFeeNote: 'Google charges a separate $25 one-time Play Console fee directly to your Google developer account.',
        thirdPartyFeeNgnMinor: 4000000,
        thirdPartyFeeUsdMinor: 2500,
        customerOwnsAccount: true,
        isDemoData: false,
        sortOrder: 1,
      },
      {
        slug: 'apple-app-store-publishing',
        name: 'Apple App Store App Publishing',
        platform: 'apple_app_store',
        description:
          'App Store Connect submission, privacy nutrition labels, TestFlight review, and App Review resolution on your Apple Developer account.',
        serviceFeeNgnMinor: 9500000,
        serviceFeeUsdMinor: 8500,
        thirdPartyFeeNote: 'Apple charges a separate $99/year Apple Developer fee directly to your organization.',
        thirdPartyFeeNgnMinor: 16000000,
        thirdPartyFeeUsdMinor: 9900,
        customerOwnsAccount: true,
        isDemoData: false,
        sortOrder: 2,
      },
      {
        slug: 'developer-account-onboarding',
        name: 'Developer Account Registration Assistance',
        platform: 'developer_assist',
        description:
          'Guided onboarding to register and verify your Google Play / Apple Developer accounts under your own ownership.',
        serviceFeeNgnMinor: 4000000,
        serviceFeeUsdMinor: 3500,
        thirdPartyFeeNote: 'Customer pays store registration fees directly and keeps full developer ownership.',
        thirdPartyFeeNgnMinor: 0,
        thirdPartyFeeUsdMinor: 0,
        customerOwnsAccount: true,
        isDemoData: false,
        sortOrder: 3,
      },
    ]);
  }

  const existingNotifTemplates = await db.select({ value: count() }).from(notificationTemplates);
  if ((existingNotifTemplates[0]?.value ?? 0) === 0) {
    await db.insert(notificationTemplates).values([
      {
        eventKey: 'quotation_submitted',
        name: 'Quotation Submitted',
        subject: 'GooxApps Quotation {{reference}} Received',
        bodyTemplate: 'Thank you. Your quotation {{reference}} has been submitted to GooxApps for review.',
      },
      {
        eventKey: 'official_quotation_issued',
        name: 'Official Quotation Approved',
        subject: 'GooxApps Official Quotation {{reference}} Approved',
        bodyTemplate: 'Your quotation {{reference}} has been reviewed and approved by GooxApps.',
      },
      {
        eventKey: 'invoice_issued',
        name: 'Official Invoice Issued',
        subject: 'GooxApps Invoice {{invoiceReference}} Ready for Payment',
        bodyTemplate: 'Your official invoice {{invoiceReference}} is ready. Use your invoice reference and access token to pay online via Flutterwave.',
      },
      {
        eventKey: 'payment_confirmed',
        name: 'Payment Verified & Receipt Issued',
        subject: 'GooxApps Receipt {{receiptNumber}} for {{invoiceReference}}',
        bodyTemplate: 'Your Flutterwave payment for {{invoiceReference}} is verified. Official receipt {{receiptNumber}} is ready for download.',
      },
    ]);
  }
}
