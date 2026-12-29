import type { BoundingBox, NormalizedLandmark, Point2D } from '../types/hand';

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function distance(a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.hypot(dx, dy);
}

export function midpoint(a: Point2D, b: Point2D): Point2D {
  return {
    x: (a.x + b.x) * 0.5,
    y: (a.y + b.y) * 0.5,
  };
}

export function computeBoundingBox(points: ReadonlyArray<Point2D>): BoundingBox {
  if (points.length === 0) {
    return {
      minX: 0,
      minY: 0,
      maxX: 0,
      maxY: 0,
      width: 0,
      height: 0,
      diagonal: 0,
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const width = Math.max(0, maxX - minX);
  const height = Math.max(0, maxY - minY);
  const diagonal = Math.hypot(width, height);

  return { minX, minY, maxX, maxY, width, height, diagonal };
}

export interface VideoCoverTransform {
  offsetX: number;
  offsetY: number;
  drawWidth: number;
  drawHeight: number;
}

/**
 * Computes how an `object-fit: cover` video maps inside a container viewport.
 * Ensures hand landmarks, beams, and pluck detection align pixel-perfectly
 * with the mirrored webcam video at every aspect ratio.
 */
export function computeVideoCoverTransform(
  videoWidth: number,
  videoHeight: number,
  viewWidth: number,
  viewHeight: number
): VideoCoverTransform {
  if (videoWidth <= 0 || videoHeight <= 0 || viewWidth <= 0 || viewHeight <= 0) {
    return { offsetX: 0, offsetY: 0, drawWidth: viewWidth, drawHeight: viewHeight };
  }

  const videoAspect = videoWidth / videoHeight;
  const viewAspect = viewWidth / viewHeight;

  let drawWidth = viewWidth;
  let drawHeight = viewHeight;

  if (videoAspect > viewAspect) {
    drawHeight = viewHeight;
    drawWidth = viewHeight * videoAspect;
  } else {
    drawWidth = viewWidth;
    drawHeight = viewWidth / videoAspect;
  }

  const offsetX = (viewWidth - drawWidth) * 0.5;
  const offsetY = (viewHeight - drawHeight) * 0.5;

  return { offsetX, offsetY, drawWidth, drawHeight };
}

/**
 * Projects a raw MediaPipe normalized landmark (0..1, unmirrored) into
 * mirrored canvas CSS pixel coordinates matching `object-fit: cover`.
 */
export function mapLandmarkToMirroredCanvas(
  lm: NormalizedLandmark,
  transform: VideoCoverTransform
): Point2D {
  const mirroredX = 1 - lm.x;
  return {
    x: transform.offsetX + mirroredX * transform.drawWidth,
    y: transform.offsetY + lm.y * transform.drawHeight,
  };
}

export interface SegmentIntersectionResult {
  point: Point2D;
  /** Parametric position along segment A (finger path): 0..1 */
  t: number;
  /** Parametric position along segment B (guitar string): 0..1 */
  u: number;
  /** Signed direction of crossing relative to segment B's left-hand normal (+1 or -1) */
  direction: number;
}

/**
 * Exact 2D line segment intersection between finger trajectory (a1 -> a2)
 * and virtual guitar string (b1 -> b2).
 */
export function segmentIntersection(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D
): SegmentIntersectionResult | null {
  const rx = a2.x - a1.x;
  const ry = a2.y - a1.y;
  const sx = b2.x - b1.x;
  const sy = b2.y - b1.y;

  const rCrossS = rx * sy - ry * sx;
  const EPS = 1e-6;

  // Parallel or collinear — no clean crossing
  if (Math.abs(rCrossS) < EPS) {
    return null;
  }

  const qpx = b1.x - a1.x;
  const qpy = b1.y - a1.y;

  const t = (qpx * sy - qpy * sx) / rCrossS;
  const u = (qpx * ry - qpy * rx) / rCrossS;

  // Slight tolerance along string endpoints makes edge plucks feel responsive
  const endpointPad = 0.015;
  if (t >= 0 && t <= 1 && u >= -endpointPad && u <= 1 + endpointPad) {
    const clampedU = clamp(u, 0, 1);
    const point: Point2D = {
      x: a1.x + t * rx,
      y: a1.y + t * ry,
    };
    // Unit normal of string b1->b2: (-sy, rx) => dot with finger vector gives crossing direction
    const direction = rCrossS > 0 ? 1 : -1;
    return {
      point,
      t,
      u: clampedU,
      direction,
    };
  }

  return null;
}

/** Shortest Euclidean distance from a point to a line segment */
export function pointToSegmentDistance(
  p: Point2D,
  a: Point2D,
  b: Point2D
): { distance: number; ratio: number; closest: Point2D } {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;

  if (lenSq < 1e-6) {
    return {
      distance: distance(p, a),
      ratio: 0,
      closest: { x: a.x, y: a.y },
    };
  }

  const t = clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq, 0, 1);
  const closest = {
    x: a.x + t * abx,
    y: a.y + t * aby,
  };

  return {
    distance: distance(p, closest),
    ratio: t,
    closest,
  };
}

/** Returns the unit normal perpendicular to segment a -> b */
export function segmentUnitNormal(a: Point2D, b: Point2D): Point2D {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: 0, y: -1 };
  return { x: -dy / len, y: dx / len };
}

/** Signed perpendicular distance from point p to infinite line a -> b */
export function signedDistanceToLine(p: Point2D, a: Point2D, b: Point2D): number {
  const n = segmentUnitNormal(a, b);
  return (p.x - a.x) * n.x + (p.y - a.y) * n.y;
}

/** Checks whether two beam segments effectively overlap (prevents jitter duplicates) */
export function areSegmentsNearDuplicate(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D,
  thresholdPx: number
): boolean {
  const sameOrder =
    distance(a1, b1) < thresholdPx && distance(a2, b2) < thresholdPx;
  const swappedOrder =
    distance(a1, b2) < thresholdPx && distance(a2, b1) < thresholdPx;
  return sameOrder || swappedOrder;
}

/** Returns the viewport diagonal used to normalize beam length across screen sizes */
export function getViewportReferenceLength(width: number, height: number): number {
  return Math.max(400, Math.hypot(width, height));
}
