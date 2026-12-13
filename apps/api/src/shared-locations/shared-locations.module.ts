import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import {
  PublicLocationController,
  SharedLocationsController,
} from './shared-locations.controller.js';
import { SharedLocationsService } from './shared-locations.service.js';

@Module({
  imports: [DbModule],
  controllers: [SharedLocationsController, PublicLocationController],
  providers: [SharedLocationsService],
})
export class SharedLocationsModule {}
