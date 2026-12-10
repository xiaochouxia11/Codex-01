import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createTracevisWebMcpTools,
  installTracevisAutomationWebMcp,
  installTracevisWebMcp,
  TRACEVIS_WEBMCP_TOOL_NAMES,
} from './index';

import type { TracevisAutomationFacade } from '../automation/tracevis-automation';
import type {
  EmbeddedTraceContext,
  EmbeddedTraceController,
  EmbeddedTraceControllerResult,
} from '../trace-layers/trace';
import type { TracevisWebMcpModelContext, TracevisWebMcpTool } from './tracevis-webmcp';

const INVESTIGATION_COMMAND_IDS = [
  'tracevis.trace.findSpans',
  'tracevis.trace.focusSpan',
  'tracevis.trace.investigateSpan',
  'tracevis.trace.followEvidence',
  'tracevis.trace.fitTimeWindow',
  'tracevis.trace.startAnalysis',
  'tracevis.trace.getAnalysisStatus',
  'tracevis.trace.getComparisonSummary',
] as const;

afterEach(() => {
  delete (document as Document & { modelContext?: TracevisWebMcpModelContext }).modelContext;
  delete (navigator as Navigator & { modelContext?: TracevisWebMcpModelContext }).modelContext;
  vi.restoreAllMocks();
});

describe('traces.gl direct WebMCP tools', () => {
  it('registers the portable direct surface and only available investigation extensions', async () => {
    const facade = createTestFacade(INVESTIGATION_COMMAND_IDS);
    const modelContext = createTestModelContext();
    const cleanup = installTracevisAutomationWebMcp({ facade, modelContext });

    expect(getRegisteredToolNames(modelContext)).toEqual([
      ...TRACEVIS_WEBMCP_TOOL_NAMES,
      'tracevis_start_analysis',
      'tracevis_get_analysis_status',
      'tracevis_compare_traces',
    ]);
    expect(getRegisteredToolNames(modelContext)).not.toContain('tracevis_execute_command');
    await expect(
      getRegisteredTool(modelContext, 'tracevis_get_snapshot').execute({}),
    ).resolves.toEqual({
      version: 1,
      ready: false,
      context: null,
    });

    const signal = vi.mocked(modelContext.registerTool).mock.calls[0]?.[1]?.signal;
    cleanup();
    cleanup();
    expect(signal?.aborted).toBe(true);
    expect(modelContext.unregisterTool).toHaveBeenCalledTimes(9);
  });

  it('does not expose optional operations that the mounted host did not register', () => {
    const facade = createTestFacade(['tracevis.trace.findSpans', 'tracevis.trace.focusSpan']);

    expect(createTracevisWebMcpTools(facade).map(({ name }) => name)).toEqual([
      'tracevis_get_snapshot',
      'tracevis_find_spans',
      'tracevis_focus_span',
    ]);
  });

  it('dispatches direct typed operations through existing bounded host commands', async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const facade = createTestFacade(INVESTIGATION_COMMAND_IDS, { execute });
    const tools = createTracevisWebMcpTools(facade);

    await expect(
      getTool(tools, 'tracevis_find_spans').execute({ query: 'attention' }),
    ).resolves.toEqual({
      ok: true,
    });
    expect(execute).toHaveBeenLastCalledWith('tracevis.trace.findSpans', {
      query: 'attention',
      limit: 5,
      searchScope: 'name',
    });

    await getTool(tools, 'tracevis_focus_span').execute({
      spanId: 'span-1',
      spanSelector: 'revision:1',
    });
    expect(execute).toHaveBeenLastCalledWith('tracevis.trace.focusSpan', {
      spanId: 'span-1',
      spanSelector: 'revision:1',
    });

    await getTool(tools, 'tracevis_investigate_span').execute({ dependencyLimit: 5 });
    expect(execute).toHaveBeenLastCalledWith('tracevis.trace.investigateSpan', {
      dependencyLimit: 5,
    });

    await getTool(tools, 'tracevis_follow_evidence').execute({ relationship: 'parent' });
    expect(execute).toHaveBeenLastCalledWith('tracevis.trace.followEvidence', {
      relationship: 'parent',
      action: 'focus',
    });

    await getTool(tools, 'tracevis_follow_evidence').execute({
      relationship: 'child',
      index: 1,
      dependencyLimit: 3,
    });
    expect(execute).toHaveBeenLastCalledWith('tracevis.trace.followEvidence', {
      relationship: 'child',
      index: 1,
      dependencyLimit: 3,
      action: 'focus',
    });

    await getTool(tools, 'tracevis_set_time_window').execute({ startTimeMs: 10, endTimeMs: 20 });
    expect(execute).toHaveBeenLastCalledWith('tracevis.trace.fitTimeWindow', {
      startTimeMs: 10,
      endTimeMs: 20,
    });

    await getTool(tools, 'tracevis_start_analysis').execute({ maxDepth: 4 });
    expect(execute).toHaveBeenLastCalledWith('tracevis.trace.startAnalysis', { maxDepth: 4 });

    await getTool(tools, 'tracevis_get_analysis_status').execute({ sessionId: 'analysis-1' });
    expect(execute).toHaveBeenLastCalledWith('tracevis.trace.getAnalysisStatus', {
      sessionId: 'analysis-1',
    });

    await getTool(tools, 'tracevis_compare_traces').execute({ maxGroups: 12 });
    expect(execute).toHaveBeenLastCalledWith('tracevis.trace.getComparisonSummary', {
      maxGroups: 12,
    });
  });

  it('publishes precise argument schemas and honest read-only annotations', () => {
    const tools = createTracevisWebMcpTools(createTestFacade(INVESTIGATION_COMMAND_IDS));

    expect(getTool(tools, 'tracevis_get_snapshot').annotations.readOnlyHint).toBe(true);
    expect(getTool(tools, 'tracevis_find_spans').annotations.readOnlyHint).toBe(true);
    expect(getTool(tools, 'tracevis_investigate_span').annotations.readOnlyHint).toBe(true);
    expect(getTool(tools, 'tracevis_get_analysis_status').annotations.readOnlyHint).toBe(true);
    expect(getTool(tools, 'tracevis_compare_traces').annotations.readOnlyHint).toBe(true);
    expect(getTool(tools, 'tracevis_focus_span').annotations.readOnlyHint).toBe(false);
    expect(getTool(tools, 'tracevis_follow_evidence').annotations.readOnlyHint).toBe(false);
    expect(getTool(tools, 'tracevis_set_time_window').annotations.readOnlyHint).toBe(false);
    expect(getTool(tools, 'tracevis_start_analysis').annotations.readOnlyHint).toBe(false);
    expect(getTool(tools, 'tracevis_find_spans').inputSchema.required).toEqual(['query']);
    expect(getTool(tools, 'tracevis_follow_evidence').inputSchema.required).toEqual([
      'relationship',
    ]);
    expect(
      getTool(tools, 'tracevis_follow_evidence').inputSchema.properties.dependencyLimit,
    ).toEqual({ type: 'integer', minimum: 1, maximum: 20 });
    expect(getTool(tools, 'tracevis_set_time_window').inputSchema.required).toEqual([
      'startTimeMs',
      'endTimeMs',
    ]);
    for (const tool of tools) {
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(tool.annotations.openWorldHint).toBe(false);
    }
  });

  it('rejects invalid, ambiguous, excessive, and unrelated inputs before host execution', async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const tools = createTracevisWebMcpTools(
      createTestFacade(INVESTIGATION_COMMAND_IDS, { execute }),
    );
    const invalidInputs: ReadonlyArray<readonly [string, unknown]> = [
      ['tracevis_get_snapshot', { includeRawTrace: true }],
      ['tracevis_find_spans', {}],
      ['tracevis_find_spans', { query: '/attention.*/' }],
      ['tracevis_find_spans', { query: 'attention', limit: 17 }],
      ['tracevis_find_spans', { query: 'attention', rawTrace: true }],
      ['tracevis_focus_span', { spanSelector: 'revision:1' }],
      ['tracevis_investigate_span', { dependencyLimit: 21 }],
      ['tracevis_investigate_span', { maxDepth: 9 }],
      ['tracevis_follow_evidence', { relationship: 'child', dependencyId: 'edge-1' }],
      ['tracevis_follow_evidence', { relationship: 'incoming_dependency', index: 20 }],
      ['tracevis_follow_evidence', { relationship: 'child', dependencyLimit: 0 }],
      ['tracevis_follow_evidence', { relationship: 'child', dependencyLimit: 21 }],
      ['tracevis_follow_evidence', { relationship: 'child', dependencyLimit: 1.5 }],
      ['tracevis_set_time_window', { startTimeMs: 20, endTimeMs: 10 }],
      ['tracevis_set_time_window', { startTimeMs: Number.NaN, endTimeMs: 10 }],
      ['tracevis_get_analysis_status', { sessionId: '' }],
      ['tracevis_compare_traces', { maxGroups: 65 }],
    ];

    for (const [name, input] of invalidInputs) {
      const error = await getTool(tools, name)
        .execute(input)
        .catch((failure: unknown) => failure);
      expectPublicError(
        error,
        name === 'tracevis_get_snapshot'
          ? 'The traces.gl snapshot tool accepts an empty object only.'
          : 'Provide valid bounded arguments for ' + name + '.',
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(['tracevis_get_snapshot', 'tracevis_find_spans'] as const)(
    'sanitizes throwing input accessors in %s before host execution',
    async (name) => {
      const readInput = vi.fn(() => {
        throw createSensitiveHostError();
      });
      const input =
        name === 'tracevis_get_snapshot'
          ? new Proxy({}, { ownKeys: readInput })
          : Object.defineProperty({}, 'query', { enumerable: true, get: readInput });
      const execute = vi.fn(async () => ({ ok: true }));
      const getSnapshot = vi.fn(() => ({ version: 1, ready: false, context: null }));
      const tools = createTracevisWebMcpTools({
        ...createTestFacade(INVESTIGATION_COMMAND_IDS, { execute }),
        getSnapshot,
      });

      const error = await getTool(tools, name)
        .execute(input)
        .catch((failure: unknown) => failure);

      expectPublicError(
        error,
        name === 'tracevis_get_snapshot'
          ? 'The traces.gl snapshot tool accepts an empty object only.'
          : 'Provide valid bounded arguments for ' + name + '.',
      );
      expect(readInput).toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
      expect(getSnapshot).not.toHaveBeenCalled();
    },
  );

  it('preserves the bounded ambiguous-span result without constructing selectors', async () => {
    const result = {
      ok: false,
      error: {
        code: 'span_id_ambiguous',
        candidates: [{ spanId: 'duplicate', spanSelector: 'revision:1', name: 'first' }],
      },
    };
    const tools = createTracevisWebMcpTools(
      createTestFacade(INVESTIGATION_COMMAND_IDS, { execute: vi.fn(async () => result) }),
    );

    await expect(
      getTool(tools, 'tracevis_focus_span').execute({ spanId: 'duplicate' }),
    ).resolves.toEqual(result);
  });

  it('keeps direct controller tools registered while the mounted trace changes', async () => {
    let controller: EmbeddedTraceController | null = null;
    const modelContext = createTestModelContext();
    installTracevisWebMcp({ getController: () => controller, modelContext });
    const snapshotTool = getRegisteredTool(modelContext, 'tracevis_get_snapshot');
    const focusTool = getRegisteredTool(modelContext, 'tracevis_focus_span');

    await expect(snapshotTool.execute({})).resolves.toEqual({
      version: 1,
      ready: false,
      context: null,
    });
    await expect(focusTool.execute({})).resolves.toMatchObject({
      ok: false,
      error: { code: 'viewer_not_ready' },
    });

    const firstController = createTestController('first-trace');
    controller = firstController;
    await expect(snapshotTool.execute({})).resolves.toMatchObject({
      ready: true,
      context: { sourceKind: 'first-trace' },
    });

    const replacementController = createTestController('replacement-trace');
    controller = replacementController;
    await expect(focusTool.execute({ spanId: 'span-1' })).resolves.toMatchObject({ ok: true });
    expect(firstController.focusSpan).not.toHaveBeenCalled();
    expect(replacementController.focusSpan).toHaveBeenCalledWith('span-1', undefined);
    expect(modelContext.registerTool).toHaveBeenCalledTimes(4);
  });

  it('prefers document WebMCP and falls back to navigator without exposing another host', () => {
    const documentContext = createTestModelContext();
    const navigatorContext = createTestModelContext();
    (document as Document & { modelContext?: TracevisWebMcpModelContext }).modelContext =
      documentContext;
    (navigator as Navigator & { modelContext?: TracevisWebMcpModelContext }).modelContext =
      navigatorContext;

    installTracevisWebMcp({ getController: () => null })();
    expect(documentContext.registerTool).toHaveBeenCalledTimes(4);
    expect(navigatorContext.registerTool).not.toHaveBeenCalled();

    delete (document as Document & { modelContext?: TracevisWebMcpModelContext }).modelContext;
    installTracevisWebMcp({ getController: () => null })();
    expect(navigatorContext.registerTool).toHaveBeenCalledTimes(4);
  });

  it('preserves viewer startup during missing hosts and registration failures', async () => {
    expect(() => installTracevisWebMcp({ getController: () => null })()).not.toThrow();

    const synchronousFailure = createTestModelContext();
    vi.mocked(synchronousFailure.registerTool).mockImplementation(() => {
      throw new Error('private host internals');
    });
    expect(() =>
      installTracevisWebMcp({ getController: () => null, modelContext: synchronousFailure }),
    ).not.toThrow();
    expect(synchronousFailure.unregisterTool).toHaveBeenCalledTimes(4);

    const asynchronousFailure = createTestModelContext();
    vi.mocked(asynchronousFailure.registerTool).mockRejectedValue(
      new Error('private host internals'),
    );
    installTracevisWebMcp({ getController: () => null, modelContext: asynchronousFailure });
    await vi.waitFor(() => expect(asynchronousFailure.unregisterTool).toHaveBeenCalledTimes(4));
  });

  it('rejects oversized host command metadata before exposing it to the model', () => {
    expect(() =>
      createTracevisWebMcpTools(
        createTestFacade(Array.from({ length: 65 }, (_, index) => 'tracevis.host.command' + index)),
      ),
    ).toThrow(/too many automation commands/);
    expect(() => createTracevisWebMcpTools(createTestFacade(['x'.repeat(513)]))).toThrow(
      /invalid automation command id/,
    );

    const modelContext = createTestModelContext();
    expect(() =>
      installTracevisAutomationWebMcp({
        facade: createTestFacade(
          Array.from({ length: 65 }, (_, index) => 'tracevis.host.command' + index),
        ),
        modelContext,
      }),
    ).not.toThrow();
    expect(modelContext.registerTool).not.toHaveBeenCalled();
  });

  it('preserves the local size-validation message for oversized responses', async () => {
    const unsafeSnapshotFacade = createTestFacade(INVESTIGATION_COMMAND_IDS, {
      snapshot: {
        version: 1,
        ready: true,
        context: Object.fromEntries(
          Array.from({ length: 40 }, (_, index) => ['field-' + index, 'private'.repeat(570)]),
        ),
      },
    });
    await expect(
      getTool(createTracevisWebMcpTools(unsafeSnapshotFacade), 'tracevis_get_snapshot').execute({}),
    ).rejects.toThrow(/safe size limit/);
  });

  it.each(['throw', 'return'] as const)(
    'uses fixed public messages when host operations %s an Error',
    async (failureMode) => {
      const upstream = createSensitiveHostError();
      const fail = () => {
        if (failureMode === 'throw') {
          throw upstream;
        }
        return upstream;
      };
      const facade = {
        ...createTestFacade(INVESTIGATION_COMMAND_IDS, { execute: vi.fn(async () => fail()) }),
        getSnapshot: fail,
      };
      const tools = createTracevisWebMcpTools(facade);

      const commandFailure = await getTool(tools, 'tracevis_focus_span')
        .execute({ spanId: 'span-1' })
        .catch((error: unknown) => error);
      const snapshotFailure = await getTool(tools, 'tracevis_get_snapshot')
        .execute({})
        .catch((error: unknown) => error);

      expect(commandFailure).not.toBe(upstream);
      expect(snapshotFailure).not.toBe(upstream);
      expectPublicError(commandFailure, 'The traces.gl operation could not be completed.');
      expectPublicError(snapshotFailure, 'The traces.gl snapshot could not be read.');
    },
  );

  it.each([
    ['tracevis_get_snapshot', 'The traces.gl snapshot could not be read.'],
    ['tracevis_focus_span', 'The traces.gl operation could not be completed.'],
  ])('shadows inherited stack accessors for %s errors', async (toolName, message) => {
    const originalStack = Object.getOwnPropertyDescriptor(Error.prototype, 'stack');
    const readInheritedStack = vi.fn(() => 'https://private.example.invalid/viewer.js:1:1');
    const fail = () => {
      throw createSensitiveHostError();
    };
    const tools = createTracevisWebMcpTools({
      ...createTestFacade(INVESTIGATION_COMMAND_IDS, { execute: vi.fn(async () => fail()) }),
      getSnapshot: fail,
    });
    Object.defineProperty(Error.prototype, 'stack', {
      configurable: true,
      get: readInheritedStack,
    });

    try {
      const failure = await getTool(tools, toolName)
        .execute({})
        .catch((error: unknown) => error);

      expectPublicError(failure, message);
      expect(Object.getOwnPropertyDescriptor(failure, 'stack')).toMatchObject({
        value: undefined,
        enumerable: false,
      });
      expect(readInheritedStack).not.toHaveBeenCalled();
    } finally {
      if (originalStack) {
        Object.defineProperty(Error.prototype, 'stack', originalStack);
      } else {
        delete Error.prototype.stack;
      }
    }
  });

  it.each(['constructor', 'stack-definition'] as const)(
    'removes source-location fields materialized during %s',
    async (materializeAt) => {
      const originalError = Object.getOwnPropertyDescriptor(globalThis, 'Error')!;
      const NativeError = Error;

      /** Models eager Firefox and lazy JavaScriptCore source-location properties. */
      class LocatedError extends NativeError {
        /** Adds configurable native diagnostics to each newly constructed error. */
        constructor(message?: string, options?: ErrorOptions) {
          super(message, options);
          if (materializeAt === 'constructor') {
            Object.defineProperties(this, {
              fileName: { value: 'https://private.example.invalid/viewer.js', configurable: true },
              lineNumber: { value: 42, configurable: true },
              columnNumber: { value: 7, configurable: true },
            });
          } else {
            let materialized = false;
            return new Proxy(this, {
              defineProperty(target, key, descriptor) {
                if (key === 'stack' && !materialized) {
                  materialized = true;
                  Object.defineProperties(target, {
                    sourceURL: {
                      value: 'https://private.example.invalid/viewer.js',
                      configurable: true,
                    },
                    line: { value: 42, configurable: true },
                    column: { value: 7, configurable: true },
                  });
                }
                return Reflect.defineProperty(target, key, descriptor);
              },
            });
          }
        }
      }

      const fail = () => {
        throw createSensitiveHostError();
      };
      const tools = createTracevisWebMcpTools({
        ...createTestFacade(INVESTIGATION_COMMAND_IDS, { execute: vi.fn(async () => fail()) }),
        getSnapshot: fail,
      });
      Object.defineProperty(globalThis, 'Error', { ...originalError, value: LocatedError });

      try {
        for (const [toolName, message] of [
          ['tracevis_get_snapshot', 'The traces.gl snapshot could not be read.'],
          ['tracevis_focus_span', 'The traces.gl operation could not be completed.'],
        ] as const) {
          const failure = await getTool(tools, toolName)
            .execute({})
            .catch((error: unknown) => error);

          expectPublicError(failure, message);
          expect(Object.hasOwn(failure, 'fileName')).toBe(false);
          expect(Object.hasOwn(failure, 'lineNumber')).toBe(false);
          expect(Object.hasOwn(failure, 'columnNumber')).toBe(false);
          expect(Object.hasOwn(failure, 'sourceURL')).toBe(false);
          expect(Object.hasOwn(failure, 'line')).toBe(false);
          expect(Object.hasOwn(failure, 'column')).toBe(false);
        }
      } finally {
        Object.defineProperty(globalThis, 'Error', originalError);
      }
    },
  );

  it.each([
    ['a string', 'https://service.example/private?token=example-secret'],
    ['an object', { message: 'example-private-trace', details: { token: 'example-secret' } }],
    ['null', null],
    ['undefined', undefined],
  ])('does not inspect a host failure thrown as %s', async (_name, upstream) => {
    const fail = () => {
      throw upstream;
    };
    const tools = createTracevisWebMcpTools({
      ...createTestFacade(INVESTIGATION_COMMAND_IDS, { execute: vi.fn(async () => fail()) }),
      getSnapshot: fail,
    });

    const commandFailure = await getTool(tools, 'tracevis_focus_span')
      .execute({ spanId: 'span-1' })
      .catch((error: unknown) => error);
    const snapshotFailure = await getTool(tools, 'tracevis_get_snapshot')
      .execute({})
      .catch((error: unknown) => error);

    expectPublicError(commandFailure, 'The traces.gl operation could not be completed.');
    expectPublicError(snapshotFailure, 'The traces.gl snapshot could not be read.');
  });

  it.each(['throw', 'return'] as const)(
    'does not read hostile error properties when host operations %s an Error',
    async (failureMode) => {
      const readPrivateProperty = vi.fn(() => {
        throw createSensitiveHostError();
      });
      const upstream = new Error();
      delete upstream.stack;
      for (const property of ['message', 'stack', 'cause', 'hostDetails']) {
        Object.defineProperty(upstream, property, { get: readPrivateProperty });
      }
      const fail = () => {
        if (failureMode === 'throw') {
          throw upstream;
        }
        return upstream;
      };
      const tools = createTracevisWebMcpTools({
        ...createTestFacade(INVESTIGATION_COMMAND_IDS, { execute: vi.fn(async () => fail()) }),
        getSnapshot: fail,
      });

      const commandFailure = await getTool(tools, 'tracevis_focus_span')
        .execute({ spanId: 'span-1' })
        .catch((error: unknown) => error);
      const snapshotFailure = await getTool(tools, 'tracevis_get_snapshot')
        .execute({})
        .catch((error: unknown) => error);

      expectPublicError(commandFailure, 'The traces.gl operation could not be completed.');
      expectPublicError(snapshotFailure, 'The traces.gl snapshot could not be read.');
      expect(readPrivateProperty).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['nonfinite numbers', Number.NaN, 'must contain finite numbers.'],
    ['long strings', 'x'.repeat(4097), 'exceeds the safe text limit.'],
    ['long arrays', Array.from({ length: 65 }, () => null), 'contains too many array entries.'],
    [
      'wide objects',
      Object.fromEntries(Array.from({ length: 65 }, (_, index) => ['field-' + index, null])),
      'contains too many object fields.',
    ],
    ['long field names', { ['x'.repeat(4097)]: null }, 'contains an oversized field name.'],
    [
      'deep values',
      Array.from({ length: 9 }).reduce<unknown>((value) => [value], null),
      'exceeds the safe nesting limit.',
    ],
    ['non-JSON objects', new Date(0), 'must contain only JSON values.'],
  ])('preserves local response-validation messages for %s', async (_name, value, message) => {
    const tools = createTracevisWebMcpTools(
      createTestFacade(INVESTIGATION_COMMAND_IDS, {
        execute: vi.fn(async () => value),
        snapshot: value,
      }),
    );
    const commandFailure = await getTool(tools, 'tracevis_focus_span')
      .execute({ spanId: 'span-1' })
      .catch((error: unknown) => error);
    const snapshotFailure = await getTool(tools, 'tracevis_get_snapshot')
      .execute({})
      .catch((error: unknown) => error);

    expectPublicError(commandFailure, 'traces.gl WebMCP response ' + message);
    expectPublicError(snapshotFailure, 'traces.gl WebMCP response ' + message);
  });

  it('sanitizes unexpected exceptions while validating host-provided response objects', async () => {
    const response = Object.defineProperty({}, 'details', {
      enumerable: true,
      get: () => {
        throw createSensitiveHostError();
      },
    });
    const tools = createTracevisWebMcpTools(
      createTestFacade(INVESTIGATION_COMMAND_IDS, {
        execute: vi.fn(async () => response),
        snapshot: response,
      }),
    );
    const commandFailure = await getTool(tools, 'tracevis_focus_span')
      .execute({ spanId: 'span-1' })
      .catch((error: unknown) => error);
    const snapshotFailure = await getTool(tools, 'tracevis_get_snapshot')
      .execute({})
      .catch((error: unknown) => error);

    expectPublicError(
      commandFailure,
      'traces.gl WebMCP response must contain only bounded JSON values.',
    );
    expectPublicError(
      snapshotFailure,
      'traces.gl WebMCP response must contain only bounded JSON values.',
    );
  });

  it('preserves bounded sparse JSON arrays without materializing their holes', async () => {
    const response = new Array<number>(2);
    response[1] = 7;
    const tools = createTracevisWebMcpTools(
      createTestFacade(INVESTIGATION_COMMAND_IDS, {
        execute: vi.fn(async () => response),
        snapshot: response,
      }),
    );

    await expect(getTool(tools, 'tracevis_focus_span').execute({})).resolves.toBe(response);
    await expect(getTool(tools, 'tracevis_get_snapshot').execute({})).resolves.toBe(response);
    expect(0 in response).toBe(false);
  });
});

/** Creates synthetic private host diagnostics that must not cross the public error boundary. */
function createSensitiveHostError(): Error {
  return Object.assign(
    new Error('https://service.example/private?token=example-secret&trace=example-private-trace', {
      cause: new Error('SECRET_CAUSE_MUST_NOT_LEAK'),
    }),
    {
      stack: 'SECRET_UPSTREAM_STACK_MUST_NOT_LEAK',
      hostDetails: { traceId: 'example-private-trace', token: 'example-secret' },
    },
  );
}

/** Checks that public errors contain only a bounded local message, not host diagnostics. */
function expectPublicError(error: unknown, message: string): asserts error is Error {
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toBe(message);
  expect((error as Error).message.length).toBeLessThanOrEqual(512);
  expect((error as Error).stack).toBeUndefined();
  expect((error as Error).cause).toBeUndefined();
  expect(Reflect.ownKeys(error as Error).sort()).toEqual(['message', 'stack']);
}

/** Creates one bounded app-owned facade with exactly the requested available command IDs. */
function createTestFacade(
  commandIds: readonly string[],
  {
    execute = vi.fn(async () => ({ ok: true })),
    snapshot = { version: 1, ready: false, context: null },
  }: {
    /** Optional existing app-owned command executor. */
    readonly execute?: TracevisAutomationFacade['commands']['execute'];
    /** Optional bounded already-published viewer snapshot. */
    readonly snapshot?: unknown;
  } = {},
): TracevisAutomationFacade {
  return {
    version: 1,
    commands: {
      list: () =>
        commandIds.map((id) => ({
          id,
          label: id,
          exposure: 'automation' as const,
          acceptsArgs: true,
          isEnabled: true,
        })),
      execute,
    },
    getSnapshot: () => snapshot,
  };
}

/** Creates one minimal native model-context test double. */
function createTestModelContext(): TracevisWebMcpModelContext {
  return { registerTool: vi.fn(), unregisterTool: vi.fn() };
}

/** Returns registered direct-tool names in model-discovery order. */
function getRegisteredToolNames(modelContext: TracevisWebMcpModelContext): readonly string[] {
  return vi.mocked(modelContext.registerTool).mock.calls.map(([tool]) => tool.name);
}

/** Resolves one registered direct tool without inspecting private page state. */
function getRegisteredTool(
  modelContext: TracevisWebMcpModelContext,
  name: string,
): TracevisWebMcpTool {
  return getTool(
    vi.mocked(modelContext.registerTool).mock.calls.map(([tool]) => tool),
    name,
  );
}

/** Resolves one exact direct tool from an already bounded test catalog. */
function getTool(tools: readonly TracevisWebMcpTool[], name: string): TracevisWebMcpTool {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) {
    throw new Error('Missing registered test tool: ' + name);
  }
  return tool;
}

/** Creates a bounded fake mounted controller for document-lifetime replacement coverage. */
function createTestController(sourceKind: string): EmbeddedTraceController {
  const context: EmbeddedTraceContext = {
    version: 1,
    sourceKind,
    engineRevision: 1,
    selectedSpanCount: 0,
    selectedSpans: [],
    selectedSpansTruncated: false,
    visibleTimeWindow: { startTimeMs: 10, endTimeMs: 20 },
    displayedProcessCount: 1,
    totalProcessCount: 1,
  };
  const success = (): EmbeddedTraceControllerResult => ({ ok: true, context });
  return {
    findSpans: vi.fn(() => ({
      ok: true as const,
      query: 'attention',
      matchCount: 0,
      matches: [],
      matchesTruncated: false,
      context,
    })),
    getSpanContext: vi.fn(),
    getDependencyPaths: vi.fn(),
    getDependencySummary: vi.fn(),
    getCriticalPath: vi.fn(),
    selectSpan: vi.fn(success),
    focusSpan: vi.fn(success),
    zoomToSpan: vi.fn(success),
    clearSelection: vi.fn(success),
    centerOnTime: vi.fn(success),
    fitTimeWindow: vi.fn(success),
    resetView: vi.fn(success),
    setAllProcessesExpanded: vi.fn(success),
    getContext: vi.fn(() => context),
    subscribe: vi.fn(() => () => undefined),
  };
}
