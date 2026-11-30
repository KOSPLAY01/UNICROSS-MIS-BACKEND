import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { InMemoryStorageService } from './in-memory-storage.service';
import { S3StorageService } from './s3-storage.service';
import { StorageService } from './storage.service';

@Global()
@Module({
  providers: [
    InMemoryStorageService,
    {
      provide: StorageService,
      inject: [AppConfigService, InMemoryStorageService],
      useFactory: (config: AppConfigService, memoryStorage: InMemoryStorageService) => {
        if (config.hasS3Credentials) {
          return new S3StorageService(config);
        }
        return memoryStorage;
      },
    },
  ],
  exports: [StorageService, InMemoryStorageService],
})
export class StorageModule {}
