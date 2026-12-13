import { date, index, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';
import { services } from './services.js';
import { employees } from './employees.js';

// Čekací listina pro 1:1 služby (holič): zákazník chce termín v den, kdy je
// plno. Když se v ten den nějaká rezervace zruší, worker `waitlist` pošle
// všem čekajícím zprávu s odkazem na widget (kdo dřív přijde…).

export const bookingWaitlistStatuses = ['waiting', 'notified', 'booked', 'cancelled'] as const;

export const bookingWaitlist = pgTable(
  'booking_waitlist',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'cascade' }),
    /** null = kterýkoli pracovník. */
    employeeId: uuid('employee_id').references(() => employees.id, { onDelete: 'cascade' }),
    /** Požadovaný den (místní datum salonu). */
    desiredDate: date('desired_date').notNull(),
    customerId: uuid('customer_id'),
    customerName: varchar('customer_name', { length: 200 }).notNull(),
    customerEmail: varchar('customer_email', { length: 255 }),
    customerPhone: varchar('customer_phone', { length: 32 }),
    note: text('note'),
    status: varchar('status', { length: 16 }).notNull().default('waiting'),
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tenantDateIdx: index('booking_waitlist_tenant_date_idx').on(table.tenantId, table.desiredDate),
  }),
);

export type BookingWaitlistEntry = typeof bookingWaitlist.$inferSelect;
