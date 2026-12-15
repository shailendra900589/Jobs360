import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import crypto from 'node:crypto';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest();
    const requestId = req.headers?.['x-request-id'] || crypto.randomUUID();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'object' && body !== null) {
        const obj = body as Record<string, any>;
        const message = Array.isArray(obj.message)
          ? obj.message.join('; ')
          : obj.message || exception.message;
        const fieldErrors = Array.isArray(obj.message) ? obj.message : obj.field_errors || [];
        return res.status(status).json({
          code: obj.code || HttpStatus[status] || 'HTTP_ERROR',
          message,
          field_errors: fieldErrors,
          request_id: requestId,
        });
      }
      return res.status(status).json({
        code: HttpStatus[status] || 'HTTP_ERROR',
        message: String(body),
        field_errors: [],
        request_id: requestId,
      });
    }

    // Handle PostgreSQL unique/check errors cleanly
    const pgErr = exception as any;
    if (pgErr?.code === '23505') {
      return res.status(HttpStatus.CONFLICT).json({
        code: 'DUPLICATE_RECORD',
        message: 'A conflicting record already exists.',
        field_errors: [],
        request_id: requestId,
      });
    }
    if (pgErr?.code === '23514' || pgErr?.code === '22P02') {
      return res.status(HttpStatus.UNPROCESSABLE_ENTITY).json({
        code: 'VALIDATION_ERROR',
        message: pgErr.message || 'Invalid field value.',
        field_errors: [],
        request_id: requestId,
      });
    }

    console.error('[API Unhandled Error]', requestId, exception);
    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred.',
      field_errors: [],
      request_id: requestId,
    });
  }
}
