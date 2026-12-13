import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../auth/zod-validation.pipe.js';
import { CreateCampaignSchema, type CreateCampaignDto } from './dto/campaign.dto.js';
import { MarketingService } from './marketing.service.js';
import { z } from 'zod';

// Prázdné tělo (starší klienti) = odeslat hned.
const SendCampaignSchema = z
  .object({ scheduledAt: z.string().datetime().nullable().optional() })
  .default({});

// Sprint 10.7 — marketingové kampaně (admin).
@Controller('admin/campaigns')
export class MarketingController {
  constructor(@Inject(MarketingService) private readonly svc: MarketingService) {}

  @Get()
  async list(@CurrentUser() user: AccessTokenPayload) {
    const data = await this.svc.list(user.tenantId, user.sub, user.role);
    return { data };
  }

  @Post()
  @HttpCode(201)
  async create(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(CreateCampaignSchema)) dto: CreateCampaignDto,
  ) {
    const data = await this.svc.create(user.tenantId, user.sub, user.role, dto);
    return { data };
  }

  @Get(':id/audience')
  async audience(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    const data = await this.svc.previewAudience(user.tenantId, user.sub, user.role, id);
    return { data };
  }

  @Post(':id/send')
  async send(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(SendCampaignSchema)) dto: z.infer<typeof SendCampaignSchema>,
  ) {
    let at: Date | undefined;
    if (dto.scheduledAt) {
      at = new Date(dto.scheduledAt);
      const ahead = at.getTime() - Date.now();
      if (ahead < 60_000 || ahead > 90 * 86_400_000) {
        throw new BadRequestException({
          error: {
            code: 'INVALID_SCHEDULE',
            message: 'Čas odeslání musí být v budoucnu (nejdřív za minutu, nejpozději za 90 dní).',
          },
        });
      }
    }
    const data = await this.svc.send(user.tenantId, user.sub, user.role, id, at);
    return { data };
  }

  @Post(':id/cancel-schedule')
  async cancelSchedule(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return { data: await this.svc.cancelScheduled(user.tenantId, user.sub, user.role, id) };
  }
}
