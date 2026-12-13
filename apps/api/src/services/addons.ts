// Doplňky služby (např. „Mytí vlasů“ +10 min, +100 Kč): výběr zákazníka
// prodlouží rezervaci a přičte cenu. Sdílí widget (hold) i admin.

import { BadRequestException } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { schema } from '@reserved/db';
import type { Database } from '../db/db.service.js';

export interface ChosenAddon {
  id: string;
  name: string;
  extraMinutes: number;
  extraPriceHellers: number;
}

/**
 * Načte a ověří doplňky (aktivní, patří ke službě). Neznámé id = 400,
 * aby se z widgetu nedal podstrčit doplněk jiné služby nebo salonu.
 */
export async function resolveAddons(
  tx: Database,
  tenantId: string,
  serviceId: string,
  ids: string[] | undefined,
): Promise<{ items: ChosenAddon[]; minutes: number; priceHellers: number }> {
  const unique = [...new Set(ids ?? [])];
  if (unique.length === 0) return { items: [], minutes: 0, priceHellers: 0 };
  const rows = await tx
    .select({
      id: schema.serviceAddons.id,
      name: schema.serviceAddons.name,
      extraMinutes: schema.serviceAddons.extraMinutes,
      extraPriceHellers: schema.serviceAddons.extraPriceHellers,
    })
    .from(schema.serviceAddons)
    .where(
      and(
        eq(schema.serviceAddons.tenantId, tenantId),
        eq(schema.serviceAddons.serviceId, serviceId),
        eq(schema.serviceAddons.isActive, true),
        inArray(schema.serviceAddons.id, unique),
      ),
    );
  if (rows.length !== unique.length) {
    throw new BadRequestException({
      error: { code: 'ADDON_INVALID', message: 'Vybraný doplněk ke službě nepatří.' },
    });
  }
  return {
    items: rows,
    minutes: rows.reduce((s, r) => s + r.extraMinutes, 0),
    priceHellers: rows.reduce((s, r) => s + r.extraPriceHellers, 0),
  };
}
