# Matrix2DLayer

This layer renders a matrix of rectangular cells, each colored based on a numeric value.
It works similar to deck.gl's `GridCellLayer`, but aggressively optimized targeting non-geospatial use cases for performance and ease of use.

Unlike most deck.gl layers, this layer does not require a `data` prop. The user specifies the `rows` and `columns` props and the coordinate of each cell is automatically calculated.

## Example

```ts
import {Matrix2DLayer, Matrix2DLayerPickingInfo} from '@deck.gl/infovis-layers';

const table = [
  {
    company: 'A',
    revenue: {2000: 150000, 2001: 237000, ..., 2024: 3500000}
  },
  ...
] satisfies {
  company: string;
  revenue: Record<string, number>;
}[];

new Matrix2DLayer({
  id: 'matrix-2d',

  rows: table.length, // equivalent of [0, 1, 2, ... n - 1]
  columns: Object.keys(table[0].revenue), // ['2000', '2001', ..., '2024']
  getValue: ({row, column}) => table[row].revenue[column],

  size: 40,
  gap: 2,
  colorDomain: [0, 100],
  colorScaleType: 'quantize',
  colorCutoff: null,
  colorRange: [ [255, 255, 178], [254, 178, 76], [189, 0, 38] ],

  pickable: true,
  onClick: (info: Matrix2DLayerPickingInfo) => {
    if (info.object) {
      const {row, column} = info.object;
      // Do something
    }
  }
});
```

## Properties

- **rows** (`number | (string | number)[]`, _required_)
  Number of rows, or explicit array of row identifiers.

- **columns** (`number | (string | number)[]`, _required_)
  Number of columns, or explicit array of column identifiers.

- **size** (`number | [number, number]`, _default: 10_)
  Size of each cell in world coordinates. Can be a single number or `[width, height]`.

- **gap** (`number | [number, number]`, _default: 0_)
  Gap between cells. Can be a single number or `[xGap, yGap]`.

- **getValue** (`Accessor<{row: number|string, column: number|string}, number>`, _default: 0_)
  Function returning the numeric value for each cell. This value is used for color mapping. If `undefined` is returned, the cell is skipped during render.

- **colorRange** (`Color[]`, _default: 6-class YlOrRd from ColorBrewer_)
  Array of RGBA colors used for mapping values.

- **colorScaleType** (`ScaleType`, _default: 'quantize'_)
  The type of scale used to map values to the `colorRange`. One of `'quantize' | 'quantile' | 'linear'`.

- **colorDomain** (`[number, number] | null`, _default: null_)
  Domain of input values for color scaling. If `null`, it is automatically calculated from the data.

- **colorCutoff** (`[number, number] | null`, _default: null_)
  Optional cutoff range. Values outside this range will not be rendered.

## Future plans

This layer may adopt a tile-based approach to cull cells that are outside of the current viewport. All cells in a "tile" occupy an adjacent block in the attribute buffer and can be drawn with one call. When implemented, this layer can achieve an "infinite scroll" effect by populating attributes on-demand.
