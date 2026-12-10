import { useEffect, useState } from 'react';
import { EmbeddedTraceViewer } from 'traces.gl/trace-layers/react';
import {
  createChromeTraceIncrementalParser,
  createTraceStreamEngineController,
  createTraceStreamSession,
  DEFAULT_TRACE_STYLE,
  DEFAULT_VIS_SETTINGS,
} from 'traces.gl/trace-layers/trace';

import type {
  ChromeTraceEventSchema,
  TraceStreamEngineController,
  TraceStreamSession,
} from 'traces.gl/trace-layers/trace';

type EmbeddedViewerDemoRuntime = {
  /** Session retaining the small, local demonstration dataset. */
  readonly session: TraceStreamSession;
  /** Persistent engine controller consumed by the public embedded viewer. */
  readonly controller: TraceStreamEngineController;
};

const EMBEDDED_DEMO_EVENTS: readonly ChromeTraceEventSchema[] = [
  { name: 'process_name', ph: 'M', pid: 1, tid: 1, args: { name: 'Web application' } },
  { name: 'thread_name', ph: 'M', pid: 1, tid: 1, args: { name: 'Main thread' } },
  { name: 'Handle request', cat: 'server', ph: 'X', pid: 1, tid: 1, ts: 0, dur: 18_000 },
  { name: 'Load data', cat: 'database', ph: 'X', pid: 1, tid: 1, ts: 2_000, dur: 7_000 },
  { name: 'Render response', cat: 'render', ph: 'X', pid: 1, tid: 1, ts: 10_000, dur: 6_000 },
  { name: 'process_name', ph: 'M', pid: 2, tid: 2, args: { name: 'Background worker' } },
  { name: 'thread_name', ph: 'M', pid: 2, tid: 2, args: { name: 'Worker thread' } },
  { name: 'Warm cache', cat: 'worker', ph: 'X', pid: 2, tid: 2, ts: 3_000, dur: 11_000 },
];

/** Shows the smallest practical application built with traces.gl's public embedded viewer. */
export default function EmbeddedViewerDemoApp() {
  const [runtime] = useState(createEmbeddedViewerDemoRuntime);
  const engine = runtime.controller.getSnapshot().engine;

  // The session and controller own subscriptions and retained trace data; close both when this
  // independently loaded demo application unmounts or React replays its development lifecycle.
  useEffect(
    () => () => {
      runtime.controller.close();
      runtime.session.close();
    },
    [runtime],
  );

  if (!engine) {
    return null;
  }

  return (
    <section className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <header className="shrink-0 border-b border-border bg-muted px-4 py-3">
        <h1 className="m-0 text-sm font-semibold">Embedded trace viewer</h1>
        <p className="m-0 mt-1 text-xs text-muted-foreground">
          A compact, self-contained application using the public traces.gl React and engine APIs.
        </p>
      </header>
      <EmbeddedTraceViewer
        engine={engine}
        host={{ displayMode: 'inline' }}
        sourceKind="embedded-demo"
        title="Embedded application trace"
        className="min-h-0 flex-1 rounded-none border-0"
        viewerClassName="min-h-0 flex-1"
        showTrackManager
      />
    </section>
  );
}

/** Creates a bounded local trace once, outside the viewer's rendering hot path. */
function createEmbeddedViewerDemoRuntime(): EmbeddedViewerDemoRuntime {
  const session = createTraceStreamSession({
    name: 'Embedded application trace',
    publishIntervalMs: 0,
    budget: { maxSpans: 32, maxDependencies: 16, maxCounters: 8, maxPublishedSnapshots: 1 },
  });
  const parser = createChromeTraceIncrementalParser({
    name: 'Embedded application trace',
    displayTimeUnit: 'us',
  });
  parser.push([...EMBEDDED_DEMO_EVENTS]);
  const chunk = parser.flush();
  if (chunk) {
    session.applyChunk(chunk);
    session.publishSnapshot();
  }

  return {
    session,
    controller: createTraceStreamEngineController({
      session,
      getInputs: ({ streamSnapshot }) => ({
        traceGraph: streamSnapshot.traceGraph,
        traceStyle: DEFAULT_TRACE_STYLE,
        paths: [],
        settings: {
          ...DEFAULT_VIS_SETTINGS,
          showDependencies: true,
          showCrossProcessDependencies: true,
          sameProcessDependencyMode: 'all',
          minSpanTimeMs: 0,
        },
        defaultExpandProcess: true,
      }),
    }),
  };
}
