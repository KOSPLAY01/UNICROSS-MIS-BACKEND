import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import * as crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { REFRESH_COOKIE_NAME } from './auth/auth.service';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AppConfigService } from './config/app-config.service';

export function buildSwaggerDocument(app: INestApplication): OpenAPIObject {
  const swaggerConfig = new DocumentBuilder()
    .setTitle('UNICROSS MIS Portal API')
    .setDescription(
      'Backend API for University of Cross River State (UNICROSS) Management Information System portal.',
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
      'bearer',
    )
    .addCookieAuth(REFRESH_COOKIE_NAME, {
      type: 'apiKey',
      in: 'cookie',
      name: REFRESH_COOKIE_NAME,
    })
    .build();

  return SwaggerModule.createDocument(app, swaggerConfig);
}

export function configureApp(app: INestApplication, options?: { enableLogger?: boolean }): void {
  const config = app.get(AppConfigService);

  if (options?.enableLogger !== false) {
    app.useLogger(app.get(Logger));
  }

  const expressApp = app.getHttpAdapter().getInstance() as {
    set?: (key: string, val: unknown) => void;
    use?: (path: string | string[], handler: unknown) => void;
  };
  if (typeof expressApp.set === 'function') {
    expressApp.set('trust proxy', 1);
  }

  app.enableShutdownHooks();

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https:'],
        },
      },
    }),
  );

  app.use(cookieParser());

  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new AllExceptionsFilter(config.isProduction));

  if (config.swaggerEnabled) {
    if (
      config.isProduction &&
      !config.swaggerPublic &&
      config.swaggerUser &&
      config.swaggerPassword
    ) {
      const expectedUser = config.swaggerUser;
      const expectedPass = config.swaggerPassword;
      app.use('/api/docs', createSwaggerBasicAuthMiddleware(expectedUser, expectedPass));
      app.use('/api/docs-json', createSwaggerBasicAuthMiddleware(expectedUser, expectedPass));
    }

    const document = buildSwaggerDocument(app);
    SwaggerModule.setup('api/docs', app, document, {
      jsonDocumentUrl: 'api/docs-json',
      swaggerOptions: {
        persistAuthorization: true,
      },
    });
  }
}

function createSwaggerBasicAuthMiddleware(expectedUser: string, expectedPass: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Basic ')) {
      res.setHeader('WWW-Authenticate', 'Basic realm="UNICROSS API Docs"');
      res.status(401).json({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Authentication required to access API documentation',
        details: null,
      });
      return;
    }

    const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    const user = sep >= 0 ? decoded.slice(0, sep) : '';
    const pass = sep >= 0 ? decoded.slice(sep + 1) : '';

    if (!safeEqual(user, expectedUser) || !safeEqual(pass, expectedPass)) {
      res.setHeader('WWW-Authenticate', 'Basic realm="UNICROSS API Docs"');
      res.status(401).json({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid API documentation credentials',
        details: null,
      });
      return;
    }

    next();
  };
}

function safeEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}
