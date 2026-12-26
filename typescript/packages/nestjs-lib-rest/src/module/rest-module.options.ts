import {
  ConfigurableModuleBuilder,
  type ConfigurableModuleOptionsFactory,
  type LoggerService,
  type Provider,
} from '@nestjs/common';
import {normalizeUrlPath} from '@stardustsorcery/lib-common';
import type {ProblemDetailsErrorHandler} from '../problem-details/problem-details.types.js';

/**
 * Injection token for {@link RestOptions} in {@link RestModule}.
 */
export const REST_MODULE_OPTIONS = Symbol.for(
  '@stardustsorcery/nestjs-lib-rest/REST_MODULE_OPTIONS',
);

/**
 * Runtime options for {@link ProblemDetailsExceptionFilter} and {@link RestModule}.
 */
export interface RestOptions {
  /**
   * Optional base URI used to construct RFC 9457 `type` identifiers from error `code` slugs
   * (e.g. `'https://api.example.com/problems'` -> `'https://api.example.com/problems/resource-not-found'`).
   *
   * When omitted, `type` defaults to `'about:blank'` per RFC 9457 §3.1.1 / §4.2.1.
   */
  readonly typeBaseUri?: string;
  /**
   * Additional non-REST path prefixes excluded from RFC 9457 `application/problem+json` formatting
   * (unioned dynamically with all Express mount paths registered in `Symbol.for('@stardustsorcery/nestjs-express-mounts')`).
   *
   * Matched on segment boundaries: `pathname === prefix || pathname.startsWith(\`${prefix}/\`)`.
   */
  readonly excludePaths?: readonly string[];
  /**
   * Optional telemetry callback invoked with the unredacted exception and sanitized `ProblemDetails`.
   */
  readonly onError?: ProblemDetailsErrorHandler;
  /**
   * Custom NestJS `LoggerService` for `5xx` error logging, or `false` to disable internal filter logging.
   */
  readonly logger?: LoggerService | false;
}

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export interface NormalizedRestConfig {
  readonly typeBaseUri: string | undefined;
  readonly excludePaths: readonly string[];
  readonly onError: ProblemDetailsErrorHandler | undefined;
  readonly logger: LoggerService | false | undefined;
}

export function normalizeRestOptions(
  options: RestOptions = {},
): NormalizedRestConfig {
  let typeBaseUri: string | undefined;
  if (options.typeBaseUri !== undefined) {
    const trimmed = options.typeBaseUri.trim();
    if (trimmed === '' || hasControlOrWhitespace(trimmed)) {
      throw new RangeError(
        `Invalid typeBaseUri "${options.typeBaseUri}": must be a non-empty URI without whitespace or control characters.`,
      );
    }
    typeBaseUri = trimmed;
  }

  const normalizedSet = new Set<string>();
  for (const rawPath of options.excludePaths ?? []) {
    if (rawPath.trim() === '') {
      throw new RangeError(
        'Invalid excludePaths entry: path must not be empty or whitespace-only.',
      );
    }
    normalizedSet.add(normalizeUrlPath(rawPath));
  }

  return {
    typeBaseUri,
    excludePaths: Object.freeze([...normalizedSet]),
    onError: options.onError,
    logger: options.logger,
  };
}

export const {
  ConfigurableModuleClass: RestConfigurableModuleClass,
  OPTIONS_TYPE: REST_OPTIONS_TYPE,
  ASYNC_OPTIONS_TYPE: REST_ASYNC_OPTIONS_TYPE,
} = new ConfigurableModuleBuilder<RestOptions>({
  optionsInjectionToken: REST_MODULE_OPTIONS,
})
  .setClassMethodName('forRoot')
  .setFactoryMethodName('createRestOptions')
  .setExtras<{readonly extraProviders?: Provider[]}>(
    {},
    (definition, extras) => ({
      ...definition,
      providers: [
        ...(definition.providers ?? []),
        ...(extras.extraProviders ?? []),
      ],
    }),
  )
  .build();

export type RestModuleOptions = typeof REST_OPTIONS_TYPE;
export type RestModuleAsyncOptions = typeof REST_ASYNC_OPTIONS_TYPE;
export type RestOptionsFactory = ConfigurableModuleOptionsFactory<
  RestOptions,
  'createRestOptions'
>;
