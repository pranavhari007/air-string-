import type { HandSide, NormalizedLandmark } from '../types/hand';
import { clamp, lerp } from '../utils/geometry';

interface HandSmoothState {
  landmarks: NormalizedLandmark[];
  lastTimestamp: number;
}

/**
 * Adaptive velocity-aware exponential smoother for MediaPipe hand landmarks.
 *
 * Slow / stationary movements receive stronger damping to eliminate webcam
 * jitter, while rapid plucking gestures increase responsiveness automatically
 * so string crossings register with minimal latency.
 */
export class HandSmoother {
  private states = new Map<HandSide, HandSmoothState>();

  private readonly minAlpha: number;
  private readonly maxAlpha: number;
  private readonly speedGain: number;
  private readonly resetGapMs: number;

  constructor(
    minAlpha = 0.28,
    maxAlpha = 0.86,
    speedGain = 14,
    resetGapMs = 300
  ) {
    this.minAlpha = minAlpha;
    this.maxAlpha = maxAlpha;
    this.speedGain = speedGain;
    this.resetGapMs = resetGapMs;
  }

  public smooth(
    side: HandSide,
    raw: ReadonlyArray<NormalizedLandmark>,
    timestamp: number
  ): NormalizedLandmark[] {
    const prev = this.states.get(side);

    if (
      !prev ||
      prev.landmarks.length !== raw.length ||
      timestamp - prev.lastTimestamp > this.resetGapMs
    ) {
      const cloned = raw.map((lm) => ({
        x: lm.x,
        y: lm.y,
        z: lm.z,
        visibility: lm.visibility,
      }));
      this.states.set(side, { landmarks: cloned, lastTimestamp: timestamp });
      return cloned;
    }

    const dtSec = Math.max(0.004, (timestamp - prev.lastTimestamp) / 1000);
    const smoothed = prev.landmarks;
    const invDt = 1 / dtSec;
    const speedScale = this.speedGain * 0.05;

    for (let i = 0; i < raw.length; i += 1) {
      const curr = raw[i];
      const old = smoothed[i];

      const dx = curr.x - old.x;
      const dy = curr.y - old.y;
      const velocity = Math.hypot(dx, dy) * invDt;

      // Adaptive cutoff: steady when still, snappy when moving fast
      const alpha = clamp(
        this.minAlpha + velocity * speedScale,
        this.minAlpha,
        this.maxAlpha
      );

      old.x = lerp(old.x, curr.x, alpha);
      old.y = lerp(old.y, curr.y, alpha);
      old.z = lerp(old.z, curr.z, alpha);
      old.visibility = curr.visibility;
    }

    prev.lastTimestamp = timestamp;
    return smoothed;
  }

  public prune(activeSides: ReadonlySet<HandSide>, timestamp: number): void {
    for (const [side, state] of this.states.entries()) {
      if (!activeSides.has(side) && timestamp - state.lastTimestamp > this.resetGapMs) {
        this.states.delete(side);
      }
    }
  }

  public reset(): void {
    this.states.clear();
  }
}
