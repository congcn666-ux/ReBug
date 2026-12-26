import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: { server: 'server/index.ts', app: 'server/app.ts' },
  format: ['esm'],
  outDir: 'dist-server',
  dts: true,
  clean: true,
  sourcemap: true,
});
