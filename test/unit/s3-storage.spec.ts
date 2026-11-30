import { ConfigService } from '@nestjs/config';
import { AppConfigService } from '../../src/config/app-config.service';
import { validateEnv } from '../../src/config/env.validation';
import { S3StorageService } from '../../src/storage/s3-storage.service';

describe('S3StorageService', () => {
  function createService(): S3StorageService {
    const validated = validateEnv({
      NODE_ENV: 'test',
      PORT: '3000',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5433/unicross_mis_test',
      JWT_ACCESS_SECRET: 'access-secret-1234567890',
      JWT_REFRESH_SECRET: 'refresh-secret-1234567890',
      CODE_HMAC_SECRET: 'hmac-secret-1234567890',
      AWS_ENDPOINT_URL_S3: 'https://br-demo.storage.c-9.eu-central-1.aws.neon.tech',
      AWS_REGION: 'eu-central-1',
      AWS_ACCESS_KEY_ID: 'key-id',
      AWS_SECRET_ACCESS_KEY: 'secret-key',
    });
    return new S3StorageService(new AppConfigService(new ConfigService(validated)));
  }

  it('formats empty-message network TimeoutError cleanly on checkHealth failure', async () => {
    const storage = createService();
    const timeoutErr = Object.assign(new Error(''), { name: 'TimeoutError', code: 'ETIMEDOUT' });
    const sendSpy = jest
      .spyOn(
        (storage as unknown as { client: { send: (...args: unknown[]) => Promise<unknown> } })
          .client,
        'send',
      )
      .mockRejectedValueOnce(timeoutErr);

    const status = await storage.checkHealth();
    expect(status).toEqual({
      ok: false,
      mode: 's3',
      error: 'TimeoutError (ETIMEDOUT)',
    });
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it('returns ok: true when HeadBucket succeeds', async () => {
    const storage = createService();
    jest
      .spyOn(
        (storage as unknown as { client: { send: (...args: unknown[]) => Promise<unknown> } })
          .client,
        'send',
      )
      .mockResolvedValueOnce({});

    const status = await storage.checkHealth();
    expect(status).toEqual({ ok: true, mode: 's3' });
  });
});
