import { TextLayer } from '@deck.gl/layers';

import type { UpdateParameters } from '@deck.gl/core';

/** Keeps stock text-layer identity while deferring unused font atlases until text can render. */
export class TraceDeferredTextLayer<DataT = unknown> extends TextLayer<DataT> {
  static layerName = 'TraceDeferredTextLayer';

  /** Initializes stock glyph state only after the layer becomes visible with at least one row. */
  override updateState(params: UpdateParameters<this>): void {
    if (!this.state.fontAtlasManager.atlas) {
      if (!params.props.visible || !hasTraceDeferredTextRows(params.props.data)) {
        return;
      }

      super.updateState({
        ...params,
        changeFlags: {
          ...params.changeFlags,
          dataChanged: params.changeFlags.dataChanged || 'deferred text activation',
        },
      });
      return;
    }

    super.updateState(params);
  }

  /** Avoids constructing an icon child or uploading a texture before its atlas is needed. */
  override renderLayers(): ReturnType<TextLayer<DataT>['renderLayers']> {
    return this.state.fontAtlasManager.atlas ? super.renderLayers() : [];
  }
}

/** Returns whether a resolved deck data source can contain any renderable text rows. */
function hasTraceDeferredTextRows(data: unknown): boolean {
  if (data == null) {
    return false;
  }
  if (typeof data === 'object' && 'length' in data) {
    return typeof data.length !== 'number' || data.length > 0;
  }
  return true;
}
