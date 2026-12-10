import { BlockLayer as CommunityBlockLayer } from '@deck.gl-community/infovis-layers';

export type { BlockLayerProps } from '@deck.gl-community/infovis-layers';

/**
 * Published community BlockLayer with the WebGL2 compatibility fixes needed by deck.gl 9.4.
 *
 * Keep rendering, attributes, and dense-block controls upstream. The 9.4.0 shader still expects
 * deck.gl's removed implicit picking buffer and expands negative sizes in the wrong direction.
 * These small shader corrections can be removed when the upstream fixes are released.
 */
export class BlockLayer<DataT = any, ExtraPropsT extends {} = {}> extends CommunityBlockLayer<
  DataT,
  ExtraPropsT
> {
  static override layerName = 'BlockLayer';

  /** Applies the compatibility corrections to the published shader, preserving extensions. */
  override getShaders() {
    const shaders = super.getShaders();
    let vertexShader = replaceShaderSnippet(shaders.vs, 'in vec3 instancePickingColors;', '');
    vertexShader = replaceShaderSnippet(
      vertexShader,
      'geometry.pickingColor = instancePickingColors;',
      'geometry.pickingColor = picking_getPickingColorFromInstanceID();',
    );
    vertexShader = replaceShaderSnippet(
      vertexShader,
      'vec2 strokePadding = vec2(lineWidth * blockLayer.strokeOffset);',
      `vec2 strokeDirection = vec2(pixelSize.x < 0.0 ? -1.0 : 1.0, pixelSize.y < 0.0 ? -1.0 : 1.0);
  vec2 strokePadding = strokeDirection * lineWidth * blockLayer.strokeOffset;`,
    );
    vertexShader = replaceShaderSnippet(
      vertexShader,
      'size = pixelSize;',
      'size = abs(pixelSize);',
    );
    return { ...shaders, vs: vertexShader };
  }
}

/** Fails visibly if a later upstream shader needs this pinned-version adapter to be reviewed. */
function replaceShaderSnippet(shader: string, original: string, replacement: string): string {
  const offset = shader.indexOf(original);
  if (offset < 0 || shader.indexOf(original, offset + original.length) >= 0) {
    throw new Error(
      'The community BlockLayer shader changed; review the 9.4 compatibility adapter.',
    );
  }
  return shader.replace(original, replacement);
}
