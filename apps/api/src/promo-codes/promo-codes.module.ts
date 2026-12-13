import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { TenantModule } from '../tenant/tenant.module.js';
import { AdminPromoCodesController, PublicPricingController } from './promo-codes.controller.js';

@Module({
  imports: [DbModule, TenantModule],
  controllers: [AdminPromoCodesController, PublicPricingController],
})
export class PromoCodesModule {}
