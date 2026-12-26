import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { unpackRebugBundle, type EnvironmentSnapshot } from '@rebug/protocol';
import { CaptureSession, EpochRingBuffer, LogicalClock } from '../src/index.js';

function makeCheckpoint(id: string, baseSeq: number, url: string): EnvironmentSnapshot {
  return {
    id,
    baseSeq,
    url,
    viewport: { width: 1280, height: 720 },
    userAgent: 'TestAgent',
    locale: 'zh-CN',
    timezone: 'Asia/Shanghai',
    localStorage: { epoch: id },
    sessionStorage: {},
    cookies: [],
  };
}

describe('@rebug/capture-core EpochRingBuffer', () => {
  it('resizes around the latest event, keeps the active checkpoint and resolves pending requests', () => {
    const buf = new EpochRingBuffer({ windowMs: 120_000 });
    const url = 'https://example.test';
    for (const [seq, time] of [0, 20_000, 40_000, 60_000].entries()) {
      buf.startNewEpoch(makeCheckpoint('base' + seq, seq, url), time);
      buf.pushAction({
        id: 'a' + seq,
        type: 'click',
        url,
        seq: seq + 1,
        perfTime: time + 1,
        wallTime: 100_000 + time,
      });
    }
    buf.handleNetworkEvent({
      kind: 'net-start',
      id: 'pending',
      url,
      method: 'GET',
      resourceType: 'fetch',
      requestHeaders: {},
      startSeq: 5,
      startPerfTime: 71_000,
    });
    buf.setWindowMs(300_000);
    expect(buf.getSnapshotData().actions).toHaveLength(4);
    expect(() => buf.setWindowMs(NaN)).toThrow(RangeError);
    buf.setWindowMs(30_000);
    expect(buf.getSnapshotData()).toMatchObject({
      snapshot: { id: 'base2' },
      inFlightCount: 1,
      epochCount: 2,
    });
    expect(buf.getSnapshotData().actions.map((a) => a.id)).toEqual(['a2', 'a3']);
    buf.handleNetworkEvent({
      kind: 'net-end',
      id: 'pending',
      endSeq: 6,
      endPerfTime: 72_000,
      responseStatus: 200,
      responseHeaders: {},
    });
    expect(buf.getSnapshotData().network[0]).toMatchObject({ id: 'pending', durationMs: 1000 });
    buf.setWindowMs(120_000);
    expect(buf.getSnapshotData().actions).toHaveLength(2);
    buf.clear();
    buf.startNewEpoch(makeCheckpoint('fresh', 0, url), 0);
    buf.startNewEpoch(makeCheckpoint('fresh2', 1, url), 5_000);
    buf.setWindowMs(15_000);
    expect(buf.getSnapshotData().epochCount).toBe(2);
  });

  it('evicts old epochs over a 120s stream, advances consistent starting checkpoint, and preserves cross-window in-flight requests', () => {
    const buf = new EpochRingBuffer({
      windowMs: 60_000,
      epochDurationMs: 15_000,
      maxEvents: 500,
      inFlightTimeoutMs: 120_000,
    });

    let chkCounter = 0;
    const mkChk = (seq: number, step: number) => () =>
      makeCheckpoint(`chk_${++chkCounter}`, seq, `http://localhost:5173/step/${step}`);

    // Start a long-running cross-window request at t=5s (inside earliest epoch)
    buf.startNewEpoch(mkChk(0, 0)(), 0);
    buf.handleNetworkEvent({
      kind: 'net-start',
      id: 'req_cross_window',
      url: 'http://localhost:5173/api/slow',
      method: 'GET',
      resourceType: 'fetch',
      requestHeaders: {},
      startSeq: 1,
      startPerfTime: 5_000,
    });

    // Emit actions every 10s up to 120s
    let seq = 2;
    for (let t = 10_000; t <= 120_000; t += 10_000) {
      buf.pushAction(
        {
          id: `act_${t}`,
          seq: seq++,
          perfTime: t,
          wallTime: 1700000000000 + t,
          type: 'click',
          url: `http://localhost:5173/step/${t}`,
        },
        mkChk(seq, t),
      );
    }

    // Complete the cross-window request at t=115s (long after epoch 1 was evicted!)
    buf.handleNetworkEvent({
      kind: 'net-end',
      id: 'req_cross_window',
      endSeq: seq++,
      endPerfTime: 115_000,
      responseStatus: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: '{"slow":true}',
    });

    const snap = buf.getSnapshotData();

    // Early epochs (t=0..40s) must be evicted; starting checkpoint must have advanced
    expect(snap.snapshot).not.toBeNull();
    expect(snap.snapshot!.id).not.toBe('chk_1');
    expect(snap.actions.some((a) => a.id === 'act_10000')).toBe(false);
    expect(snap.actions.some((a) => a.id === 'act_120000')).toBe(true);

    // Cross-window request MUST still be retained!
    expect(snap.network).toHaveLength(1);
    expect(snap.network[0]?.id).toBe('req_cross_window');
    expect(snap.network[0]?.responseBody).toBe('{"slow":true}');
    expect(snap.inFlightCount).toBe(0);
  });
});

describe('@rebug/capture-core CaptureSession & L1 Password Protection', () => {
  it('masks password & data-rebug-mask inputs at L1 source so raw secrets never enter buffer, and exports a valid sanitized .rebug archive', async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <input data-testid="phone-input" type="text" />
        <input data-testid="pwd-input" type="password" />
        <input data-testid="secret-note" data-rebug-mask type="text" />
        <button data-testid="submit-btn">提交</button>
      </body></html>`,
      { url: 'http://localhost:5173/login' },
    );

    const win = dom.window as unknown as Window & typeof globalThis;
    const doc = dom.window.document;

    win.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ ok: true, phone: '13912345678' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const session = new CaptureSession({
      capturedBy: 'sdk',
      targetWindow: win,
      targetDocument: doc,
    });
    session.start();

    const phoneEl = doc.querySelector('[data-testid="phone-input"]') as HTMLInputElement;
    const pwdEl = doc.querySelector('[data-testid="pwd-input"]') as HTMLInputElement;
    const maskEl = doc.querySelector('[data-testid="secret-note"]') as HTMLInputElement;
    const btnEl = doc.querySelector('[data-testid="submit-btn"]') as HTMLButtonElement;

    phoneEl.value = '13912345678';
    phoneEl.dispatchEvent(new win.Event('input', { bubbles: true }));

    pwdEl.value = 'UltraSecretPass!999';
    pwdEl.dispatchEvent(new win.Event('input', { bubbles: true }));

    maskEl.value = 'TopSecretManualMask';
    maskEl.dispatchEvent(new win.Event('input', { bubbles: true }));

    btnEl.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    await win.fetch('/api/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '13912345678' }),
    });
    await new Promise((r) => setTimeout(r, 15));

    // Verify L1 protection BEFORE sanitization: raw password & masked field NEVER entered buffer!
    const rawBufferJson = JSON.stringify(session.buffer.getSnapshotData());
    expect(rawBufferJson).not.toContain('UltraSecretPass!999');
    expect(rawBufferJson).not.toContain('TopSecretManualMask');

    // Export sanitized .rebug archive and unpack it
    const { bytes, report } = await session.exportArchive({ title: 'Login test' });
    const unpacked = await unpackRebugBundle(bytes);

    expect(unpacked.manifest.sanitized).toBe(true);
    expect(unpacked.actions.length).toBe(4);
    expect(unpacked.network.length).toBe(1);
    expect(report.totalReplacements).toBeGreaterThan(0);

    const unpackedJson = JSON.stringify(unpacked);
    expect(unpackedJson).not.toContain('13912345678');
    expect(unpackedJson).not.toContain('UltraSecretPass!999');
    expect(unpackedJson).not.toContain('TopSecretManualMask');

    // Verify pause/stop cleanly detaches hooks
    session.pause();
    btnEl.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    expect(session.getStats().actionCount).toBe(4);
    session.stop();
    expect(session.getStats().running).toBe(false);
    expect(new LogicalClock().currentSeq()).toBe(0);
  });
});
