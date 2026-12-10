import { Matrix4 } from '@math.gl/core';
import { describe, expect, it, vi } from 'vitest';
import { FillStyleExtension } from 'traces.gl/infovis-layers';

import { DEFAULT_VIS_SETTINGS, encodeProcessRef } from '../../trace';
import { buildTraceCollapsedActivityLayer } from './trace-collapsed-activity-layer';

import type {
  SpanRef,
  TraceLayoutRow,
  TraceProcessInfoObject,
  TraceVisSettings,
} from '../../trace';
import type { TraceDeckBinaryCollapsedActivityData } from '../../trace/trace-view-state/trace-collapsed-activity-data';
import type { Layer, PickingInfo } from '@deck.gl/core';
import type { BlockLayerProps, FillStyleExtensionProps } from 'traces.gl/infovis-layers';

const SETTINGS = {
  ...DEFAULT_VIS_SETTINGS,
  showDependencies: false,
  showCrossProcessDependencies: false,
  sameProcessDependencyMode: 'all',
  minSpanTimeMs: 0,
} satisfies TraceVisSettings;

describe('shared collapsed activity layer', () => {
  it('omits missing or empty activity before creating a layer', () => {
    const activity = createActivity();
    const params = { direction: 'down', settings: SETTINGS } as const;
    expect(buildTraceCollapsedActivityLayer({ ...params, activity: undefined })).toBeNull();
    expect(buildTraceCollapsedActivityLayer({ ...params, activity: null })).toBeNull();
    expect(
      buildTraceCollapsedActivityLayer({
        ...params,
        activity: { ...activity, data: { ...activity.data, length: 0 } },
      }),
    ).toBeNull();
    expect(
      buildTraceCollapsedActivityLayer({
        ...params,
        direction: 'up',
        activity: { ...activity, upData: { ...activity.upData, length: 0 } },
      }),
    ).toBeNull();
  });

  it('forwards stable binary geometry, bounds, transforms, and presentation props', () => {
    const activity = createActivity();
    const modelMatrix = new Matrix4().translate([11, 12, 0]);
    const params = {
      activity,
      direction: 'down',
      layerIdPrefix: 'trace-graph-2',
      modelMatrix,
      settings: { ...SETTINGS, enableHatchedProcessOverviews: true },
    } as const;
    const first = requireLayer(buildTraceCollapsedActivityLayer(params));
    const second = requireLayer(buildTraceCollapsedActivityLayer(params));
    const up = requireLayer(buildTraceCollapsedActivityLayer({ ...params, direction: 'up' }));
    expect(first.id).toBe('trace-graph-2-hatched-collapsed-activity');
    expect(first.props.data).toBe(activity.data);
    expect(second.props.data).toBe(activity.data);
    expect(up.props.data).toBe(activity.upData);
    expect(first.getBounds()).toBe(activity.bounds);
    expect(up.getBounds()).toBe(activity.upBounds);
    expect(first.props.modelMatrix).toBe(modelMatrix);
    const firstProps = getActivityProps(first);
    const secondProps = getActivityProps(second);
    for (const key of [
      'extensions',
      'parameters',
      'getPosition',
      'getSize',
      'getFillColor',
      'fillPatternMapping',
      'getFillPattern',
    ] as const) {
      expect(secondProps[key]).toBe(firstProps[key]);
    }
    expect(firstProps.extensions).toHaveLength(1);
    expect(firstProps.extensions?.[0]).toBeInstanceOf(FillStyleExtension);
    expect(firstProps.fillPatternMapping).toEqual({
      collapsedActivity: {
        type: 'hatch',
        angle: 45,
        strokeWidth: 3 / Math.SQRT2,
        gap: 3 / Math.SQRT2,
      },
    });
    expect(firstProps.fillPatternSizeUnits).toBe('pixels');
    expect(firstProps.getFillPatternScale).toBe(1);
    expect(firstProps.heightMinPixels).toBe(2);
    expect(firstProps.widthMinPixels).toBe(0);
    expect(firstProps.getLineWidth).toBe(0);
    expect(firstProps.pickable).toBe(true);
    expect(firstProps.parameters).toEqual({
      blend: true,
      depthWriteEnabled: true,
      depthCompare: 'less-equal',
    });

    const solidParams = {
      ...params,
      settings: { ...params.settings, enableHatchedProcessOverviews: false },
    };
    const solid = requireLayer(buildTraceCollapsedActivityLayer(solidParams));
    const nextSolid = requireLayer(buildTraceCollapsedActivityLayer(solidParams));
    expect(solid.id).toBe('trace-graph-2-collapsed-activity');
    expect(solid.props.extensions).toHaveLength(0);
    expect(nextSolid.props.extensions).toBe(solid.props.extensions);
    expect(getActivityProps(solid).heightMinPixels).toBe(0);
    expect(solid.props.data).toBe(activity.data);
  });

  it('preserves rounded highlight alpha without replacing geometry or dimming minimaps', () => {
    const activity = createActivity();
    const params = {
      activity,
      direction: 'down',
      settings: { ...SETTINGS, highlightFadeFactor: 0.3 },
    } as const;
    const highlightedSpanRefs = new Set([1 as SpanRef]);
    const ordinary = requireLayer(buildTraceCollapsedActivityLayer(params));
    const highlighted = requireLayer(
      buildTraceCollapsedActivityLayer({ ...params, highlightedSpanRefs }),
    );
    const minimap = requireLayer(
      buildTraceCollapsedActivityLayer({
        ...params,
        highlightedSpanRefs,
        layerIdPrefix: 'minimap-trace-graph-1',
      }),
    );
    expect(getActivityProps(ordinary).getOpacity).toBe(1);
    expect(getActivityProps(highlighted).getOpacity).toBe(77 / 255);
    expect(highlighted.props.opacity).toBe(1);
    expect(highlighted.props.data).toBe(ordinary.props.data);
    expect(getActivityProps(minimap).getOpacity).toBe(1);
    const unprefixedMinimap = requireLayer(
      buildTraceCollapsedActivityLayer({
        ...params,
        highlightedSpanRefs,
        layerIdPrefix: 'minimap',
      }),
    );
    expect(getActivityProps(unprefixedMinimap).getOpacity).toBe(1);
    const extended = requireLayer(
      buildTraceCollapsedActivityLayer({
        ...params,
        highlightedSpanRefs,
        settings: {
          ...params.settings,
          useExtendedSelectionFadeOpacity: true,
          extendedSelectionFadeOpacity: 0.8,
        },
      }),
    );
    expect(getActivityProps(extended).getOpacity).toBe(204 / 255);
  });

  it('resolves only the picked canonical process and leaves clicks unconsumed', () => {
    const activity = createActivity();
    const rowReads: string[] = [];
    const processRows = new Proxy(activity.processRows, {
      get(target, key, receiver) {
        if (key === Symbol.iterator) throw new Error('Process rows must not be scanned.');
        if (typeof key === 'string' && /^\d+$/.test(key)) rowReads.push(key);
        return Reflect.get(target, key, receiver);
      },
    });
    const onToggleProcess = vi.fn();
    const layer = requireLayer(
      buildTraceCollapsedActivityLayer({
        activity: { ...activity, processRows },
        direction: 'down',
        settings: SETTINGS,
        onToggleProcess,
      }),
    );
    expect(rowReads).toEqual([]);
    const picked = layer.getPickingInfo({ info: makePick(0), mode: 'hover', sourceLayer: layer });
    expect(rowReads).toEqual(['1']);
    expect(picked.object).toEqual({
      type: 'trace-process-info',
      processId: 'process-b',
      rankNum: 9,
      processName: 'process-b',
      copyText: JSON.stringify(
        { processId: 'process-b', rankNum: 9, processName: 'process-b' },
        null,
        2,
      ),
    });
    expect(layer.onClick(picked, undefined)).toBe(false);
    expect(onToggleProcess).toHaveBeenCalledWith('process-b', encodeProcessRef(19));
    expect(rowReads).toEqual(['1', '1']);
    expect(
      layer.getPickingInfo({ info: makePick(1), mode: 'hover', sourceLayer: layer }).object
        ?.processName,
    ).toBe('Process A');
    expect(
      layer.getPickingInfo({ info: makePick(2), mode: 'hover', sourceLayer: layer }).object
        ?.processId,
    ).toBe('process-b');
    onToggleProcess.mockClear();
    for (const index of [-1, 0.5, 3, Number.NaN]) {
      const invalid = makePick(index);
      expect(
        layer.getPickingInfo({ info: invalid, mode: 'hover', sourceLayer: layer }).object,
      ).toBeUndefined();
      expect(layer.onClick(invalid, undefined)).toBe(false);
    }
    expect(onToggleProcess).not.toHaveBeenCalled();
  });
});

/** Creates a compact prepared payload with interleaved canonical process ownership. */
function createActivity(): TraceDeckBinaryCollapsedActivityData {
  const processRows: TraceLayoutRow[] = [
    {
      processId: 'process-a',
      processRef: encodeProcessRef(7),
      rankIndex: 0,
      rankNum: 3,
      name: 'Process A',
      threads: [],
      threadRefs: [],
      isCollapsed: true,
    },
    {
      processId: 'process-b',
      processRef: encodeProcessRef(19),
      rankIndex: 1,
      rankNum: 9,
      name: '',
      threads: [],
      threadRefs: [],
      isCollapsed: true,
    },
  ];
  const attributes = {
    getPosition: { value: new Float64Array([1, 2, 0, 4, 5, 0, 7, 8, 0]), size: 3 },
    getSize: { value: new Float32Array([2, 0.8, 2, 0.4, 1, 0.2]), size: 2 },
    getFillColor: {
      value: new Uint8Array([54, 54, 54, 255, 70, 80, 90, 255, 54, 54, 54, 255]),
      size: 4,
    },
  } satisfies TraceDeckBinaryCollapsedActivityData['data']['attributes'];
  return {
    data: { length: 3, attributes },
    upData: {
      length: 3,
      attributes: {
        ...attributes,
        getSize: { value: new Float32Array([2, -0.8, 2, -0.4, 1, -0.2]), size: 2 },
      },
    },
    bounds: [
      [1, 2],
      [8, 8.2],
    ],
    upBounds: [
      [1, 1.2],
      [8, 8],
    ],
    processRows,
    processRowIndices: new Uint32Array([1, 0, 1]),
    canBatchDownward: true,
    canBatchUpward: false,
  };
}

/** Requires a renderable layer before examining its binary presentation props. */
function requireLayer(layer: Layer | null): Layer {
  if (!layer) throw new Error('Expected a shared collapsed activity layer.');
  return layer;
}

/** Narrows the generic builder return type to the public block and pattern prop contracts. */
function getActivityProps(
  layer: Layer,
): Layer['props'] & BlockLayerProps<TraceProcessInfoObject> & FillStyleExtensionProps {
  return layer.props as Layer['props'] &
    BlockLayerProps<TraceProcessInfoObject> &
    FillStyleExtensionProps;
}

/** Supplies the picking fields consumed by this CPU-only layer test. */
function makePick(index: number): PickingInfo<TraceProcessInfoObject> {
  return { index, picked: index >= 0 } as PickingInfo<TraceProcessInfoObject>;
}
