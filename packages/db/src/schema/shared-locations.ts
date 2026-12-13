import { pgTable, uuid, varchar, timestamp, uniqueIndex, index } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Sdílená provozovna (Booksy mezera 16): víc samostatných podniků (pronájem křesla)
// pod jednou adresou. Každý má dál vlastní účet, klienty a kalendář; společná je jen
// veřejná stránka místa se seznamem podniků. Spravuje ji hostitel (provozovatel).

export const sharedLocations = pgTable(
  'shared_locations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Veřejný kód v adrese stránky místa (/misto/<code>). */
    code: varchar('code', { length: 16 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    address: varchar('address', { length: 300 }),
    hostTenantId: uuid('host_tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** Kód, kterým se přidá další podnik (hostitel ho pošle nájemci). */
    inviteCode: varchar('invite_code', { length: 16 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    codeUniq: uniqueIndex('shared_locations_code_uniq').on(table.code),
    inviteUniq: uniqueIndex('shared_locations_invite_uniq').on(table.inviteCode),
    hostUniq: uniqueIndex('shared_locations_host_uniq').on(table.hostTenantId),
  }),
);

export const sharedLocationMembers = pgTable(
  'shared_location_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => sharedLocations.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    /** Podnik může být jen v jednom sdíleném místě. */
    tenantUniq: uniqueIndex('shared_location_members_tenant_uniq').on(table.tenantId),
    locationIdx: index('shared_location_members_location_idx').on(table.locationId),
  }),
);
