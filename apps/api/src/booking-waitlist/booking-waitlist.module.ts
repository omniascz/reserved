import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { TenantModule } from '../tenant/tenant.module.js';
import {
  AdminWaitlistController,
  PublicWaitlistController,
} from './booking-waitlist.controller.js';

@Module({
  imports: [DbModule, TenantModule],
  controllers: [PublicWaitlistController, AdminWaitlistController],
})
export class BookingWaitlistModule {}
