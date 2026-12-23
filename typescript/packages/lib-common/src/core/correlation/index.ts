export {
  DEFAULT_MAX_REQUEST_ID_LENGTH,
  REQUEST_ID_HEADER,
  TRACEPARENT_HEADER,
  generateRequestId,
  isValidRequestId,
  parseW3cTraceparent,
  resolveRequestId,
  sanitizeRequestId,
  type RequestContext,
  type ResolveRequestIdOptions,
} from './request-id.js';
