import { cp } from 'node:fs/promises';
await cp(
  new URL('../../../apps/studio-ui/dist/', import.meta.url),
  new URL('../dist/studio/', import.meta.url),
  { recursive: true },
);
