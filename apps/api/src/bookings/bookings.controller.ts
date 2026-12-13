import { RolePermissionsInterceptor } from '../permissions/role-permissions.interceptor.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../auth/zod-validation.pipe.js';
import {
  AdminCreateBookingSchema,
  AdminGroupBookingSchema,
  type AdminGroupBookingDto,
  CancelBookingSchema,
  RescheduleBookingSchema,
  UpdateBookingDetailsSchema,
  type AdminCreateBookingDto,
  type CancelBookingDto,
  type RescheduleBookingDto,
  type UpdateBookingDetailsDto,
} from './dto/booking.dto.js';
import { BookingsService } from './bookings.service.js';

@Controller('admin/bookings')
@UseInterceptors(RolePermissionsInterceptor)
export class BookingsController {
  constructor(@Inject(BookingsService) private readonly svc: BookingsService) {}

  @Get()
  async list(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: string,
  ) {
    const data = await this.svc.listForAdmin(user.tenantId, user.sub, user.role, {
      from,
      to,
      status,
    });
    return { data };
  }

  @Get(':id')
  async get(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    const data = await this.svc.getForAdmin(user.tenantId, user.sub, user.role, id);
    return { data };
  }

  /** Motor 1 (10.21): zdroje navázané na rezervaci. */
  @Get(':id/resources')
  async resources(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.svc.listResources(user.tenantId, user.sub, user.role, id) };
  }

  @Post()
  @HttpCode(201)
  async create(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(AdminCreateBookingSchema)) dto: AdminCreateBookingDto,
  ) {
    const data = await this.svc.adminCreate(user.tenantId, user.sub, user.role, dto);
    return { data };
  }

  @Post(':id/cancel')
  async cancel(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CancelBookingSchema)) dto: CancelBookingDto,
  ) {
    const data = await this.svc.cancel(user.tenantId, user.sub, user.role, id, dto);
    return { data };
  }

  @Post(':id/reschedule')
  async reschedule(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(RescheduleBookingSchema)) dto: RescheduleBookingDto,
  ) {
    const data = await this.svc.reschedule(user.tenantId, user.sub, user.role, id, dto);
    return { data };
  }

  @Patch(':id/details')
  async updateDetails(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateBookingDetailsSchema)) dto: UpdateBookingDetailsDto,
  ) {
    return { data: await this.svc.updateDetails(user.tenantId, user.sub, user.role, id, dto) };
  }

  @Post('group')
  @HttpCode(201)
  async createGroup(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(AdminGroupBookingSchema)) dto: AdminGroupBookingDto,
  ) {
    return { data: await this.svc.adminCreateGroup(user.tenantId, user.sub, user.role, dto) };
  }

  @Post(':id/approve')
  async approve(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.svc.approve(user.tenantId, user.sub, user.role, id) };
  }

  @Post(':id/mark-no-show')
  async markNoShow(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const data = await this.svc.markNoShow(user.tenantId, user.sub, user.role, id);
    return { data };
  }

  @Post(':id/mark-completed')
  async markCompleted(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const data = await this.svc.markCompleted(user.tenantId, user.sub, user.role, id);
    return { data };
  }
}
