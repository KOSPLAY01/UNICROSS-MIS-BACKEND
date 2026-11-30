import { Module } from '@nestjs/common';
import { ImportRowCleanerService } from './import-row-cleaner.service';
import { ImportTemplateService } from './import-template.service';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';

@Module({
  controllers: [ImportsController],
  providers: [ImportsService, ImportTemplateService, ImportRowCleanerService],
  exports: [ImportsService, ImportTemplateService, ImportRowCleanerService],
})
export class ImportsModule {}
