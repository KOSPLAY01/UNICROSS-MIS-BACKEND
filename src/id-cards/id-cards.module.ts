import { Global, Module } from '@nestjs/common';
import { CardBatchJobHandler } from './card-batch-job.handler';
import { CardIssuingService } from './card-issuing.service';
import { CardPdfService } from './card-pdf.service';
import { IdCardsController } from './id-cards.controller';
import { IdCardsService } from './id-cards.service';
import { QrService } from './qr.service';

@Global()
@Module({
  controllers: [IdCardsController],
  providers: [CardIssuingService, QrService, CardPdfService, IdCardsService, CardBatchJobHandler],
  exports: [CardIssuingService, QrService, CardPdfService, IdCardsService, CardBatchJobHandler],
})
export class IdCardsModule {}
