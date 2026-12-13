import {
  pgTable,
  uuid,
  varchar,
  integer,
  boolean,
  text,
  timestamp,
  index,
  uniqueIndex,
  date,
  jsonb,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { tenants } from './tenants.js';
import { branches } from './branches.js';
import { users } from './users.js';

// Lehký POS (sprint 10.19) — pultový prodej na recepci.
// Reserved není plná kavárenská pokladna; tohle je „prodej na místě" pro
// booking-studia: prodej permanentky / zboží / ruční položky → platba →
// účtenka → zápis do DB (+ odečet skladu). Plný terminál karet = až s platbami.

// ─── Dodavatelé (sklad, Booksy mezera 11) ─────────────────────────────

export const posSuppliers = pgTable(
  'pos_suppliers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 200 }).notNull(),
    email: varchar('email', { length: 255 }),
    phone: varchar('phone', { length: 32 }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    tenantIdx: index('pos_suppliers_tenant_idx').on(table.tenantId),
  }),
);

// ─── Produkty (retail zboží) ───────────────────────────────────────────

export const posProducts = pgTable(
  'pos_products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 200 }).notNull(),
    sku: varchar('sku', { length: 64 }),
    priceHellers: integer('price_hellers').notNull(),
    /** DPH sazba v procentech (CZ: 21 / 12 / 0). */
    vatRate: integer('vat_rate').notNull().default(21),
    /** Sleduje se sklad? Služby/neskladové = false. */
    tracksStock: boolean('tracks_stock').notNull().default(true),
    stock: integer('stock').notNull().default(0),
    /** Hlídání zásoby: při stavu ≤ minStock se produkt ukáže v „Dochází". */
    minStock: integer('min_stock'),
    /** Nákupní cena za kus (pro hodnotu skladu). */
    costHellers: integer('cost_hellers'),
    supplierId: uuid('supplier_id').references(() => posSuppliers.id, { onDelete: 'set null' }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    tenantIdx: index('pos_products_tenant_idx').on(table.tenantId),
  }),
);
export type PosProduct = typeof posProducts.$inferSelect;

// ─── Prodeje + položky ──────────────────────────────────────────────────

export const posPaymentMethods = ['cash', 'card_manual', 'voucher', 'qr_bank'] as const;
export type PosPaymentMethod = (typeof posPaymentMethods)[number];

export const posSales = pgTable(
  'pos_sales',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    customerId: uuid('customer_id'),
    /** Pořadové číslo účtenky v rámci tenanta, formát R-YYYY-NNNN. */
    receiptNumber: varchar('receipt_number', { length: 32 }).notNull(),
    totalHellers: integer('total_hellers').notNull(),
    currency: varchar('currency', { length: 3 }).notNull().default('CZK'),
    paymentMethod: varchar('payment_method', { length: 16 }).notNull(),
    note: text('note'),
    /** Zaplacená rezervace (pokladna z kalendáře); jedna rezervace = nejvýš jedna účtenka. */
    bookingId: uuid('booking_id'),
    /** Sleva z položek (haléře); totalHellers je už po slevě. */
    discountHellers: integer('discount_hellers').notNull().default(0),
    /** Spropitné (haléře) — mimo tržbu (totalHellers), placené stejnou metodou. */
    tipHellers: integer('tip_hellers').notNull().default(0),
    tipEmployeeId: uuid('tip_employee_id'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tenantIdx: index('pos_sales_tenant_idx').on(table.tenantId, table.createdAt),
    receiptIdx: index('pos_sales_receipt_idx').on(table.tenantId, table.receiptNumber),
    bookingUniq: uniqueIndex('pos_sales_booking_uniq')
      .on(table.bookingId)
      .where(sql`booking_id IS NOT NULL`),
  }),
);

/** Uzávěrka pokladny za den: počáteční hotovost, očekávaná vs. napočítaná. */
export const posCashClosures = pgTable(
  'pos_cash_closures',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    businessDate: date('business_date').notNull(),
    openingFloatHellers: integer('opening_float_hellers').notNull().default(0),
    /** Hotovost podle systému: počáteční + hotovostní prodeje + spropitné v hotovosti. */
    expectedCashHellers: integer('expected_cash_hellers').notNull(),
    countedCashHellers: integer('counted_cash_hellers').notNull(),
    differenceHellers: integer('difference_hellers').notNull(),
    /** Součty dne podle metody platby (snapshot). */
    totals: jsonb('totals').notNull().default({}),
    note: text('note'),
    closedBy: uuid('closed_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tenantDateUniq: uniqueIndex('pos_cash_closures_tenant_date_uniq').on(
      table.tenantId,
      table.businessDate,
    ),
  }),
);
export type PosSale = typeof posSales.$inferSelect;

export const posSaleItemTypes = ['product', 'pack', 'manual'] as const;
export type PosSaleItemType = (typeof posSaleItemTypes)[number];

export const posSaleItems = pgTable(
  'pos_sale_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => posSales.id, { onDelete: 'cascade' }),
    /** product | pack | manual. */
    itemType: varchar('item_type', { length: 16 }).notNull(),
    /** Odkaz na produkt (pos_products.id) nebo šablonu permanentky (credit_packs.id). */
    refId: uuid('ref_id'),
    name: varchar('name', { length: 200 }).notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitPriceHellers: integer('unit_price_hellers').notNull(),
    vatRate: integer('vat_rate').notNull().default(21),
    lineTotalHellers: integer('line_total_hellers').notNull(),
  },
  (table) => ({
    saleIdx: index('pos_sale_items_sale_idx').on(table.saleId),
  }),
);
export type PosSaleItem = typeof posSaleItems.$inferSelect;

// ─── Pohyby skladu + spotřeba materiálu u služeb (Booksy mezera 11) ────

/** receipt = příjem dodávky, stocktake = inventura, usage = spotřeba při službě,
 *  sale = prodej na pokladně, writeoff = odpis (rozbité, prošlé). */
export const stockMovementKinds = ['receipt', 'stocktake', 'usage', 'sale', 'writeoff'] as const;

export const posStockMovements = pgTable(
  'pos_stock_movements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => posProducts.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 20 }).notNull(),
    /** Změna stavu (+ příjem, − výdej). */
    quantity: integer('quantity').notNull(),
    stockAfter: integer('stock_after').notNull(),
    bookingId: uuid('booking_id'),
    supplierId: uuid('supplier_id'),
    note: text('note'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    productIdx: index('pos_stock_movements_product_idx').on(table.productId, table.createdAt),
    tenantIdx: index('pos_stock_movements_tenant_idx').on(table.tenantId, table.createdAt),
  }),
);

/** Kolik kusů produktu se spotřebuje při jedné návštěvě služby. */
export const serviceProductUsage = pgTable(
  'service_product_usage',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id').notNull(),
    productId: uuid('product_id')
      .notNull()
      .references(() => posProducts.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
  },
  (table) => ({
    serviceProductUniq: uniqueIndex('service_product_usage_uniq').on(
      table.serviceId,
      table.productId,
    ),
  }),
);
