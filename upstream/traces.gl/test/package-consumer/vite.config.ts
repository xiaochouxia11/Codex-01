import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    {
      name: 'assert-unused-panel-editor-is-tree-shaken',
      /** Shared panel primitives must not pull the unused upstream code editor into bundles. */
      generateBundle(_options, bundle) {
        for (const output of Object.values(bundle)) {
          if (
            output.type === 'chunk' &&
            Object.keys(output.modules).some((id) => /[/\\]monaco-editor[/\\]/.test(id))
          ) {
            this.error('Importing shared panel primitives bundled the unused Monaco editor.');
          }
        }
      },
    },
  ],
  build: {
    lib: {
      entry: 'src/index.ts',
      fileName: 'consumer',
      formats: ['es'],
    },
  },
});
