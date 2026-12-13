// Sklad (Booksy mezera 11): dodavatelé, příjem dodávky, inventura, odpis,
// historie pohybů, „dochází" a spotřeba materiálu u služeb.

import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { schema } from '@reserved/db';
import { type AppRole, type TenantContext } from '@reserved/rls-multitenancy';
import type { Database } from '../db/db.service.js';
import { DbService } from '../db/db.service.js';

const MANAGE_ROLES: AppRole[] = ['owner', 'manager'];

function ctxFor(tenantId: string, userId: string, role: AppRole): TenantContext {
  return { tenantId, userId, role };
}

function assertCanManage(role: AppRole): void {
  if (!MANAGE_ROLES.includes(role)) {
    throw new ForbiddenException({
      error: { code: 'INSUFFICIENT_ROLE', message: 'Sklad spravuje jen majitel nebo manažer.' },
    });
  }
}

export interface SupplierInput {
  name: string;
  email?: string | null;
  phone?: string | null;
  note?: string | null;
}

@Injectable()
export class InventoryService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  private run<T>(
    tenantId: string,
    userId: string,
    role: AppRole,
    fn: (tx: Database) => Promise<T>,
  ) {
    assertCanManage(role);
    return this.db.withRlsContext(ctxFor(tenantId, userId, role), fn);
  }

  // ─── Dodavatelé ─────────────────────────────────────────────────────

  listSuppliers(tenantId: string, userId: string, role: AppRole) {
    return this.run(tenantId, userId, role, (tx) =>
      tx
        .select()
        .from(schema.posSuppliers)
        .where(
          and(eq(schema.posSuppliers.tenantId, tenantId), isNull(schema.posSuppliers.deletedAt)),
        )
        .orderBy(schema.posSuppliers.name),
    );
  }

  createSupplier(tenantId: string, userId: string, role: AppRole, dto: SupplierInput) {
    return this.run(tenantId, userId, role, async (tx) => {
      const [row] = await tx
        .insert(schema.posSuppliers)
        .values({
          tenantId,
          name: dto.name,
          email: dto.email ?? null,
          phone: dto.phone ?? null,
          note: dto.note ?? null,
        })
        .returning();
      return row!;
    });
  }

  updateSupplier(
    tenantId: string,
    userId: string,
    role: AppRole,
    id: string,
    dto: Partial<SupplierInput>,
  ) {
    return this.run(tenantId, userId, role, async (tx) => {
      const [row] = await tx
        .update(schema.posSuppliers)
        .set({
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.email !== undefined && { email: dto.email }),
          ...(dto.phone !== undefined && { phone: dto.phone }),
          ...(dto.note !== undefined && { note: dto.note }),
        })
        .where(
          and(
            eq(schema.posSuppliers.id, id),
            eq(schema.posSuppliers.tenantId, tenantId),
            isNull(schema.posSuppliers.deletedAt),
          ),
        )
        .returning();
      if (!row) {
        throw new NotFoundException({
          error: { code: 'SUPPLIER_NOT_FOUND', message: 'Dodavatel nenalezen.' },
        });
      }
      return row;
    });
  }

  deleteSupplier(tenantId: string, userId: string, role: AppRole, id: string) {
    return this.run(tenantId, userId, role, async (tx) => {
      await tx
        .update(schema.posSuppliers)
        .set({ deletedAt: new Date() })
        .where(and(eq(schema.posSuppliers.id, id), eq(schema.posSuppliers.tenantId, tenantId)));
      return { deleted: true };
    });
  }

  // ─── Pohyby skladu ──────────────────────────────────────────────────

  /** Načte skladové produkty salonu; neznámý / neskladový produkt = chyba. */
  private async products(tx: Database, tenantId: string, ids: string[]) {
    const rows = await tx
      .select()
      .from(schema.posProducts)
      .where(
        and(
          eq(schema.posProducts.tenantId, tenantId),
          inArray(schema.posProducts.id, ids),
          isNull(schema.posProducts.deletedAt),
        ),
      );
    for (const id of ids) {
      const p = rows.find((r) => r.id === id);
      if (!p || !p.tracksStock) {
        throw new BadRequestException({
          error: { code: 'PRODUCT_NOT_FOUND', message: 'Produkt nenalezen nebo nesleduje sklad.' },
        });
      }
    }
    return rows;
  }

  private async move(
    tx: Database,
    tenantId: string,
    userId: string,
    m: {
      productId: string;
      kind: 'receipt' | 'stocktake' | 'writeoff';
      delta: number;
      supplierId?: string | null;
      note?: string | null;
      costHellers?: number | null;
    },
  ) {
    const [p] = await tx
      .update(schema.posProducts)
      .set({
        stock: sql`${schema.posProducts.stock} + ${m.delta}`,
        ...(m.costHellers != null && { costHellers: m.costHellers }),
        updatedAt: new Date(),
      })
      .where(and(eq(schema.posProducts.id, m.productId), eq(schema.posProducts.tenantId, tenantId)))
      .returning({ stock: schema.posProducts.stock });
    await tx.insert(schema.posStockMovements).values({
      tenantId,
      productId: m.productId,
      kind: m.kind,
      quantity: m.delta,
      stockAfter: p!.stock,
      supplierId: m.supplierId ?? null,
      note: m.note ?? null,
      createdBy: userId,
    });
    return { productId: m.productId, stock: p!.stock };
  }

  /** Příjem dodávky: přičte kusy, případně aktualizuje nákupní cenu. */
  receive(
    tenantId: string,
    userId: string,
    role: AppRole,
    dto: {
      supplierId?: string | null;
      note?: string | null;
      items: Array<{ productId: string; quantity: number; costHellers?: number | null }>;
    },
  ) {
    return this.run(tenantId, userId, role, async (tx) => {
      await this.products(
        tx,
        tenantId,
        dto.items.map((i) => i.productId),
      );
      const out = [];
      for (const i of dto.items) {
        out.push(
          await this.move(tx, tenantId, userId, {
            productId: i.productId,
            kind: 'receipt',
            delta: i.quantity,
            supplierId: dto.supplierId,
            note: dto.note,
            costHellers: i.costHellers,
          }),
        );
      }
      return out;
    });
  }

  /** Inventura: zapíše napočítaný stav; rozdíl se uloží jako pohyb. */
  stocktake(
    tenantId: string,
    userId: string,
    role: AppRole,
    dto: { note?: string | null; items: Array<{ productId: string; counted: number }> },
  ) {
    return this.run(tenantId, userId, role, async (tx) => {
      const rows = await this.products(
        tx,
        tenantId,
        dto.items.map((i) => i.productId),
      );
      const out = [];
      for (const i of dto.items) {
        const p = rows.find((r) => r.id === i.productId)!;
        const delta = i.counted - p.stock;
        out.push({
          ...(await this.move(tx, tenantId, userId, {
            productId: i.productId,
            kind: 'stocktake',
            delta,
            note: dto.note,
          })),
          difference: delta,
        });
      }
      return out;
    });
  }

  /** Odpis (rozbité, prošlé, vlastní spotřeba). */
  writeOff(
    tenantId: string,
    userId: string,
    role: AppRole,
    dto: { productId: string; quantity: number; note: string },
  ) {
    return this.run(tenantId, userId, role, async (tx) => {
      await this.products(tx, tenantId, [dto.productId]);
      return this.move(tx, tenantId, userId, {
        productId: dto.productId,
        kind: 'writeoff',
        delta: -dto.quantity,
        note: dto.note,
      });
    });
  }

  movements(tenantId: string, userId: string, role: AppRole, productId?: string) {
    return this.run(tenantId, userId, role, (tx) =>
      tx
        .select({
          id: schema.posStockMovements.id,
          productId: schema.posStockMovements.productId,
          productName: schema.posProducts.name,
          kind: schema.posStockMovements.kind,
          quantity: schema.posStockMovements.quantity,
          stockAfter: schema.posStockMovements.stockAfter,
          bookingId: schema.posStockMovements.bookingId,
          note: schema.posStockMovements.note,
          createdAt: schema.posStockMovements.createdAt,
        })
        .from(schema.posStockMovements)
        .innerJoin(
          schema.posProducts,
          eq(schema.posProducts.id, schema.posStockMovements.productId),
        )
        .where(
          and(
            eq(schema.posStockMovements.tenantId, tenantId),
            productId ? eq(schema.posStockMovements.productId, productId) : undefined,
          ),
        )
        .orderBy(desc(schema.posStockMovements.createdAt))
        .limit(500),
    );
  }

  /** Dochází: stav ≤ minimální zásoba. */
  lowStock(tenantId: string, userId: string, role: AppRole) {
    return this.run(tenantId, userId, role, (tx) =>
      tx
        .select({
          id: schema.posProducts.id,
          name: schema.posProducts.name,
          stock: schema.posProducts.stock,
          minStock: schema.posProducts.minStock,
          supplierName: schema.posSuppliers.name,
          supplierEmail: schema.posSuppliers.email,
        })
        .from(schema.posProducts)
        .leftJoin(schema.posSuppliers, eq(schema.posSuppliers.id, schema.posProducts.supplierId))
        .where(
          and(
            eq(schema.posProducts.tenantId, tenantId),
            eq(schema.posProducts.tracksStock, true),
            isNull(schema.posProducts.deletedAt),
            isNotNull(schema.posProducts.minStock),
            lte(schema.posProducts.stock, schema.posProducts.minStock),
          ),
        )
        .orderBy(schema.posProducts.name),
    );
  }

  // ─── Spotřeba materiálu u služby ────────────────────────────────────

  getServiceUsage(tenantId: string, userId: string, role: AppRole, serviceId: string) {
    return this.run(tenantId, userId, role, (tx) =>
      tx
        .select({
          productId: schema.serviceProductUsage.productId,
          productName: schema.posProducts.name,
          quantity: schema.serviceProductUsage.quantity,
        })
        .from(schema.serviceProductUsage)
        .innerJoin(
          schema.posProducts,
          eq(schema.posProducts.id, schema.serviceProductUsage.productId),
        )
        .where(
          and(
            eq(schema.serviceProductUsage.tenantId, tenantId),
            eq(schema.serviceProductUsage.serviceId, serviceId),
          ),
        ),
    );
  }

  /** Nahradí celý seznam spotřeby služby. */
  setServiceUsage(
    tenantId: string,
    userId: string,
    role: AppRole,
    serviceId: string,
    items: Array<{ productId: string; quantity: number }>,
  ) {
    return this.run(tenantId, userId, role, async (tx) => {
      const [svc] = await tx
        .select({ id: schema.services.id })
        .from(schema.services)
        .where(and(eq(schema.services.id, serviceId), eq(schema.services.tenantId, tenantId)))
        .limit(1);
      if (!svc) {
        throw new NotFoundException({
          error: { code: 'SERVICE_NOT_FOUND', message: 'Služba nenalezena.' },
        });
      }
      if (items.length)
        await this.products(
          tx,
          tenantId,
          items.map((i) => i.productId),
        );
      await tx
        .delete(schema.serviceProductUsage)
        .where(
          and(
            eq(schema.serviceProductUsage.tenantId, tenantId),
            eq(schema.serviceProductUsage.serviceId, serviceId),
          ),
        );
      if (items.length) {
        await tx
          .insert(schema.serviceProductUsage)
          .values(items.map((i) => ({ tenantId, serviceId, ...i })));
      }
      return items;
    });
  }
}
