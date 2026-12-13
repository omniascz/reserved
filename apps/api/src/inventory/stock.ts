// Spotřeba materiálu při službě: po dokončení návštěvy se odečte ze skladu.
// Bez DI (volá se z BookingsService uvnitř jeho transakce; PosModule už
// BookingsModule importuje, opačný import by byl kruhový).

import { and, eq, sql } from 'drizzle-orm';
import { schema } from '@reserved/db';
import type { Database } from '../db/db.service.js';

/** Idempotentní na rezervaci. Sklad smí jít pod nulu (materiál se reálně spotřeboval,
 *  rozdíl ukáže inventura). Vrací počet odepsaných produktů. */
export async function deductServiceUsage(
  tx: Database,
  tenantId: string,
  bookingId: string,
  serviceId: string,
): Promise<number> {
  const [done] = await tx
    .select({ id: schema.posStockMovements.id })
    .from(schema.posStockMovements)
    .where(
      and(
        eq(schema.posStockMovements.bookingId, bookingId),
        eq(schema.posStockMovements.kind, 'usage'),
      ),
    )
    .limit(1);
  if (done) return 0;
  const usage = await tx
    .select({
      productId: schema.serviceProductUsage.productId,
      quantity: schema.serviceProductUsage.quantity,
    })
    .from(schema.serviceProductUsage)
    .innerJoin(schema.posProducts, eq(schema.posProducts.id, schema.serviceProductUsage.productId))
    .where(
      and(
        eq(schema.serviceProductUsage.tenantId, tenantId),
        eq(schema.serviceProductUsage.serviceId, serviceId),
        eq(schema.posProducts.tracksStock, true),
      ),
    );
  for (const u of usage) {
    const [p] = await tx
      .update(schema.posProducts)
      .set({ stock: sql`${schema.posProducts.stock} - ${u.quantity}`, updatedAt: new Date() })
      .where(eq(schema.posProducts.id, u.productId))
      .returning({ stock: schema.posProducts.stock });
    await tx.insert(schema.posStockMovements).values({
      tenantId,
      productId: u.productId,
      kind: 'usage',
      quantity: -u.quantity,
      stockAfter: p!.stock,
      bookingId,
    });
  }
  return usage.length;
}
