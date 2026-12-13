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
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../auth/zod-validation.pipe.js';
import { InventoryService } from './inventory.service.js';

const SupplierSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().email().max(255).nullable().optional(),
  phone: z.string().max(32).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
});
const Qty = z.number().int().min(1).max(1_000_000);
const ReceiveSchema = z.object({
  supplierId: z.string().uuid().nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: Qty,
        costHellers: z.number().int().min(0).max(100_000_000).nullable().optional(),
      }),
    )
    .min(1)
    .max(200),
});
const StocktakeSchema = z.object({
  note: z.string().max(2000).nullable().optional(),
  items: z
    .array(
      z.object({ productId: z.string().uuid(), counted: z.number().int().min(0).max(1_000_000) }),
    )
    .min(1)
    .max(500),
});
const WriteOffSchema = z.object({
  productId: z.string().uuid(),
  quantity: Qty,
  note: z.string().trim().min(1).max(2000),
});
const UsageSchema = z.object({
  items: z.array(z.object({ productId: z.string().uuid(), quantity: Qty })).max(50),
});

@Controller('admin/inventory')
export class InventoryController {
  constructor(@Inject(InventoryService) private readonly svc: InventoryService) {}

  @Get('suppliers')
  async suppliers(@CurrentUser() u: AccessTokenPayload) {
    return { data: await this.svc.listSuppliers(u.tenantId, u.sub, u.role) };
  }

  @Post('suppliers')
  @HttpCode(201)
  async createSupplier(
    @CurrentUser() u: AccessTokenPayload,
    @Body(new ZodValidationPipe(SupplierSchema)) dto: z.infer<typeof SupplierSchema>,
  ) {
    return { data: await this.svc.createSupplier(u.tenantId, u.sub, u.role, dto) };
  }

  @Patch('suppliers/:id')
  async updateSupplier(
    @CurrentUser() u: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(SupplierSchema.partial()))
    dto: Partial<z.infer<typeof SupplierSchema>>,
  ) {
    return { data: await this.svc.updateSupplier(u.tenantId, u.sub, u.role, id, dto) };
  }

  @Delete('suppliers/:id')
  async deleteSupplier(
    @CurrentUser() u: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return { data: await this.svc.deleteSupplier(u.tenantId, u.sub, u.role, id) };
  }

  @Post('receipts')
  @HttpCode(201)
  async receive(
    @CurrentUser() u: AccessTokenPayload,
    @Body(new ZodValidationPipe(ReceiveSchema)) dto: z.infer<typeof ReceiveSchema>,
  ) {
    return { data: await this.svc.receive(u.tenantId, u.sub, u.role, dto) };
  }

  @Post('stocktakes')
  @HttpCode(201)
  async stocktake(
    @CurrentUser() u: AccessTokenPayload,
    @Body(new ZodValidationPipe(StocktakeSchema)) dto: z.infer<typeof StocktakeSchema>,
  ) {
    return { data: await this.svc.stocktake(u.tenantId, u.sub, u.role, dto) };
  }

  @Post('writeoffs')
  @HttpCode(201)
  async writeOff(
    @CurrentUser() u: AccessTokenPayload,
    @Body(new ZodValidationPipe(WriteOffSchema)) dto: z.infer<typeof WriteOffSchema>,
  ) {
    return { data: await this.svc.writeOff(u.tenantId, u.sub, u.role, dto) };
  }

  @Get('movements')
  async movements(@CurrentUser() u: AccessTokenPayload, @Query('productId') productId?: string) {
    const id = productId && z.string().uuid().safeParse(productId).success ? productId : undefined;
    return { data: await this.svc.movements(u.tenantId, u.sub, u.role, id) };
  }

  @Get('low-stock')
  async lowStock(@CurrentUser() u: AccessTokenPayload) {
    return { data: await this.svc.lowStock(u.tenantId, u.sub, u.role) };
  }

  @Get('service-usage/:serviceId')
  async getUsage(
    @CurrentUser() u: AccessTokenPayload,
    @Param('serviceId', ParseUUIDPipe) serviceId: string,
  ) {
    return { data: await this.svc.getServiceUsage(u.tenantId, u.sub, u.role, serviceId) };
  }

  @Put('service-usage/:serviceId')
  async setUsage(
    @CurrentUser() u: AccessTokenPayload,
    @Param('serviceId', ParseUUIDPipe) serviceId: string,
    @Body(new ZodValidationPipe(UsageSchema)) dto: z.infer<typeof UsageSchema>,
  ) {
    return {
      data: await this.svc.setServiceUsage(u.tenantId, u.sub, u.role, serviceId, dto.items),
    };
  }
}
