import { describe, expect, it } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import {
  createBlockForProcess,
  createProcess,
  createRuntimeTraceGraph,
} from '../trace-graph/trace-graph-test-fixtures';
import { createEmbeddedTraceEngine } from './create-embedded-trace-engine';

describe('TraceEngine track manager operations', () => {
  it('exposes process ordering and visibility operations for reusable track managers', () => {
    const graph = createRuntimeTraceGraph(
      buildJSONTrace(
        [
          createProcess({
            processId: 'rank-a',
            rankNum: 0,
            threadId: 'thread-a',
            spans: [
              createBlockForProcess({
                spanId: 'span-a',
                processId: 'rank-a',
                threadId: 'thread-a',
              }),
            ],
          }),
          createProcess({
            processId: 'rank-b',
            rankNum: 1,
            threadId: 'thread-b',
            spans: [
              createBlockForProcess({
                spanId: 'span-b',
                processId: 'rank-b',
                threadId: 'thread-b',
              }),
            ],
          }),
        ],
        [],
        { name: 'trace-engine-track-manager' },
      ),
    );
    const engine = createEmbeddedTraceEngine({ traceGraph: graph });
    const previousLaneColumns = engine.getActiveLayouts()[0]?.spanLaneColumnsByChunkIndex;

    engine.setProcessOrder(['rank-b', 'rank-a']);
    expect(engine.getPreparedTrackStates()[0]?.arrangement.trackOrder).toEqual([
      'rank-b',
      'rank-a',
    ]);
    expect(engine.getActiveLayouts()[0]?.spanLaneColumnsByChunkIndex).toBe(previousLaneColumns);

    engine.setProcessVisible('rank-b', false);
    expect(engine.getPreparedTrackStates()[0]?.visibleTrackIds).toEqual(['rank-a']);
    expect(engine.getPreparedTrackStates()[0]?.rows).toEqual([
      expect.objectContaining({ id: 'rank-b', isHidden: true }),
      expect.objectContaining({ id: 'rank-a', isHidden: false }),
    ]);

    engine.setAllProcessesVisible(true);
    expect(engine.getPreparedTrackStates()[0]?.visibleTrackIds).toEqual(['rank-b', 'rank-a']);
  });
});
