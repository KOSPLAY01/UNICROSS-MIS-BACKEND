import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly isProduction: boolean) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let error = 'Internal Server Error';
    let message = 'Internal server error';
    let details: unknown = null;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const res = exception.getResponse();

      if (typeof res === 'string') {
        message = res;
        error = HttpStatus[statusCode] ?? 'Error';
      } else if (typeof res === 'object' && res !== null) {
        const body = res as Record<string, unknown>;
        error =
          typeof body.error === 'string'
            ? body.error
            : (HttpStatus[statusCode] ?? 'Error').replace(/_/g, ' ');
        if (Array.isArray(body.message)) {
          message = 'Validation failed';
          details = body.message;
        } else if (typeof body.message === 'string') {
          message = body.message;
          if (body.details !== undefined) {
            details = body.details;
          }
        } else {
          message = exception.message;
        }
      }
    } else if (this.isBodyParserHttpError(exception)) {
      statusCode = exception.statusCode ?? exception.status ?? HttpStatus.BAD_REQUEST;
      error = (HttpStatus[statusCode] ?? 'Bad Request').replace(/_/g, ' ');
      if (statusCode === HttpStatus.PAYLOAD_TOO_LARGE) {
        message = 'Request payload exceeds maximum allowed size';
      } else if (exception.type === 'entity.parse.failed') {
        message = 'Malformed JSON request body';
      } else {
        message = error;
      }
    } else if (this.isPrismaKnownError(exception)) {
      const code = exception.code;
      if (code === 'P2002') {
        statusCode = HttpStatus.CONFLICT;
        error = 'Conflict';
        message = 'A record with this unique value already exists';
      } else if (code === 'P2025') {
        statusCode = HttpStatus.NOT_FOUND;
        error = 'Not Found';
        message = 'Requested resource was not found';
      } else if (code === 'P2003') {
        statusCode = HttpStatus.BAD_REQUEST;
        error = 'Bad Request';
        message = 'Referenced parent record does not exist';
      }
    } else {
      const msg = exception instanceof Error ? exception.message : 'Unknown error';
      this.logger.error(
        `Unhandled exception on ${request.method} ${request.path}: ${msg}`,
        !this.isProduction && exception instanceof Error ? exception.stack : undefined,
      );
      if (!this.isProduction && exception instanceof Error) {
        message = exception.message;
      }
    }

    response.status(statusCode).json({
      statusCode,
      error,
      message,
      details,
    });
  }

  private isBodyParserHttpError(
    err: unknown,
  ): err is { status?: number; statusCode?: number; type?: string } {
    if (typeof err !== 'object' || err === null) return false;
    const candidate = err as { status?: unknown; statusCode?: unknown; type?: unknown };
    const code =
      typeof candidate.statusCode === 'number'
        ? candidate.statusCode
        : typeof candidate.status === 'number'
          ? candidate.status
          : undefined;
    return code !== undefined && code >= 400 && code < 500;
  }

  private isPrismaKnownError(err: unknown): err is { code: string } {
    return (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      typeof (err as { code?: unknown }).code === 'string' &&
      (err as { code: string }).code.startsWith('P')
    );
  }
}
