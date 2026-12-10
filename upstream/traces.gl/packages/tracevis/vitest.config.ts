import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'happy-dom',
    setupFiles: ['./vitest.setup.ts'],
    server: {
      // The published community package uses bundler-resolved shader imports.
      deps: { inline: ['@deck.gl-community/infovis-layers'] },
    },
  },
});
