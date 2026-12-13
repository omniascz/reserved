import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryService } from './inventory.service.js';

@Module({
  imports: [DbModule],
  controllers: [InventoryController],
  providers: [InventoryService],
})
export class InventoryModule {}
