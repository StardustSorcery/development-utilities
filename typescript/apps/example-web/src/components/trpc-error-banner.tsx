import {extractTrpcClientErrorData} from '@stardustsorcery/vite-react-lib-trpc';
import type {ReactElement} from 'react';

export interface TrpcErrorBannerProps {
  readonly error: unknown;
  readonly onDismiss?: () => void;
}

/**
 * Renders structured `StandardTrpcErrorData` (`appCode`, `code`, `httpStatus`, `requestId`, and field `errors`)
 * extracted via `extractTrpcClientErrorData`.
 */
export function TrpcErrorBanner({
  error,
  onDismiss,
}: TrpcErrorBannerProps): ReactElement {
  const errorData = extractTrpcClientErrorData(error);
  const message =
    error instanceof Error && error.message.trim() !== ''
      ? error.message
      : 'Request failed.';

  return (
    <section role="alert" aria-label="API error">
      <p data-testid="trpc-error-message">{message}</p>
      {errorData !== undefined ? (
        <dl>
          {errorData.appCode !== undefined ? (
            <>
              <dt>App Code</dt>
              <dd data-testid="trpc-error-app-code">{errorData.appCode}</dd>
            </>
          ) : null}
          <dt>tRPC Status</dt>
          <dd data-testid="trpc-error-status">
            {`${errorData.code} (${errorData.httpStatus})`}
          </dd>
          {errorData.requestId !== undefined ? (
            <>
              <dt>Request ID</dt>
              <dd data-testid="trpc-error-request-id">{errorData.requestId}</dd>
            </>
          ) : null}
        </dl>
      ) : null}
      {errorData?.errors !== undefined && errorData.errors.length > 0 ? (
        <ul aria-label="Validation issues">
          {errorData.errors.map((issue, index) => (
            <li key={`${issue.path ?? 'root'}-${index}`}>
              {issue.path !== undefined
                ? `${issue.path}: ${issue.message}`
                : issue.message}
            </li>
          ))}
        </ul>
      ) : null}
      {onDismiss !== undefined ? (
        <button
          type="button"
          onClick={() => {
            onDismiss();
          }}
        >
          Dismiss error
        </button>
      ) : null}
    </section>
  );
}
