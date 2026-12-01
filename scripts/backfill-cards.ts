import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { CardIssuingService } from '../src/id-cards/card-issuing.service';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  try {
    const issuing = app.get(CardIssuingService);
    const result = await issuing.backfillMissingCards();
    console.log(JSON.stringify(result));
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error('Card backfill failed:', err);
  process.exit(1);
});
