// Doplňky služby (např. „Mytí vlasů“ +10 min, +100 Kč): výběr zákazníka
// prodlouží rezervaci a přičte cenu. Sdílí widget (hold) i admin.

import { randomUUID } from 'node:crypto';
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

export interface ServiceVariant {
  id: string;
  name: string;
  durationMinutes: number;
  priceHellers: number;
}

/** Nové varianty dostanou id (podle něj je zákazník vybírá). */
export function withVariantIds(
  variants: Array<Omit<ServiceVariant, 'id'> & { id?: string }>,
): ServiceVariant[] {
  return variants.map((v) => ({ ...v, id: v.id ?? randomUUID() }));
}

export function variantsOf(metadata: unknown): ServiceVariant[] {
  const v = (metadata as { variants?: ServiceVariant[] | null } | null)?.variants;
  return Array.isArray(v) ? v : [];
}

/**
 * Zvolená varianta jako položka „doplňku“ s rozdílem délky a ceny proti
 * základní službě — rezervace, držení termínu i cena pak fungují beze změny.
 * Služba s variantami a bez volby: `requireVariant` → 400 (widget), jinak základ.
 */
async function resolveVariant(
  tx: Database,
  tenantId: string,
  serviceId: string,
  variantId: string | null | undefined,
  requireVariant: boolean,
): Promise<ChosenAddon | null> {
  const [svc] = await tx
    .select({
      durationMinutes: schema.services.durationMinutes,
      priceHellers: schema.services.priceHellers,
      metadata: schema.services.metadata,
    })
    .from(schema.services)
    .where(and(eq(schema.services.id, serviceId), eq(schema.services.tenantId, tenantId)))
    .limit(1);
  const variants = variantsOf(svc?.metadata);
  if (!variantId) {
    if (requireVariant && variants.length > 0) {
      throw new BadRequestException({
        error: { code: 'VARIANT_REQUIRED', message: 'Vyberte variantu služby.' },
      });
    }
    return null;
  }
  const v = variants.find((x) => x.id === variantId);
  if (!svc || !v) {
    throw new BadRequestException({
      error: { code: 'VARIANT_INVALID', message: 'Vybraná varianta ke službě nepatří.' },
    });
  }
  return {
    id: v.id,
    name: `Varianta: ${v.name}`,
    extraMinutes: v.durationMinutes - svc.durationMinutes,
    extraPriceHellers: v.priceHellers - svc.priceHellers,
  };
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
  variantId?: string | null,
  requireVariant = false,
): Promise<{ items: ChosenAddon[]; minutes: number; priceHellers: number }> {
  const variant = await resolveVariant(tx, tenantId, serviceId, variantId, requireVariant);
  const unique = [...new Set(ids ?? [])];
  const rows = unique.length === 0 ? [] : await loadAddons(tx, tenantId, serviceId, unique);
  const items = variant ? [variant, ...rows] : rows;
  return {
    items,
    minutes: items.reduce((s, r) => s + r.extraMinutes, 0),
    priceHellers: items.reduce((s, r) => s + r.extraPriceHellers, 0),
  };
}

async function loadAddons(
  tx: Database,
  tenantId: string,
  serviceId: string,
  unique: string[],
): Promise<ChosenAddon[]> {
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
  return rows;
}
