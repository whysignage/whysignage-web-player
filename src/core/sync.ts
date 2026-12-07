export interface SntpSample {
  t1ClientSendMs: number;
  t2ServerRecvMs: number;
  t3ServerSendMs: number;
  t4ClientRecvMs: number;
}

export interface DeterministicPlaybackPosition {
  itemIndex: number;
  offsetMs: number;
  cycleDurationMs: number;
}

/**
 * 5-sample median SNTP offset estimator matching Go & Flutter player deterministic sync:
 * `offset = ((t2 - t1) + (t3 - t4)) / 2`, `pos = (t_utc - t0) mod T`.
 */
export class SntpClock {
  private readonly samples: number[] = [];
  private cachedOffsetMs = 0;

  constructor(private readonly maxSamples = 5) {}

  get offsetMs(): number {
    return this.cachedOffsetMs;
  }

  recordSample(sample: SntpSample): number {
    const offset =
      (sample.t2ServerRecvMs -
        sample.t1ClientSendMs +
        (sample.t3ServerSendMs - sample.t4ClientRecvMs)) /
      2;
    this.samples.push(Math.round(offset));
    if (this.samples.length > this.maxSamples) {
      this.samples.shift();
    }
    const sorted = [...this.samples].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    this.cachedOffsetMs =
      sorted.length % 2 === 1
        ? sorted[mid]
        : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
    return this.cachedOffsetMs;
  }

  nowUtcMs(localNowMs = Date.now()): number {
    return localNowMs + this.cachedOffsetMs;
  }
}

export function computeDeterministicPosition(
  tUtcMs: number,
  epochAnchorMs: number,
  durationsMs: number[],
): DeterministicPlaybackPosition {
  const validDurations = durationsMs.map((d) => Math.max(100, Math.round(d)));
  const total = validDurations.reduce((acc, v) => acc + v, 0);
  if (validDurations.length === 0 || total <= 0) {
    return { itemIndex: 0, offsetMs: 0, cycleDurationMs: 0 };
  }
  const delta = tUtcMs - epochAnchorMs;
  const mod = ((delta % total) + total) % total;
  let elapsed = 0;
  for (let i = 0; i < validDurations.length; i++) {
    const d = validDurations[i];
    if (mod < elapsed + d) {
      return {
        itemIndex: i,
        offsetMs: mod - elapsed,
        cycleDurationMs: total,
      };
    }
    elapsed += d;
  }
  return { itemIndex: 0, offsetMs: 0, cycleDurationMs: total };
}
