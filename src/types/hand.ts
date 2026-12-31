export interface Point2D {
  x: number;
  y: number;
}

export interface NormalizedLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export type HandSide = 'Left' | 'Right';

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  diagonal: number;
}

export interface TrackedHand {
  /** Stable slot label adjusted for mirrored webcam display */
  side: HandSide;
  /** Raw MediaPipe handedness score (0..1) */
  confidence: number;
  /** Smoothed landmarks in canvas CSS pixels (mirrored cover-mapped) */
  landmarks: Point2D[];
  /** Smoothed normalized landmarks (0..1, mirrored X) */
  normalizedLandmarks: NormalizedLandmark[];
  /** Bounding box in canvas CSS pixels */
  bbox: BoundingBox;
  /** Bounding box in normalized video space */
  normalizedBbox: BoundingBox;
  /** Thumb tip (4) in canvas CSS pixels */
  thumbTip: Point2D;
  /** Index fingertip (8) in canvas CSS pixels */
  indexTip: Point2D;
  /** Midpoint between thumb tip and index tip in canvas CSS pixels */
  pinchPoint: Point2D;
  /** Normalized Euclidean distance between landmarks 4 and 8 */
  pinchDistance: number;
  /** Whether the hand is currently in the pinched state */
  isPinching: boolean;
  /** Timestamp of last update (ms) */
  lastSeenAt: number;
}

export type PinchGesturePhase = 'open' | 'confirming' | 'pinching';

export interface PinchHandState {
  isPinching: boolean;
  phase: PinchGesturePhase;
  pinchConfidence: number;
  distance: number;
  pinchPoint: Point2D | null;
  lastChangedAt: number;
  lastSeenAt: number;
  active: boolean;
}

export interface DualPinchState {
  Left: PinchHandState;
  Right: PinchHandState;
}
