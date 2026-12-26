import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

export function cliDependencies() {
  const visited = new Set<string>();
  const native = new Set<string>();
  function scan(dir: string, name: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) scan(join(dir, entry.name), name);
      else if (entry.name === 'binding.gyp' || entry.name.endsWith('.node')) native.add(name);
    }
  }
  function visit(dir: string) {
    dir = realpathSync(dir);
    if (visited.has(dir)) return;
    visited.add(dir);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    scan(dir, pkg.name);
    if (
      pkg.gypfile ||
      /node-gyp|node-pre-gyp|prebuild-install/.test(
        [pkg.scripts?.install, pkg.scripts?.postinstall].join(' '),
      )
    )
      native.add(pkg.name);
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
      let current = dir;
      while (
        !existsSync(join(current, 'node_modules', dep, 'package.json')) &&
        dirname(current) !== current
      )
        current = dirname(current);
      if (current === dirname(current)) {
        if (dep in (pkg.optionalDependencies ?? {})) continue;
        throw Error('Missing dependency ' + dep);
      }
      visit(join(current, 'node_modules', dep));
    }
  }
  visit(join(root, 'packages/cli'));
  return { packages: visited.size, native: [...native] };
}

export function windowsInstallers() {
  const base = resolve(root, 'apps/studio-desktop/src-tauri');
  const { version } = JSON.parse(readFileSync(join(base, 'tauri.conf.json'), 'utf8'));
  const sizes: Record<string, number> = {};
  for (const type of ['msi', 'nsis']) {
    const dir = join(base, 'target/release/bundle', type);
    const files = readdirSync(dir).filter(
      (name) =>
        name.includes('_' + version + '_') && name.endsWith(type === 'msi' ? '.msi' : '-setup.exe'),
    );
    if (!files.length) throw Error('Build Studio first: missing ' + type);
    for (const file of files) sizes[file] = statSync(join(dir, file)).size;
  }
  return sizes;
}
