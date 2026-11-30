import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LevelsService } from '../levels/levels.service';
import { AdminRecordsService } from './admin-records.service';
import { JobsController } from './jobs.controller';
import { MeController } from './me.controller';
import { MeService } from './me.service';
import { PhotoService } from './photo.service';
import { RecordSerializerService } from './record-serializer.service';
import { RecordValidationService } from './record-validation.service';
import { StaffController } from './staff.controller';
import { StudentsController } from './students.controller';

@Module({
  imports: [AuthModule],
  controllers: [MeController, StudentsController, StaffController, JobsController],
  providers: [
    RecordSerializerService,
    RecordValidationService,
    PhotoService,
    MeService,
    AdminRecordsService,
    LevelsService,
  ],
  exports: [
    RecordSerializerService,
    RecordValidationService,
    PhotoService,
    AdminRecordsService,
    LevelsService,
  ],
})
export class RecordsModule {}
