export type {
  StandardTrpcErrorData,
  StandardTrpcErrorShape,
  TrpcErrorMapper,
} from '@stardustsorcery/lib-trpc';

export {
  HTTP_STATUS_TO_TRPC_CODE,
  createNestTrpcErrorMapper,
  httpStatusToTrpcCode,
  mapHttpExceptionToTrpcError,
  mapNestExceptionToTrpcError,
} from './nestjs-http-exception.mapper.js';

export {mapExpressMiddlewareErrorToTrpcError} from './trpc-express-error.middleware.js';
