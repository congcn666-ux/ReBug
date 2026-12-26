import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { encodedFlags, checkReleaseFiles } from '../scripts/release-paths.mjs';

const root = ['Q:', 'Build Space', 'QA Runner'].join('\\');

it('retains existing Cargo flags and keeps each mapping, including spaces, in a single argument', () => {
  const child = root + '\\checkout';
  expect(encodedFlags([child, root, root], { RUSTFLAGS: '-C opt-level=3' }).split('\x1f')).toEqual([
    '-C',
    'opt-level=3',
    '--remap-path-prefix=' + root + '=/rebug-build',
    '--remap-path-prefix=' + child + '=/rebug-build',
  ]);
  const original = '-C\x1flink-arg=a b';
  expect(encodedFlags([root], { RUSTFLAGS: '-g', CARGO_ENCODED_RUSTFLAGS: original })).toBe(
    original + '\x1f--remap-path-prefix=' + root + '=/rebug-build',
  );
});

it('rejects host paths in nested release files without echoing private content', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rebug-paths-'));
  try {
    await mkdir(join(dir, 'assets'));
    const file = join(dir, 'assets', 'payload');
    for (const value of [root, root.replaceAll('\\', '/'), root.replaceAll('\\', '\\\\')]) {
      for (const encoding of ['utf8', 'utf16le'] as const) {
        await writeFile(file, Buffer.from('\0' + value + '\\lib.rs\0', encoding));
        expect(() => checkReleaseFiles([dir], [root])).toThrow(
          /^Build-machine path found in release payload\. Do not distribute\.$/,
        );
      }
    }
    await writeFile(file, '/rebug-build/crate/lib.rs');
    expect(() => checkReleaseFiles([dir], [root])).not.toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
