import { RolePermissionsInterceptor } from '../permissions/role-permissions.interceptor.js';
import {
  Body,
  Controller,
  Delete,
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
import { CustomersService } from './customers.service.js';
import { NoShowRiskService } from './no-show-risk.service.js';
import { CustomerIoService } from './customer-io.service.js';
import {
  ImportCustomersSchema,
  MergeCustomersSchema,
  type ImportCustomersDto,
  type MergeCustomersDto,
} from './dto/customer-io.dto.js';
import {
  CreateCustomerNoteSchema,
  CreateCustomerTagSchema,
  UpdateCustomerSchema,
  type CreateCustomerNoteDto,
  type CreateCustomerTagDto,
  type UpdateCustomerDto,
} from './dto/customer.dto.js';

@Controller('admin/customers')
@UseInterceptors(RolePermissionsInterceptor)
export class CustomersController {
  constructor(
    @Inject(CustomersService) private readonly svc: CustomersService,
    @Inject(NoShowRiskService) private readonly riskSvc: NoShowRiskService,
    @Inject(CustomerIoService) private readonly io: CustomerIoService,
  ) {}

  /** Import zákazníků (řádky z CSV, sloupce namapované v prohlížeči). */
  @Post('import')
  @HttpCode(200)
  async importCustomers(
    @CurrentUser() user: AccessTokenPayload,
    @Body(new ZodValidationPipe(ImportCustomersSchema)) dto: ImportCustomersDto,
  ) {
    return { data: await this.io.importRows(user.tenantId, user.sub, user.role, dto) };
  }

  /** Všichni zákazníci pro export do tabulky (CSV skládá prohlížeč). */
  @Get('export')
  async exportCustomers(@CurrentUser() user: AccessTokenPayload) {
    return { data: await this.io.exportAll(user.tenantId, user.sub, user.role) };
  }

  /** Sloučí duplicitní kartu `duplicateId` do karty `:id`. */
  @Post(':id/merge')
  @HttpCode(200)
  async merge(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(MergeCustomersSchema)) dto: MergeCustomersDto,
  ) {
    return {
      data: await this.io.merge(user.tenantId, user.sub, user.role, id, dto.duplicateId),
    };
  }

  @Get()
  async list(
    @CurrentUser() user: AccessTokenPayload,
    @Query('search') search?: string,
    @Query('tag') tag?: string,
  ) {
    const data = await this.svc.list(user.tenantId, user.sub, user.role, {
      search,
      tag,
    });
    return { data };
  }

  @Get('tags')
  async listTags(@CurrentUser() user: AccessTokenPayload) {
    const data = await this.svc.listTagsInTenant(user.tenantId, user.sub, user.role);
    return { data };
  }

  @Get(':id')
  async getDetail(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    const data = await this.svc.getDetail(user.tenantId, user.sub, user.role, id);
    return { data };
  }

  @Get(':id/no-show-risk')
  async getNoShowRisk(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const data = await this.riskSvc.computeForCustomer(user.tenantId, user.sub, user.role, id);
    return { data };
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateCustomerSchema)) dto: UpdateCustomerDto,
  ) {
    const data = await this.svc.update(user.tenantId, user.sub, user.role, id, dto);
    return { data };
  }

  @Post(':id/tags')
  @HttpCode(201)
  async addTag(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CreateCustomerTagSchema)) dto: CreateCustomerTagDto,
  ) {
    const data = await this.svc.addTag(user.tenantId, user.sub, user.role, id, dto);
    return { data };
  }

  @Delete(':id/tags/:tag')
  @HttpCode(204)
  async removeTag(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('tag') tag: string,
  ) {
    await this.svc.removeTag(user.tenantId, user.sub, user.role, id, tag);
  }

  @Post(':id/notes')
  @HttpCode(201)
  async addNote(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CreateCustomerNoteSchema)) dto: CreateCustomerNoteDto,
  ) {
    const data = await this.svc.addNote(user.tenantId, user.sub, user.role, id, dto);
    return { data };
  }

  @Delete(':id/notes/:noteId')
  @HttpCode(204)
  async deleteNote(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
  ) {
    await this.svc.deleteNote(user.tenantId, user.sub, user.role, id, noteId);
  }
}
