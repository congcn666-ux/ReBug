import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Use Cargo's unit separator so a profile or checkout name can contain spaces.
// rustc applies the last matching prefix, so put the most specific root last.
export function encodedFlags(roots, env) {
  const previous =
    env.CARGO_ENCODED_RUSTFLAGS ?? (env.RUSTFLAGS ?? '').split(/\s+/).filter(Boolean).join('\x1f');
  const mapped = [...new Set(roots)]
    .sort((a, b) => a.length - b.length)
    .map((root) => '--remap-path-prefix=' + root + '=/rebug-build');
  return [previous, ...mapped].filter(Boolean).join('\x1f');
}

export function checkReleaseFiles(paths, roots) {
  const needles = [];
  for (const root of new Set(roots)) {
    for (const text of new Set([root, root.replaceAll('\\', '/'), root.replaceAll('\\', '\\\\')])) {
      needles.push(Buffer.from(text), Buffer.from(text, 'utf16le'));
    }
  }
  function check(path) {
    if (statSync(path).isDirectory()) {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) throw Error('Unexpected link in packaged resources');
        check(join(path, entry.name));
      }
      return;
    }
    const bytes = readFileSync(path);
    if (needles.some((n) => bytes.includes(n))) {
      throw Error('Build-machine path found in release payload. Do not distribute.');
    }
  }
  paths.forEach(check);
}
