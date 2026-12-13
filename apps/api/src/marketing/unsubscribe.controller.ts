// Odhlášení z marketingových zpráv (kampaně, narozeniny, „čas na další návštěvu").
// Odkaz v každé takové zprávě nese id odeslané notifikace (náhodné UUID) —
// funguje jako tajný klíč, není potřeba další token ani přihlášení.
// GET jen ukáže, o jaký salon jde (odkaz může otevřít i antivirový skener);
// odhlásí až POST z tlačítka na stránce portálu.

import { Controller, Get, HttpCode, Inject, NotFoundException, Param, Post } from '@nestjs/common';
import { and, eq, or } from 'drizzle-orm';
import { schema } from '@reserved/db';
import { serviceContext } from '@reserved/rls-multitenancy';
import { Public } from '../auth/decorators/public.decorator.js';
import { DbService, type Database } from '../db/db.service.js';

/** Druhy zpráv, které se posílají jen se souhlasem a dají se odhlásit. */
export const MARKETING_KINDS = ['marketing', 'birthday', 'rebook'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('public/unsubscribe')
export class UnsubscribeController {
  constructor(@Inject(DbService) private readonly dbService: DbService) {}

  @Public()
  @Get(':id')
  async show(@Param('id') id: string) {
    return this.dbService.withRlsContext(serviceContext(), async (tx) => {
      const found = await this.resolve(tx, id);
      return {
        data: {
          tenantName: found.tenantName,
          unsubscribed: found.customers.every((c) => !c.optIn),
        },
      };
    });
  }

  @Public()
  @Post(':id')
  @HttpCode(200)
  async unsubscribe(@Param('id') id: string) {
    return this.dbService.withRlsContext(serviceContext(), async (tx) => {
      const found = await this.resolve(tx, id);
      for (const c of found.customers) {
        await tx
          .update(schema.customers)
          .set({ marketingOptIn: false, updatedAt: new Date() })
          .where(eq(schema.customers.id, c.id));
      }
      return { data: { tenantName: found.tenantName, unsubscribed: true } };
    });
  }

  private async resolve(tx: Database, id: string) {
    const notFound = new NotFoundException({
      error: { code: 'UNSUBSCRIBE_LINK_INVALID', message: 'Odkaz pro odhlášení neplatí.' },
    });
    if (!UUID.test(id)) throw notFound;
    const [n] = await tx
      .select({
        tenantId: schema.notifications.tenantId,
        recipient: schema.notifications.recipient,
        metadata: schema.notifications.metadata,
        tenantName: schema.tenants.name,
      })
      .from(schema.notifications)
      .innerJoin(schema.tenants, eq(schema.tenants.id, schema.notifications.tenantId))
      .where(eq(schema.notifications.id, id))
      .limit(1);
    const meta = (n?.metadata as Record<string, unknown> | null) ?? {};
    if (!n || !MARKETING_KINDS.includes(String(meta.kind))) throw notFound;

    // Zákazník podle id ve zprávě; starší zprávy ho nemají → podle adresy / čísla.
    const customerId = typeof meta.customerId === 'string' ? meta.customerId : null;
    const customers = await tx
      .select({ id: schema.customers.id, optIn: schema.customers.marketingOptIn })
      .from(schema.customers)
      .where(
        and(
          eq(schema.customers.tenantId, n.tenantId),
          customerId && UUID.test(customerId)
            ? eq(schema.customers.id, customerId)
            : or(
                eq(schema.customers.email, n.recipient.toLowerCase()),
                eq(schema.customers.phone, n.recipient),
              ),
        ),
      );
    return { tenantName: n.tenantName, customers };
  }
}
