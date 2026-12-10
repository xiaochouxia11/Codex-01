// deck.gl
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

export default `\
#version 300 es
#define SHADER_NAME matrix-2d-layer-vertex-shader

in vec2 positions;
in float instanceValues;

uniform sampler2D colorRange;

out vec4 vColor;
out vec2 uv;

vec4 interp(float value, vec2 domain, sampler2D range) {
  float r = (value - domain.x) / (domain.y - domain.x);
  return texture(range, vec2(r, 0.5));
}

void main(void) {

  if (isnan(instanceValues) || instanceValues < matrix2d.colorDomain.z || instanceValues > matrix2d.colorDomain.w) {
    gl_Position = vec4(0.);
    return;
  }
  float rowIndex = floor(float(gl_InstanceID) / matrix2d.numColumns);
  float colIndex = float(gl_InstanceID) - rowIndex * matrix2d.numColumns;

  // gapSize in world units
  vec2 gapSize = matrix2d.gapSize;
  if (matrix2d.gapUnits == UNIT_PIXELS) {
    gapSize = project_pixel_size(gapSize) / project.commonUnitsPerWorldUnit.xy;
  }
  vec3 pos = vec3(matrix2d.cellSize.x * colIndex, matrix2d.cellSize.y * rowIndex, 0.0);

  geometry.worldPosition = pos;
  geometry.uv = positions;
  geometry.pickingColor = picking_getPickingColorFromInstanceID();

  vec3 offset = vec3(positions * matrix2d.cellSize + (0.5 - positions) * gapSize, 0.0);
  gl_Position = project_position_to_clipspace(pos + offset, vec3(0.0), vec3(0.0), geometry.position);
  picking_setPickingAttribute(gl_Position.z / gl_Position.w);

  // Color
  vColor = interp(instanceValues, matrix2d.colorDomain.xy, colorRange);
  vColor.a *= layer.opacity;
  picking_setPickingColor(geometry.pickingColor);

  uv = positions;
}
`;
