import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const names = ['protocol', 'privacy', 'capture-core', 'sdk', 'engine', 'codegen', 'server', 'cli'];
const manifest = (path) => JSON.parse(readFileSync(path, 'utf8'));
const version = manifest('package.json').version;
const tag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : undefined;
const destination = resolve('artifacts/npm');
if (!process.env.npm_execpath?.includes('pnpm')) throw Error('Run pnpm pack:release');
if (tag && tag !== 'v' + version) throw Error('Tag and workspace version differ');
for (const path of [
  'apps/studio-desktop/src-tauri/tauri.conf.json',
  'packages/extension/package.json',
]) {
  if (manifest(path).version !== version) throw Error('Version mismatch: ' + path);
}
mkdirSync(destination, { recursive: true });
for (const name of names) {
  const cwd = resolve('packages', name);
  const pkg = manifest(resolve(cwd, 'package.json'));
  if (pkg.private || pkg.name !== '@rebug/' + name || pkg.version !== version)
    throw Error('Unexpected package: ' + name);
  execFileSync(
    process.execPath,
    [process.env.npm_execpath, 'pack', '--pack-destination', destination],
    { cwd, windowsHide: true, stdio: 'inherit' },
  );
  const file = resolve(destination, 'rebug-' + name + '-' + version + '.tgz');
  const contents = execFileSync('tar', ['-tzf', file], { encoding: 'utf8', windowsHide: true })
    .trim()
    .split(/\r?\n/);
  if (
    !contents.includes('package/' + pkg.main.replace(/^\.\//, '')) ||
    contents.some((p) => !/^package\/(dist\/|package\.json$|README|LICENSE)/i.test(p))
  )
    throw Error('Unexpected files: ' + name);
  const packed = JSON.parse(
    execFileSync('tar', ['-xOf', file, 'package/package.json'], {
      encoding: 'utf8',
      windowsHide: true,
    }),
  );
  if (JSON.stringify(packed.dependencies ?? {}).includes('workspace:'))
    throw Error('Unresolved workspace reference: ' + name);
}
