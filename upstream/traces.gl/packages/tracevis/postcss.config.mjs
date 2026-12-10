import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export default {
  plugins: {
    'postcss-import': { resolve: resolveStyleImport },
    tailwindcss: {},
  },
};

/** Resolves exported package styles without assuming npm's dependency-hoisting layout. */
function resolveStyleImport(id, basedir) {
  return isAbsolute(id) || id.startsWith('.')
    ? resolve(basedir, id)
    : fileURLToPath(import.meta.resolve(id));
}
