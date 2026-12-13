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
} from '@nestjs/common';
import { AccountAccessService } from './account-access.service.js';
import { CurrentUser } from './decorators/current-user.decorator.js';
import type { AccessTokenPayload } from './auth.types.js';
import {
  InviteUserSchema,
  UpdateUserSchema,
  type InviteUserDto,
  type UpdateUserDto,
} from './dto/account-access.dto.js';
import { ZodValidationPipe } from './zod-validation.pipe.js';

/** Účty týmu (přihlášení do administrace) — pozvánky, role, vypnutí. */
@Controller('admin/users')
export class TeamUsersController {
  constructor(@Inject(AccountAccessService) private readonly access: AccountAccessService) {}

  @Get()
  async list(@CurrentUser() user: AccessTokenPayload) {
    return { data: await this.access.listUsers(user.tenantId) };
  }

  /** Přihlášený uživatel + jeho pracovník (kalendář podle něj předvybere filtr). */
  @Get('me')
  async me(@CurrentUser() user: AccessTokenPayload) {
    const me = (await this.access.listUsers(user.tenantId)).find((u) => u.id === user.sub);
    return { data: { id: user.sub, role: user.role, employeeId: me?.employeeId ?? null } };
  }

  @Post()
  async invite(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(InviteUserSchema)) dto: InviteUserDto,
  ) {
    return { data: await this.access.invite(user.tenantId, user.role, dto) };
  }

  @Post(':id/resend-invite')
  @HttpCode(200)
  async resend(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    await this.access.resendInvite(user.tenantId, user.role, id);
    return { data: { sent: true } };
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateUserSchema)) dto: UpdateUserDto,
  ) {
    return { data: await this.access.updateUser(user.tenantId, user.sub, user.role, id, dto) };
  }
}
