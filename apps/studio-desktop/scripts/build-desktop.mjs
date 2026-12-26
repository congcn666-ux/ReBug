import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { resolve, join, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkReleaseFiles, encodedFlags } from './release-paths.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const tauri = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js');
const roots = [homedir(), resolve(app, '../..'), process.env.CARGO_HOME, process.env.RUSTUP_HOME]
  .filter(Boolean)
  .map((dir) => resolve(dir))
  .filter((dir) => dir !== parse(dir).root);
const args = process.argv.slice(2);
const targetArg = args.indexOf('--target');
const target = targetArg >= 0 ? args[targetArg + 1] : (process.env.CARGO_BUILD_TARGET ?? '');
const cargoDir = resolve(app, 'src-tauri', process.env.CARGO_TARGET_DIR ?? 'target');
const bin = process.platform === 'win32' ? 'rebug-studio.exe' : 'rebug-studio';

execFileSync(process.execPath, [tauri, 'build', ...args], {
  cwd: app,
  windowsHide: true,
  stdio: 'inherit',
  env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: encodedFlags(roots, process.env) },
});
checkReleaseFiles(
  [
    join(cargoDir, target, 'release', bin),
    join(app, 'src-tauri', 'engine'),
    resolve(app, '../studio-ui/dist'),
  ],
  roots,
);
console.log('Release executable and resources passed build path checks.');
