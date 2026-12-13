import { Module } from '@nestjs/common';
import { ClientPhotosController } from './client-photos.controller.js';
import { DbModule } from '../db/db.module.js';
import { AppointmentRecordsController } from './appointment-records.controller.js';
import { AppointmentRecordsService } from './appointment-records.service.js';

@Module({
  imports: [DbModule],
  controllers: [AppointmentRecordsController, ClientPhotosController],
  providers: [AppointmentRecordsService],
  exports: [AppointmentRecordsService],
})
export class AppointmentRecordsModule {}
