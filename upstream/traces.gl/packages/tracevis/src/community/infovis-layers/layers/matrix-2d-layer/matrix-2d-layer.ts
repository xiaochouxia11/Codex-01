// deck.gl
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {
  Accessor,
  Attribute,
  Color,
  DefaultProps,
  GetPickingInfoParams,
  Layer,
  LayerProps,
  picking,
  PickingInfo,
  project32,
  Unit,
  UNIT,
  UpdateParameters,
} from '@deck.gl/core';
import { Texture } from '@luma.gl/core';
import { Geometry, Model } from '@luma.gl/engine';

import { createColorRangeTexture, defaultColorRange, ScaleType } from './color-utils';
import fs from './matrix-2d-layer-fragment.glsl';
import { Matrix2DProps, matrix2DUniforms } from './matrix-2d-layer-uniforms';
import vs from './matrix-2d-layer-vertex.glsl';

const defaultProps: DefaultProps<Matrix2DLayerProps> = {
  getValue: { type: 'accessor', value: 0 },

  size: { type: 'object', value: 10 },
  gap: { type: 'object', value: 0 },
  gapUnits: 'pixels',

  colorDomain: null,
  colorCutoff: null,
  colorRange: defaultColorRange,
  colorScaleType: 'quantize',
};

/** All properties supported by MatrixLayer. */
export type Matrix2DLayerProps<ColDataT = number, RowDataT = number> = _Matrix2DLayerProps<
  ColDataT,
  RowDataT
> &
  LayerProps;

export type CellData<ColDataT, RowDataT> = {
  /** Column data of the picked cell */
  column: ColDataT;
  /** Column id of the picked cell */
  columnIndex: number;
  /** Row data of the picked cell */
  row: RowDataT;
  /** Row id of the picked cell */
  rowIndex: number;
};

/** Properties added by MatrixLayer. */
type _Matrix2DLayerProps<ColDataT = number, RowDataT = number> = {
  data: never;

  /**
   * The number of rows, or an array of row ids.
   */
  rows: RowDataT extends number ? number | number[] : RowDataT[];
  /**
   * The number of columns, or an array of column ids.
   */
  columns: ColDataT extends number ? number | number[] : ColDataT[];

  /**
   * The size of each cell, in world units.
   * @default 10
   */
  size?: number | [number, number];

  /** The gap between each cell, in the units specified by `gapUnits`.
   * @default 0
   */
  gap?: number | [number, number];

  /**
   * The unit of `gap`.
   * @default 'pixels'
   */
  gapUnits?: Unit;

  /**
   * The value of each cell, mapped to color using `colorRange`.
   * @default 0
   */
  getValue?: Accessor<CellData<ColDataT, RowDataT>, number>;

  /**
   * Default: [colorbrewer](http://colorbrewer2.org/#type=sequential&scheme=YlOrRd&n=6) `6-class YlOrRd`
   */
  colorRange?: Color[];
  /** The color scale type.
   * @default 'quantize'
   */
  colorScaleType?: ScaleType;
  /** The color domain, mapping input values to colors. If not provided, it is
   * automatically calculated from the data.
   * @default null
   */
  colorDomain?: [number, number] | null;
  /** Optional cutoff range for color mapping. Values outside this range will not be rendered.
   * @default null
   */
  colorCutoff?: [number, number] | null;
};

export type Matrix2DLayerPickingInfo<ColDataT, RowDataT> = PickingInfo<
  CellData<ColDataT, RowDataT> & {
    /** Value of the picked cell */
    value: number;
  }
>;

/**
 * A layer that renders a 2D matrix of cells.
 */
export class Matrix2DLayer<
  ColDataT = number,
  RowDataT = number,
  ExtraProps extends {} = {},
> extends Layer<ExtraProps & Required<_Matrix2DLayerProps<ColDataT, RowDataT>>> {
  static override layerName = 'Matrix2DLayer';
  static override defaultProps = defaultProps;

  declare state: Layer['state'] & {
    model?: Model;
    colorTexture: Texture;
  };

  override getShaders() {
    return super.getShaders({ vs, fs, modules: [project32, picking, matrix2DUniforms] });
  }

  initializeState() {
    const attributeManager = this.getAttributeManager()!;

    /* eslint-disable max-len */
    attributeManager.addInstanced({
      instanceValues: {
        size: 1,
        type: 'float32',
        transition: true,
        update: this.calculateInstanceValues,
        accessor: 'getValue',
        defaultValue: 0,
      },
    });
    /* eslint-enable max-len */
  }

  override getPickingInfo({
    info,
  }: GetPickingInfoParams): Matrix2DLayerPickingInfo<ColDataT, RowDataT> {
    if (info.picked) {
      const { rows, columns } = this.props;
      const numColumns = Array.isArray(columns) ? columns.length : (columns as number);
      const columnIndex = info.index % numColumns;
      const rowIndex = Math.floor(info.index / numColumns);

      const values = this.getAttributeManager()!.getAttributes()['instanceValues']!.value;
      info.object = {
        column: Array.isArray(columns) ? columns[columnIndex] : columnIndex,
        row: Array.isArray(rows) ? rows[rowIndex] : rowIndex,
        columnIndex,
        rowIndex,
        value: values?.[info.index],
      };
    }
    return info;
  }

  override updateState(params: UpdateParameters<this>): void {
    super.updateState(params);
    const { oldProps, props, changeFlags } = params;

    if (changeFlags.extensionsChanged) {
      this.state.model?.destroy();
      this.state.model = this._getModel();
      this.getAttributeManager()!.invalidateAll();
    }
    if (oldProps.colorRange !== props.colorRange) {
      this.state.colorTexture?.destroy();
      this.state.colorTexture = createColorRangeTexture(
        this.context.device!,
        props.colorRange,
        props.colorScaleType,
      );
      const matrix2DProps: Partial<Matrix2DProps> = { colorRange: this.state.colorTexture };
      this.state.model!.shaderInputs.setProps({ matrix2D: matrix2DProps });
    }
    if (oldProps.columns !== props.columns || oldProps.rows !== props.rows) {
      this.getAttributeManager()!.invalidateAll();
    }
    const numRows = Array.isArray(props.rows) ? props.rows.length : (props.rows as number);
    const numCols = Array.isArray(props.columns) ? props.columns.length : (props.columns as number);
    this.setState({ numInstances: numRows * numCols });
  }

  override draw(): void {
    const { size, gap, gapUnits, rows, columns } = this.props;

    if (
      rows === 0 ||
      columns === 0 ||
      (Array.isArray(rows) && rows.length === 0) ||
      (Array.isArray(columns) && columns.length === 0)
    ) {
      // nothing to draw -- avoids 'cannot deduce colorDomain' error.
      return;
    }

    const colorCutoff = this.props.colorCutoff || [-Infinity, Infinity];
    let colorDomain = this.props.colorDomain;
    if (!colorDomain) {
      const valueBounds = this.getAttributeManager()!
        .getAttributes()
        ['instanceValues']!.getBounds();
      if (!valueBounds) {
        throw new Error('Matrix2DLayer: cannot deduce colorDomain');
      }
      colorDomain = [valueBounds[0][0]!, valueBounds[1][0]!];
    }

    const matrix2DProps: Partial<Matrix2DProps> = {
      cellSize: Array.isArray(size) ? size : [size, size],
      gapSize: Array.isArray(gap) ? gap : [gap, gap],
      numColumns: Array.isArray(this.props.columns)
        ? this.props.columns.length
        : this.props.columns, // numColumns
      gapUnits: UNIT[gapUnits],
      colorDomain: [
        colorDomain[0], // instanceColorValue that maps to colorRange[0]
        colorDomain[1], // instanceColorValue that maps to colorRange[colorRange.length - 1]
        Math.max(colorDomain[0] - 1, colorCutoff[0]), // hide cell if instanceColorValue is less than this
        Math.min(colorDomain[1] + 1, colorCutoff[1]), // hide cell if instanceColorValue is greater than this
      ],
    };
    const model = this.state.model!;
    model.shaderInputs.setProps({ matrix2D: matrix2DProps });
    model.draw(this.context.renderPass);
  }

  protected _getModel(): Model {
    /*
     *   (0, 0)-------------_(1, 0)
     *       |          _,-"  |
     *       o      _,-"      o
     *       |  _,-"          |
     *   (0, 1)"-------------(1, 1)
     */
    const positions = [0, 0, 0, 1, 1, 0, 1, 1];

    return new Model(this.context.device, {
      ...this.getShaders(),
      id: this.props.id,
      bufferLayout: this.getAttributeManager()!.getBufferLayouts(),
      geometry: new Geometry({
        topology: 'triangle-strip',
        attributes: {
          positions: { size: 2, value: new Float32Array(positions) },
        },
      }),
      isInstanced: true,
    });
  }

  protected calculateInstanceValues(attribute: Attribute) {
    const { data, getValue } = this.props;

    if (typeof getValue === 'number') {
      attribute.value!.fill(getValue);
      return;
    }

    let rowData: RowDataT[];
    if (Array.isArray(this.props.rows)) {
      rowData = this.props.rows as RowDataT[];
    } else {
      rowData = Array.from({ length: this.props.rows }, (_, i) => i) as RowDataT[];
    }
    let colData: ColDataT[];
    if (Array.isArray(this.props.columns)) {
      colData = this.props.columns as ColDataT[];
    } else {
      colData = Array.from({ length: this.props.columns }, (_, i) => i) as ColDataT[];
    }
    // Simulates the behavior of createIterable in @deck.gl/core
    // Although this layer does not iterate over data directly
    // @ts-expect-error will be populated in the for loop
    const datum: CellData<ColDataT, RowDataT> = {};
    const objectInfo = {
      index: -1,
      data,
      target: [],
    };
    for (let rowIndex = 0; rowIndex < rowData.length; rowIndex++) {
      datum.row = rowData[rowIndex]!;
      datum.rowIndex = rowIndex;
      for (let colIndex = 0; colIndex < colData.length; colIndex++) {
        datum.column = colData[colIndex]!;
        datum.columnIndex = colIndex;
        attribute.value![++objectInfo.index] = getValue(datum, objectInfo);
      }
    }
  }
}
