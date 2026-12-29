import type { BoundingBox, DualPinchState, HandSide, PinchHandState, Point2D } from '../types/hand';
import { PINCH_CONFIG } from '../utils/constants';
import { distance } from '../utils/geometry';

function createInitialHandState(): PinchHandState {
  return {
    isPinching: false,
    distance: 1,
    pinchPoint: null,
    lastChangedAt: 0,
    lastSeenAt: 0,
    active: false,
  };
}

/**
 * Independent two-hand pinch detector with normalized distance & hysteresis.
 *
 * Calculates the Euclidean distance between thumb tip (4) and index tip (8),
 * divides by the hand bounding-box diagonal for camera-distance invariance,
 * and applies dual thresholds (activate < release) to prevent flickering.
 */
export class PinchDetector {
  private readonly activateThreshold: number;
  private readonly releaseThreshold: number;
  private readonly minHoldMs: number;
  private readonly graceMs: number;

  private state: DualPinchState = {
    Left: createInitialHandState(),
    Right: createInitialHandState(),
  };

  constructor(
    activateThreshold: number = PINCH_CONFIG.ACTIVATE_THRESHOLD,
    releaseThreshold: number = PINCH_CONFIG.RELEASE_THRESHOLD,
    minHoldMs: number = PINCH_CONFIG.MIN_HOLD_MS,
    graceMs: number = PINCH_CONFIG.TRACKING_LOSS_GRACE_MS
  ) {
    this.activateThreshold = activateThreshold;
    this.releaseThreshold = Math.max(releaseThreshold, activateThreshold + 0.04);
    this.minHoldMs = minHoldMs;
    this.graceMs = graceMs;
  }

  public updateHand(
    side: HandSide,
    thumbTip: Point2D,
    indexTip: Point2D,
    bbox: BoundingBox,
    now: number
  ): PinchHandState {
    const hand = this.state[side];
    const rawDist = distance(thumbTip, indexTip);
    const scale = Math.max(28, bbox.diagonal);
    const normalizedDist = rawDist / scale;

    const pinchPoint: Point2D = {
      x: (thumbTip.x + indexTip.x) * 0.5,
      y: (thumbTip.y + indexTip.y) * 0.5,
    };

    const elapsed = now - hand.lastChangedAt;

    if (!hand.isPinching) {
      if (normalizedDist <= this.activateThreshold && elapsed >= this.minHoldMs) {
        hand.isPinching = true;
        hand.lastChangedAt = now;
      }
    } else if (normalizedDist >= this.releaseThreshold && elapsed >= this.minHoldMs) {
      hand.isPinching = false;
      hand.lastChangedAt = now;
    }

    hand.distance = normalizedDist;
    hand.pinchPoint = pinchPoint;
    hand.lastSeenAt = now;
    hand.active = true;

    return { ...hand, pinchPoint: { ...pinchPoint } };
  }

  /**
   * Marks hands absent in the current frame; retains pinch state briefly
   * during short tracking drops before cleanly releasing.
   */
  public markMissingHands(presentSides: ReadonlySet<HandSide>, now: number): void {
    (['Left', 'Right'] as const).forEach((side) => {
      if (presentSides.has(side)) return;
      const hand = this.state[side];
      if (!hand.active && !hand.isPinching) return;

      if (now - hand.lastSeenAt > this.graceMs) {
        hand.active = false;
        hand.isPinching = false;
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
    this.state = {
      Left: createInitialHandState(),
      Right: createInitialHandState(),
    };
  }
}
