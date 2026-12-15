import {
  ConfigurableModuleBuilder,
  type ConfigurableModuleOptionsFactory,
  type Provider,
} from '@nestjs/common';

/**
 * Outbound HTTP response header name used to echo the correlation request ID.
 */
export const RESPONSE_REQUEST_ID_HEADER = 'X-Request-Id' as const;

/**
 * Injection token for {@link RequestContextOptions} in {@link RequestContextModule}.
 */
export const REQUEST_CONTEXT_MODULE_OPTIONS = Symbol(
  'REQUEST_CONTEXT_MODULE_OPTIONS',
);

/**
 * Express / Node-compatible structural HTTP request shape (avoids leaking `@types/express` v4/v5 differences).
 */
export interface HttpRequestLike {
  readonly method?: string | undefined;
  readonly url?: string | undefined;
  readonly originalUrl?: string | undefined;
  readonly headers: Record<string, string | string[] | undefined>;
}

/**
 * Express / Node-compatible structural HTTP response shape.
 */
export interface HttpResponseLike {
  readonly headersSent?: boolean | undefined;
  setHeader(name: string, value: string): unknown;
  getHeader?(name: string): number | string | string[] | undefined;
}

/**
 * Runtime options controlling correlation request ID extraction, validation, and fallback generation.
 */
export interface RequestContextOptions {
  /**
   * Whether automatic HTTP request context mounting is enabled.
   *
   * @default true
   */
  readonly enabled?: boolean;
  /**
   * Maximum allowed character length for an inbound `x-request-id` before discarding it and generating a fresh ID.
   *
   * @default 128
   */
  readonly maxRequestIdLength?: number;
  /**
   * Whether to trust a valid inbound `x-request-id` header. When `false`, always generates a fresh server request ID.
   *
   * @default true
   */
  readonly trustIncomingHeader?: boolean;
  /**
   * Custom request ID generator (must return a string satisfying `isValidRequestId`).
   *
   * @default generateRequestId
   */
  readonly generateRequestId?: () => string;
}

export interface RequestContextModuleExtras {
  /**
   * Whether to expose `RequestContextService` in the global NestJS DI scope.
   *
   * @default true
   */
  readonly isGlobal?: boolean;
  /** Additional helper providers registered in `RequestContextModule`'s DI scope. */
  readonly extraProviders?: Provider[];
}

export const {
  ConfigurableModuleClass: RequestContextConfigurableModuleClass,
  OPTIONS_TYPE: REQUEST_CONTEXT_OPTIONS_TYPE,
  ASYNC_OPTIONS_TYPE: REQUEST_CONTEXT_ASYNC_OPTIONS_TYPE,
} = new ConfigurableModuleBuilder<RequestContextOptions>({
  optionsInjectionToken: REQUEST_CONTEXT_MODULE_OPTIONS,
})
  .setClassMethodName('forRoot')
  .setFactoryMethodName('createRequestContextOptions')
  .setExtras<RequestContextModuleExtras>(
    {isGlobal: true},
    (definition, extras) => ({
      ...definition,
      ...((extras.isGlobal ?? true) ? {global: true} : {}),
      providers: [
        ...(definition.providers ?? []),
        ...(extras.extraProviders ?? []),
      ],
    }),
  )
  .build();

export type RequestContextModuleOptions = typeof REQUEST_CONTEXT_OPTIONS_TYPE;
export type RequestContextModuleAsyncOptions =
  typeof REQUEST_CONTEXT_ASYNC_OPTIONS_TYPE;
export type RequestContextOptionsFactory = ConfigurableModuleOptionsFactory<
  RequestContextOptions,
  'createRequestContextOptions'
>;
