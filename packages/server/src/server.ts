import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { z } from 'zod';
import { createAdaptorServer } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createNodeWebSocket } from '@hono/node-ws';
import { Hono } from 'hono';
import { validator } from 'hono/validator';
import { RunManager, runInput, type RunInput } from './runs.js';
import { HTTPException } from 'hono/http-exception';
import { bodyLimit } from 'hono/body-limit';
import type { GeneratedTestFile } from '@rebug/codegen';
import { RebugArchiveError, unpackRebugBundle } from '@rebug/protocol';
import { FileWorkspaceStore } from './workspace/index.js';

const zRunId = z.string().uuid();

export interface ServerOptions {
  store?: FileWorkspaceStore;
  allowedOrigins?: string[];
  studioDir?: string;
  studioPort?: number;
  initialBundleId?: string;
}

function buildApp(
  store: FileWorkspaceStore,
  token: string,
  origins: Set<string>,
  options: ServerOptions,
) {
  const app = new Hono();
  const socket = createNodeWebSocket({ app });
  const manager = new RunManager(store);
  const validate = validator('json', (data: RunInput) => runInput.parse(data));
  const expected = Buffer.from('Bearer ' + token);
  let localOrigin = '';
  let ticket = options.studioDir ? randomBytes(32).toString('hex') : undefined;
  function initialize(origin: string) {
    localOrigin = origin;
    origins.add(origin);
    return ticket ? origin + '/#launch=' + ticket : undefined;
  }
  if (options.studioDir) {
    app.use('*', async (c, next) => {
      if (c.req.header('Host') !== new URL(localOrigin).host) return c.body(null, 403);
      c.header('X-Frame-Options', 'DENY');
      c.header('Referrer-Policy', 'no-referrer');
      c.header(
        'Content-Security-Policy',
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' " +
          localOrigin.replace('http:', 'ws:'),
      );
      await next();
    });
    const serve = serveStatic({ root: options.studioDir });
    app.get('/', serve);
    app.get('/assets/*', serve);
    app.post('/studio/session', async (c) => {
      if (c.req.header('Origin') !== localOrigin) return c.body(null, 403);
      const value = await c.req.text();
      if (!ticket || value !== ticket) return c.body(null, 401);
      ticket = undefined;
      c.header('Cache-Control', 'no-store');
      return c.json({ token, initialBundleId: options.initialBundleId });
    });
  }
  app.use('*', async (c, next) => {
    const origin = c.req.header('Origin');
    const ws = c.req.path.startsWith('/ws/');
    const preflight =
      !ws && c.req.method === 'OPTIONS' && c.req.header('Access-Control-Request-Method');
    const provided = Buffer.from(
      c.req.header('Authorization') ?? (ws ? 'Bearer ' + (c.req.query('token') ?? '') : ''),
    );
    if (
      !preflight &&
      (provided.length !== expected.length || !timingSafeEqual(provided, expected))
    ) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    if (!origin || !origins.has(origin)) return c.json({ error: 'Forbidden origin' }, 403);
    if (!ws) {
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Vary', 'Origin');
      c.header('Cache-Control', 'no-store');
      if (preflight) {
        c.header('Access-Control-Allow-Methods', 'GET,POST,DELETE');
        c.header('Access-Control-Allow-Headers', 'Authorization,Content-Type');
        return c.body(null, 204);
      }
    }
    await next();
  });
  app.use('/api/*', bodyLimit({ maxSize: 64 * 1024 * 1024 }));
  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    if (err.message === 'Bundle not found' || err.message === 'Minimized bundle not found')
      return c.json({ error: err.message }, 404);
    if (err instanceof RebugArchiveError || err instanceof SyntaxError || err.name === 'ZodError') {
      return c.json({ error: 'Invalid input' }, 400);
    }
    return c.json({ error: 'Engine request failed' }, 500);
  });
  const routes = app
    .get('/api/bundles', async (c) => c.json(await store.listBundles()))
    .post('/api/bundles/list', async (c) => c.json(await store.listBundles()))
    .post('/api/bundles/:id/minimized', async (c) => {
      const bundle = await unpackRebugBundle(await store.readBundle(c.req.param('id'), true));
      return c.json({ actions: bundle.actions, edges: bundle.causalGraph.responseOrderEdges });
    })
    .post('/api/bundles/:id/promote', async (c) => {
      const bytes = await store.readBundle(c.req.param('id'), true);
      const { manifest } = await unpackRebugBundle(bytes);
      return c.json(
        await store.importBundle(bytes, (manifest.title || manifest.bundleId) + ' · Minimized'),
        201,
      );
    })
    .post('/api/bundles', async (c) => {
      const data = new Uint8Array(await c.req.arrayBuffer());
      return c.json(await store.importBundle(data, c.req.query('name')), 201);
    })
    .delete('/api/bundles/:id', async (c) => {
      await store.deleteBundle(c.req.param('id'));
      return c.json({ deleted: true });
    })
    .delete('/api/bundles', async (c) => {
      const id = c.req.query('id');
      if (!id) throw new HTTPException(400, { message: 'Missing id' });
      await store.deleteBundle(id);
      return c.json({ deleted: true });
    })
    .on(['GET', 'POST'], '/api/bundles/:id/detail', async (c) => {
      const bytes = await store.readBundle(c.req.param('id'), c.req.query('minimized') === 'true');
      const { screenshots, ...detail } = await unpackRebugBundle(bytes, { hydrateBlobs: true });
      return c.json({
        ...detail,
        screenshots: Object.fromEntries(
          Object.entries(screenshots).map(([key, image]) => [
            key,
            Buffer.from(image).toString('base64'),
          ]),
        ),
      });
    })
    .post('/api/runs/replay', validate, async (c) =>
      c.json(await manager.start('replay', c.req.valid('json')), 202),
    )
    .post('/api/runs/minimize', validate, async (c) =>
      c.json(await manager.start('minimize', c.req.valid('json')), 202),
    )
    .post('/api/runs/verify', validate, async (c) =>
      c.json(await manager.start('verify', c.req.valid('json')), 202),
    )
    .post('/api/runs/:id/cancel', (c) => c.json({ cancelled: manager.cancel(c.req.param('id')) }))
    .post('/api/runs/:id/summary', async (c) => {
      const id = c.req.param('id');
      if (!zRunId.safeParse(id).success)
        throw new HTTPException(400, { message: 'Invalid run ID' });
      try {
        return c.json(await store.getRun(id));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          throw new HTTPException(404, { message: 'Run not found' });
        throw error;
      }
    })
    .post('/api/runs/:id/screenshot/:kind', async (c) => {
      const kind = c.req.param('kind');
      if (kind !== 'original' && kind !== 'final')
        throw new HTTPException(400, { message: 'Invalid screenshot' });
      const png = await store.readScreenshot(c.req.param('id'), kind);
      if (!png) throw new HTTPException(404, { message: 'Screenshot not found' });
      return c.json({ image: png.toString('base64') });
    })
    .get(
      '/ws/runs/:id',
      socket.upgradeWebSocket((c) => {
        const id = c.req.param('id')!;
        const cursor = c.req.query('after');
        let unsubscribe: (() => void) | undefined;
        return {
          onOpen(_, ws) {
            // Preserve the original raw event stream for clients that omit the cursor.
            const after = Number(cursor ?? 0);
            if (
              !Number.isSafeInteger(after) ||
              after < 0 ||
              (cursor !== undefined && String(after) !== cursor)
            ) {
              ws.close(1008, 'Invalid cursor');
              return;
            }
            unsubscribe = manager.subscribe(
              id,
              (data, sequence) => {
                ws.send(cursor === undefined ? data : `{"sequence":${sequence},"event":${data}}`);
              },
              after,
            );
            if (!unsubscribe) ws.close(1008, 'Unknown run or cursor');
          },
          onClose() {
            unsubscribe?.();
          },
          onError() {
            unsubscribe?.();
          },
        };
      }),
    )
    .post('/api/codegen', validate, async (c) => {
      const input = c.req.valid('json');
      const bytes = await store.readBundle(input.bundleId, input.minimized === true);
      const [bundle, { generatePlaywrightTest }] = await Promise.all([
        unpackRebugBundle(bytes, { hydrateBlobs: true }),
        import('@rebug/codegen'),
      ]);
      const generated: GeneratedTestFile = await generatePlaywrightTest(bundle, {
        mode: input.mode,
        targetBaseUrl: input.target,
      });
      return c.json(generated);
    });
  return { routes, socket, manager, initialize };
}
export type AppType = ReturnType<typeof buildApp>['routes'];

export async function startEngineServer(options: ServerOptions = {}) {
  const store = options.store ?? new FileWorkspaceStore();
  await store.init();
  const token = randomBytes(32).toString('hex');
  const origins = new Set([
    'http://tauri.localhost',
    'https://tauri.localhost',
    'tauri://localhost',
    ...(options.allowedOrigins ?? []),
  ]);
  const { routes, socket, manager, initialize } = buildApp(store, token, origins, options);
  const server = createAdaptorServer({ fetch: routes.fetch });
  socket.injectWebSocket(server);
  server.listen(options.studioDir ? (options.studioPort ?? 0) : 0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing loopback listener');
  const port = address.port;
  const url = 'http://127.0.0.1:' + port;
  const studioUrl = initialize(url);
  return {
    studioUrl,
    url,
    port,
    token,
    async close() {
      for (const client of socket.wss.clients) client.terminate();
      socket.wss.close();
      await manager.close();
      await new Promise<void>((done, reject) =>
        server.close((err) => (err ? reject(err) : done())),
      );
    },
  };
}
