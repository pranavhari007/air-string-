import type { BoundingBox, DualPinchState, HandSide, PinchHandState, Point2D } from '../types/hand';
import { PINCH_CONFIG } from '../utils/constants';
import { clamp, distance } from '../utils/geometry';

function createInitialHandState(): PinchHandState {
  return {
    isPinching: false,
    phase: 'open',
    pinchConfidence: 0,
    distance: 1,
    pinchPoint: null,
    lastChangedAt: 0,
    lastSeenAt: 0,
    active: false,
  };
}

/**
 * Independent two-hand pinch detector with temporal confirmation, confidence
 * gating, and normalized distance hysteresis.
 *
 * Interaction contract:
 * 1. Computes Euclidean distance between thumb tip (4) and index tip (8),
 *    normalized by hand bounding-box diagonal for camera-distance invariance.
 * 2. Requires thumb and index tips to stay continuously within
 *    `activateThreshold` for `confirmHoldMs` before activating `isPinching`,
 *    rejecting brief accidental proximity, tapping, and single-frame jitter.
 * 3. Uses a wider `releaseThreshold` (hysteresis) once pinched so intentional
 *    stretching remains rock-solid without flickering.
 */
export class PinchDetector {
  private readonly activateThreshold: number;
  private readonly releaseThreshold: number;
  private readonly confirmHoldMs: number;
  private readonly minHoldMs: number;
  private readonly minConfidence: number;
  private readonly graceMs: number;

  private candidateSince: Record<HandSide, number | null> = {
    Left: null,
    Right: null,
  };

  private state: DualPinchState = {
    Left: createInitialHandState(),
    Right: createInitialHandState(),
  };

  constructor(
    activateThreshold: number = PINCH_CONFIG.ACTIVATE_THRESHOLD,
    releaseThreshold: number = PINCH_CONFIG.RELEASE_THRESHOLD,
    minHoldMs: number = PINCH_CONFIG.MIN_HOLD_MS,
    graceMs: number = PINCH_CONFIG.TRACKING_LOSS_GRACE_MS,
    confirmHoldMs: number = PINCH_CONFIG.CONFIRM_HOLD_MS,
    minConfidence: number = PINCH_CONFIG.MIN_CONFIDENCE
  ) {
    this.activateThreshold = activateThreshold;
    this.releaseThreshold = Math.max(releaseThreshold, activateThreshold + 0.04);
    this.confirmHoldMs = Math.max(0, confirmHoldMs);
    this.minHoldMs = minHoldMs;
    this.minConfidence = minConfidence;
    this.graceMs = graceMs;
  }

  public updateHand(
    side: HandSide,
    thumbTip: Point2D,
    indexTip: Point2D,
    bbox: BoundingBox,
    now: number,
    confidence = 1
  ): PinchHandState {
    const hand = this.state[side];
    const rawDist = distance(thumbTip, indexTip);
    const scale = Math.max(28, bbox.diagonal);
    const normalizedDist = rawDist / scale;

    const pinchPoint: Point2D = {
      x: (thumbTip.x + indexTip.x) * 0.5,
      y: (thumbTip.y + indexTip.y) * 0.5,
    };

    const elapsedSinceChange = now - hand.lastChangedAt;
    const reliableTracking = confidence >= this.minConfidence;

    if (!hand.isPinching) {
      if (reliableTracking && normalizedDist <= this.activateThreshold) {
        if (this.candidateSince[side] === null) {
          this.candidateSince[side] = now;
        }
        const heldMs = now - this.candidateSince[side]!;
        if (heldMs >= this.confirmHoldMs && elapsedSinceChange >= this.minHoldMs) {
          hand.isPinching = true;
          hand.phase = 'pinching';
          hand.lastChangedAt = now;
          this.candidateSince[side] = null;
        } else {
          hand.phase = 'confirming';
        }
      } else {
        // Any separation or low-confidence spike resets confirmation timer immediately
        this.candidateSince[side] = null;
        hand.phase = 'open';
      }
    } else if (normalizedDist >= this.releaseThreshold && elapsedSinceChange >= this.minHoldMs) {
      hand.isPinching = false;
      hand.phase = 'open';
      hand.lastChangedAt = now;
      this.candidateSince[side] = null;
    } else {
      hand.phase = 'pinching';
    }

    if (hand.isPinching) {
      hand.pinchConfidence = clamp(1 - (normalizedDist / this.releaseThreshold) * 0.35, 0.65, 1);
    } else if (hand.phase === 'confirming' && this.candidateSince[side] !== null) {
      const progress =
        this.confirmHoldMs > 0 ? (now - this.candidateSince[side]!) / this.confirmHoldMs : 1;
      hand.pinchConfidence = clamp(0.4 + progress * 0.55, 0.4, 0.95);
    } else {
      hand.pinchConfidence = clamp(1 - (normalizedDist - this.activateThreshold) / 0.45, 0, 0.38);
    }

    hand.distance = normalizedDist;
    hand.pinchPoint = pinchPoint;
    hand.lastSeenAt = now;
    hand.active = true;

    return { ...hand, pinchPoint: { ...pinchPoint } };
  }

  /**
   * Marks hands absent in the current frame; immediately cancels unconfirmed
   * pinch candidates and cleanly releases active pinches past the grace window.
   */
  public markMissingHands(presentSides: ReadonlySet<HandSide>, now: number): void {
    (['Left', 'Right'] as const).forEach((side) => {
      if (presentSides.has(side)) return;

      // Never carry unconfirmed candidate hold time across a tracking gap
      this.candidateSince[side] = null;

      const hand = this.state[side];
      if (!hand.isPinching && hand.phase === 'confirming') {
        hand.phase = 'open';
        hand.pinchConfidence = 0;
      }

      if (!hand.active && !hand.isPinching) return;

      if (now - hand.lastSeenAt > this.graceMs) {
        hand.active = false;
        hand.isPinching = false;
        hand.phase = 'open';
        hand.pinchConfidence = 0;
        hand.pinchPoint = null;
        hand.distance = 1;
        hand.lastChangedAt = now;
      }
    });
  }

  public getState(): DualPinchState {
    return {
      Left: {
        ...this.state.Left,
        pinchPoint: this.state.Left.pinchPoint ? { ...this.state.Left.pinchPoint } : null,
      },
      Right: {
        ...this.state.Right,
        pinchPoint: this.state.Right.pinchPoint ? { ...this.state.Right.pinchPoint } : null,
      },
    };
  }

  public reset(): void {
    this.candidateSince = { Left: null, Right: null };
    this.state = {
      Left: createInitialHandState(),
      Right: createInitialHandState(),
    };
  }
}
