import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const WIDGETS_DIR = dirname(fileURLToPath(import.meta.url));
const FORBIDDEN_WIDGET_REFERENCES = ['../../panels/lib/', '../../panels/panels/'] as const;

/** Returns source files under the widgets directory, excluding tests. */
function listWidgetSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    const stats = statSync(path);
    if (stats.isDirectory()) {
      return listWidgetSourceFiles(path);
    }
    if (!/\.(ts|tsx)$/.test(entry) || /\.test\.(ts|tsx)$/.test(entry)) {
      return [];
    }
    return [path];
  });
}

describe('widgets import boundary', () => {
  it('provides every required community widget peer from the published package', () => {
    const manifest = JSON.parse(
      readFileSync(join(WIDGETS_DIR, '../../../../package.json'), 'utf8'),
    );
    const lockfile = JSON.parse(
      readFileSync(join(WIDGETS_DIR, '../../../../../../package-lock.json'), 'utf8'),
    );
    const widgets =
      lockfile.packages['packages/tracevis/node_modules/@deck.gl-community/widgets'] ??
      lockfile.packages['node_modules/@deck.gl-community/widgets'];
    expect(widgets).toBeDefined();
    expect(widgets.version).toBe(manifest.dependencies['@deck.gl-community/widgets']);

    const missingPeers = Object.keys(widgets.peerDependencies).filter(
      (name) =>
        !widgets.peerDependenciesMeta?.[name]?.optional &&
        !Object.hasOwn(manifest.dependencies, name),
    );
    expect(missingPeers).toEqual([]);
  });

  it('pins both luma adapters to the published core dependency version', () => {
    const manifest = JSON.parse(
      readFileSync(join(WIDGETS_DIR, '../../../../package.json'), 'utf8'),
    );
    const coreVersion = manifest.dependencies['@luma.gl/core'];
    expect(coreVersion).toBeDefined();
    expect(manifest.dependencies['@luma.gl/webgl']).toBe(coreVersion);
    expect(manifest.dependencies['@luma.gl/webgpu']).toBe(coreVersion);
  });

  it('keeps widgets on the panels module boundary', () => {
    const violations = listWidgetSourceFiles(WIDGETS_DIR).flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      return FORBIDDEN_WIDGET_REFERENCES.filter((reference) => source.includes(reference)).map(
        (reference) => `${path}: ${reference}`,
      );
    });

    expect(violations).toEqual([]);
  });
});
