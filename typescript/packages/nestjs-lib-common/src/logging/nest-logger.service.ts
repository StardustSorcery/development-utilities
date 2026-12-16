import {Inject, Injectable, type LoggerService} from '@nestjs/common';
import {
  normalizeLogAttributes,
  type ActiveLogLevel,
  type Logger,
} from '@stardustsorcery/lib-common';

/**
 * NestJS DI injection token for the underlying `@stardustsorcery/lib-common` {@link Logger}.
 */
export const LOGGER_TOKEN = Symbol.for(
  '@stardustsorcery/nestjs-lib-common/LOGGER_TOKEN',
);

/**
 * Parameter / property decorator injecting the DI-managed `@stardustsorcery/lib-common` {@link Logger}.
 */
export function InjectLogger(): ParameterDecorator & PropertyDecorator {
  return Inject(LOGGER_TOKEN);
}

const STACK_FRAME_OR_CAUSE_PATTERN = /\r?\n(?:\s+at\s+\S+|Caused by:\s+)/;
const STACK_HEADER_WITH_MESSAGE_PATTERN =
  /^([A-Za-z_$][A-Za-z0-9_$.-]*):\s*(.*)$/;
const STACK_HEADER_TYPE_ONLY_PATTERN = /^([A-Za-z_$][A-Za-z0-9_$.-]*)$/;

type ErrorConstructorWithIsError = ErrorConstructor & {
  readonly isError?: (value: unknown) => value is Error;
};

function defineOwnProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function copyRecordEntries(
  target: Record<string, unknown>,
  source: Readonly<Record<string, unknown>>,
  omitKey?: string,
): void {
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || key === omitKey) {
      continue;
    }
    defineOwnProperty(target, key, value);
  }
}

function isErrorLike(value: unknown): value is Error {
  if (value instanceof Error) {
    return true;
  }
  const errorCtor = Error as ErrorConstructorWithIsError;
  if (typeof errorCtor.isError === 'function') {
    return errorCtor.isError(value);
  }
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (Symbol.toStringTag in value) {
    return false;
  }
  return Object.prototype.toString.call(value) === '[object Error]';
}

function isPlainRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  if (isErrorLike(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

function isStackTraceString(value: string): boolean {
  return STACK_FRAME_OR_CAUSE_PATTERN.test(value);
}

function reconstructErrorFromStack(
  stack: string,
  fallbackMessage: string,
): Error {
  const newlineIndex = stack.indexOf('\n');
  const rawFirstLine = newlineIndex >= 0 ? stack.slice(0, newlineIndex) : stack;
  const firstLine = rawFirstLine.endsWith('\r')
    ? rawFirstLine.slice(0, -1).trim()
    : rawFirstLine.trim();

  let errorType = 'Error';
  let errorMessage = fallbackMessage;

  const withMsgMatch = STACK_HEADER_WITH_MESSAGE_PATTERN.exec(firstLine);
  if (withMsgMatch !== null) {
    errorType = withMsgMatch[1] ?? 'Error';
    const extractedMsg = withMsgMatch[2] ?? '';
    errorMessage = extractedMsg !== '' ? extractedMsg : fallbackMessage;
  } else {
    const typeOnlyMatch = STACK_HEADER_TYPE_ONLY_PATTERN.exec(firstLine);
    if (typeOnlyMatch !== null) {
      errorType = typeOnlyMatch[1] ?? 'Error';
    }
  }

  const reconstructed = new Error(errorMessage);
  reconstructed.name = errorType;
  reconstructed.stack = stack;
  return reconstructed;
}

function formatFallbackMessage(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (
    value === null ||
    value === undefined ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint' ||
    typeof value === 'symbol'
  ) {
    return String(value);
  }
  const normalized = normalizeLogAttributes({value}).value;
  return typeof normalized === 'string'
    ? normalized
    : JSON.stringify(normalized);
}

interface UnpackedNestParams {
  readonly context?: string;
  readonly stack?: string;
  readonly extraParams: readonly unknown[];
}

function unpackNonErrorParams(
  optionalParams: readonly unknown[],
): UnpackedNestParams {
  if (optionalParams.length === 0) {
    return {extraParams: optionalParams};
  }
  const last = optionalParams[optionalParams.length - 1];
  if (typeof last === 'string') {
    return {
      ...(last !== '' ? {context: last} : {}),
      extraParams: optionalParams.slice(0, -1),
    };
  }
  return {extraParams: optionalParams};
}

function unpackErrorParams(
  optionalParams: readonly unknown[],
): UnpackedNestParams {
  if (optionalParams.length === 0) {
    return {extraParams: optionalParams};
  }

  if (optionalParams.length === 1) {
    const only = optionalParams[0];
    if (only === undefined) {
      return {extraParams: []};
    }
    if (typeof only === 'string') {
      if (isStackTraceString(only)) {
        return {stack: only, extraParams: []};
      }
      return {
        ...(only !== '' ? {context: only} : {}),
        extraParams: [],
      };
    }
    return {extraParams: [only]};
  }

  const last = optionalParams[optionalParams.length - 1];
  if (typeof last === 'string' && isStackTraceString(last)) {
    return {
      stack: last,
      extraParams: optionalParams.slice(0, -1),
    };
  }

  let context: string | undefined;
  let rest: readonly unknown[] = optionalParams;
  if (typeof last === 'string') {
    if (last !== '') {
      context = last;
    }
    rest = optionalParams.slice(0, -1);
  }

  if (rest.length === 0) {
    return {
      ...(context !== undefined ? {context} : {}),
      extraParams: [],
    };
  }

  const tail = rest[rest.length - 1];
  if (tail === undefined) {
    return {
      ...(context !== undefined ? {context} : {}),
      extraParams: rest.slice(0, -1),
    };
  }
  if (typeof tail === 'string') {
    return {
      ...(context !== undefined ? {context} : {}),
      ...(tail !== '' ? {stack: tail} : {}),
      extraParams: rest.slice(0, -1),
    };
  }

  return {
    ...(context !== undefined ? {context} : {}),
    extraParams: rest,
  };
}

/**
 * NestJS {@link LoggerService} adapter bridging `@nestjs/common` `Logger` / `app.useLogger(...)`
 * invocations directly onto `@stardustsorcery/lib-common`'s {@link Logger} without duplicating
 * level filtering, attribute normalization, or `Error` / `BaseError` serialization.
 */
@Injectable()
export class NestLoggerService implements LoggerService {
  constructor(@Inject(LOGGER_TOKEN) public readonly logger: Logger) {}

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.dispatch('info', false, message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.dispatch('error', true, message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.dispatch('warn', false, message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.dispatch('debug', false, message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.dispatch('debug', false, message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.dispatch('error', true, message, optionalParams);
  }

  private dispatch(
    targetLevel: ActiveLogLevel,
    isErrorMethod: boolean,
    message: unknown,
    optionalParams: readonly unknown[],
  ): void {
    if (!this.logger.isLevelEnabled(targetLevel)) {
      return;
    }

    const {context, stack, extraParams} = isErrorMethod
      ? unpackErrorParams(optionalParams)
      : unpackNonErrorParams(optionalParams);

    const attrs: Record<string, unknown> = {};
    let hasAttrs = false;
    const setAttr = (key: string, value: unknown): void => {
      defineOwnProperty(attrs, key, value);
      hasAttrs = true;
    };

    if (context !== undefined) {
      setAttr('context', context);
    }

    let bodyMessage: string;
    if (isErrorLike(message)) {
      bodyMessage =
        message.message !== ''
          ? message.message
          : message.name !== ''
            ? message.name
            : 'Error';
      setAttr('error', message);
    } else if (typeof message === 'string') {
      bodyMessage = message;
    } else if (isPlainRecord(message)) {
      if (typeof message.message === 'string') {
        bodyMessage = message.message;
        copyRecordEntries(attrs, message, 'message');
      } else {
        bodyMessage = formatFallbackMessage(message);
        copyRecordEntries(attrs, message);
      }
      hasAttrs = Object.keys(attrs).length > 0;
    } else {
      bodyMessage = formatFallbackMessage(message);
    }

    if (extraParams.length > 0) {
      const remainingExtras: unknown[] = [];
      const plainRecords: Readonly<Record<string, unknown>>[] = [];

      for (const param of extraParams) {
        if (isErrorLike(param) && !('error' in attrs)) {
          setAttr('error', param);
        } else if (isPlainRecord(param)) {
          plainRecords.push(param);
        } else {
          remainingExtras.push(param);
        }
      }

      for (const record of plainRecords) {
        copyRecordEntries(attrs, record);
      }
      if (plainRecords.length > 0) {
        hasAttrs = Object.keys(attrs).length > 0;
      }

      if (remainingExtras.length > 0) {
        setAttr('extra' in attrs ? 'extraParams' : 'extra', remainingExtras);
      }
    }

    if (stack !== undefined && !('error' in attrs)) {
      if (isStackTraceString(stack)) {
        setAttr('error', reconstructErrorFromStack(stack, bodyMessage));
      } else {
        setAttr('stack', stack);
      }
    }

    this.logger[targetLevel](bodyMessage, hasAttrs ? attrs : undefined);
  }
}
