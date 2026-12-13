import {
  customType,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';
import { bookings } from './bookings.js';

// Fotky klienta z návštěvy (před/po). Citlivá data: jsou v DB pod RLS a čtou se
// jen přihlášeným API (žádné veřejné URL jako u loga nebo fotek služeb).

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const clientPhotos = pgTable(
  'client_photos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id'),
    contentType: varchar('content_type', { length: 32 }).notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    data: bytea('data').notNull(),
    note: text('note'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    bookingIdx: index('client_photos_booking_idx').on(table.bookingId),
    customerIdx: index('client_photos_customer_idx').on(table.tenantId, table.customerId),
  }),
);
