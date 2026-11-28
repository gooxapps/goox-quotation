import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. Admin / Staff & Authenticated Users
export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    fullName: text('full_name'),
    phone: text('phone'),
    companyName: text('company_name'),
    billingAddress: text('billing_address'),
    customerType: text('customer_type').notNull().default('individual'),
    role: text('role').notNull().default('customer'), // 'customer' | 'staff' | 'finance' | 'admin' | 'super_admin'
    isActive: boolean('is_active').notNull().default(true),
    deletedAt: timestamp('deleted_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [index('users_email_idx').on(table.email)],
);

// 2. Customers (Supports no-account guest customers + linked accounts)
export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id),
    customerType: text('customer_type').notNull().default('individual'),
    fullName: text('full_name').notNull(),
    email: text('email').notNull().unique(),
    phone: text('phone').notNull(),
    companyName: text('company_name'),
    billingAddress: text('billing_address'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [index('customers_email_idx').on(table.email)],
);

// 3. Roles & Permissions
export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 4. Staff Memberships
export const staffMemberships = pgTable('staff_memberships', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  roleId: integer('role_id')
    .references(() => roles.id)
    .notNull(),
  department: text('department').notNull().default('Operations'),
  isActive: boolean('is_active').notNull().default(true),
  invitedById: integer('invited_by_id').references(() => users.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 5. Services (Categories of GooxApps Offerings)
export const serviceCategories = pgTable('service_categories', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  archivedAt: timestamp('archived_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 6. Packages (Core Priceable Service Packages)
export const services = pgTable(
  'services',
  {
    id: serial('id').primaryKey(),
    categoryId: integer('category_id')
      .references(() => serviceCategories.id)
      .notNull(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    serviceType: text('service_type').notNull(),
    summary: text('summary').notNull(),
    specifications: jsonb('specifications').$type<string[]>().notNull().default([]),
    deliveryTimeline: text('delivery_timeline').notNull().default('2-4 weeks'),
    isQuantifiable: boolean('is_quantifiable').notNull().default(false),
    unitLabel: text('unit_label').notNull().default('package'),
    isDemoData: boolean('is_demo_data').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    archivedAt: timestamp('archived_at'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [index('services_type_idx').on(table.serviceType)],
);

// 7. Package Independent NGN & USD Prices
export const servicePrices = pgTable(
  'service_prices',
  {
    id: serial('id').primaryKey(),
    serviceId: integer('service_id')
      .references(() => services.id, { onDelete: 'cascade' })
      .notNull(),
    currency: text('currency').notNull(), // 'NGN' | 'USD'
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    effectiveFrom: timestamp('effective_from').notNull().defaultNow(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [uniqueIndex('service_prices_service_currency_idx').on(table.serviceId, table.currency)],
);

// 8. Package Features (Customizable: included by default / removable / optional add-on features)
export const packageFeatures = pgTable(
  'package_features',
  {
    id: serial('id').primaryKey(),
    serviceId: integer('service_id')
      .references(() => services.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    isIncludedByDefault: boolean('is_included_by_default').notNull().default(true),
    isRequired: boolean('is_required').notNull().default(false),
    isQuantifiable: boolean('is_quantifiable').notNull().default(false),
    unitLabel: text('unit_label').notNull().default('unit'),
    ngnAmountMinor: bigint('ngn_amount_minor', { mode: 'number' }).notNull().default(0),
    usdAmountMinor: bigint('usd_amount_minor', { mode: 'number' }).notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [index('package_features_service_idx').on(table.serviceId)],
);

// 9. Optional Add-ons (Global / Multi-Service Add-ons with Quantities)
export const serviceAddons = pgTable('service_addons', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  applicableTypes: jsonb('applicable_types').$type<string[]>().notNull().default([]),
  isQuantifiable: boolean('is_quantifiable').notNull().default(false),
  unitLabel: text('unit_label').notNull().default('item'),
  ngnAmountMinor: bigint('ngn_amount_minor', { mode: 'number' }).notNull(),
  usdAmountMinor: bigint('usd_amount_minor', { mode: 'number' }).notNull(),
  isDemoData: boolean('is_demo_data').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  archivedAt: timestamp('archived_at'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 10. Service Applicability Matrix
export const serviceApplicability = pgTable('service_applicability', {
  id: serial('id').primaryKey(),
  projectType: text('project_type').notNull().unique(),
  label: text('label').notNull(),
  description: text('description').notNull(),
  allowDomain: boolean('allow_domain').notNull().default(false),
  allowHosting: boolean('allow_hosting').notNull().default(false),
  allowStorage: boolean('allow_storage').notNull().default(false),
  allowMaintenance: boolean('allow_maintenance').notNull().default(true),
  allowPlayStore: boolean('allow_play_store').notNull().default(false),
  allowAppStore: boolean('allow_app_store').notNull().default(false),
  allowDeveloperAssist: boolean('allow_developer_assist').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 11. Billing Cycles
export const billingCycles = pgTable('billing_cycles', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  label: text('label').notNull(),
  durationDays: integer('duration_days').notNull(),
  monthsCount: integer('months_count').notNull().default(1),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 12. Domain Extensions
export const domainExtensions = pgTable('domain_extensions', {
  id: serial('id').primaryKey(),
  tld: text('tld').notNull().unique(),
  description: text('description').notNull(),
  minYears: integer('min_years').notNull().default(1),
  maxYears: integer('max_years').notNull().default(5),
  ngnYearlyMinor: bigint('ngn_yearly_minor', { mode: 'number' }).notNull(),
  usdYearlyMinor: bigint('usd_yearly_minor', { mode: 'number' }).notNull(),
  isDemoData: boolean('is_demo_data').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 13. Hosting Plans
export const hostingPlans = pgTable('hosting_plans', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  specsSummary: text('specs_summary').notNull(),
  fairUseTerms: text('fair_use_terms').notNull().default(''),
  isUnlimitedClaim: boolean('is_unlimited_claim').notNull().default(false),
  billingCycleId: integer('billing_cycle_id')
    .references(() => billingCycles.id)
    .notNull(),
  ngnAmountMinor: bigint('ngn_amount_minor', { mode: 'number' }).notNull(),
  usdAmountMinor: bigint('usd_amount_minor', { mode: 'number' }).notNull(),
  isDemoData: boolean('is_demo_data').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  archivedAt: timestamp('archived_at'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 14. Storage Plans
export const storagePlans = pgTable('storage_plans', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  storageType: text('storage_type').notNull(),
  capacityLabel: text('capacity_label').notNull(),
  fairUseTerms: text('fair_use_terms').notNull().default(''),
  isUnlimitedClaim: boolean('is_unlimited_claim').notNull().default(false),
  billingCycleId: integer('billing_cycle_id')
    .references(() => billingCycles.id)
    .notNull(),
  ngnAmountMinor: bigint('ngn_amount_minor', { mode: 'number' }).notNull(),
  usdAmountMinor: bigint('usd_amount_minor', { mode: 'number' }).notNull(),
  isDemoData: boolean('is_demo_data').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  archivedAt: timestamp('archived_at'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 15. Maintenance Plans
export const maintenancePlans = pgTable('maintenance_plans', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  slaSummary: text('sla_summary').notNull(),
  billingCycleId: integer('billing_cycle_id')
    .references(() => billingCycles.id)
    .notNull(),
  ngnAmountMinor: bigint('ngn_amount_minor', { mode: 'number' }).notNull(),
  usdAmountMinor: bigint('usd_amount_minor', { mode: 'number' }).notNull(),
  isDemoData: boolean('is_demo_data').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  archivedAt: timestamp('archived_at'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 16. App Store Publishing Services
export const publishingServices = pgTable('publishing_services', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  platform: text('platform').notNull(),
  description: text('description').notNull(),
  serviceFeeNgnMinor: bigint('service_fee_ngn_minor', { mode: 'number' }).notNull(),
  serviceFeeUsdMinor: bigint('service_fee_usd_minor', { mode: 'number' }).notNull(),
  thirdPartyFeeNote: text('third_party_fee_note').notNull(),
  thirdPartyFeeNgnMinor: bigint('third_party_fee_ngn_minor', { mode: 'number' }).notNull().default(0),
  thirdPartyFeeUsdMinor: bigint('third_party_fee_usd_minor', { mode: 'number' }).notNull().default(0),
  customerOwnsAccount: boolean('customer_owns_account').notNull().default(true),
  isDemoData: boolean('is_demo_data').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 17. Document Templates
export const documentTemplates = pgTable('document_templates', {
  id: serial('id').primaryKey(),
  themeKey: text('theme_key').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  accentHex: text('accent_hex').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  customerSelectable: boolean('customer_selectable').notNull().default(true),
  footerLegalText: text('footer_legal_text').notNull(),
  paymentTermsText: text('payment_terms_text').notNull(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 18. Quotations (Preserves immutable historical snapshots)
export const quotations = pgTable(
  'quotations',
  {
    id: serial('id').primaryKey(),
    reference: text('reference').notNull().unique(),
    customerId: integer('customer_id').references(() => customers.id),
    userId: integer('user_id').references(() => users.id),
    guestEmail: text('guest_email'),
    guestClaimTokenHash: text('guest_claim_token_hash'),
    guestClaimExpiresAt: timestamp('guest_claim_expires_at'),
    customerType: text('customer_type').notNull().default('individual'),
    customerName: text('customer_name'),
    customerEmail: text('customer_email').notNull(),
    customerPhone: text('customer_phone').notNull(),
    companyName: text('company_name'),
    billingAddress: text('billing_address'),
    projectTypes: jsonb('project_types').$type<string[]>().notNull().default([]),
    projectTitle: text('project_title').notNull(),
    projectRequirements: text('project_requirements').notNull(),
    timelinePreference: text('timeline_preference').notNull(),
    currency: text('currency').notNull(),
    status: text('status').notNull().default('submitted'), // 'submitted' | 'approved' | 'rejected' | 'invoiced'
    selectedThemeKey: text('selected_theme_key').notNull().default('executive'),
    catalogueSubtotalMinor: bigint('catalogue_subtotal_minor', { mode: 'number' }).notNull(),
    proposedWorkmanshipMinor: bigint('proposed_workmanship_minor', { mode: 'number' }).notNull().default(0),
    approvedWorkmanshipMinor: bigint('approved_workmanship_minor', { mode: 'number' }),
    taxMinor: bigint('tax_minor', { mode: 'number' }).notNull().default(0),
    discountMinor: bigint('discount_minor', { mode: 'number' }).notNull().default(0),
    totalMinor: bigint('total_minor', { mode: 'number' }).notNull(),
    adminNotes: text('admin_notes'),
    taxSnapshot: jsonb('tax_snapshot').$type<Record<string, unknown>>().notNull().default({}),
    companySnapshot: jsonb('company_snapshot').$type<Record<string, unknown>>().notNull().default({}),
    documentSnapshot: jsonb('document_snapshot').$type<Record<string, unknown>>().notNull().default({}),
    validUntil: timestamp('valid_until'),
    issuedAt: timestamp('issued_at'),
    customerRespondedAt: timestamp('customer_responded_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('quotations_user_idx').on(table.userId),
    index('quotations_email_idx').on(table.customerEmail),
    index('quotations_status_idx').on(table.status),
  ],
);

// 19. Quotation Items
export const quotationItems = pgTable('quotation_items', {
  id: serial('id').primaryKey(),
  quotationId: integer('quotation_id')
    .references(() => quotations.id, { onDelete: 'cascade' })
    .notNull(),
  itemKind: text('item_kind').notNull(), // 'package' | 'feature' | 'addon' | 'domain' | 'hosting' | 'storage' | 'maintenance' | 'publishing' | 'scope_adjustment'
  sourceRefId: integer('source_ref_id'),
  title: text('title').notNull(),
  description: text('description').notNull(),
  billingCycleLabel: text('billing_cycle_label'),
  quantity: integer('quantity').notNull().default(1),
  unitAmountMinor: bigint('unit_amount_minor', { mode: 'number' }).notNull(),
  lineTotalMinor: bigint('line_total_minor', { mode: 'number' }).notNull(),
  currency: text('currency').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 20. Workmanship / Scope Proposals
export const workmanshipProposals = pgTable('workmanship_proposals', {
  id: serial('id').primaryKey(),
  quotationId: integer('quotation_id')
    .references(() => quotations.id, { onDelete: 'cascade' })
    .notNull(),
  actorType: text('actor_type').notNull(),
  actorUserId: integer('actor_user_id').references(() => users.id),
  proposedAmountMinor: bigint('proposed_amount_minor', { mode: 'number' }).notNull(),
  currency: text('currency').notNull(),
  status: text('status').notNull().default('pending'),
  notes: text('notes'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 21. Quotation Approvals History
export const quotationApprovals = pgTable('quotation_approvals', {
  id: serial('id').primaryKey(),
  quotationId: integer('quotation_id')
    .references(() => quotations.id, { onDelete: 'cascade' })
    .notNull(),
  actorUserId: integer('actor_user_id').references(() => users.id),
  action: text('action').notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 22. Invoices
export const invoices = pgTable(
  'invoices',
  {
    id: serial('id').primaryKey(),
    reference: text('reference').notNull().unique(),
    quotationId: integer('quotation_id').references(() => quotations.id),
    customerId: integer('customer_id').references(() => customers.id),
    userId: integer('user_id').references(() => users.id),
    customerEmail: text('customer_email').notNull(),
    accessTokenHash: text('access_token_hash'),
    invoiceKind: text('invoice_kind').notNull().default('invoice'),
    currency: text('currency').notNull(),
    status: text('status').notNull().default('unpaid'), // 'unpaid' | 'partially_paid' | 'paid' | 'failed' | 'refunded' | 'void'
    subtotalMinor: bigint('subtotal_minor', { mode: 'number' }).notNull(),
    taxMinor: bigint('tax_minor', { mode: 'number' }).notNull().default(0),
    discountMinor: bigint('discount_minor', { mode: 'number' }).notNull().default(0),
    totalMinor: bigint('total_minor', { mode: 'number' }).notNull(),
    amountPaidMinor: bigint('amount_paid_minor', { mode: 'number' }).notNull().default(0),
    depositPercent: integer('deposit_percent').notNull().default(100),
    dueDate: timestamp('due_date').notNull(),
    issuedAt: timestamp('issued_at').notNull().defaultNow(),
    paidAt: timestamp('paid_at'),
    selectedThemeKey: text('selected_theme_key').notNull().default('executive'),
    customerSnapshot: jsonb('customer_snapshot').$type<Record<string, unknown>>().notNull().default({}),
    companySnapshot: jsonb('company_snapshot').$type<Record<string, unknown>>().notNull().default({}),
    taxSnapshot: jsonb('tax_snapshot').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('invoices_user_idx').on(table.userId),
    index('invoices_email_idx').on(table.customerEmail),
    index('invoices_status_idx').on(table.status),
  ],
);

// 23. Invoice Items
export const invoiceItems = pgTable('invoice_items', {
  id: serial('id').primaryKey(),
  invoiceId: integer('invoice_id')
    .references(() => invoices.id, { onDelete: 'cascade' })
    .notNull(),
  itemKind: text('item_kind').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  billingCycleLabel: text('billing_cycle_label'),
  quantity: integer('quantity').notNull().default(1),
  unitAmountMinor: bigint('unit_amount_minor', { mode: 'number' }).notNull(),
  lineTotalMinor: bigint('line_total_minor', { mode: 'number' }).notNull(),
  currency: text('currency').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 24. Payments
export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    reference: text('reference').notNull().unique(),
    txRef: text('tx_ref').notNull().unique(),
    providerTxId: text('provider_tx_id'),
    invoiceId: integer('invoice_id')
      .references(() => invoices.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id),
    currency: text('currency').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    paymentMode: text('payment_mode').notNull().default('full'),
    paymentMethod: text('payment_method').notNull().default('card'),
    status: text('status').notNull().default('pending'), // 'pending' | 'successful' | 'failed' | 'refunded'
    providerStatus: text('provider_status'),
    verifiedAt: timestamp('verified_at'),
    rawVerification: jsonb('raw_verification').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [index('payments_invoice_idx').on(table.invoiceId)],
);

// 25. Payment Webhook Events (Idempotency)
export const paymentWebhookEvents = pgTable('payment_webhook_events', {
  id: serial('id').primaryKey(),
  eventId: text('event_id').notNull().unique(),
  txRef: text('tx_ref'),
  eventType: text('event_type').notNull(),
  signatureValid: boolean('signature_valid').notNull().default(false),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  processedAt: timestamp('processed_at').notNull().defaultNow(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 26. Receipts
export const receipts = pgTable('receipts', {
  id: serial('id').primaryKey(),
  receiptNumber: text('receipt_number').notNull().unique(),
  paymentId: integer('payment_id')
    .references(() => payments.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  invoiceId: integer('invoice_id')
    .references(() => invoices.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id').references(() => users.id),
  currency: text('currency').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  issuedAt: timestamp('issued_at').notNull().defaultNow(),
  documentSnapshot: jsonb('document_snapshot').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 27. Customer Projects
export const customerProjects = pgTable('customer_projects', {
  id: serial('id').primaryKey(),
  quotationId: integer('quotation_id').references(() => quotations.id),
  invoiceId: integer('invoice_id').references(() => invoices.id),
  userId: integer('user_id').references(() => users.id),
  title: text('title').notNull(),
  projectTypes: jsonb('project_types').$type<string[]>().notNull().default([]),
  status: text('status').notNull().default('scoping'),
  milestoneNote: text('milestone_note').notNull().default('Awaiting project kickoff'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 28. Recurring Services
export const recurringServices = pgTable('recurring_services', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  customerEmail: text('customer_email').notNull(),
  quotationId: integer('quotation_id').references(() => quotations.id),
  invoiceId: integer('invoice_id').references(() => invoices.id),
  serviceKind: text('service_kind').notNull(),
  title: text('title').notNull(),
  billingCycleId: integer('billing_cycle_id').references(() => billingCycles.id),
  billingCycleLabel: text('billing_cycle_label').notNull(),
  durationDays: integer('duration_days').notNull(),
  currency: text('currency').notNull(),
  priceSnapshotMinor: bigint('price_snapshot_minor', { mode: 'number' }).notNull(),
  startDate: timestamp('start_date').notNull().defaultNow(),
  endDate: timestamp('end_date').notNull(),
  renewalDate: timestamp('renewal_date').notNull(),
  autoRenewAuthorized: boolean('auto_renew_authorized').notNull().default(false),
  status: text('status').notNull().default('pending_activation'),
  lastReminderAt: timestamp('last_reminder_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 29. Renewal Events
export const renewalEvents = pgTable('renewal_events', {
  id: serial('id').primaryKey(),
  recurringServiceId: integer('recurring_service_id')
    .references(() => recurringServices.id, { onDelete: 'cascade' })
    .notNull(),
  invoiceId: integer('invoice_id').references(() => invoices.id),
  eventType: text('event_type').notNull(),
  notes: text('notes'),
  actorUserId: integer('actor_user_id').references(() => users.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 30. Application Settings
export const companySettings = pgTable('company_settings', {
  id: serial('id').primaryKey(),
  companyName: text('company_name').notNull(),
  legalName: text('legal_name').notNull(),
  tagline: text('tagline').notNull(),
  email: text('email').notNull(),
  phone: text('phone').notNull(),
  websiteUrl: text('website_url').notNull(),
  addressLine1: text('address_line1').notNull(),
  addressLine2: text('address_line2').notNull().default(''),
  city: text('city').notNull(),
  country: text('country').notNull(),
  taxId: text('tax_id').notNull(),
  registrationNumber: text('registration_number').notNull(),
  bankDetailsNote: text('bank_details_note').notNull(),
  termsAndConditions: text('terms_and_conditions')
    .notNull()
    .default(
      '1. Quotations are valid until the stated expiry date. 2. Scope changes after approval require a revised quotation. 3. Domain, hosting, storage, and third-party store registration fees are billed separately.',
    ),
  defaultCurrency: text('default_currency').notNull().default('NGN'),
  defaultThemeKey: text('default_theme_key').notNull().default('executive'),
  allowCustomerThemeChoice: boolean('allow_customer_theme_choice').notNull().default(true),
  allowGuestQuotations: boolean('allow_guest_quotations').notNull().default(true),
  enableProjectTracking: boolean('enable_project_tracking').notNull().default(true),
  enableDepositPayments: boolean('enable_deposit_payments').notNull().default(true),
  defaultDepositPercent: integer('default_deposit_percent').notNull().default(50),
  autoApproveWithinCatalogue: boolean('auto_approve_within_catalogue').notNull().default(false),
  quoteValidityDays: integer('quote_validity_days').notNull().default(14),
  renewalReminderDaysBefore: integer('renewal_reminder_days_before').notNull().default(14),
  flutterwaveTestMode: boolean('flutterwave_test_mode').notNull().default(false),
  flutterwaveEnabledCurrencies: jsonb('flutterwave_enabled_currencies')
    .$type<string[]>()
    .notNull()
    .default(['NGN', 'USD']),
  flutterwaveBankTransferEnabled: boolean('flutterwave_bank_transfer_enabled').notNull().default(true),
  isDemoCompanyPlaceholder: boolean('is_demo_company_placeholder').notNull().default(false),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 31. Tax & Discount Settings
export const taxSettings = pgTable('tax_settings', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  rateBasisPoints: integer('rate_basis_points').notNull(),
  appliesToCurrency: text('applies_to_currency').notNull().default('ALL'),
  isCompound: boolean('is_compound').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  isDemoData: boolean('is_demo_data').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 32. Notification Templates
export const notificationTemplates = pgTable('notification_templates', {
  id: serial('id').primaryKey(),
  eventKey: text('event_key').notNull().unique(),
  name: text('name').notNull(),
  subject: text('subject').notNull(),
  bodyTemplate: text('body_template').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 33. Notifications
export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  recipientEmail: text('recipient_email').notNull(),
  channel: text('channel').notNull().default('in_app'),
  title: text('title').notNull(),
  message: text('message').notNull(),
  status: text('status').notNull().default('unread'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 34. Audit Logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id),
    actorEmail: text('actor_email').notNull(),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    summary: text('summary').notNull(),
    changes: jsonb('changes').$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [index('audit_logs_entity_idx').on(table.entityType, table.entityId)],
);

// Relations
export const servicesRelations = relations(services, ({ one, many }) => ({
  category: one(serviceCategories, {
    fields: [services.categoryId],
    references: [serviceCategories.id],
  }),
  prices: many(servicePrices),
  features: many(packageFeatures),
}));

export const packageFeaturesRelations = relations(packageFeatures, ({ one }) => ({
  service: one(services, {
    fields: [packageFeatures.serviceId],
    references: [services.id],
  }),
}));

export const servicePricesRelations = relations(servicePrices, ({ one }) => ({
  service: one(services, {
    fields: [servicePrices.serviceId],
    references: [services.id],
  }),
}));

export const quotationsRelations = relations(quotations, ({ one, many }) => ({
  user: one(users, {
    fields: [quotations.userId],
    references: [users.id],
  }),
  items: many(quotationItems),
  proposals: many(workmanshipProposals),
  approvals: many(quotationApprovals),
}));

export const quotationItemsRelations = relations(quotationItems, ({ one }) => ({
  quotation: one(quotations, {
    fields: [quotationItems.quotationId],
    references: [quotations.id],
  }),
}));

export const invoicesRelations = relations(invoices, ({ one, many }) => ({
  quotation: one(quotations, {
    fields: [invoices.quotationId],
    references: [quotations.id],
  }),
  user: one(users, {
    fields: [invoices.userId],
    references: [users.id],
  }),
  items: many(invoiceItems),
  payments: many(payments),
}));

export const invoiceItemsRelations = relations(invoiceItems, ({ one }) => ({
  invoice: one(invoices, {
    fields: [invoiceItems.invoiceId],
    references: [invoices.id],
  }),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  invoice: one(invoices, {
    fields: [payments.invoiceId],
    references: [invoices.id],
  }),
  receipt: one(receipts, {
    fields: [payments.id],
    references: [receipts.paymentId],
  }),
}));
