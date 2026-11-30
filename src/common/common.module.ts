import { Global, Module } from '@nestjs/common';
import { ClockService } from './clock/clock.service';
import { RolesGuard } from './guards/roles.guard';

@Global()
@Module({
  providers: [ClockService, RolesGuard],
  exports: [ClockService, RolesGuard],
})
export class CommonModule {}
