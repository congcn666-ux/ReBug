import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import open from 'open';
import { FileWorkspaceStore, startEngineServer } from '@rebug/server';

export interface StudioCommandOptions {
  web?: boolean;
  port?: number;
  open?: boolean;
}

async function desktopPath() {
  const paths = [process.env.REBUG_DESKTOP_PATH];
  if (process.platform === 'win32') {
    for (const parent of [process.env.LOCALAPPDATA, process.env.ProgramFiles]) {
      if (parent) paths.push(join(parent, 'ReBug Studio', 'rebug-studio.exe'));
    }
  } else if (process.platform === 'darwin') {
    paths.push('/Applications/ReBug Studio.app/Contents/MacOS/rebug-studio');
  } else paths.push('/usr/bin/rebug-studio', '/usr/local/bin/rebug-studio');
  for (const path of paths) {
    if (!path) continue;
    try {
      await access(path);
      return path;
    } catch {
      continue;
    }
  }
}

export async function runStudioCommand(
  file?: string,
  options: StudioCommandOptions = {},
  writeOut: (text: string) => void = console.log,
) {
  if (
    options.port !== undefined &&
    (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535)
  )
    throw new Error('Port must be between 1 and 65535');
  if (!options.web && options.open !== false && !options.port) {
    const path = await desktopPath();
    if (path) {
      const child = spawn(path, file ? [resolve(file)] : [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      await once(child, 'spawn');
      child.unref();
      return;
    }
  }
  const studioDir = fileURLToPath(new URL('./studio/', import.meta.url));
  await access(join(studioDir, 'index.html'));
  const store = new FileWorkspaceStore();
  const initialBundleId = file
    ? (await store.importBundle(await readFile(resolve(file)))).id
    : undefined;
  const service = await startEngineServer({
    studioDir,
    store,
    initialBundleId,
    studioPort: options.port,
  });
  const url = service.studioUrl!;
  writeOut('ReBug Studio ' + url);
  if (options.open !== false) {
    try {
      await open(url);
    } catch {
      writeOut('Open the single-use URL above in your browser.');
    }
  }
  return service;
}
