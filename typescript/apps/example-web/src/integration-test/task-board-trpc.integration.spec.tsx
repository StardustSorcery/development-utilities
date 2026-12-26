import {REQUEST_ID_HEADER, isValidRequestId} from '@stardustsorcery/lib-common';
import '@testing-library/jest-dom/vitest';
import {waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {describe, expect, it} from 'vitest';
import {
  createInMemoryTrpcBackend,
  renderExampleWebApp,
} from './test-trpc-harness.js';

describe('example-web UI -> createWebTrpcClient end-to-end integration', () => {
  it('batches initial queries with an auto-injected x-request-id, creates & deletes tasks interactively, and captures structured logs', async () => {
    const user = userEvent.setup();
    const {
      backend,
      logs,
      getByLabelText,
      getByRole,
      getByTestId,
      getByText,
      queryByText,
    } = renderExampleWebApp();

    // 1. Verify RuntimeStatusBar renders validated runtime configuration
    expect(
      getByRole('heading', {name: 'StardustSorcery Task Console'}),
    ).toBeInTheDocument();
    expect(getByTestId('runtime-profile')).toHaveTextContent('local');
    expect(getByTestId('runtime-api-url')).toHaveTextContent('/trpc');
    expect(getByTestId('runtime-actor-id')).toHaveTextContent('actor-dev-1');

    // 2. Wait for initial batched snapshot (`meta.whoami` + `tasks.list`)
    await waitFor(() => {
      expect(getByRole('heading', {name: 'Tasks (2)'})).toBeInTheDocument();
    });

    expect(backend.calls).toHaveLength(1);
    const initialCall = backend.calls[0];
    expect(initialCall?.method).toBe('GET');
    expect(initialCall?.url).toContain('/trpc/meta.whoami,tasks.list');
    expect(initialCall?.url).toContain('batch=1');

    const initialRequestId = initialCall?.headers.get(REQUEST_ID_HEADER) ?? '';
    expect(isValidRequestId(initialRequestId)).toBe(true);
    expect(initialCall?.headers.get('x-actor-id')).toBe('actor-dev-1');

    expect(getByTestId('whoami-role')).toHaveTextContent('member');
    expect(getByTestId('whoami-request-id')).toHaveTextContent(
      initialRequestId,
    );
    expect(getByText('Configure Vite React presets')).toBeInTheDocument();
    expect(getByText('Integrate L4 startWebApp kernel')).toBeInTheDocument();

    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 'info',
        message: 'Loaded task board snapshot',
        attributes: {
          service: 'example-web',
          component: 'TaskBoard',
          total: 2,
          requestId: initialRequestId,
          role: 'member',
        },
      }),
    );

    // 3. Create a new task via userEvent and verify fresh per-request x-request-id + UI & logs update
    await user.type(
      getByLabelText('Task title'),
      'Verify static CDN deployment',
    );
    await user.type(
      getByLabelText('Description'),
      'Test url: false and /config.json modes',
    );
    await user.selectOptions(getByLabelText('Status'), 'in_progress');
    await user.click(getByRole('button', {name: 'Add task'}));

    await waitFor(() => {
      expect(getByRole('heading', {name: 'Tasks (3)'})).toBeInTheDocument();
    });

    expect(getByText('Verify static CDN deployment')).toBeInTheDocument();
    expect(
      getByText('Test url: false and /config.json modes'),
    ).toBeInTheDocument();
    expect(getByLabelText('Task title')).toHaveValue('');

    expect(backend.calls).toHaveLength(2);
    const createCall = backend.calls[1];
    expect(createCall?.method).toBe('POST');
    expect(createCall?.url).toContain('/trpc/tasks.create');
    const createRequestId = createCall?.headers.get(REQUEST_ID_HEADER) ?? '';
    expect(isValidRequestId(createRequestId)).toBe(true);
    expect(createRequestId).not.toBe(initialRequestId);
    expect(createCall?.headers.get('x-actor-id')).toBe('actor-dev-1');

    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 'info',
        message: 'Task created',
        attributes: expect.objectContaining({
          service: 'example-web',
          component: 'TaskBoard',
          status: 'in_progress',
        }) as unknown,
      }),
    );

    // 4. Delete the newly created task and verify UI & structured logs update
    await user.click(
      getByRole('button', {name: 'Delete Verify static CDN deployment'}),
    );

    await waitFor(() => {
      expect(getByRole('heading', {name: 'Tasks (2)'})).toBeInTheDocument();
    });
    expect(queryByText('Verify static CDN deployment')).not.toBeInTheDocument();
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 'info',
        message: 'Task removed',
        attributes: expect.objectContaining({
          service: 'example-web',
          component: 'TaskBoard',
        }) as unknown,
      }),
    );
  });

  it('surfaces StandardTrpcErrorData (appCode, httpStatus, requestId, and 5xx masking) cleanly via extractTrpcClientErrorData', async () => {
    const user = userEvent.setup();
    let seq = 0;
    const backend = createInMemoryTrpcBackend();

    const {logs, getByLabelText, getByRole, getByTestId, queryByRole} =
      renderExampleWebApp({
        backend,
        generateRequestId: () => {
          seq += 1;
          return `web-corr-req-${seq}`;
        },
      });

    await waitFor(() => {
      expect(getByRole('heading', {name: 'Tasks (2)'})).toBeInTheDocument();
    });
    expect(getByTestId('whoami-request-id')).toHaveTextContent(
      'web-corr-req-1',
    );

    // 1. Trigger 409 CONFLICT (DUPLICATE_TASK_TITLE)
    await user.type(
      getByLabelText('Task title'),
      'Configure Vite React presets',
    );
    await user.click(getByRole('button', {name: 'Add task'}));

    await waitFor(() => {
      expect(getByRole('alert', {name: 'API error'})).toBeInTheDocument();
    });

    expect(getByTestId('trpc-error-message')).toHaveTextContent(
      'Task with title "Configure Vite React presets" already exists',
    );
    expect(getByTestId('trpc-error-app-code')).toHaveTextContent(
      'DUPLICATE_TASK_TITLE',
    );
    expect(getByTestId('trpc-error-status')).toHaveTextContent(
      'CONFLICT (409)',
    );
    expect(getByTestId('trpc-error-request-id')).toHaveTextContent(
      'web-corr-req-2',
    );

    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        message: 'Failed to create task',
        attributes: {
          service: 'example-web',
          component: 'TaskBoard',
          appCode: 'DUPLICATE_TASK_TITLE',
          requestId: 'web-corr-req-2',
        },
      }),
    );

    // Dismissing the error banner clears the alert
    await user.click(getByRole('button', {name: 'Dismiss error'}));
    expect(queryByRole('alert', {name: 'API error'})).not.toBeInTheDocument();

    // 2. Trigger 500 INTERNAL_SERVER_ERROR and verify internal secret message is masked while preserving requestId
    backend.setSimulateCreateInternalFailure(true);
    await user.clear(getByLabelText('Task title'));
    await user.type(getByLabelText('Task title'), 'Trigger upstream outage');
    await user.click(getByRole('button', {name: 'Add task'}));

    await waitFor(() => {
      expect(getByRole('alert', {name: 'API error'})).toBeInTheDocument();
    });

    expect(getByTestId('trpc-error-message')).toHaveTextContent(
      'Internal server error',
    );
    expect(getByTestId('trpc-error-message')).not.toHaveTextContent(
      '10.0.4.19',
    );
    expect(getByTestId('trpc-error-app-code')).toHaveTextContent(
      'INTERNAL_ERROR',
    );
    expect(getByTestId('trpc-error-status')).toHaveTextContent(
      'INTERNAL_SERVER_ERROR (500)',
    );
    expect(getByTestId('trpc-error-request-id')).toHaveTextContent(
      'web-corr-req-3',
    );
  });

  it('surfaces UNAUTHORIZED StandardTrpcErrorData when x-actor-id is omitted', async () => {
    const user = userEvent.setup();
    const {getByLabelText, getByRole, getByTestId} = renderExampleWebApp({
      config: {
        VITE_DEFAULT_ACTOR_ID: undefined,
      },
      generateRequestId: () => 'anon-req-01',
    });

    await waitFor(() => {
      expect(getByTestId('whoami-role')).toHaveTextContent('anonymous');
    });

    await user.type(getByLabelText('Task title'), 'Anonymous attempt');
    await user.click(getByRole('button', {name: 'Add task'}));

    await waitFor(() => {
      expect(getByRole('alert', {name: 'API error'})).toBeInTheDocument();
    });

    expect(getByTestId('trpc-error-app-code')).toHaveTextContent(
      'ACTOR_REQUIRED',
    );
    expect(getByTestId('trpc-error-status')).toHaveTextContent(
      'UNAUTHORIZED (401)',
    );
  });
});
