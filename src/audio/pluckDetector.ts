import type { BeamString, PluckEvent } from '../types/beam';
import type { HandSide, Point2D, TrackedHand } from '../types/hand';
import { BEAM_CONFIG, PLUCK_CONFIG } from '../utils/constants';
import { clamp, distance, segmentIntersection, segmentUnitNormal } from '../utils/geometry';

interface FingerSample {
  position: Point2D;
  timestamp: number;
}

/**
 * Real-time finger-to-string crossing detector.
 *
 * Tracks each hand's index fingertip (landmark 8) across frames and computes
 * exact segment-to-segment intersections against every active virtual guitar
 * string. Includes jitter filtering, speed-to-velocity mapping, confidence
 * gating, and per-string cooldowns so stationary fingers never spam audio
 * while rapid strumming remains crisp and expressive.
 */
export class PluckDetector {
  private prevFinger = new Map<HandSide, FingerSample>();
  private lastPluckByBeamAndHand = new Map<string, number>();
  private lastPluckByBeam = new Map<string, number>();

  /**
   * Detects all string plucks caused by finger crossings in the current frame.
   * `suppressedHands` lets the beam engine prevent stretching pinches from
   * triggering accidental plucks while allowing free hands to keep playing.
   */
  public detect(
    hands: ReadonlyArray<TrackedHand>,
    beams: ReadonlyArray<BeamString>,
    now: number,
    suppressedHands: ReadonlySet<HandSide> = new Set()
  ): PluckEvent[] {
    const events: PluckEvent[] = [];
    const seenSides = new Set<HandSide>();

    for (let h = 0; h < hands.length; h += 1) {
      const hand = hands[h];
      seenSides.add(hand.side);

      const prev = this.prevFinger.get(hand.side);
      const currPos = hand.indexTip;

      // Always refresh the fingertip history before checking exits
      this.prevFinger.set(hand.side, {
        position: { x: currPos.x, y: currPos.y },
        timestamp: now,
      });

      if (!prev) continue;
      if (suppressedHands.has(hand.side)) continue;
      if (hand.confidence < PLUCK_CONFIG.MIN_CONFIDENCE) continue;

      const dtMs = now - prev.timestamp;
      if (dtMs <= 0 || dtMs > PLUCK_CONFIG.MAX_TRACKING_GAP_MS) continue;

      const segLength = distance(prev.position, currPos);
      // Ignore tiny micro-jitter on a stationary finger
      if (segLength < PLUCK_CONFIG.MIN_SEGMENT_PX) continue;

      const dtSec = dtMs / 1000;
      const speed = segLength / dtSec;
      if (speed < PLUCK_CONFIG.MIN_SPEED_PX_PER_SEC) continue;

      const vx = (currPos.x - prev.position.x) / dtSec;
      const vy = (currPos.y - prev.position.y) / dtSec;

      for (let b = 0; b < beams.length; b += 1) {
        const beam = beams[b];
        if (!beam.active || beam.status !== 'active') continue;
        // Brief settle guard prevents pinch-release motion from immediately plucking a new beam
        if (now - beam.createdAt < BEAM_CONFIG.COMMIT_SETTLE_MS) continue;

        const key = `${beam.id}:${hand.side}`;
        const lastHandPluck = this.lastPluckByBeamAndHand.get(key) ?? -Infinity;
        const lastAnyPluck = this.lastPluckByBeam.get(beam.id) ?? -Infinity;

        // Per-string + per-hand cooldown prevents bounce re-triggers
        if (now - lastHandPluck < PLUCK_CONFIG.COOLDOWN_MS) continue;
        // Shorter cross-hand floor stops duplicate simultaneous single-finger swaps
        if (now - lastAnyPluck < PLUCK_CONFIG.COOLDOWN_MS * 0.55) continue;

        const hit = segmentIntersection(prev.position, currPos, beam.start, beam.end);
        if (!hit) continue;

        const normal = segmentUnitNormal(beam.start, beam.end);
        const normalSpeed = Math.abs(vx * normal.x + vy * normal.y);

        // Require meaningful perpendicular crossing so sliding nearly parallel doesn't misfire
        if (normalSpeed < PLUCK_CONFIG.MIN_SPEED_PX_PER_SEC * 0.45) continue;

        const normalizedSpeed = clamp(
          (normalSpeed - PLUCK_CONFIG.MIN_SPEED_PX_PER_SEC * 0.4) /
            (PLUCK_CONFIG.MAX_SPEED_PX_PER_SEC - PLUCK_CONFIG.MIN_SPEED_PX_PER_SEC * 0.4),
          0,
          1
        );
        // Curve makes soft slow plucks gentle and fast energetic strums punchy
        const velocity = clamp(0.18 + Math.pow(normalizedSpeed, 0.78) * 0.82, 0.18, 1.0);

        this.lastPluckByBeamAndHand.set(key, now);
        this.lastPluckByBeam.set(beam.id, now);

        events.push({
          beamId: beam.id,
          handSide: hand.side,
          intersection: hit.point,
          ratio: hit.u,
          speed,
          velocity,
          direction: hit.direction,
          normalSpeed,
          frequency: beam.frequency,
          note: beam.note,
          stringLengthPx: beam.lengthPx,
          timestamp: now,
        });
      }
    }

    // Drop stale fingertip history for hands no longer visible
    for (const side of this.prevFinger.keys()) {
      if (!seenSides.has(side)) {
        const last = this.prevFinger.get(side);
        if (last && now - last.timestamp > PLUCK_CONFIG.MAX_TRACKING_GAP_MS) {
          this.prevFinger.delete(side);
        }
      }
    }

    // Drop stale cooldown entries for beams that were evicted (e.g. MAX_BEAMS cap)
    if (this.lastPluckByBeam.size > beams.length) {
      const liveIds = new Set<string>();
      for (let i = 0; i < beams.length; i += 1) {
        liveIds.add(beams[i].id);
      }
      for (const beamId of this.lastPluckByBeam.keys()) {
        if (!liveIds.has(beamId)) {
          this.clearBeam(beamId);
        }
      }
    }

    return events;
  }

  public clearBeam(beamId: string): void {
    this.lastPluckByBeam.delete(beamId);
    this.lastPluckByBeamAndHand.delete(`${beamId}:Left`);
    this.lastPluckByBeamAndHand.delete(`${beamId}:Right`);
  }

  public reset(): void {
    this.prevFinger.clear();
    this.lastPluckByBeam.clear();
    this.lastPluckByBeamAndHand.clear();
  }
}
