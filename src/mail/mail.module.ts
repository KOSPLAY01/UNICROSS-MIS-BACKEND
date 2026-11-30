import { Global, Module } from '@nestjs/common';
import { ConsoleMailService } from './console-mail.service';
import { MailService } from './mail.service';

@Global()
@Module({
  providers: [
    ConsoleMailService,
    {
      provide: MailService,
      useExisting: ConsoleMailService,
    },
  ],
  exports: [MailService, ConsoleMailService],
})
export class MailModule {}
