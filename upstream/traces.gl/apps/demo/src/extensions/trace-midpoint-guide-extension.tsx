import { PathLayer } from '@deck.gl/layers';
import {
  createTraceViewerExtension,
  type TraceViewerExtensionRegistration,
} from 'traces.gl/trace-layers/react';
import {
  createTraceSavedTrackArrangement,
  formatTimeMs,
  type TraceSavedTrackArrangementV1,
} from 'traces.gl/trace-layers/trace';

const EXTENSION_ID = 'tracevis-demo-guide';
const GUIDE_GROUP_ID = `${EXTENSION_ID}:guide-group`;
const TRACK_ID = `${EXTENSION_ID}:midpoint-track`;
const BOUNDARY_TRACK_ID = `${EXTENSION_ID}:boundary-track`;
const VERTICAL_GUIDE_EXTENT = 1_000_000;

/** Immutable O(1) data prepared from trace bounds for the public extension example. */
export type TraceMidpointGuidePreparedData = {
  /** Absolute midpoint timestamp shown in the custom inspector tab. */
  readonly midpointTimeMs: number;
  /** Trace-local X coordinate used by the custom deck layer. */
  readonly midpointX: number;
  /** Stable two-point path spanning the complete vertical viewport. */
  readonly path: [[number, number], [number, number]];
  /** Stable start and end paths spanning the complete vertical viewport. */
  readonly boundaryPaths: readonly [
    [[number, number], [number, number]],
    [[number, number], [number, number]],
  ];
};

/** Prepares the bounded midpoint-guide example without scanning trace rows or dependencies. */
export function prepareTraceMidpointGuide(
  minTimeMs: number,
  maxTimeMs: number,
): TraceMidpointGuidePreparedData | null {
  if (!Number.isFinite(minTimeMs) || !Number.isFinite(maxTimeMs) || maxTimeMs < minTimeMs) {
    return null;
  }
  const midpointX = (maxTimeMs - minTimeMs) / 2;
  return {
    midpointTimeMs: minTimeMs + midpointX,
    midpointX,
    path: [
      [midpointX, -VERTICAL_GUIDE_EXTENT],
      [midpointX, VERTICAL_GUIDE_EXTENT],
    ],
    boundaryPaths: [
      [
        [0, -VERTICAL_GUIDE_EXTENT],
        [0, VERTICAL_GUIDE_EXTENT],
      ],
      [
        [maxTimeMs - minTimeMs, -VERTICAL_GUIDE_EXTENT],
        [maxTimeMs - minTimeMs, VERTICAL_GUIDE_EXTENT],
      ],
    ],
  };
}

/** Creates application-defined portable presets for the demo guide hierarchy. */
export function createTraceMidpointGuideArrangements(): readonly TraceSavedTrackArrangementV1[] {
  const trackOrder = [GUIDE_GROUP_ID, TRACK_ID, BOUNDARY_TRACK_ID];
  return [
    // The midpoint demonstrates custom overlays; it is not an event in the loaded trace.
    createTraceSavedTrackArrangement({
      id: 'boundaries-only',
      label: 'Boundaries only',
      arrangement: { trackOrder, hiddenTrackIds: [TRACK_ID], collapsedTrackIds: [] },
    }),
    createTraceSavedTrackArrangement({
      id: 'all-guides',
      label: 'All guides',
      arrangement: { trackOrder, hiddenTrackIds: [], collapsedTrackIds: [] },
    }),
    createTraceSavedTrackArrangement({
      id: 'midpoint-only',
      label: 'Midpoint only',
      arrangement: {
        trackOrder,
        hiddenTrackIds: [BOUNDARY_TRACK_ID],
        collapsedTrackIds: [],
      },
    }),
    createTraceSavedTrackArrangement({
      id: 'collapsed-guides',
      label: 'Collapsed guides',
      arrangement: {
        trackOrder,
        hiddenTrackIds: [],
        collapsedTrackIds: [GUIDE_GROUP_ID],
      },
    }),
  ];
}

/** Creates the public demo's custom track, themed deck layer, and selected-span inspector tab. */
export function createTraceMidpointGuideExtension(
  preparedData: TraceMidpointGuidePreparedData,
): TraceViewerExtensionRegistration {
  return createTraceViewerExtension({
    id: EXTENSION_ID,
    preparedData,
    tracks: [
      {
        id: GUIDE_GROUP_ID,
        label: 'Reference guides',
        kind: 'group',
        type: 'guide-group',
      },
      {
        id: TRACK_ID,
        label: 'Trace midpoint guide',
        kind: 'leaf',
        type: 'guide',
        parentId: GUIDE_GROUP_ID,
      },
      {
        id: BOUNDARY_TRACK_ID,
        label: 'Trace boundary guides',
        kind: 'leaf',
        type: 'guide',
        parentId: GUIDE_GROUP_ID,
      },
    ],
    layerGroups: [
      {
        id: `${EXTENSION_ID}:midpoint-layer-group`,
        trackId: TRACK_ID,
        placement: 'overlay',
        buildLayers: ({ preparedData: data, theme }) => [
          new PathLayer<TraceMidpointGuidePreparedData['path']>({
            id: `${EXTENSION_ID}:midpoint-line`,
            data: [data.path],
            getPath: (path) => path,
            getColor: theme.colors.accent,
            getWidth: 1.5,
            widthUnits: 'pixels',
            opacity: 0.72,
            pickable: false,
          }),
        ],
      },
      {
        id: `${EXTENSION_ID}:boundary-layer-group`,
        trackId: BOUNDARY_TRACK_ID,
        placement: 'underlay',
        buildLayers: ({ preparedData: data, theme }) => [
          new PathLayer<TraceMidpointGuidePreparedData['path']>({
            id: `${EXTENSION_ID}:boundary-lines`,
            data: data.boundaryPaths,
            getPath: (path) => path,
            getColor: theme.colors.mutedForeground,
            getWidth: 1,
            widthUnits: 'pixels',
            opacity: 0.5,
            pickable: false,
          }),
        ],
      },
    ],
    inspectorTabs: [
      {
        id: `${EXTENSION_ID}:midpoint-inspector`,
        label: 'Extension',
        insertBeforeTabId: 'timings',
        render: ({ preparedData: data, spanRef }) => (
          <div className="space-y-2 p-3 text-xs text-foreground">
            <p className="font-medium">Custom extension example</p>
            <p className="text-muted-foreground">
              This tab and the midpoint guide layer use the same immutable prepared data. The
              extension receives span ref {spanRef}, not the raw trace graph.
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">Trace midpoint</dt>
              <dd>{formatTimeMs(data.midpointTimeMs, { roundDigits: 3 })}</dd>
              <dt className="text-muted-foreground">Local coordinate</dt>
              <dd>{formatTimeMs(data.midpointX, { roundDigits: 3 })}</dd>
            </dl>
          </div>
        ),
      },
    ],
  });
}
