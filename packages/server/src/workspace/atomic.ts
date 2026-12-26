import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';

const queues = new Map<string, Promise<void>>();

// Instances sharing a workspace must serialize the whole read/modify/write operation.
export async function exclusive<T>(root: string, task: () => Promise<T>): Promise<T> {
  const key = process.platform === 'win32' ? root.toLowerCase() : root;
  const previous = queues.get(key) ?? Promise.resolve();
  const result = previous.then(task);
  const tail = result.then(
    () => {},
    () => {},
  );
  queues.set(key, tail);
  try {
    return await result;
  } finally {
    if (queues.get(key) === tail) queues.delete(key);
  }
}

export async function atomicWrite(path: string, data: Uint8Array | string) {
  const temp = path + '.' + randomUUID() + '.tmp';
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temp, path);
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}

export function writeJson(path: string, value: unknown) {
  return atomicWrite(path, JSON.stringify(value, null, 2) + '\n');
}

export async function ensureJson(path: string, initial: unknown) {
  try {
    await fs.access(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    await writeJson(path, initial);
  }
}
