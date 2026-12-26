import { serve } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { createBugBenchApp, type BugBenchServerOptions } from './app.js';

export interface StartedBugBenchServer {
  url: string;
  port: number;
  close: () => Promise<void>;
}

export async function startBugBenchServer(
  options: BugBenchServerOptions & { port?: number; hostname?: string } = {},
): Promise<StartedBugBenchServer> {
  const app = createBugBenchApp(options);
  const hostname = options.hostname ?? '127.0.0.1';
  const port = options.port ?? 4174;

  return new Promise((resolvePromise) => {
    const server = serve({ fetch: app.fetch, hostname, port }, (info: AddressInfo) => {
      resolvePromise({
        url: `http://${hostname}:${info.port}`,
        port: info.port,
        close: () =>
          new Promise<void>((res, rej) => {
            server.close((err) => (err ? rej(err) : res()));
          }),
      });
    });
  });
}

// Direct CLI entrypoint when invoked via `tsx server/index.ts`
const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('server\\index.ts') ||
    process.argv[1].endsWith('server/index.ts') ||
    process.argv[1].endsWith('server.mjs'));

if (isDirectRun) {
  const port = Number(process.env.BUGBENCH_PORT ?? 4174);
  void startBugBenchServer({ port }).then(({ url }) => {
    console.log(`[BugBench API] listening at ${url}`);
  });
}
