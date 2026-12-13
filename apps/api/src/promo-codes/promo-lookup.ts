// Vyhledání platného slevového kódu (v transakci volajícího).

import { and, eq, sql } from 'drizzle-orm';
import { schema } from '@reserved/db';

type PromoCode = typeof schema.promoCodes.$inferSelect;
import type { Database } from '../db/db.service.js';

export async function findValidPromo(
  tx: Database,
  tenantId: string,
  code: string,
  serviceId: string,
): Promise<PromoCode | null> {
  const [p] = await tx
    .select()
    .from(schema.promoCodes)
    .where(
      and(
        eq(schema.promoCodes.tenantId, tenantId),
        eq(schema.promoCodes.code, code.trim().toUpperCase()),
        eq(schema.promoCodes.isActive, true),
        // Platnost podle dne v časové zóně provozovny.
        sql`(${schema.promoCodes.validFrom} IS NULL OR ${schema.promoCodes.validFrom} <= (SELECT (now() AT TIME ZONE t.timezone)::date FROM tenants t WHERE t.id = ${tenantId}))`,
        sql`(${schema.promoCodes.validUntil} IS NULL OR ${schema.promoCodes.validUntil} >= (SELECT (now() AT TIME ZONE t.timezone)::date FROM tenants t WHERE t.id = ${tenantId}))`,
        sql`(${schema.promoCodes.maxUses} IS NULL OR ${schema.promoCodes.usedCount} < ${schema.promoCodes.maxUses})`,
      ),
    )
    .limit(1);
  if (!p) return null;
  if (p.serviceIds.length > 0 && !p.serviceIds.includes(serviceId)) return null;
  return p;
}

/** Atomicky započte použití; false = kód mezitím vyčerpán. */
export async function consumePromo(tx: Database, promoId: string): Promise<boolean> {
  const rows = await tx
    .update(schema.promoCodes)
    .set({ usedCount: sql`${schema.promoCodes.usedCount} + 1` })
    .where(
      and(
        eq(schema.promoCodes.id, promoId),
        sql`(${schema.promoCodes.maxUses} IS NULL OR ${schema.promoCodes.usedCount} < ${schema.promoCodes.maxUses})`,
      ),
    )
    .returning({ id: schema.promoCodes.id });
  return rows.length > 0;
}
