import type { TimedRecord } from '@rebug/protocol';

export interface ClockSource {
  perfNow: () => number;
  wallNow: () => number;
}

const DEFAULT_CLOCK_SOURCE: ClockSource = {
  perfNow: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  wallNow: () => Date.now(),
};

/**
 * Monotonic logical clock shared across DOM actions, network hooks, and diagnostics
 * so all events sit on a single totally-ordered logical timeline.
 */
export class LogicalClock {
  private seq = 0;
  private idCounter = 0;
  private originPerf: number;
  private readonly source: ClockSource;

  constructor(source: ClockSource = DEFAULT_CLOCK_SOURCE) {
    this.source = source;
    this.originPerf = source.perfNow();
  }

  nextSeq(): number {
    this.seq += 1;
    return this.seq;
  }

  currentSeq(): number {
    return this.seq;
  }

  perfNow(): number {
    const delta = this.source.perfNow() - this.originPerf;
    return Math.max(0, Number(delta.toFixed(3)));
  }

  wallTime(): number {
    return Math.floor(this.source.wallNow());
  }

  nextId(prefix: string): string {
    this.idCounter += 1;
    return `${prefix}_${String(this.idCounter).padStart(4, '0')}`;
  }

  stamp(prefix: string): TimedRecord {
    return {
      id: this.nextId(prefix),
      seq: this.nextSeq(),
      perfTime: this.perfNow(),
      wallTime: this.wallTime(),
    };
  }

  reset(): void {
    this.seq = 0;
    this.idCounter = 0;
    this.originPerf = this.source.perfNow();
  }
}
