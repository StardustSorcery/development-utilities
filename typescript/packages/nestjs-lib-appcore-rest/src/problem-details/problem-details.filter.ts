import {
  Catch,
  HttpException,
  Inject,
  Injectable,
  Logger,
  Optional,
  type ArgumentsHost,
  type LoggerService,
} from '@nestjs/common';
import {BaseExceptionFilter, HttpAdapterHost} from '@nestjs/core';
import {extractUrlPathname} from '@stardustsorcery/lib-common';
import {
  RequestContextService,
  ensureHttpRequestContext,
  formatErrorForLog,
  getRequestId,
  isTerminusHealthCheckException,
  type HttpRequestLike,
  type HttpResponseLike,
} from '@stardustsorcery/nestjs-lib-appcore';
import {
  APPCORE_REST_MODULE_OPTIONS,
  normalizeAppCoreRestOptions,
  type AppCoreRestOptions,
  type NormalizedAppCoreRestConfig,
} from '../module/appcore-rest-module.options.js';
import {resolveProblemDetails} from './problem-details.mapper.js';
import {PROBLEM_JSON_MEDIA_TYPE_HEADER} from './problem-details.types.js';

interface WritableHttpResponse extends HttpResponseLike {
  statusCode?: number;
  status?(code: number): WritableHttpResponse;
  send?(body?: unknown): unknown;
  end?(chunk?: unknown): unknown;
}

function isExcludedPath(
  pathname: string | undefined,
  excludedPrefixes: readonly string[],
): boolean {
  if (pathname === undefined) {
    return false;
  }
  return excludedPrefixes.some(
    prefix =>
      prefix === '/' ||
      pathname === prefix ||
      pathname.startsWith(`${prefix}/`),
  );
}

function extractRequestPathname(
  req: HttpRequestLike | undefined,
): string | undefined {
  const rawUrl = req?.originalUrl ?? req?.url;
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    return undefined;
  }
  return extractUrlPathname(rawUrl);
}

/**
 * NestJS `ExceptionFilter` formatting REST errors as RFC 9457 Problem Details (`application/problem+json`).
 *
 * Safeguards:
 * 1. Rethrows non-HTTP execution contexts (`ws`, `rpc`, `graphql`).
 * 2. Delegates `@nestjs/terminus` `503` `HealthCheckResult` JSON bodies and excluded non-REST path prefixes
 *    (`/trpc`, `/livez`, `/readyz`, `/startupz`) to NestJS `BaseExceptionFilter` untouched.
 * 3. Aborts response writing when `res.headersSent` is already `true` while still logging `5xx` errors.
 * 4. Masks all `5xx` internal details/stacks from external clients while logging full diagnostics with `requestId`.
 */
@Catch()
@Injectable()
export class ProblemDetailsExceptionFilter extends BaseExceptionFilter {
  private readonly config: NormalizedAppCoreRestConfig;
  private readonly logger: LoggerService | false;

  constructor(
    @Optional()
    @Inject(APPCORE_REST_MODULE_OPTIONS)
    options?: AppCoreRestOptions,
    @Optional()
    private readonly requestContextService?: RequestContextService,
    @Optional()
    httpAdapterHost?: HttpAdapterHost,
  ) {
    super(httpAdapterHost?.httpAdapter);
    this.config = normalizeAppCoreRestOptions(options);
    this.logger =
      this.config.logger ?? new Logger(ProblemDetailsExceptionFilter.name);
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      throw exception;
    }

    const http = host.switchToHttp();
    const req = http.getRequest<HttpRequestLike | undefined>();
    const res = http.getResponse<WritableHttpResponse | undefined>();
    const pathname = extractRequestPathname(req);
    const method = (req?.method ?? 'GET').toUpperCase();
    const requestId = this.resolveCorrelationId(req, res);

    if (
      isTerminusHealthCheckException(exception) ||
      isExcludedPath(pathname, this.config.excludePaths)
    ) {
      this.delegateToBaseFilter(exception, host, res);
      return;
    }

    const {problem, retryAfter} = resolveProblemDetails(exception, {
      typeBaseUri: this.config.typeBaseUri,
      instance: pathname,
      requestId,
    });

    if (problem.status >= 500 && this.logger !== false) {
      const suffix = requestId !== undefined ? ` [requestId=${requestId}]` : '';
      this.logger.error(
        `Unhandled REST exception (${String(problem.status)} ${problem.code ?? 'INTERNAL_ERROR'}) on ${method} ${pathname ?? '<unknown>'}${suffix}`,
        formatErrorForLog(exception),
      );
    }

    if (this.config.onError !== undefined && req !== undefined) {
      try {
        this.config.onError({
          exception,
          problem,
          status: problem.status,
          request: req,
          requestId,
        });
      } catch (hookError) {
        if (this.logger !== false) {
          const suffix =
            requestId !== undefined ? ` [requestId=${requestId}]` : '';
          this.logger.error(
            `ProblemDetailsExceptionFilter onError callback threw an unexpected error${suffix}`,
            formatErrorForLog(hookError),
          );
        }
      }
    }

    if (res === undefined || res.headersSent) {
      return;
    }

    if (retryAfter !== undefined) {
      res.setHeader('Retry-After', retryAfter);
    }
    res.setHeader('Content-Type', PROBLEM_JSON_MEDIA_TYPE_HEADER);

    if (method === 'HEAD') {
      res.statusCode = problem.status;
      res.end?.();
      return;
    }

    const payload = JSON.stringify(problem);
    if (typeof res.status === 'function' && typeof res.send === 'function') {
      const target = res.status(problem.status);
      if (typeof target.send === 'function') {
        target.send(payload);
      } else {
        res.send(payload);
      }
      return;
    }
    res.statusCode = problem.status;
    res.end?.(payload);
  }

  private delegateToBaseFilter(
    exception: unknown,
    host: ArgumentsHost,
    res: WritableHttpResponse | undefined,
  ): void {
    if (
      (this.applicationRef ?? this.httpAdapterHost?.httpAdapter) !== undefined
    ) {
      super.catch(exception, host);
      return;
    }
    if (res === undefined || res.headersSent) {
      return;
    }
    const status =
      exception instanceof HttpException ? exception.getStatus() : 500;
    const body =
      exception instanceof HttpException && status < 500
        ? exception.getResponse()
        : {statusCode: 500, message: 'Internal server error'};
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.statusCode = status;
    res.end?.(JSON.stringify(body));
  }

  private resolveCorrelationId(
    req: HttpRequestLike | undefined,
    res: WritableHttpResponse | undefined,
  ): string | undefined {
    const hasHeaders =
      req !== undefined &&
      typeof (req as {readonly headers?: unknown}).headers === 'object' &&
      (req as {readonly headers?: unknown}).headers !== null;

    const fromContext =
      this.requestContextService?.getRequestId() ?? getRequestId();
    if (fromContext !== undefined) {
      if (res !== undefined && !res.headersSent && hasHeaders) {
        ensureHttpRequestContext(req, res);
      }
      return fromContext;
    }

    return hasHeaders
      ? ensureHttpRequestContext(req, res).requestId
      : undefined;
  }
}
