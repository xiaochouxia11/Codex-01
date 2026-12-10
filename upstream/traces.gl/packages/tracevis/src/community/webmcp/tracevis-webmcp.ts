import { z } from 'zod';

import type {
  TracevisAutomationCommandResult,
  TracevisAutomationFacade,
  TracevisAutomationSnapshot,
  TracevisAutomationUnavailableResult,
} from '../automation/tracevis-automation';

const MAX_WEBMCP_ARGUMENT_BYTES = 16_384;
const MAX_WEBMCP_RESPONSE_BYTES = 131_072;
const MAX_WEBMCP_VALUE_DEPTH = 8;
const MAX_WEBMCP_ARRAY_ITEMS = 64;
const MAX_WEBMCP_OBJECT_FIELDS = 64;
const MAX_WEBMCP_STRING_LENGTH = 4096;
const MAX_WEBMCP_ERROR_LENGTH = 512;
const MAX_WEBMCP_COMMAND_COUNT = 64;
const MAX_WEBMCP_COMMAND_ID_LENGTH = 512;

/** Ordered portable operations shared by authenticated and open-source traces.gl viewers. */
export const TRACEVIS_WEBMCP_TOOL_NAMES = [
  'tracevis_get_snapshot',
  'tracevis_find_spans',
  'tracevis_focus_span',
  'tracevis_investigate_span',
  'tracevis_follow_evidence',
  'tracevis_set_time_window',
] as const;

/** Stable name for one portable, directly discoverable traces.gl operation. */
export type TracevisWebMcpToolName = (typeof TRACEVIS_WEBMCP_TOOL_NAMES)[number];

/** Bounded WebMCP snapshot returned whether or not a trace is mounted. */
export type TracevisWebMcpSnapshot = TracevisAutomationSnapshot;

/** Command failure returned before a traces.gl controller is mounted. */
export type TracevisWebMcpUnavailableResult = TracevisAutomationUnavailableResult;

/** Result returned by the WebMCP command tool. */
export type TracevisWebMcpCommandResult = TracevisAutomationCommandResult;

/** Browser-discoverable traces.gl WebMCP tool metadata and executor. */
export type TracevisWebMcpTool = {
  /** Stable origin-scoped tool name. */
  readonly name: string;
  /** Model-facing description of the bounded operation. */
  readonly description: string;
  /** Strict JSON Schema for the tool input. */
  readonly inputSchema: {
    /** Every traces.gl WebMCP tool accepts one object. */
    readonly type: 'object';
    /** Accepted top-level properties. */
    readonly properties: Record<string, unknown>;
    /** Required top-level properties. */
    readonly required: readonly string[];
    /** Unknown top-level properties are rejected. */
    readonly additionalProperties: false;
  };
  /** Capability hints exposed to the model host. */
  readonly annotations: {
    /** Whether the operation only observes viewer state. */
    readonly readOnlyHint: boolean;
    /** traces.gl WebMCP operations never destroy remote state. */
    readonly destructiveHint: false;
    /** Whether repeating the operation is guaranteed to be safe. */
    readonly idempotentHint: boolean;
    /** Operations stay inside the current viewer. */
    readonly openWorldHint: false;
  };
  /** Validates input and executes the bounded operation. */
  readonly execute: (input: unknown) => Promise<unknown>;
};

/** Minimal native model-context contract used by traces.gl. */
export type TracevisWebMcpModelContext = {
  /** Registers one origin-scoped tool for an optional abort-signal lifetime. */
  readonly registerTool: (
    tool: TracevisWebMcpTool,
    options?: { readonly signal: AbortSignal },
  ) => void | Promise<void>;
  /** Removes one registered origin-scoped tool when supported by the host. */
  readonly unregisterTool?: (name: string) => void;
};

/** Options for installing WebMCP over an existing app-owned automation facade. */
export type InstallTracevisAutomationWebMcpOptions = {
  /** Stable facade that owns snapshots, command registration, validation, and dispatch. */
  readonly facade: TracevisAutomationFacade;
  /** Optional explicit host, primarily for embeddings and deterministic tests. */
  readonly modelContext?: TracevisWebMcpModelContext | null;
};

const snapshotInputSchema = z.object({}).strict();
const exactSpanInputSchema = z
  .object({
    spanId: z.string().min(1).max(512).optional(),
    spanSelector: z.string().min(1).max(512).optional(),
  })
  .strict()
  .refine(({ spanId, spanSelector }) => spanSelector == null || spanId != null);

/** Installs bounded, directly discoverable traces.gl tools in the current WebMCP host. */
export function installTracevisAutomationWebMcp({
  facade,
  modelContext: explicitModelContext,
}: InstallTracevisAutomationWebMcpOptions): () => void {
  const modelContext =
    explicitModelContext === undefined
      ? discoverTracevisWebMcpModelContext()
      : explicitModelContext;
  if (!modelContext || typeof modelContext.registerTool !== 'function') {
    return () => {};
  }

  const abortController = new AbortController();
  let tools: readonly TracevisWebMcpTool[];
  try {
    tools = createTracevisWebMcpTools(facade);
  } catch {
    return () => {};
  }
  let cleanedUp = false;

  const cleanup = () => {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;
    abortController.abort();
    for (const tool of tools) {
      try {
        modelContext.unregisterTool?.(tool.name);
      } catch {
        // Optional host cleanup must not interrupt the viewer lifecycle.
      }
    }
  };

  try {
    const registrations = tools.map((tool) =>
      Promise.resolve(
        modelContext.registerTool(tool, {
          signal: abortController.signal,
        }),
      ),
    );
    void Promise.all(registrations).catch(cleanup);
  } catch {
    cleanup();
  }

  return cleanup;
}

/** Creates direct, strictly typed tools for the bounded operations registered by the host. */
export function createTracevisWebMcpTools(
  facade: TracevisAutomationFacade,
): readonly TracevisWebMcpTool[] {
  const commandIds = facade.commands.list().map(({ id }) => id);
  assertBoundedTracevisWebMcpCommandIds(commandIds);
  const allowedCommandIds = new Set(commandIds);
  const snapshotTool: TracevisWebMcpTool = {
    name: 'tracevis_get_snapshot',
    description:
      'Read bounded state for the trace currently loaded in traces.gl; never return raw trace payloads, browser data, or credentials.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async execute(input) {
      parseTracevisWebMcpInput(
        snapshotInputSchema,
        input,
        'The traces.gl snapshot tool accepts an empty object only.',
      );
      let snapshot: unknown;
      try {
        snapshot = facade.getSnapshot();
        if (snapshot instanceof Error) {
          throw snapshot;
        }
      } catch {
        throw createSafeTracevisWebMcpError('The traces.gl snapshot could not be read.');
      }
      return assertBoundedTracevisWebMcpResponse(snapshot);
    },
  };

  return [
    snapshotTool,
    ...createTracevisDirectToolDefinitions()
      .filter(({ commandId }) => allowedCommandIds.has(commandId))
      .map((definition) => createTracevisDirectTool(definition, facade)),
  ];
}

/** Internal strict metadata for one existing app-owned, bounded automation operation. */
type TracevisDirectToolDefinition = {
  /** Stable browser-discoverable name for this single operation. */
  readonly name: string;
  /** Existing registered automation operation invoked after validation. */
  readonly commandId: string;
  /** Concise model-facing explanation of the operation. */
  readonly description: string;
  /** Exact JSON schema advertised before the model selects this operation. */
  readonly inputSchema: TracevisWebMcpTool['inputSchema'];
  /** Matching strict runtime validator applied before host execution. */
  readonly argsSchema: z.ZodType<Record<string, unknown>>;
  /** Whether this operation leaves the mounted viewer unchanged. */
  readonly readOnly: boolean;
};

/** Declares direct tools without exposing the private command registry as a model-visible enum. */
function createTracevisDirectToolDefinitions(): readonly TracevisDirectToolDefinition[] {
  const spanProperties = {
    spanId: { type: 'string', minLength: 1, maxLength: 512 },
    spanSelector: { type: 'string', minLength: 1, maxLength: 512 },
  };
  return [
    {
      name: 'tracevis_find_spans',
      commandId: 'tracevis.trace.findSpans',
      description:
        'Find at most 16 exact-name or explicitly requested metadata matches in the loaded trace.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', minLength: 1, maxLength: 256 },
          limit: { type: 'integer', minimum: 1, maximum: 16, default: 5 },
          searchScope: { type: 'string', enum: ['name', 'all-fields'], default: 'name' },
        },
        required: ['query'],
        additionalProperties: false,
      },
      argsSchema: z
        .object({
          query: z
            .string()
            .trim()
            .min(1)
            .max(256)
            .refine((query) => !query.startsWith('/')),
          limit: z.number().int().min(1).max(16).default(5),
          searchScope: z.enum(['name', 'all-fields']).default('name'),
        })
        .strict(),
      readOnly: true,
    },
    {
      name: 'tracevis_focus_span',
      commandId: 'tracevis.trace.focusSpan',
      description: 'Select, center, and zoom one exact span or the current primary selection.',
      inputSchema: {
        type: 'object',
        properties: spanProperties,
        required: [],
        additionalProperties: false,
      },
      argsSchema: exactSpanInputSchema,
      readOnly: false,
    },
    {
      name: 'tracevis_investigate_span',
      commandId: 'tracevis.trace.investigateSpan',
      description:
        'Explain one exact selected span with bounded timing, dependencies, and evidence-qualified findings.',
      inputSchema: {
        type: 'object',
        properties: {
          ...spanProperties,
          dependencyLimit: { type: 'integer', minimum: 1, maximum: 20 },
        },
        required: [],
        additionalProperties: false,
      },
      argsSchema: z
        .object({
          spanId: z.string().min(1).max(512).optional(),
          spanSelector: z.string().min(1).max(512).optional(),
          dependencyLimit: z.number().int().min(1).max(20).optional(),
        })
        .strict()
        .refine(({ spanId, spanSelector }) => spanSelector == null || spanId != null),
      readOnly: true,
    },
    {
      name: 'tracevis_follow_evidence',
      commandId: 'tracevis.trace.followEvidence',
      description:
        'Follow one explicitly requested parent, child, or dependency from verified span evidence.',
      inputSchema: {
        type: 'object',
        properties: {
          ...spanProperties,
          relationship: {
            type: 'string',
            enum: ['parent', 'child', 'incoming_dependency', 'outgoing_dependency'],
          },
          index: { type: 'integer', minimum: 0, maximum: 19 },
          dependencyLimit: { type: 'integer', minimum: 1, maximum: 20 },
          dependencyId: { type: 'string', minLength: 1, maxLength: 512 },
          action: { type: 'string', enum: ['select', 'focus', 'zoom'], default: 'focus' },
        },
        required: ['relationship'],
        additionalProperties: false,
      },
      argsSchema: z
        .object({
          relationship: z.enum(['parent', 'child', 'incoming_dependency', 'outgoing_dependency']),
          spanId: z.string().min(1).max(512).optional(),
          spanSelector: z.string().min(1).max(512).optional(),
          index: z.number().int().min(0).max(19).optional(),
          dependencyLimit: z.number().int().min(1).max(20).optional(),
          dependencyId: z.string().min(1).max(512).optional(),
          action: z.enum(['select', 'focus', 'zoom']).default('focus'),
        })
        .strict()
        .refine(({ spanId, spanSelector }) => spanSelector == null || spanId != null)
        .refine(
          ({ relationship, dependencyId }) =>
            dependencyId == null ||
            relationship === 'incoming_dependency' ||
            relationship === 'outgoing_dependency',
        ),
      readOnly: false,
    },
    {
      name: 'tracevis_set_time_window',
      commandId: 'tracevis.trace.fitTimeWindow',
      description: 'Fit the mounted trace viewer to one explicitly requested finite time interval.',
      inputSchema: {
        type: 'object',
        properties: {
          startTimeMs: { type: 'number' },
          endTimeMs: { type: 'number' },
        },
        required: ['startTimeMs', 'endTimeMs'],
        additionalProperties: false,
      },
      argsSchema: z
        .object({ startTimeMs: z.number().finite(), endTimeMs: z.number().finite() })
        .strict()
        .refine(({ startTimeMs, endTimeMs }) => endTimeMs > startTimeMs),
      readOnly: false,
    },
    {
      name: 'tracevis_start_analysis',
      commandId: 'tracevis.trace.startAnalysis',
      description: 'Start one bounded why-slow investigation for the current selected span.',
      inputSchema: {
        type: 'object',
        properties: {
          dependencyLimit: { type: 'integer', minimum: 1, maximum: 20 },
          maxDepth: { type: 'integer', minimum: 1, maximum: 8 },
        },
        required: [],
        additionalProperties: false,
      },
      argsSchema: z
        .object({
          dependencyLimit: z.number().int().min(1).max(20).optional(),
          maxDepth: z.number().int().min(1).max(8).optional(),
        })
        .strict(),
      readOnly: false,
    },
    {
      name: 'tracevis_get_analysis_status',
      commandId: 'tracevis.trace.getAnalysisStatus',
      description:
        'Read one existing why-slow investigation using its exact opaque session identifier.',
      inputSchema: {
        type: 'object',
        properties: { sessionId: { type: 'string', minLength: 1, maxLength: 96 } },
        required: ['sessionId'],
        additionalProperties: false,
      },
      argsSchema: z.object({ sessionId: z.string().min(1).max(96) }).strict(),
      readOnly: true,
    },
    {
      name: 'tracevis_compare_traces',
      commandId: 'tracevis.trace.getComparisonSummary',
      description:
        'Compare already-loaded baseline and candidate traces with explicit scan and group limits.',
      inputSchema: {
        type: 'object',
        properties: {
          maxInspectedSpansPerTrace: { type: 'integer', minimum: 1, maximum: 250000 },
          maxGroups: { type: 'integer', minimum: 1, maximum: 64 },
          includeSelection: { type: 'boolean' },
        },
        required: [],
        additionalProperties: false,
      },
      argsSchema: z
        .object({
          maxInspectedSpansPerTrace: z.number().int().min(1).max(250000).optional(),
          maxGroups: z.number().int().min(1).max(64).optional(),
          includeSelection: z.boolean().optional(),
        })
        .strict(),
      readOnly: true,
    },
  ];
}

/** Creates one strictly validated direct operation over the existing app-owned command facade. */
function createTracevisDirectTool(
  definition: TracevisDirectToolDefinition,
  facade: TracevisAutomationFacade,
): TracevisWebMcpTool {
  return {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    annotations: {
      readOnlyHint: definition.readOnly,
      destructiveHint: false,
      idempotentHint: definition.readOnly,
      openWorldHint: false,
    },
    async execute(input) {
      const args = parseTracevisWebMcpInput(
        definition.argsSchema,
        input,
        'Provide valid bounded arguments for ' + definition.name + '.',
      );
      assertBoundedTracevisWebMcpValue(args, 'arguments', MAX_WEBMCP_ARGUMENT_BYTES);
      let result: unknown;
      try {
        result = await facade.commands.execute(definition.commandId, args);
        if (result instanceof Error) {
          throw result;
        }
      } catch {
        throw createSafeTracevisWebMcpError('The traces.gl operation could not be completed.');
      }
      return assertBoundedTracevisWebMcpResponse(result);
    },
  };
}

/** Parses bounded tool input without exposing schema errors or throwing input accessors. */
function parseTracevisWebMcpInput(
  schema: z.ZodType<Record<string, unknown>>,
  input: unknown,
  invalidMessage: string,
): Record<string, unknown> {
  try {
    const result = schema.safeParse(input);
    if (result.success) {
      return result.data;
    }
  } catch {
    // Input accessors are untrusted even when the schema itself is locally authored.
  }
  throw createSafeTracevisWebMcpError(invalidMessage);
}

/** Rejects unbounded app-provided command metadata before WebMCP tool registration. */
function assertBoundedTracevisWebMcpCommandIds(commandIds: readonly string[]): void {
  if (commandIds.length > MAX_WEBMCP_COMMAND_COUNT) {
    throw new Error('traces.gl WebMCP exposes too many automation commands.');
  }
  if (commandIds.some((id) => id.length === 0 || id.length > MAX_WEBMCP_COMMAND_ID_LENGTH)) {
    throw new Error('traces.gl WebMCP received an invalid automation command id.');
  }
}

/** Resolves document-owned WebMCP first, then the navigator fallback. */
function discoverTracevisWebMcpModelContext(): TracevisWebMcpModelContext | null {
  const documentContext =
    typeof document === 'undefined'
      ? undefined
      : (
          document as Document & {
            readonly modelContext?: TracevisWebMcpModelContext;
          }
        ).modelContext;
  if (typeof documentContext?.registerTool === 'function') {
    return documentContext;
  }

  const navigatorContext =
    typeof navigator === 'undefined'
      ? undefined
      : (
          navigator as Navigator & {
            readonly modelContext?: TracevisWebMcpModelContext;
          }
        ).modelContext;
  return typeof navigatorContext?.registerTool === 'function' ? navigatorContext : null;
}

/** Rejects non-JSON, oversized, or overly complex values at the WebMCP boundary. */
function assertBoundedTracevisWebMcpValue(
  value: unknown,
  label: 'arguments' | 'response',
  maxBytes: number,
): void {
  let validationMessage: string | null;
  let serialized: string | undefined;
  try {
    validationMessage = getTracevisWebMcpJsonValidationMessage(value, 0, label);
    if (validationMessage === null) {
      serialized = JSON.stringify(value);
    }
  } catch {
    throw createSafeTracevisWebMcpError(
      `traces.gl WebMCP ${label} must contain only bounded JSON values.`,
    );
  }
  if (validationMessage !== null) {
    throw createSafeTracevisWebMcpError(validationMessage);
  }
  if (serialized === undefined) {
    throw createSafeTracevisWebMcpError(
      `traces.gl WebMCP ${label} must contain only bounded JSON values.`,
    );
  }
  if (new TextEncoder().encode(serialized).byteLength > maxBytes) {
    throw createSafeTracevisWebMcpError(`traces.gl WebMCP ${label} exceeds the safe size limit.`);
  }
}

/** Returns only internally authored JSON validation messages, never inspected host text. */
function getTracevisWebMcpJsonValidationMessage(
  value: unknown,
  depth: number,
  label: 'arguments' | 'response',
): string | null {
  if (depth > MAX_WEBMCP_VALUE_DEPTH) {
    return `traces.gl WebMCP ${label} exceeds the safe nesting limit.`;
  }
  if (value === null || typeof value === 'boolean') {
    return null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return `traces.gl WebMCP ${label} must contain finite numbers.`;
    }
    return null;
  }
  if (typeof value === 'string') {
    if (value.length > MAX_WEBMCP_STRING_LENGTH) {
      return `traces.gl WebMCP ${label} exceeds the safe text limit.`;
    }
    return null;
  }
  if (Array.isArray(value)) {
    const length = value.length;
    if (length > MAX_WEBMCP_ARRAY_ITEMS) {
      return `traces.gl WebMCP ${label} contains too many array entries.`;
    }
    for (let index = 0; index < length; index += 1) {
      if (index in value) {
        const message = getTracevisWebMcpJsonValidationMessage(value[index], depth + 1, label);
        if (message !== null) {
          return message;
        }
      }
    }
    return null;
  }
  if (
    typeof value !== 'object' ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    return `traces.gl WebMCP ${label} must contain only JSON values.`;
  }

  const entries = Object.entries(value);
  if (entries.length > MAX_WEBMCP_OBJECT_FIELDS) {
    return `traces.gl WebMCP ${label} contains too many object fields.`;
  }
  for (const [key, nestedValue] of entries) {
    if (key.length > MAX_WEBMCP_STRING_LENGTH) {
      return `traces.gl WebMCP ${label} contains an oversized field name.`;
    }
    const message = getTracevisWebMcpJsonValidationMessage(nestedValue, depth + 1, label);
    if (message !== null) {
      return message;
    }
  }
  return null;
}

/** Returns a safely serializable bounded response. */
function assertBoundedTracevisWebMcpResponse<T>(value: T): T {
  assertBoundedTracevisWebMcpValue(value, 'response', MAX_WEBMCP_RESPONSE_BYTES);
  return value;
}

/** Creates a bounded public error from local text without exposing a stack or host properties. */
function createSafeTracevisWebMcpError(message: string): Error {
  const error = new Error(message.slice(0, MAX_WEBMCP_ERROR_LENGTH));
  // Some engines expose stack through Error.prototype; deletion would reveal that accessor.
  Object.defineProperty(error, 'stack', {
    value: undefined,
    enumerable: false,
    configurable: true,
    writable: true,
  });
  // Defining stack can materialize engine-owned locations. Keep only the public properties.
  for (const key of Reflect.ownKeys(error)) {
    if (key !== 'message' && key !== 'stack') {
      Reflect.deleteProperty(error, key);
    }
  }
  return error;
}
