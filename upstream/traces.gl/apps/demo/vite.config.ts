/// <reference types="vitest/config" />

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const demoIndexPath = fileURLToPath(new URL('./index.html', import.meta.url));
const liveExamplePath = fileURLToPath(new URL('./live.html', import.meta.url));
const tracevisSourceRoot = new URL('../../packages/tracevis/src/', import.meta.url);

// Resolve every public entrypoint to source so independently authored demo apps do not depend on
// stale dist output or accidentally load a second copy of traces.gl classes.
const tracevisSourceEntries = {
  'traces.gl/automation': 'community/automation/index.ts',
  'traces.gl/trace-layers': 'community/trace-layers/index.ts',
  'traces.gl/trace-layers/layers': 'community/trace-layers/layers/index.tsx',
  'traces.gl/trace-layers/trace': 'community/trace-layers/trace/index.ts',
  'traces.gl/trace-layers/loaders': 'community/trace-layers/loaders/index.ts',
  'traces.gl/trace-layers/react': 'community/trace-layers/react/index.ts',
  'traces.gl/arrow-utils': 'community/trace-layers/arrow-utils/index.ts',
  'traces.gl/infovis-layers': 'community/infovis-layers/index.ts',
  'traces.gl/panels': 'community/panels/index.ts',
  'traces.gl/widgets': 'community/widgets/index.ts',
  'traces.gl/webmcp': 'community/webmcp/index.ts',
  'traces.gl/styles.css': 'styles.css',
};

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: Object.entries(tracevisSourceEntries).map(([entrypoint, sourcePath]) => ({
      find: new RegExp(`^${entrypoint.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      replacement: fileURLToPath(new URL(sourcePath, tracevisSourceRoot)),
    })),
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        index: demoIndexPath,
        live: liveExamplePath,
      },
    },
  },
  test: {
    environment: 'happy-dom',
    server: {
      // Use the same shader resolution as the production Vite build.
      deps: { inline: ['@deck.gl-community/infovis-layers'] },
    },
  },
});
