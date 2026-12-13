import { index, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Schránka salonu: zprávy z kontaktního formuláře na webu salonu.

export const contactMessageStatuses = ['new', 'done'] as const;

export const contactMessages = pgTable(
  'contact_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 200 }).notNull(),
    email: varchar('email', { length: 255 }),
    phone: varchar('phone', { length: 32 }),
    message: text('message').notNull(),
    /** Odkud zpráva přišla (zatím jen 'web'). */
    source: varchar('source', { length: 16 }).notNull().default('web'),
    status: varchar('status', { length: 8 }).notNull().default('new'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tenantCreatedIdx: index('contact_messages_tenant_created_idx').on(
      table.tenantId,
      table.createdAt,
    ),
  }),
);
