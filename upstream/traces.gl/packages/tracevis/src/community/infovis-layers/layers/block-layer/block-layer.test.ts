import { BlockLayer as CommunityBlockLayer } from '@deck.gl-community/infovis-layers';
import { Attribute } from '@deck.gl/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BlockLayer } from './block-layer';

import type { Device } from '@luma.gl/core';

afterEach(() => vi.restoreAllMocks());

describe('community BlockLayer compatibility', () => {
  it('inherits the published dense-block controls and keeps the supplied binary data', () => {
    const overrides = new Uint8Array([0, 1]);
    const data = {
      length: 2,
      attributes: { getColorOverride: { value: overrides, size: 1 } },
    };
    const layer = new BlockLayer({
      id: 'blocks',
      data,
      widthMinPixels: 2,
      widthMaxPixels: 100,
      widthCutoffPixels: 1,
      strokeOffset: 0.5,
    });

    expect(layer).toBeInstanceOf(CommunityBlockLayer);
    expect(BlockLayer.defaultProps).toBe(CommunityBlockLayer.defaultProps);
    expect(layer.props).toMatchObject({
      widthMinPixels: 2,
      widthMaxPixels: 100,
      widthCutoffPixels: 1,
      strokeOffset: 0.5,
    });
    expect(layer.props.data).toBe(data);
  });

  it('uses deck.gl 9.4 instance picking and preserves the upstream modules and fragment shader', () => {
    const upstream = getShaders(new CommunityBlockLayer({ id: 'upstream', data: [] }));
    const shaders = getShaders(new BlockLayer({ id: 'blocks', data: [] }));

    expect(shaders.vs).toContain(
      'geometry.pickingColor = picking_getPickingColorFromInstanceID();',
    );
    expect(shaders.vs).not.toContain('instancePickingColors');
    expect(shaders.fs).toBe(upstream.fs);
    expect(shaders.modules).toEqual(upstream.modules);
    expect(shaders.source).toBe(upstream.source);
  });

  it('preserves signed geometry while using positive border distances and a real width cutoff', () => {
    const { vs } = getShaders(new BlockLayer({ id: 'blocks', data: [] }));

    expect(vs).toContain('pixelSize.x < 0.0 ? -1.0 : 1.0');
    expect(vs).toContain('pixelSize.y < 0.0 ? -1.0 : 1.0');
    expect(vs).toContain('strokePadding = strokeDirection * lineWidth * blockLayer.strokeOffset');
    expect(vs).toContain('pixelSize += 2.0 * strokePadding;');
    expect(vs).toContain('size = abs(pixelSize);');
    expect(vs).toContain('unitPosition * pixelSize - strokePadding');
    expect(vs).toContain('abs(pixelSize.x) < blockLayer.widthCutoffPixels');
    expect(vs).toContain('pixelSize = vec2(0.0);');
    expect(vs).not.toContain('if (size == 0.0)');
  });

  it('uploads byte selectors without widening or normalizing the external attribute', () => {
    const write = vi.fn();
    const device = {
      type: 'webgl',
      createBuffer: vi.fn(({ byteLength }: { byteLength: number }) => ({ byteLength, write })),
    } as unknown as Device;
    const addInstanced = vi.fn();
    const layer = new BlockLayer({ id: 'blocks', data: [] });
    vi.spyOn(layer, 'getAttributeManager').mockReturnValue({ addInstanced } as never);
    vi.spyOn(layer, 'use64bitPositions').mockReturnValue(true);
    layer.initializeState();

    const definition = addInstanced.mock.calls[0][0].instanceColorOverrides;
    const attribute = new Attribute(device, { id: 'instanceColorOverrides', ...definition });
    const values = new Uint8Array([0, 1, 0, 1]);
    attribute.setExternalBuffer({ value: values, size: 1 });

    expect(attribute.value).toBe(values);
    expect(attribute.getAccessor()).toMatchObject({ type: 'uint8', normalized: false, size: 1 });
    expect(write).toHaveBeenCalledWith(values, 0);
  });

  it('rejects an upstream shader change instead of silently losing the compatibility fix', () => {
    vi.spyOn(CommunityBlockLayer.prototype, 'getShaders').mockReturnValue({ vs: 'void main() {}' });
    expect(() => new BlockLayer({ id: 'blocks', data: [] }).getShaders()).toThrow(
      'review the 9.4 compatibility adapter',
    );
  });
});

/** Supplies only the normal shader modules that the deck layer lifecycle provides. */
function getShaders(layer: CommunityBlockLayer) {
  layer.context = { defaultShaderModules: [] } as never;
  return layer.getShaders();
}
