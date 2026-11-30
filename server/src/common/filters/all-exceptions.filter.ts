/**
 * 统一**错误**响应：失败时返回 `{ success: false, code, message, errors? }`；
 * 成功时不套任何包装，直接把数据返回给前端（所以这里只处理异常分支）。
 *
 * 注意 better-auth 自己的 /api/auth/* 不走这里（它是挂在 express 上的原生 handler），
 * 返回的仍是 better-auth 的格式，前端用它的客户端解析。
 */
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ZodValidationException } from 'nestjs-zod';
import type { ZodError, ZodIssue } from 'zod';
import type { Response } from 'express';

interface ErrorBody {
  success: false;
  code: string;
  message: string;
  errors?: Record<string, string[]>;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    // 已经把响应写出去的情况（例如 express 层直接返回）就别再插手。
    if (response.headersSent) return;

    const body = this.toErrorBody(exception);
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${status} ${body.message}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    response.status(status).json(body);
  }

  private toErrorBody(exception: unknown): ErrorBody {
    if (exception instanceof ZodValidationException) {
      const zodError = exception.getZodError() as ZodError;
      return {
        success: false,
        code: 'VALIDATION_ERROR',
        message: '请求参数校验失败',
        errors: zodError.issues.reduce<Record<string, string[]>>(
          (acc, issue: ZodIssue) => {
            const key = issue.path.join('.') || '_';
            (acc[key] ??= []).push(issue.message);
            return acc;
          },
          {},
        ),
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      const message =
        typeof payload === 'string'
          ? payload
          : ((payload as { message?: string | string[] }).message ?? exception.message);
      return {
        success: false,
        code: this.codeFromStatus(status),
        message: Array.isArray(message) ? message.join('；') : message,
      };
    }

    // 未预期的异常：日志里留全栈，响应里只给一句话，避免泄内部细节。
    return {
      success: false,
      code: 'INTERNAL_SERVER_ERROR',
      message: exception instanceof Error ? exception.message : '服务器内部错误',
    };
  }

  private codeFromStatus(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'BAD_REQUEST';
      case HttpStatus.UNAUTHORIZED:
        return 'UNAUTHORIZED';
      case HttpStatus.FORBIDDEN:
        return 'FORBIDDEN';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'CONFLICT';
      default:
        return status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_FAILED';
    }
  }
}
