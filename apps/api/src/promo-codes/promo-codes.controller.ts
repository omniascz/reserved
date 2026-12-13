// Slevové kódy: správa v adminu + veřejná kontrola kódu pro widget.

import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { schema } from '@reserved/db';
import { serviceContext } from '@reserved/rls-multitenancy';
import { Public } from '../auth/decorators/public.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../auth/zod-validation.pipe.js';
import { DbService } from '../db/db.service.js';
import { DrizzleTenantLookup } from '../tenant/tenant-lookup.service.js';
import { extractBookingRules } from '../settings/settings.types.js';
import {
  autoDiscount,
  bestDiscount,
  lowestListPrice30d,
  promoDiscount,
  timeSurcharge,
} from './pricing.js';
import { findValidPromo } from './promo-lookup.js';

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const CreatePromoSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(3)
      .max(40)
      .regex(/^[A-Za-z0-9_-]+$/, 'Kód smí obsahovat jen písmena bez diakritiky, číslice, - a _.'),
    discountPercent: z.number().int().min(1).max(100).nullable().optional(),
    discountHellers: z.number().int().min(100).max(100_000_000).nullable().optional(),
    validFrom: DATE.nullable().optional(),
    validUntil: DATE.nullable().optional(),
    maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
    serviceIds: z.array(z.string().uuid()).max(200).default([]),
  })
  .refine((d) => !!d.discountPercent !== !!d.discountHellers, {
    message: 'Zadejte slevu buď v procentech, nebo v korunách.',
  });
type CreatePromoDto = z.infer<typeof CreatePromoSchema>;
const UpdatePromoSchema = z.object({ isActive: z.boolean() });
const MANAGE = ['owner', 'manager'];

@Controller('admin/promo-codes')
export class AdminPromoCodesController {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  private ctx(u: AccessTokenPayload) {
    if (!MANAGE.includes(u.role)) {
      throw new ForbiddenException({
        error: { code: 'INSUFFICIENT_ROLE', message: 'Nedostatečná oprávnění.' },
      });
    }
    return { tenantId: u.tenantId, userId: u.sub, role: u.role };
  }

  @Get()
  async list(@CurrentUser() u: AccessTokenPayload) {
    const data = await this.db.withRlsContext(this.ctx(u), (tx) =>
      tx
        .select()
        .from(schema.promoCodes)
        .where(eq(schema.promoCodes.tenantId, u.tenantId))
        .orderBy(desc(schema.promoCodes.createdAt)),
    );
    return { data };
  }

  @Post()
  @HttpCode(201)
  async create(
    @CurrentUser() u: AccessTokenPayload,
    @Body(new ZodValidationPipe(CreatePromoSchema)) dto: CreatePromoDto,
  ) {
    try {
      const [row] = await this.db.withRlsContext(this.ctx(u), (tx) =>
        tx
          .insert(schema.promoCodes)
          .values({
            tenantId: u.tenantId,
            code: dto.code.toUpperCase(),
            discountPercent: dto.discountPercent ?? null,
            discountHellers: dto.discountHellers ?? null,
            validFrom: dto.validFrom ?? null,
            validUntil: dto.validUntil ?? null,
            maxUses: dto.maxUses ?? null,
            serviceIds: dto.serviceIds,
          })
          .returning(),
      );
      return { data: row };
    } catch (e) {
      const err = e as { code?: string; cause?: { code?: string } };
      if ((err.code ?? err.cause?.code) === '23505') {
        throw new ConflictException({
          error: { code: 'PROMO_EXISTS', message: 'Takový kód už existuje.' },
        });
      }
      throw e;
    }
  }

  @Patch(':id')
  async update(
    @CurrentUser() u: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdatePromoSchema)) dto: z.infer<typeof UpdatePromoSchema>,
  ) {
    const [row] = await this.db.withRlsContext(this.ctx(u), (tx) =>
      tx
        .update(schema.promoCodes)
        .set({ isActive: dto.isActive })
        .where(and(eq(schema.promoCodes.id, id), eq(schema.promoCodes.tenantId, u.tenantId)))
        .returning(),
    );
    if (!row)
      throw new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Kód nenalezen.' } });
    return { data: row };
  }
}

@Controller('public/:slug/pricing')
export class PublicPricingController {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(DrizzleTenantLookup) private readonly tenants: DrizzleTenantLookup,
  ) {}

  /**
   * GET /public/:slug/pricing/quote?serviceId=&startsAt=&priceHellers=&code=
   * Náhled ceny ve widgetu. Závazně se sleva počítá až při potvrzení rezervace.
   */
  @Public()
  @Throttle({ short: { limit: 30, ttl: 60_000 } })
  @Get('quote')
  async quote(
    @Param('slug') slug: string,
    @Query('serviceId') serviceId: string,
    @Query('startsAt') startsAt: string,
    @Query('priceHellers') priceRaw: string,
    @Query('code') code?: string,
    @Query('variantId') variantId?: string,
  ) {
    const tenant = await this.tenants.bySlug(slug);
    if (!tenant)
      throw new NotFoundException({
        error: { code: 'TENANT_NOT_FOUND', message: 'Salon nenalezen.' },
      });
    const price = Number(priceRaw);
    const start = new Date(startsAt);
    if (
      !z.string().uuid().safeParse(serviceId).success ||
      !Number.isInteger(price) ||
      price < 0 ||
      Number.isNaN(start.getTime()) ||
      (variantId !== undefined && !z.string().uuid().safeParse(variantId).success)
    ) {
      throw new BadRequestException({
        error: { code: 'INVALID_QUERY', message: 'Neplatné parametry.' },
      });
    }
    return this.db.withRlsContext(serviceContext(tenant.id), async (tx) => {
      const [t] = await tx
        .select({ settings: schema.tenants.settings, timezone: schema.tenants.timezone })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenant.id))
        .limit(1);
      const rules = extractBookingRules(t?.settings);
      const ctx = { timezone: t?.timezone ?? 'Europe/Prague', serviceId };
      const surcharge = timeSurcharge(rules, start, ctx, price);
      const priced = price + (surcharge?.surchargeHellers ?? 0);
      const promo = code ? await findValidPromo(tx, tenant.id, code, serviceId) : null;
      const applied = bestDiscount(
        promo ? promoDiscount(promo, priced) : null,
        autoDiscount(rules, start, new Date(), priced, ctx),
      );
      // Nejnižší cena za 30 dní: ceníkový pokles za 30 dní se odečte od zobrazené
      // ceny (ta může obsahovat doplňky / cenu pracovníka, které historie nemá).
      let lowest30dHellers: number | null = null;
      if (applied) {
        const [svc] = await tx
          .select({ price: schema.services.priceHellers, metadata: schema.services.metadata })
          .from(schema.services)
          .where(and(eq(schema.services.id, serviceId), eq(schema.services.tenantId, tenant.id)))
          .limit(1);
        const variants =
          (svc?.metadata as { variants?: Array<{ id: string; priceHellers: number }> } | null)
            ?.variants ?? [];
        const current = variantId
          ? variants.find((v) => v.id === variantId)?.priceHellers
          : svc?.price;
        const lowest = await lowestListPrice30d(tx, serviceId, variantId ?? null, new Date());
        if (current !== undefined && lowest !== null) {
          lowest30dHellers = priced - Math.max(0, current - lowest);
        }
      }
      return {
        data: {
          codeValid: code ? !!promo : null,
          surcharge,
          discount: applied,
          lowest30dHellers,
          finalPriceHellers: priced - (applied?.discountHellers ?? 0),
        },
      };
    });
  }
}
