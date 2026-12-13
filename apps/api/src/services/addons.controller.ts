// Admin: doplňky služby (seznam, přidání, smazání).

import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { schema } from '@reserved/db';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../auth/zod-validation.pipe.js';
import { DbService } from '../db/db.service.js';

const CreateAddonSchema = z.object({
  name: z.string().trim().min(1).max(200),
  extraMinutes: z.number().int().min(0).max(480).default(0),
  extraPriceHellers: z.number().int().min(0).max(100_000_000).default(0),
});
type CreateAddonDto = z.infer<typeof CreateAddonSchema>;

@Controller('admin')
export class AddonsController {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  private assertManage(role: string) {
    if (role !== 'owner' && role !== 'manager') {
      throw new ForbiddenException({
        error: { code: 'INSUFFICIENT_ROLE', message: 'Doplňky smí upravovat majitel/manažer.' },
      });
    }
  }

  @Get('services/:id/addons')
  async list(@CurrentUser() u: AccessTokenPayload, @Param('id', ParseUUIDPipe) serviceId: string) {
    const data = await this.db.withRlsContext(
      { tenantId: u.tenantId, userId: u.sub, role: u.role },
      (tx) =>
        tx
          .select()
          .from(schema.serviceAddons)
          .where(
            and(
              eq(schema.serviceAddons.tenantId, u.tenantId),
              eq(schema.serviceAddons.serviceId, serviceId),
            ),
          )
          .orderBy(asc(schema.serviceAddons.sortOrder), asc(schema.serviceAddons.name)),
    );
    return { data };
  }

  @Post('services/:id/addons')
  @HttpCode(201)
  async create(
    @CurrentUser() u: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) serviceId: string,
    @Body(new ZodValidationPipe(CreateAddonSchema)) dto: CreateAddonDto,
  ) {
    this.assertManage(u.role);
    const data = await this.db.withRlsContext(
      { tenantId: u.tenantId, userId: u.sub, role: u.role },
      async (tx) => {
        const [svc] = await tx
          .select({ id: schema.services.id })
          .from(schema.services)
          .where(and(eq(schema.services.id, serviceId), eq(schema.services.tenantId, u.tenantId)))
          .limit(1);
        if (!svc) {
          throw new NotFoundException({
            error: { code: 'SERVICE_NOT_FOUND', message: 'Služba nenalezena.' },
          });
        }
        const [row] = await tx
          .insert(schema.serviceAddons)
          .values({ tenantId: u.tenantId, serviceId, ...dto })
          .returning();
        return row!;
      },
    );
    return { data };
  }

  @Delete('service-addons/:id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    this.assertManage(u.role);
    await this.db.withRlsContext({ tenantId: u.tenantId, userId: u.sub, role: u.role }, (tx) =>
      tx
        .delete(schema.serviceAddons)
        .where(and(eq(schema.serviceAddons.id, id), eq(schema.serviceAddons.tenantId, u.tenantId))),
    );
  }
}
