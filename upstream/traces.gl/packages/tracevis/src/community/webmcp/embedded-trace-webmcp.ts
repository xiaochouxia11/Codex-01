import { createEmbeddedTraceAutomationFacade } from '../automation/tracevis-automation';
import { installTracevisAutomationWebMcp } from './tracevis-webmcp';

import type { TracevisAutomationFacade } from '../automation/tracevis-automation';
import type { EmbeddedTraceController } from '../trace-layers/trace';
import type { TracevisWebMcpModelContext } from './tracevis-webmcp';

/** Shared options for the loaded-trace WebMCP compatibility adapter. */
type InstallTracevisWebMcpBaseOptions = {
  /** Optional explicit host, primarily for embeddings and deterministic tests. */
  readonly modelContext?: TracevisWebMcpModelContext | null;
};

/** Options for installing WebMCP over an existing app-owned automation facade. */
export type InstallTracevisFacadeWebMcpOptions = InstallTracevisWebMcpBaseOptions & {
  /** Stable facade that owns snapshots, command registration, validation, and dispatch. */
  readonly facade: TracevisAutomationFacade;
  /** Controller providers are accepted only by the compatibility installation path. */
  readonly getController?: never;
};

/** Backward-compatible options that build the standard loaded-trace facade automatically. */
export type InstallTracevisControllerWebMcpOptions = InstallTracevisWebMcpBaseOptions & {
  /** Dynamically returns the mounted controller, or null while no trace is ready. */
  readonly getController: () => EmbeddedTraceController | null;
  /** A caller-provided facade and controller provider are mutually exclusive. */
  readonly facade?: never;
};

/** Options for installing WebMCP over a facade or the standard embedded controller adapter. */
export type InstallTracevisWebMcpOptions =
  InstallTracevisFacadeWebMcpOptions | InstallTracevisControllerWebMcpOptions;

/** Installs the facade-first transport while preserving the original controller-provider API. */
export function installTracevisWebMcp(options: InstallTracevisWebMcpOptions): () => void {
  const facade =
    'facade' in options && options.facade
      ? options.facade
      : createEmbeddedTraceAutomationFacade({ getController: options.getController });
  return installTracevisAutomationWebMcp({ facade, modelContext: options.modelContext });
}
