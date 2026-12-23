import {
  Catch,
  HttpException,
  Inject,
  Injectable,
  Logger as NestLogger,
  Optional,
  type ArgumentsHost,
} from '@nestjs/common';
import {BaseExceptionFilter, HttpAdapterHost} from '@nestjs/core';
import {
  extractUrlPathname,
  type Logger as OtelLogger,
} from '@stardustsorcery/lib-common';
import {
  LOGGER_TOKEN,
  RequestContextService,
  getRequestId,
} from '@stardustsorcery/nestjs-lib-common';
import {getClaimedExpressMountPaths} from '../internal/express-mount.js';
import {
  ensureHttpCorrelationFallback,
  type RestHttpRequestLike,
  type RestHttpResponseLike,
} from '../internal/http-correlation-fallback.js';
import {isHealthCheckException} from '../internal/inspect-http-exception.js';
import {
  REST_MODULE_OPTIONS,
  normalizeRestOptions,
  type NormalizedRestConfig,
  type RestOptions,
} from '../module/rest-module.options.js';
import {resolveProblemDetails} from './problem-details.mapper.js';
import {PROBLEM_JSON_MEDIA_TYPE_HEADER} from './problem-details.types.js';

interface WritableHttpResponse extends RestHttpResponseLike {
  statusCode?: number;
  status?(code: number): WritableHttpResponse;
  send?(body?: unknown): unknown;
  end?(chunk?: unknown): unknown;
}

function matchesPrefixBoundary(pathname: string, prefix: string): boolean {
  return (
    prefix === '/' || pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function isExcludedPath(
  pathname: string | undefined,
  configuredPrefixes: readonly string[],
  claimedExpressPrefixes: Iterable<string>,
): boolean {
  if (pathname === undefined) {
    return false;
  }
  if (
    configuredPrefixes.some(prefix => matchesPrefixBoundary(pathname, prefix))
  ) {
    return true;
  }
  for (const claimed of claimedExpressPrefixes) {
    if (matchesPrefixBoundary(pathname, claimed)) {
      return true;
    }
  }
  return false;
}

function extractRequestPathname(
  req: RestHttpRequestLike | undefined,
): string | undefined {
  const rawUrl = req?.originalUrl ?? req?.url;
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    return undefined;
  }
  return extractUrlPathname(rawUrl);
}

function formatFallbackErrorDetail(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return typeof error === 'string' ? error : String(error);
}

/**
 * NestJS `ExceptionFilter` formatting HTTP REST errors as RFC 9457 Problem Details (`application/problem+json`).
 *
 * Multi-stack isolation safeguards:
 * 1. Immediately ignores non-`'http'` execution contexts (`'rpc'` / Kafka, `'ws'`, `'graphql'`), returning `undefined`
 *    so NestJS microservice / external exception handlers process their own transport untouched.
 * 2. Dynamically excludes all Express mount paths registered in `Symbol.for('@stardustsorcery/nestjs-express-mounts')`
 *    (e.g. `TrpcModule` `/trpc`, `HealthModule` `/livez`/`/readyz`/`/startupz`, `setupSwagger` `/docs`),
 *    unioned with optional `RestOptions.excludePaths`, plus structural `503` health-check exception payloads.
 * 3. Aborts response writing when `res.headersSent` is already `true` while still logging `5xx` errors.
 * 4. Masks all `5xx` internal details/stacks from external clients while logging structured OTel diagnostics via `LOGGER_TOKEN`.
 */
@Catch()
@Injectable()
export class ProblemDetailsExceptionFilter extends BaseExceptionFilter {
  private readonly config: NormalizedRestConfig;
  private readonly defaultLogger = new NestLogger(
    ProblemDetailsExceptionFilter.name,
  );

  constructor(
    @Optional()
    @Inject(REST_MODULE_OPTIONS)
    options?: RestOptions,
    @Optional()
    private readonly requestContextService?: RequestContextService,
    @Optional()
    @Inject(LOGGER_TOKEN)
    private readonly otelLogger?: OtelLogger,
    @Optional()
    httpAdapterHost?: HttpAdapterHost,
  ) {
    super(httpAdapterHost?.httpAdapter);
    this.config = normalizeRestOptions(options);
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      return;
    }

    const http = host.switchToHttp();
    const req = http.getRequest<RestHttpRequestLike | undefined>();
    const res = http.getResponse<WritableHttpResponse | undefined>();
    const pathname = extractRequestPathname(req);
    const method = (req?.method ?? 'GET').toUpperCase();
    const requestId = this.resolveCorrelationId(req, res);

    const activeAdapter =
      this.applicationRef ?? this.httpAdapterHost?.httpAdapter;
    const expressInstance: unknown =
      activeAdapter !== undefined &&
      typeof (activeAdapter as {getInstance?: unknown}).getInstance ===
        'function'
        ? (activeAdapter as {getInstance: () => unknown}).getInstance()
        : undefined;

    if (
      isHealthCheckException(exception) ||
      isExcludedPath(
        pathname,
        this.config.excludePaths,
        getClaimedExpressMountPaths(expressInstance),
      )
    ) {
      this.delegateToBaseFilter(exception, host, res);
      return;
    }

    const {problem, retryAfter} = resolveProblemDetails(exception, {
      typeBaseUri: this.config.typeBaseUri,
      instance: pathname,
      requestId,
    });

    if (problem.status >= 500) {
      const suffix = requestId !== undefined ? ` [requestId=${requestId}]` : '';
      this.logServerException(
        `Unhandled REST exception (${String(problem.status)} ${problem.code ?? 'INTERNAL_ERROR'}) on ${method} ${pathname ?? '<unknown>'}${suffix}`,
        exception,
        {
          httpStatus: problem.status,
          httpMethod: method,
          ...(pathname !== undefined ? {httpPath: pathname} : {}),
          ...(problem.code !== undefined ? {errorCode: problem.code} : {}),
          ...(requestId !== undefined ? {requestId} : {}),
        },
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
        const suffix =
          requestId !== undefined ? ` [requestId=${requestId}]` : '';
        this.logServerException(
          `ProblemDetailsExceptionFilter onError callback threw an unexpected error${suffix}`,
          hookError,
          {
            httpMethod: method,
            ...(pathname !== undefined ? {httpPath: pathname} : {}),
            ...(requestId !== undefined ? {requestId} : {}),
          },
        );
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

  private logServerException(
    message: string,
    exception: unknown,
    attributes: Record<string, unknown>,
  ): void {
    if (this.config.logger === false) {
      return;
    }
    if (this.config.logger !== undefined) {
      this.config.logger.error(message, formatFallbackErrorDetail(exception));
      return;
    }
    if (this.otelLogger !== undefined) {
      this.otelLogger.error(message, {
        context: ProblemDetailsExceptionFilter.name,
        ...attributes,
        error: exception,
      });
      return;
    }
    this.defaultLogger.error(message, formatFallbackErrorDetail(exception));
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
    req: RestHttpRequestLike | undefined,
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
        ensureHttpCorrelationFallback(req, res);
      }
      return fromContext;
    }

    return hasHeaders
      ? ensureHttpCorrelationFallback(req, res).requestId
      : undefined;
  }
}
