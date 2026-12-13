// Kontaktní formulář na webu salonu (veřejně) → schránka v adminu + e-mail majiteli.

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { schema } from '@reserved/db';
import { serviceContext } from '@reserved/rls-multitenancy';
import { Public } from '../auth/decorators/public.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../auth/zod-validation.pipe.js';
import { DbService } from '../db/db.service.js';
import { EmailService } from '../email/email.service.js';
import { DrizzleTenantLookup } from '../tenant/tenant-lookup.service.js';

const ContactSchema = z
  .object({
    name: z.string().trim().min(2).max(200),
    email: z.string().email().max(255).nullable().optional(),
    phone: z
      .string()
      .regex(/^\+?[\d\s\-()]{7,20}$/)
      .nullable()
      .optional(),
    message: z.string().trim().min(5).max(3000),
    /** Past na roboty: skryté pole, člověk ho nevyplní. */
    website: z.string().max(200).optional(),
  })
  .refine((v) => v.email || v.phone, { message: 'Vyplňte e-mail nebo telefon.' });

const UpdateSchema = z.object({ status: z.enum(['new', 'done']) });

@Controller('public/:slug/contact')
export class PublicContactController {
  private readonly logger = new Logger('PublicContact');
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(DrizzleTenantLookup) private readonly tenants: DrizzleTenantLookup,
    @Inject(EmailService) private readonly email: EmailService,
  ) {}

  @Public()
  @Post()
  @HttpCode(201)
  @Throttle({ short: { limit: 5, ttl: 60_000 } })
  async send(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(ContactSchema)) dto: z.infer<typeof ContactSchema>,
  ) {
    const tenant = await this.tenants.bySlug(slug);
    if (!tenant) {
      throw new NotFoundException({
        error: { code: 'TENANT_NOT_FOUND', message: 'Salon nenalezen.' },
      });
    }
    // Robot vyplnil past: tváříme se, že prošlo, nic neukládáme.
    if (dto.website) return { data: { ok: true } };

    const ownerEmail = await this.db.withRlsContext(serviceContext(tenant.id), async (tx) => {
      await tx.insert(schema.contactMessages).values({
        tenantId: tenant.id,
        name: dto.name,
        email: dto.email ?? null,
        phone: dto.phone ?? null,
        message: dto.message,
      });
      const [t] = await tx
        .select({ ownerEmail: schema.tenants.ownerEmail })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenant.id))
        .limit(1);
      if (t?.ownerEmail) return t;
      // owner_email registrace nevyplňuje → e-mail aktivního majitele.
      const [o] = await tx
        .select({ ownerEmail: schema.users.email })
        .from(schema.users)
        .where(
          and(
            eq(schema.users.tenantId, tenant.id),
            eq(schema.users.role, 'owner'),
            eq(schema.users.isActive, true),
          ),
        )
        .orderBy(asc(schema.users.createdAt))
        .limit(1);
      return o;
    });
    if (ownerEmail?.ownerEmail) {
      // Upozornění je doplněk: chyba e-mailu nesmí zahodit uloženou zprávu.
      await this.email
        .enqueue({
          tenantId: tenant.id,
          templateCode: 'custom',
          recipient: ownerEmail.ownerEmail,
          vars: {
            __customSubject: `Nová zpráva z webu od ${dto.name}`,
            __customBody: `${dto.name}${dto.email ? ` <${dto.email}>` : ''}${dto.phone ? `, tel. ${dto.phone}` : ''} píše:\n\n${dto.message}\n\nZprávu najdete i v administraci ve Schránce.`,
          },
        })
        .catch((e: unknown) => this.logger.warn(`E-mail o zprávě neodešel: ${String(e)}`));
    }
    return { data: { ok: true } };
  }
}

@Controller('admin/contact-messages')
export class AdminContactController {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  @Get()
  async list(@CurrentUser() u: AccessTokenPayload, @Query('all') all?: string) {
    const data = await this.db.withRlsContext(
      { tenantId: u.tenantId, userId: u.sub, role: u.role },
      (tx) =>
        tx
          .select()
          .from(schema.contactMessages)
          .where(
            and(
              eq(schema.contactMessages.tenantId, u.tenantId),
              all === '1' ? undefined : eq(schema.contactMessages.status, 'new'),
            ),
          )
          .orderBy(desc(schema.contactMessages.createdAt))
          .limit(200),
    );
    return { data };
  }

  @Patch(':id')
  async update(
    @CurrentUser() u: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateSchema)) dto: z.infer<typeof UpdateSchema>,
  ) {
    const [row] = await this.db.withRlsContext(
      { tenantId: u.tenantId, userId: u.sub, role: u.role },
      (tx) =>
        tx
          .update(schema.contactMessages)
          .set({ status: dto.status })
          .where(
            and(eq(schema.contactMessages.id, id), eq(schema.contactMessages.tenantId, u.tenantId)),
          )
          .returning(),
    );
    if (!row) {
      throw new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Zpráva nenalezena.' } });
    }
    return { data: row };
  }
}
