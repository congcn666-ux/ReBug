import type { RingBufferSnapshotData } from '@rebug/capture-core';

interface Anchor {
  time: number;
  world: 'dom' | 'main';
  local: number;
  assign: (seq: number) => void;
}

// MAIN messages cross postMessage and a response body can arrive much later
// than the response itself. Merge by capture time, never message delivery order.
// Both worlds use the document time origin. Keep local sequence for equal times
// and put the capture-phase input before its synchronous handler at a tie.
export function orderRecording(data: RingBufferSnapshotData): RingBufferSnapshotData {
  const actions = data.actions.map((a) => ({ ...a }));
  const network = data.network.map((n) => ({ ...n }));
  const diagnostics = data.diagnostics.map((d) => ({ ...d }));
  const anchors: Anchor[] = [];
  const domSequence = new Map<number, number>();
  for (const action of actions) {
    const local = action.seq;
    const world = action.type === 'navigate' ? 'main' : 'dom';
    anchors.push({
      time: action.perfTime,
      world,
      local,
      assign(seq) {
        action.seq = seq;
        if (world === 'dom') domSequence.set(local, seq);
      },
    });
  }
  for (const request of network) {
    anchors.push(
      {
        time: request.startPerfTime,
        world: 'main',
        local: request.startSeq,
        assign(seq) {
          request.startSeq = seq;
        },
      },
      {
        time: request.endPerfTime,
        world: 'main',
        local: request.endSeq,
        assign(seq) {
          request.endSeq = seq;
        },
      },
    );
  }
  for (const diagnostic of diagnostics) {
    anchors.push({
      time: diagnostic.perfTime,
      world: 'main',
      local: diagnostic.seq,
      assign(seq) {
        diagnostic.seq = seq;
      },
    });
  }
  anchors.sort(
    (a, b) =>
      a.time - b.time || (a.world === b.world ? a.local - b.local : a.world === 'dom' ? -1 : 1),
  );
  anchors.forEach((point, index) => point.assign(index + 1));
  // The bridge snapshots the isolated clock's last action, which may already
  // have expired along with an earlier epoch.
  const checkpoints = data.checkpoints.map((cp) => ({
    ...cp,
    baseSeq: domSequence.get(cp.baseSeq) ?? 0,
  }));
  return {
    ...data,
    snapshot: checkpoints[0] ?? null,
    checkpoints,
    actions: actions.sort((a, b) => a.seq - b.seq),
    network: network.sort((a, b) => a.startSeq - b.startSeq),
    diagnostics: diagnostics.sort((a, b) => a.seq - b.seq),
  };
}
