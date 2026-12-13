import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { ReportsService } from './reports.service.js';

function parseFilters(from?: string, to?: string, branchId?: string) {
  const now = new Date();
  const defaultFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  return {
    from: from ? new Date(from) : defaultFrom,
    to: to ? new Date(to) : now,
    branchId: branchId ?? null,
  };
}

@Controller('admin/reports')
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly svc: ReportsService) {}

  @Get('overview')
  async overview(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    return {
      data: await this.svc.overviewWithComparison(
        user.tenantId,
        user.sub,
        user.role,
        parseFilters(from, to, branchId),
      ),
    };
  }

  /** GET /admin/reports/finance?from&to — tržby podle metody, DPH, zrušení, spropitné. */
  @Get('finance')
  async finance(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return {
      data: await this.svc.finance(user.tenantId, user.sub, user.role, parseFilters(from, to)),
    };
  }

  @Get('emails')
  async emails(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    return {
      data: await this.svc.emailStats(
        user.tenantId,
        user.sub,
        user.role,
        parseFilters(from, to, branchId),
      ),
    };
  }

  @Get('bookings-per-day')
  async bookingsPerDay(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    return {
      data: await this.svc.bookingsPerDay(
        user.tenantId,
        user.sub,
        user.role,
        parseFilters(from, to, branchId),
      ),
    };
  }

  @Get('top-services')
  async topServices(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    return {
      data: await this.svc.topServices(
        user.tenantId,
        user.sub,
        user.role,
        parseFilters(from, to, branchId),
      ),
    };
  }

  @Get('staff-performance')
  async staffPerformance(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    return {
      data: await this.svc.staffPerformance(
        user.tenantId,
        user.sub,
        user.role,
        parseFilters(from, to, branchId),
      ),
    };
  }

  @Post('staff-performance/:employeeId/send')
  @HttpCode(200)
  async sendStaffPerformance(
    @CurrentUser() user: AccessTokenPayload,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return {
      data: await this.svc.sendStaffPerformance(
        user.tenantId,
        user.sub,
        user.role,
        parseFilters(from, to),
        employeeId,
      ),
    };
  }

  @Get('top-employees')
  async topEmployees(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    return {
      data: await this.svc.topEmployees(
        user.tenantId,
        user.sub,
        user.role,
        parseFilters(from, to, branchId),
      ),
    };
  }

  @Get('top-customers')
  async topCustomers(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    return {
      data: await this.svc.topCustomers(
        user.tenantId,
        user.sub,
        user.role,
        parseFilters(from, to, branchId),
      ),
    };
  }

  @Get('credit-packs')
  async creditPacks(@CurrentUser() user: AccessTokenPayload) {
    return {
      data: await this.svc.creditPacksSummary(user.tenantId, user.sub, user.role),
    };
  }

  // ─── Hloubka D (sprint 10.28) ────────────────────────────────────────

  @Get('class-utilization')
  async classUtilization(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    return {
      data: await this.svc.classUtilization(
        user.tenantId,
        user.sub,
        user.role,
        parseFilters(from, to, branchId),
      ),
    };
  }

  @Get('mrr')
  async mrr(@CurrentUser() user: AccessTokenPayload) {
    return { data: await this.svc.mrr(user.tenantId, user.sub, user.role) };
  }
}
