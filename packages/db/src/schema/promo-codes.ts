// Slevové kódy pro online rezervace (widget).

import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

export const promoCodes = pgTable(
  'promo_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** Kód velkými písmeny (porovnává se bez ohledu na velikost). */
    code: varchar('code', { length: 40 }).notNull(),
    /** Buď procenta, nebo pevná částka v haléřích. */
    discountPercent: integer('discount_percent'),
    discountHellers: integer('discount_hellers'),
    validFrom: date('valid_from'),
    validUntil: date('valid_until'),
    /** null = neomezeně. */
    maxUses: integer('max_uses'),
    usedCount: integer('used_count').notNull().default(0),
    /** Prázdné = všechny služby. */
    serviceIds: jsonb('service_ids').$type<string[]>().notNull().default([]),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tenantCodeUniq: uniqueIndex('promo_codes_tenant_code_uniq').on(table.tenantId, table.code),
    tenantIdx: index('promo_codes_tenant_idx').on(table.tenantId),
  }),
);
export type PromoCode = typeof promoCodes.$inferSelect;
