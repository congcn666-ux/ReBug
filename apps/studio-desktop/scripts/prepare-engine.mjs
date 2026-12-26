import { build } from 'esbuild';
import { cp, mkdir, realpath, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, 'src-tauri/engine');
const server = resolve(root, '../../packages/server/dist/main.mjs');
const runtime = ['playwright', 'playwright-core', 'jiti', 'prettier'];
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await build({
  entryPoints: [server],
  outdir: output,
  entryNames: 'main',
  outExtension: { '.js': '.mjs' },
  splitting: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  bundle: true,
  external: runtime,
  banner: {
    js: "import { createRequire as rebugRequire } from 'node:module'; const require = rebugRequire(import.meta.url);",
  },
});
const engine = createRequire(resolve(root, '../../packages/engine/package.json'));
const modules = {
  playwright: engine,
  'playwright-core': createRequire(engine.resolve('playwright')),
  jiti: engine,
  prettier: createRequire(resolve(root, '../../packages/codegen/package.json')),
};
for (const name of runtime) {
  const source = await realpath(dirname(modules[name].resolve(name + '/package.json')));
  await cp(source, join(output, 'node_modules', name), {
    recursive: true,
    // pnpm's command shims contain absolute build paths on Unix.
    filter: (path) => basename(path) !== '.bin',
  });
}
