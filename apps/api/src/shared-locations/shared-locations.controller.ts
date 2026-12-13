import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../auth/zod-validation.pipe.js';
import { SharedLocationsService } from './shared-locations.service.js';

const CreateSchema = z.object({
  name: z.string().trim().min(2).max(200),
  address: z.string().trim().max(300).nullable().optional(),
});
const JoinSchema = z.object({ inviteCode: z.string().trim().min(6).max(16) });

@Controller('admin/shared-location')
export class SharedLocationsController {
  constructor(@Inject(SharedLocationsService) private readonly svc: SharedLocationsService) {}

  @Get()
  async get(@CurrentUser() u: AccessTokenPayload) {
    return { data: await this.svc.get(u.tenantId, u.role) };
  }

  @Post()
  @HttpCode(201)
  async create(
    @CurrentUser() u: AccessTokenPayload,
    @Body(new ZodValidationPipe(CreateSchema)) dto: z.infer<typeof CreateSchema>,
  ) {
    return { data: await this.svc.create(u.tenantId, u.role, dto) };
  }

  @Post('join')
  @Throttle({ short: { limit: 10, ttl: 60_000 } })
  async join(
    @CurrentUser() u: AccessTokenPayload,
    @Body(new ZodValidationPipe(JoinSchema)) dto: z.infer<typeof JoinSchema>,
  ) {
    return { data: await this.svc.join(u.tenantId, u.role, dto.inviteCode) };
  }

  @Post('leave')
  @HttpCode(200)
  async leave(@CurrentUser() u: AccessTokenPayload) {
    return { data: await this.svc.leave(u.tenantId, u.role) };
  }

  @Delete('members/:tenantId')
  async remove(
    @CurrentUser() u: AccessTokenPayload,
    @Param('tenantId', ParseUUIDPipe) memberTenantId: string,
  ) {
    return { data: await this.svc.removeMember(u.tenantId, u.role, memberTenantId) };
  }
}

@Controller('public-location')
export class PublicLocationController {
  constructor(@Inject(SharedLocationsService) private readonly svc: SharedLocationsService) {}

  @Public()
  @Throttle({ short: { limit: 30, ttl: 60_000 } })
  @Get(':code')
  async view(@Param('code') code: string) {
    return { data: await this.svc.publicView(code.slice(0, 16)) };
  }
}
