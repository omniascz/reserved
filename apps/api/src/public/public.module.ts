import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { ClassSessionsModule } from '../class-sessions/class-sessions.module.js';
import { ReviewsModule } from '../reviews/reviews.module.js';
import { DepositsModule } from '../deposits/deposits.module.js';
import { VouchersModule } from '../vouchers/vouchers.module.js';
import { IntakeModule } from '../intake/intake.module.js';
import { SmartModule } from '../smart/smart.module.js';
import { ReferralsModule } from '../referrals/referrals.module.js';
import { ChallengesModule } from '../challenges/challenges.module.js';
import { DbModule } from '../db/db.module.js';
import { TenantModule } from '../tenant/tenant.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { PublicController } from './public.controller.js';

@Module({
  imports: [
    DbModule,
    TenantModule,
    // Kvůli EmailVerificationService — veřejné rezervace se blokují, dokud
    // provozovatel nepotvrdí e-mail.
    AuthModule,
    AvailabilityModule,
    BookingsModule,
    ClassSessionsModule,
    ReviewsModule,
    VouchersModule,
    IntakeModule,
    SmartModule,
    ReferralsModule,
    ChallengesModule,
    DepositsModule,
  ],
  controllers: [PublicController],
})
export class PublicModule {}
