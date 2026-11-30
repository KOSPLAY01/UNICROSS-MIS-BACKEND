import { Type, applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../dto/error-response.dto';
import { PaginationMetaDto } from '../pagination/pagination.dto';

export type RouteAccessRole = 'Public' | 'Me' | 'Admin' | 'Any';

export function ApiStandardErrors(options?: { includePublic?: boolean }) {
  const decorators = [
    ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Bad Request' }),
    ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Not Found' }),
    ApiConflictResponse({ type: ErrorResponseDto, description: 'Conflict' }),
    ApiTooManyRequestsResponse({ type: ErrorResponseDto, description: 'Too Many Requests' }),
  ];

  if (!options?.includePublic) {
    decorators.push(
      ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Unauthorized' }),
      ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Forbidden' }),
    );
  }

  return applyDecorators(...decorators);
}

export function ApiRoleOperation(options: {
  summary: string;
  role: RouteAccessRole;
  description?: string;
}) {
  const roleNote = `Access: ${options.role}`;
  const fullDescription = options.description ? `${roleNote} — ${options.description}` : roleNote;

  const decorators = [
    ApiOperation({
      summary: options.summary,
      description: fullDescription,
    }),
  ];

  if (options.role !== 'Public') {
    decorators.push(ApiBearerAuth('bearer'));
  }

  return applyDecorators(...decorators);
}

export function ApiPaginatedResponse<TModel extends Type<unknown>>(model: TModel) {
  return applyDecorators(
    ApiExtraModels(PaginationMetaDto, model),
    ApiOkResponse({
      schema: {
        type: 'object',
        required: ['data', 'meta'],
        properties: {
          data: {
            type: 'array',
            items: { $ref: getSchemaPath(model) },
          },
          meta: { $ref: getSchemaPath(PaginationMetaDto) },
        },
      },
    }),
  );
}
