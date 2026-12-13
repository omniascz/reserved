import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { EmailModule } from '../email/email.module.js';
import { TenantModule } from '../tenant/tenant.module.js';
import { AdminContactController, PublicContactController } from './contact-messages.controller.js';

@Module({
  imports: [DbModule, TenantModule, EmailModule],
  controllers: [PublicContactController, AdminContactController],
})
export class ContactMessagesModule {}
