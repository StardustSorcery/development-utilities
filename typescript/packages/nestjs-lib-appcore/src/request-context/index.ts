export {
  DEFAULT_MAX_REQUEST_ID_LENGTH,
  REQUEST_ID_HEADER,
  generateRequestId,
  isValidRequestId,
  resolveRequestId,
  sanitizeRequestId,
  type RequestContext,
  type ResolveRequestIdOptions,
} from '@stardustsorcery/lib-common';

export {
  REQUEST_CONTEXT_MODULE_OPTIONS,
  RESPONSE_REQUEST_ID_HEADER,
  type HttpRequestLike,
  type HttpResponseLike,
  type RequestContextModuleAsyncOptions,
  type RequestContextModuleOptions,
  type RequestContextOptions,
  type RequestContextOptionsFactory,
} from './request-context-module.options.js';

export {
  RequestContextService,
  ensureHttpRequestContext,
  getRequestContext,
  getRequestId,
  runInHttpRequestContext,
  runWithRequestContext,
} from './request-context.service.js';

export {RequestContextModule} from './request-context.module.js';
