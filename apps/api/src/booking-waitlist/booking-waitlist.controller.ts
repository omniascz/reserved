// Čekací listina pro 1:1 služby: zápis z widgetu (veřejně) a přehled v adminu.
// Upozornění na uvolněný termín posílá worker `waitlist` (apps/workers).

import {
  BadRequestException,
  Body,
  Controller,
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
import { and, asc, eq, gte, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { schema } from '@reserved/db';
import { serviceContext } from '@reserved/rls-multitenancy';
import { Public } from '../auth/decorators/public.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../auth/zod-validation.pipe.js';
import { DbService } from '../db/db.service.js';
import { DrizzleTenantLookup } from '../tenant/tenant-lookup.service.js';

const PHONE = /^\+?[\d\s\-()]{7,20}$/;

const JoinWaitlistSchema = z
  .object({
    serviceId: z.string().uuid(),
    employeeId: z.string().uuid().nullable().optional(),
    desiredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    customerName: z.string().trim().min(2).max(200),
    customerEmail: z.string().email().max(255).nullable().optional(),
    customerPhone: z.string().regex(PHONE).nullable().optional(),
    note: z.string().max(500).nullable().optional(),
  })
  .refine((d) => !!d.customerEmail || !!d.customerPhone, {
    message: 'Vyplňte e-mail, nebo telefon.',
    path: ['customerEmail'],
  });
type JoinWaitlistDto = z.infer<typeof JoinWaitlistSchema>;

const UpdateWaitlistSchema = z.object({ status: z.enum(['waiting', 'booked', 'cancelled']) });

@Controller('public/:slug/waitlist')
export class PublicWaitlistController {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(DrizzleTenantLookup) private readonly tenants: DrizzleTenantLookup,
  ) {}

  /** POST /public/:slug/waitlist — „dejte mi vědět, když se uvolní termín". */
  @Public()
  @Throttle({ short: { limit: 10, ttl: 60_000 } })
  @Post()
  @HttpCode(201)
  async join(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(JoinWaitlistSchema)) dto: JoinWaitlistDto,
  ) {
    const tenant = await this.tenants.bySlug(slug);
    if (!tenant) {
      throw new NotFoundException({
        error: { code: 'TENANT_NOT_FOUND', message: 'Salon nenalezen.' },
      });
    }
    const today = new Date().toISOString().slice(0, 10);
    if (dto.desiredDate < today) {
      throw new BadRequestException({
        error: { code: 'DATE_IN_PAST', message: 'Den už proběhl.' },
      });
    }
    const id = await this.db.withRlsContext(serviceContext(tenant.id), async (tx) => {
      const [svc] = await tx
        .select({ id: schema.services.id })
        .from(schema.services)
        .where(and(eq(schema.services.id, dto.serviceId), eq(schema.services.tenantId, tenant.id)))
        .limit(1);
      if (!svc) {
        throw new NotFoundException({
          error: { code: 'SERVICE_NOT_FOUND', message: 'Služba nenalezena.' },
        });
      }
      if (dto.employeeId) {
        const [emp] = await tx
          .select({ id: schema.employees.id })
          .from(schema.employees)
          .where(
            and(eq(schema.employees.id, dto.employeeId), eq(schema.employees.tenantId, tenant.id)),
          )
          .limit(1);
        if (!emp) {
          throw new NotFoundException({
            error: { code: 'EMPLOYEE_NOT_FOUND', message: 'Pracovník nenalezen.' },
          });
        }
      }
      const [row] = await tx
        .insert(schema.bookingWaitlist)
        .values({
          tenantId: tenant.id,
          serviceId: dto.serviceId,
          employeeId: dto.employeeId ?? null,
          desiredDate: dto.desiredDate,
          customerName: dto.customerName,
          customerEmail: dto.customerEmail?.toLowerCase() ?? null,
          customerPhone: dto.customerPhone ?? null,
          note: dto.note ?? null,
        })
        .returning({ id: schema.bookingWaitlist.id });
      return row!.id;
    });
    return { data: { id } };
  }
}

@Controller('admin/waitlist')
export class AdminWaitlistController {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  /** Nadcházející záznamy (od dneška), volitelně i vyřízené. */
  @Get()
  async list(@CurrentUser() u: AccessTokenPayload, @Query('all') all?: string) {
    const today = new Date().toISOString().slice(0, 10);
    const data = await this.db.withRlsContext(
      { tenantId: u.tenantId, userId: u.sub, role: u.role },
      (tx) =>
        tx
          .select()
          .from(schema.bookingWaitlist)
          .where(
            and(
              eq(schema.bookingWaitlist.tenantId, u.tenantId),
              gte(schema.bookingWaitlist.desiredDate, today),
              all === '1'
                ? undefined
                : inArray(schema.bookingWaitlist.status, ['waiting', 'notified']),
            ),
          )
          .orderBy(asc(schema.bookingWaitlist.desiredDate), asc(schema.bookingWaitlist.createdAt)),
    );
    return { data };
  }

  @Patch(':id')
  async update(
    @CurrentUser() u: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateWaitlistSchema)) dto: z.infer<typeof UpdateWaitlistSchema>,
  ) {
    const [row] = await this.db.withRlsContext(
      { tenantId: u.tenantId, userId: u.sub, role: u.role },
      (tx) =>
        tx
          .update(schema.bookingWaitlist)
          .set({ status: dto.status, updatedAt: new Date() })
          .where(
            and(eq(schema.bookingWaitlist.id, id), eq(schema.bookingWaitlist.tenantId, u.tenantId)),
          )
          .returning(),
    );
    if (!row) {
      throw new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Záznam nenalezen.' } });
    }
    return { data: row };
  }
}
