// deck.gl
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import { Texture } from '@luma.gl/core';

import type { ShaderModule } from '@luma.gl/shadertools';

const uniformBlockGLSL = /* glsl */ `\
uniform matrix2DUniforms {
  float numColumns;
  highp int gapUnits;
  vec2 cellSize;
  vec2 gapSize;
  vec4 colorDomain;
} matrix2d;
`;

export type Matrix2DProps = {
  colorRange: Texture;
  numColumns: number;
  gapUnits: number;
  cellSize: [number, number];
  gapSize: [number, number];
  /** [minValue, maxValue, minCutoff, maxCutoff] */
  colorDomain: [number, number, number, number];
};

export const matrix2DUniforms = {
  name: 'matrix2D',
  vs: uniformBlockGLSL,
  fs: uniformBlockGLSL,
  uniformTypes: {
    numColumns: 'f32',
    gapUnits: 'i32',
    cellSize: 'vec2<f32>',
    gapSize: 'vec2<f32>',
    colorDomain: 'vec4<f32>',
  },
} as const satisfies ShaderModule<Matrix2DProps>;
