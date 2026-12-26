import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REBUG_SCHEMA_VERSION, packRebugBundle, type RebugBundle } from '@rebug/protocol';
import { createCliProgram } from '../src/index.js';

function createTempBundle(): RebugBundle {
  const snap = {
    id: 'chk_1',
    baseSeq: 0,
    url: 'http://localhost:5173/bb01',
    viewport: { width: 1280, height: 720 },
    userAgent: 'Chrome',
    locale: 'zh-CN',
    timezone: 'Asia/Shanghai',
    localStorage: {},
    sessionStorage: {},
    cookies: [],
  };
  return {
    manifest: {
      schemaVersion: REBUG_SCHEMA_VERSION,
      bundleId: 'cli_test_001',
      title: 'CLI Inspect Test',
      createdAt: '2026-12-25T12:00:00.000Z',
      capturedBy: 'extension',
      toolVersion: '0.1.0',
      siteOrigin: 'http://localhost:5173',
      actionCount: 1,
      networkCount: 2,
      diagnosticCount: 0,
      inversionCount: 1,
      sanitized: true,
      warnings: [],
    },
    snapshot: snap,
    checkpoints: [snap],
    actions: [
      {
        id: 'act_1',
        seq: 1,
        perfTime: 50,
        wallTime: 1700000000050,
        type: 'click',
        url: 'http://localhost:5173/bb01',
      },
    ],
    network: [],
    diagnostics: [],
    causalGraph: {
      actionTriggers: [],
      responseOrderEdges: [
        { beforeRequestId: 'r2', afterRequestId: 'r1', isInversion: true, overlapMs: 80, required: true },
      ],
      responseBeforeAction: [],
    },
    oracle: { kind: 'console-error', pattern: 'boom' },
    privacyReport: {
      sanitized: true,
      pseudonymized: true,
      totalReplacements: 2,
      hitsByCategory: { phone: 2 },
      hits: [],
    },
    blobs: {},
    screenshots: {},
  };
}

describe('@rebug/cli commands (inspect & init)', () => {
  it('inspects a .rebug archive in both human and --json formats', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rebug-cli-'));
    try {
      const file = join(dir, 'sample.rebug');
      await writeFile(file, await packRebugBundle(createTempBundle()));

      const jsonLines: string[] = [];
      const progJson = createCliProgram((t) => jsonLines.push(t));
      await progJson.parseAsync(['node', 'rebug', 'inspect', file, '--json']);

      const parsed = JSON.parse(jsonLines.join('\n')) as {
        manifest: { bundleId: string };
        inversions: Array<{ beforeRequestId: string }>;
      };
      expect(parsed.manifest.bundleId).toBe('cli_test_001');
      expect(parsed.inversions).toHaveLength(1);
      expect(parsed.inversions[0]?.beforeRequestId).toBe('r2');

      const humanLines: string[] = [];
      const progHuman = createCliProgram((t) => humanLines.push(t));
      await progHuman.parseAsync(['node', 'rebug', 'inspect', file]);
      expect(humanLines.join('\n')).toContain('CLI Inspect Test');
      expect(humanLines.join('\n')).toContain('REQUIRED');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('generates starter rebug.config.ts via `rebug init`', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rebug-init-'));
    try {
      const out: string[] = [];
      const prog = createCliProgram((t) => out.push(t));
      await prog.parseAsync(['node', 'rebug', 'init', '--dir', dir, '--yes', '--json']);

      const res = JSON.parse(out.join('\n')) as { created: boolean; path: string };
      expect(res.created).toBe(true);
      const content = await readFile(res.path, 'utf8');
      expect(content).toContain('ignoreQueryParams');
      expect(content).toContain('pseudonymize: true');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
