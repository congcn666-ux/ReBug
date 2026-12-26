import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export function chooseRecording(web: () => void, fail: (error: unknown) => void) {
  if (isTauri()) void invoke('pick_bundle').catch(fail);
  else web();
}

export function watchRecordings(
  importFiles: (files: File[]) => Promise<void>,
  fail: (error: unknown) => void,
) {
  if (!isTauri()) return;
  let disposed = false;
  let next = Promise.resolve();
  const drain = () => {
    next = next
      .then(async () => {
        while (!disposed) {
          const path = await invoke<string | null>('get_initial_bundle_path');
          if (!path || disposed) return;
          const bytes = await invoke<ArrayBuffer>('take_recording');
          await importFiles([new File([bytes], path.split(/[\\/]/).pop()!)]);
        }
      })
      .catch(fail);
  };
  const unlisten = listen('open-recording', drain);
  void unlisten.then(drain).catch(fail);
  return () => {
    disposed = true;
    void unlisten.then((stop) => stop()).catch(fail);
  };
}
