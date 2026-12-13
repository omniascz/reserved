import { index, integer, jsonb, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';
import { services } from './services.js';

// Historie cen služby (a jejích variant) pro údaj „nejnižší cena za posledních
// 30 dní“ u slev. Plní ji DB trigger na `services` (migrace 0099), takže
// zachytí každou změnu ceny bez ohledu na to, který kód ji udělal.
export const servicePriceHistory = pgTable(
  'service_price_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'cascade' }),
    priceHellers: integer('price_hellers').notNull(),
    /** Kopie metadata.variants v okamžiku změny (ceny variant). */
    variants: jsonb('variants'),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    serviceIdx: index('service_price_history_service_idx').on(t.serviceId, t.changedAt),
  }),
);
