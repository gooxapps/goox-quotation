import type { CurrencyCode } from '../shared/money.ts';

export interface CompanySettingsData {
  id: number;
  companyName: string;
  legalName: string;
  tagline: string;
  email: string;
  phone: string;
  websiteUrl: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  country: string;
  taxId: string;
  registrationNumber: string;
  bankDetailsNote: string;
  termsAndConditions: string;
  defaultCurrency: CurrencyCode;
  defaultThemeKey: 'minimalist' | 'corporate' | 'executive' | 'modern_technology';
  allowCustomerThemeChoice: boolean;
  allowGuestQuotations: boolean;
  enableProjectTracking: boolean;
  enableDepositPayments: boolean;
  defaultDepositPercent: number;
  autoApproveWithinCatalogue: boolean;
  quoteValidityDays: number;
  renewalReminderDaysBefore: number;
  flutterwaveTestMode: boolean;
  flutterwaveEnabledCurrencies: string[];
  flutterwaveBankTransferEnabled: boolean;
  isDemoCompanyPlaceholder: boolean;
}

export interface ServiceCategory {
  id: number;
  slug: string;
  name: string;
  description: string;
  sortOrder: number;
  isActive: boolean;
}

export interface PackageFeature {
  id: number;
  serviceId: number;
  name: string;
  description: string;
  isIncludedByDefault: boolean;
  isRequired: boolean;
  isQuantifiable: boolean;
  unitLabel: string;
  ngnAmountMinor: number;
  usdAmountMinor: number;
  isActive: boolean;
  sortOrder: number;
}

export interface CatalogueService {
  id: number;
  categoryId: number;
  slug: string;
  name: string;
  serviceType: string;
  summary: string;
  specifications: string[];
  deliveryTimeline: string;
  isQuantifiable: boolean;
  unitLabel: string;
  isDemoData: boolean;
  isActive: boolean;
  sortOrder: number;
  prices: {
    NGN: number | null;
    USD: number | null;
  };
  features: PackageFeature[];
}

export interface ServiceAddon {
  id: number;
  slug: string;
  name: string;
  description: string;
  applicableTypes: string[];
  isQuantifiable: boolean;
  unitLabel: string;
  ngnAmountMinor: number;
  usdAmountMinor: number;
  isDemoData: boolean;
  isActive: boolean;
  sortOrder?: number;
}

export interface ServiceApplicability {
  id: number;
  projectType: string;
  label: string;
  description: string;
  allowDomain: boolean;
  allowHosting: boolean;
  allowStorage: boolean;
  allowMaintenance: boolean;
  allowPlayStore: boolean;
  allowAppStore: boolean;
  allowDeveloperAssist: boolean;
  sortOrder: number;
}

export interface BillingCycle {
  id: number;
  slug: string;
  label: string;
  durationDays: number;
  monthsCount: number;
  isActive: boolean;
}

export interface DomainExtension {
  id: number;
  tld: string;
  description: string;
  minYears: number;
  maxYears: number;
  ngnYearlyMinor: number;
  usdYearlyMinor: number;
  isActive: boolean;
}

export interface HostingPlan {
  id: number;
  slug: string;
  name: string;
  specsSummary: string;
  fairUseTerms: string;
  isUnlimitedClaim: boolean;
  billingCycleId: number;
  ngnAmountMinor: number;
  usdAmountMinor: number;
  isActive: boolean;
}

export interface StoragePlan {
  id: number;
  slug: string;
  name: string;
  storageType: string;
  capacityLabel: string;
  fairUseTerms: string;
  isUnlimitedClaim: boolean;
  billingCycleId: number;
  ngnAmountMinor: number;
  usdAmountMinor: number;
  isActive: boolean;
}

export interface MaintenancePlan {
  id: number;
  slug: string;
  name: string;
  slaSummary: string;
  billingCycleId: number;
  ngnAmountMinor: number;
  usdAmountMinor: number;
  isActive: boolean;
}

export interface PublishingService {
  id: number;
  slug: string;
  name: string;
  platform: 'google_play' | 'apple_app_store' | 'developer_assist';
  description: string;
  serviceFeeNgnMinor: number;
  serviceFeeUsdMinor: number;
  thirdPartyFeeNote: string;
  thirdPartyFeeNgnMinor: number;
  thirdPartyFeeUsdMinor: number;
  customerOwnsAccount: boolean;
  isActive: boolean;
}

export interface DocumentTemplate {
  id: number;
  themeKey: 'minimalist' | 'corporate' | 'executive' | 'modern_technology';
  name: string;
  description: string;
  accentHex: string;
  isDefault: boolean;
  customerSelectable: boolean;
  footerLegalText: string;
  paymentTermsText: string;
}

export interface TaxSetting {
  id: number;
  name: string;
  rateBasisPoints: number;
  appliesToCurrency: 'ALL' | 'NGN' | 'USD';
  isCompound: boolean;
  isActive: boolean;
}

export interface BootstrapData {
  company: CompanySettingsData;
  categories: ServiceCategory[];
  services: CatalogueService[];
  addons: ServiceAddon[];
  applicability: ServiceApplicability[];
  billingCycles: BillingCycle[];
  domains: DomainExtension[];
  hostingPlans: HostingPlan[];
  storagePlans: StoragePlan[];
  maintenancePlans: MaintenancePlan[];
  publishingServices: PublishingService[];
  documentTemplates: DocumentTemplate[];
  taxSettings: TaxSetting[];
  capabilities: {
    flutterwave: {
      liveConfigured: boolean;
      publicKeyConfigured?: boolean;
      encryptionKeyConfigured?: boolean;
      webhookConfigured?: boolean;
      bankTransferEnabled: boolean;
      enabledCurrencies: string[];
    };
    smtpConfigured: boolean;
  };
}
