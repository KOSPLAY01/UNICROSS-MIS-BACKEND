import { Params } from 'nestjs-pino';

export function buildPinoConfig(logLevel: string, nodeEnv: string): Params {
  const isDev = nodeEnv === 'development';

  return {
    pinoHttp: {
      level: logLevel,
      transport: isDev
        ? {
            target: 'pino-pretty',
            options: {
              singleLine: true,
              colorize: true,
            },
          }
        : undefined,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          '*.password',
          '*.currentPassword',
          '*.newPassword',
          '*.passwordHash',
          '*.code',
          '*.codeHash',
          '*.refreshToken',
          '*.tokenHash',
          '*.email',
          '*.phone',
          '*.firstName',
          '*.middleName',
          '*.lastName',
          '*.surname',
          '*.otherNames',
          '*.matricNumber',
          '*.jambRegNo',
          '*.computerNumber',
          '*.address',
        ],
        censor: '[REDACTED]',
      },
      serializers: {
        req(req: { id?: string; method?: string; url?: string }) {
          return {
            id: req.id,
            method: req.method,
            url: typeof req.url === 'string' ? req.url.split('?')[0] : undefined,
          };
        },
        res(res: { statusCode?: number }) {
          return {
            statusCode: res.statusCode,
          };
        },
      },
      autoLogging: nodeEnv !== 'test',
    },
  };
}
