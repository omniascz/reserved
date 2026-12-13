import { Body, Controller, Get, Inject, Param, Patch, Put } from '@nestjs/common';
import { EDITABLE_TEMPLATES } from '../email/templates.js';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../auth/zod-validation.pipe.js';
import { SettingsService } from './settings.service.js';
import {
  BookingRulesSchema,
  LoyaltySettingsSchema,
  MeetingSettingsSchema,
  NotificationSettingsSchema,
  PaymentSettingsSchema,
  RolePermissionsSchema,
} from './settings.types.js';
import { CancellationPolicySchema } from './cancellation-policy.js';

const PartialRulesSchema = BookingRulesSchema.partial();
const PartialNotificationsSchema = NotificationSettingsSchema.partial();
const PartialLoyaltySchema = LoyaltySettingsSchema.partial();
const PartialMeetingSchema = MeetingSettingsSchema.partial();
const PartialCancellationSchema = CancellationPolicySchema.partial();
const PartialPaymentsSchema = PaymentSettingsSchema.partial();
const MessageTemplateSchema = z.object({
  template: z
    .object({
      subject: z.string().trim().min(1).max(300),
      body: z.string().trim().min(1).max(10_000),
    })
    .nullable(),
});
const TemplateCodeSchema = z.enum(EDITABLE_TEMPLATES);

@Controller('admin/settings')
export class SettingsController {
  constructor(@Inject(SettingsService) private readonly svc: SettingsService) {}

  @Get('booking')
  async getBookingRules(@CurrentUser() user: AccessTokenPayload) {
    const data = await this.svc.getBookingRules(user.tenantId, user.sub, user.role);
    return { data };
  }

  @Patch('booking')
  async updateBookingRules(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(PartialRulesSchema)) dto: z.infer<typeof PartialRulesSchema>,
  ) {
    const data = await this.svc.updateBookingRules(user.tenantId, user.sub, user.role, dto);
    return { data };
  }

  @Get('message-templates')
  async getMessageTemplates(@CurrentUser() user: AccessTokenPayload) {
    return { data: await this.svc.getMessageTemplates(user.tenantId, user.sub, user.role) };
  }

  @Put('message-templates/:code')
  async setMessageTemplate(
    @CurrentUser() user: AccessTokenPayload,
    @Param('code', new ZodValidationPipe(TemplateCodeSchema))
    code: z.infer<typeof TemplateCodeSchema>,
    @Body(new ZodValidationPipe(MessageTemplateSchema)) dto: z.infer<typeof MessageTemplateSchema>,
  ) {
    return {
      data: await this.svc.setMessageTemplate(
        user.tenantId,
        user.sub,
        user.role,
        code,
        dto.template,
      ),
    };
  }

  @Get('notifications')
  async getNotifications(@CurrentUser() user: AccessTokenPayload) {
    const data = await this.svc.getNotificationSettings(user.tenantId, user.sub, user.role);
    return { data };
  }

  @Patch('notifications')
  async updateNotifications(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(PartialNotificationsSchema))
    dto: z.infer<typeof PartialNotificationsSchema>,
  ) {
    const data = await this.svc.updateNotificationSettings(user.tenantId, user.sub, user.role, dto);
    return { data };
  }

  @Get('permissions')
  async getPermissions(@CurrentUser() user: AccessTokenPayload) {
    return { data: await this.svc.getRolePermissions(user.tenantId, user.sub, user.role) };
  }

  @Put('permissions')
  async updatePermissions(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(RolePermissionsSchema)) dto: z.infer<typeof RolePermissionsSchema>,
  ) {
    return {
      data: await this.svc.updateRolePermissions(user.tenantId, user.sub, user.role, dto),
    };
  }

  @Get('loyalty')
  async getLoyalty(@CurrentUser() user: AccessTokenPayload) {
    const data = await this.svc.getLoyaltySettings(user.tenantId, user.sub, user.role);
    return { data };
  }

  @Patch('loyalty')
  async updateLoyalty(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(PartialLoyaltySchema)) dto: z.infer<typeof PartialLoyaltySchema>,
  ) {
    const data = await this.svc.updateLoyaltySettings(user.tenantId, user.sub, user.role, dto);
    return { data };
  }

  @Get('cancellation')
  async getCancellation(@CurrentUser() user: AccessTokenPayload) {
    const data = await this.svc.getCancellationPolicy(user.tenantId, user.sub, user.role);
    return { data };
  }

  @Patch('cancellation')
  async updateCancellation(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(PartialCancellationSchema))
    dto: z.infer<typeof PartialCancellationSchema>,
  ) {
    const data = await this.svc.updateCancellationPolicy(user.tenantId, user.sub, user.role, dto);
    return { data };
  }

  @Get('meeting')
  async getMeeting(@CurrentUser() user: AccessTokenPayload) {
    const data = await this.svc.getMeetingSettings(user.tenantId, user.sub, user.role);
    return { data };
  }

  @Patch('meeting')
  async updateMeeting(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(PartialMeetingSchema)) dto: z.infer<typeof PartialMeetingSchema>,
  ) {
    const data = await this.svc.updateMeetingSettings(user.tenantId, user.sub, user.role, dto);
    return { data };
  }

  // Platby: `cashOnly` = provozovna vědomě nechce online platby. Onboarding pak
  // krok „Nastavit platby" bere jako splněný i bez napojené brány.
  @Get('payments')
  async getPayments(@CurrentUser() user: AccessTokenPayload) {
    const data = await this.svc.getPaymentSettings(user.tenantId, user.sub, user.role);
    return { data };
  }

  @Patch('payments')
  async updatePayments(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(PartialPaymentsSchema)) dto: z.infer<typeof PartialPaymentsSchema>,
  ) {
    const data = await this.svc.updatePaymentSettings(user.tenantId, user.sub, user.role, dto);
    return { data };
  }
}
