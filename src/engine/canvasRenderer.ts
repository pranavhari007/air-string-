import type { BeamDraft, BeamString } from '../types/beam';
import type { Point2D, TrackedHand } from '../types/hand';
import { HAND_CONNECTIONS, LANDMARK, PLUCK_CONFIG, VISUAL_COLORS } from '../utils/constants';
import { clamp, lerp, pointToSegmentDistance, segmentUnitNormal } from '../utils/geometry';
import { sampleStringDisplacement } from './stringPhysics';

export interface RenderSceneOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  hands: ReadonlyArray<TrackedHand>;
  beams: ReadonlyArray<BeamString>;
  draft: BeamDraft | null;
  stretchingHands: ReadonlySet<'Left' | 'Right'>;
  showGrid?: boolean;
}

const FINGERTIP_INDICES = new Set<number>([4, 8, 12, 16, 20]);
const MAX_CURVE_POINTS = 43;
const curveBuffer: Point2D[] = Array.from({ length: MAX_CURVE_POINTS }, () => ({ x: 0, y: 0 }));
const hoverIntensityMap = new Map<string, number>();

interface GlowSpriteCache {
  anchor: HTMLCanvasElement;
  pulse: HTMLCanvasElement;
  pinchStretch: HTMLCanvasElement;
  pinchIdle: HTMLCanvasElement;
}

let glowSprites: GlowSpriteCache | null = null;

function createRadialSprite(size: number, stops: ReadonlyArray<readonly [number, string]>): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const gctx = c.getContext('2d');
  if (gctx) {
    const half = size * 0.5;
    const grad = gctx.createRadialGradient(half, half, 0, half, half, half);
    for (let i = 0; i < stops.length; i += 1) {
      grad.addColorStop(stops[i][0], stops[i][1]);
    }
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, size, size);
  }
  return c;
}

function getGlowSprites(): GlowSpriteCache | null {
  if (typeof document === 'undefined') return null;
  if (!glowSprites) {
    glowSprites = {
      anchor: createRadialSprite(64, [
        [0, 'rgba(255, 255, 255, 0.95)'],
        [0.32, 'rgba(216, 180, 254, 0.72)'],
        [0.65, 'rgba(139, 92, 246, 0.3)'],
        [1, 'rgba(91, 33, 182, 0)'],
      ]),
      pulse: createRadialSprite(64, [
        [0, 'rgba(255, 255, 255, 0.95)'],
        [0.4, 'rgba(216, 180, 254, 0.7)'],
        [1, 'rgba(139, 92, 246, 0)'],
      ]),
      pinchStretch: createRadialSprite(72, [
        [0, 'rgba(255, 255, 255, 0.92)'],
        [0.45, 'rgba(192, 132, 252, 0.6)'],
        [1, 'rgba(139, 92, 246, 0)'],
      ]),
      pinchIdle: createRadialSprite(56, [
        [0, 'rgba(244, 255, 153, 0.85)'],
        [0.45, 'rgba(184, 255, 44, 0.35)'],
        [1, 'rgba(184, 255, 44, 0)'],
      ]),
    };
  }
  return glowSprites;
}

/**
 * Renders the complete futuristic holographic AIR GESTURE overlay:
 * - Subtle holographic vignette & spatial grid
 * - Frozen glowing white/violet virtual guitar strings with physics waves
 * - Active two-hand stretching energy beam preview with live pitch badge
 * - Neon yellow-green 21-point landmarks & crimson MediaPipe hand skeletons
 */
export function renderScene({
  ctx,
  width,
  height,
  timeSec,
  hands,
  beams,
  draft,
  stretchingHands,
}: RenderSceneOptions): void {
  ctx.clearRect(0, 0, width, height);

  // Subtle dark cinematic edge vignette so neon energy beams always pop cleanly
  drawCinematicVignette(ctx, width, height);

  // Determine which strings have an index finger hovering close by (readiness glow)
  hoverIntensityMap.clear();
  if (beams.length > 0 && hands.length > 0) {
    for (let h = 0; h < hands.length; h += 1) {
      const hand = hands[h];
      if (stretchingHands.has(hand.side)) continue;
      for (let b = 0; b < beams.length; b += 1) {
        const beam = beams[b];
        const prox = pointToSegmentDistance(hand.indexTip, beam.start, beam.end);
        if (prox.distance < PLUCK_CONFIG.NEAR_STRING_HOVER_PX) {
          const level = 1 - prox.distance / PLUCK_CONFIG.NEAR_STRING_HOVER_PX;
          hoverIntensityMap.set(beam.id, Math.max(hoverIntensityMap.get(beam.id) ?? 0, level));
        }
      }
    }
  }

  // Draw all completed persistent virtual guitar strings
  for (let i = 0; i < beams.length; i += 1) {
    const beam = beams[i];
    drawEnergyBeam(ctx, beam, timeSec, hoverIntensityMap.get(beam.id) ?? 0);
  }

  // Draw active two-hand beam stretch preview if both hands are pinching
  if (draft) {
    drawDraftBeam(ctx, draft, timeSec);
  }

  // Draw hands on top so fingertips visibly cross over strings
  for (let i = 0; i < hands.length; i += 1) {
    drawHandSkeleton(ctx, hands[i], stretchingHands.has(hands[i].side), timeSec);
  }
}

let cachedVignetteCtx: CanvasRenderingContext2D | null = null;
let cachedVignetteKey = '';
let cachedVignetteGrad: CanvasGradient | null = null;

function drawCinematicVignette(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): void {
  const key = `${width}x${height}`;
  if (cachedVignetteCtx !== ctx || cachedVignetteKey !== key || !cachedVignetteGrad) {
    const cx = width * 0.5;
    const cy = height * 0.5;
    const outerR = Math.hypot(width, height) * 0.6;
    const grad = ctx.createRadialGradient(cx, cy, outerR * 0.28, cx, cy, outerR);
    grad.addColorStop(0, 'rgba(10, 6, 22, 0.04)');
    grad.addColorStop(0.7, 'rgba(9, 4, 22, 0.24)');
    grad.addColorStop(1, 'rgba(4, 2, 12, 0.62)');
    cachedVignetteCtx = ctx;
    cachedVignetteKey = key;
    cachedVignetteGrad = grad;
  }

  ctx.save();
  ctx.fillStyle = cachedVignetteGrad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

function sampleBeamCurve(beam: BeamString, segments: number, timeSec: number): number {
  const normal = segmentUnitNormal(beam.start, beam.end);
  const count = Math.min(segments + 1, MAX_CURVE_POINTS);

  for (let i = 0; i < count; i += 1) {
    const u = i / (count - 1);
    const baseX = lerp(beam.start.x, beam.end.x, u);
    const baseY = lerp(beam.start.y, beam.end.y, u);

    const vibDisp = sampleStringDisplacement(beam, u);
    // Subtle idle plasma shimmer when string is at rest
    const shimmer =
      Math.sin(u * Math.PI) *
      Math.sin(u * 11 + timeSec * 5.2 + beam.shimmerSeed) *
      0.85;

    const total = vibDisp + shimmer;
    const pt = curveBuffer[i];
    pt.x = baseX + normal.x * total;
    pt.y = baseY + normal.y * total;
  }
  return count;
}

function tracePolyline(ctx: CanvasRenderingContext2D, count: number): void {
  if (count <= 0) return;
  ctx.beginPath();
  ctx.moveTo(curveBuffer[0].x, curveBuffer[0].y);
  for (let i = 1; i < count; i += 1) {
    ctx.lineTo(curveBuffer[i].x, curveBuffer[i].y);
  }
}

function drawEnergyBeam(
  ctx: CanvasRenderingContext2D,
  beam: BeamString,
  timeSec: number,
  hoverLevel: number
): void {
  const glowBoost = clamp(beam.vibration.glowBoost + hoverLevel * 0.35, 0, 1.1);
  const segments = beam.vibration.isVibrating ? 42 : 18;
  const pointCount = sampleBeamCurve(beam, segments, timeSec);

  // Subtle thickness hint: longer bass strings appear slightly thicker than short high strings
  const thicknessFactor = clamp(0.82 + beam.lengthNorm * 0.85, 0.82, 1.45);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Layer 1: Wide violet atmospheric aura (additive glow without expensive shadowBlur)
  ctx.globalCompositeOperation = 'lighter';
  tracePolyline(ctx, pointCount);
  ctx.strokeStyle = VISUAL_COLORS.BEAM_VIOLET;
  ctx.lineWidth = (18 + glowBoost * 16) * thicknessFactor;
  ctx.globalAlpha = clamp(0.22 + glowBoost * 0.24, 0.2, 0.52);
  ctx.stroke();

  // Layer 2: Mid violet plasma halo
  tracePolyline(ctx, pointCount);
  ctx.strokeStyle = VISUAL_COLORS.BEAM_INNER_VIOLET;
  ctx.lineWidth = (7.5 + glowBoost * 7.5) * thicknessFactor;
  ctx.globalAlpha = clamp(0.45 + glowBoost * 0.34, 0.4, 0.84);
  ctx.stroke();

  // Layer 3: Intense incandescent white central core
  tracePolyline(ctx, pointCount);
  ctx.strokeStyle = VISUAL_COLORS.BEAM_CORE;
  ctx.lineWidth = (2.1 + glowBoost * 2.1) * thicknessFactor;
  ctx.globalAlpha = clamp(0.92 + glowBoost * 0.08, 0.9, 1);
  ctx.stroke();

  // Traveling energy pulses racing from the pluck intersection to both ends
  const sprites = getGlowSprites();
  for (let i = 0; i < beam.vibration.pulses.length; i += 1) {
    const pulse = beam.vibration.pulses[i];
    const u = clamp(pulse.position, 0, 1);
    const px = lerp(beam.start.x, beam.end.x, u);
    const py = lerp(beam.start.y, beam.end.y, u);
    const r = 10 + pulse.intensity * 18;

    ctx.globalAlpha = pulse.intensity;
    if (sprites) {
      ctx.drawImage(sprites.pulse, px - r, py - r, r * 2, r * 2);
    } else {
      ctx.fillStyle = VISUAL_COLORS.BEAM_INNER_VIOLET;
      ctx.beginPath();
      ctx.arc(px, py, r * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Particles emitted along the beam
  for (let i = 0; i < beam.particles.length; i += 1) {
    const pt = beam.particles[i];
    ctx.globalAlpha = pt.alpha;
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
    ctx.fill();
  }

  // Glowing anchor nodes at beam endpoints
  ctx.globalCompositeOperation = 'source-over';
  drawAnchorNode(ctx, beam.start, glowBoost, timeSec);
  drawAnchorNode(ctx, beam.end, glowBoost, timeSec);

  // Clean holographic note pill at string midpoint (subtle at rest, bright on pluck/hover)
  const midX = (beam.start.x + beam.end.x) * 0.5;
  const midY = (beam.start.y + beam.end.y) * 0.5;
  const pillAlpha = clamp(0.46 + glowBoost * 0.54, 0.42, 0.98);
  const label = `${beam.note.label} · ${Math.round(beam.frequency)} Hz`;
  drawBeamBadge(ctx, midX, midY - 18, label, pillAlpha, glowBoost > 0.25);

  ctx.restore();
}

function drawDraftBeam(
  ctx: CanvasRenderingContext2D,
  draft: BeamDraft,
  timeSec: number
): void {
  const valid = draft.isValidLength;
  const pulse = 0.5 + 0.5 * Math.sin(timeSec * 12);

  ctx.save();
  ctx.lineCap = 'round';

  if (valid) {
    ctx.globalCompositeOperation = 'lighter';
    // Wide violet charging aura
    ctx.beginPath();
    ctx.moveTo(draft.start.x, draft.start.y);
    ctx.lineTo(draft.end.x, draft.end.y);
    ctx.strokeStyle = 'rgba(139, 92, 246, 0.42)';
    ctx.lineWidth = 18 + pulse * 8;
    ctx.stroke();

    // Dashed inner harmonic guide
    ctx.beginPath();
    ctx.setLineDash([12, 8]);
    ctx.lineDashOffset = -timeSec * 55;
    ctx.moveTo(draft.start.x, draft.start.y);
    ctx.lineTo(draft.end.x, draft.end.y);
    ctx.strokeStyle = '#d8b4fe';
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.setLineDash([]);

    // Bright white core
    ctx.beginPath();
    ctx.moveTo(draft.start.x, draft.start.y);
    ctx.lineTo(draft.end.x, draft.end.y);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.setLineDash([6, 6]);
    ctx.moveTo(draft.start.x, draft.start.y);
    ctx.lineTo(draft.end.x, draft.end.y);
    ctx.strokeStyle = VISUAL_COLORS.BEAM_INVALID;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.globalCompositeOperation = 'source-over';
  drawAnchorNode(ctx, draft.start, valid ? 0.85 : 0.1, timeSec);
  drawAnchorNode(ctx, draft.end, valid ? 0.85 : 0.1, timeSec);

  const midX = (draft.start.x + draft.end.x) * 0.5;
  const midY = (draft.start.y + draft.end.y) * 0.5;
  const text = valid
    ? `${draft.note.label} · ${Math.round(draft.frequency)} Hz · ${Math.round(draft.lengthPx)}px`
    : `STRETCH FURTHER (${Math.round(draft.lengthPx)}px)`;
  drawBeamBadge(ctx, midX, midY - 24, text, 0.96, valid);

  ctx.restore();
}

function drawAnchorNode(
  ctx: CanvasRenderingContext2D,
  point: Point2D,
  intensity: number,
  timeSec: number
): void {
  const pulse = 1 + 0.12 * Math.sin(timeSec * 6 + point.x * 0.01);
  const outerR = (8.5 + intensity * 4) * pulse * 1.9;
  const sprites = getGlowSprites();

  ctx.save();
  if (sprites) {
    ctx.drawImage(sprites.anchor, point.x - outerR, point.y - outerR, outerR * 2, outerR * 2);
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(point.x, point.y, 4.2 + intensity * 1.5, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(point.x, point.y, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBeamBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  alpha: number,
  highlighted: boolean
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = '600 11px "JetBrains Mono", monospace';
  const metrics = ctx.measureText(text);
  const padX = 8;
  const boxW = metrics.width + padX * 2;
  const boxH = 20;
  const rx = x - boxW * 0.5;
  const ry = y - boxH * 0.5;

  ctx.fillStyle = highlighted ? 'rgba(67, 24, 140, 0.78)' : 'rgba(10, 8, 22, 0.62)';
  ctx.strokeStyle = highlighted
    ? 'rgba(233, 213, 255, 0.85)'
    : 'rgba(167, 139, 250, 0.42)';
  ctx.lineWidth = 1;

  ctx.beginPath();
  ctx.roundRect(rx, ry, boxW, boxH, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = highlighted ? '#ffffff' : '#ede9fe';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

function drawHandSkeleton(
  ctx: CanvasRenderingContext2D,
  hand: TrackedHand,
  isStretching: boolean,
  timeSec: number
): void {
  const pts = hand.landmarks;
  if (pts.length < 21) return;

  ctx.save();

  // 1. Red skeleton connections using official MediaPipe topology (multi-pass glow without shadowBlur)
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  for (let i = 0; i < HAND_CONNECTIONS.length; i += 1) {
    const [a, b] = HAND_CONNECTIONS[i];
    ctx.moveTo(pts[a].x, pts[a].y);
    ctx.lineTo(pts[b].x, pts[b].y);
  }

  ctx.strokeStyle = VISUAL_COLORS.SKELETON_GLOW;
  ctx.lineWidth = 5.4;
  ctx.stroke();

  ctx.strokeStyle = VISUAL_COLORS.SKELETON_LINE;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // Subtle brighter inner filament along skeleton lines
  ctx.strokeStyle = 'rgba(255, 130, 150, 0.45)';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // 2. Neon yellow-green landmarks with soft halo glow (batched concentric circles, zero shadowBlur)
  ctx.fillStyle = 'rgba(184, 255, 44, 0.28)';
  ctx.beginPath();
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    const isTip = FINGERTIP_INDICES.has(i);
    const isControlTip = i === LANDMARK.THUMB_TIP || i === LANDMARK.INDEX_TIP;
    const haloR = isControlTip ? 8.2 : isTip ? 6.6 : 5.2;
    ctx.moveTo(p.x + haloR, p.y);
    ctx.arc(p.x, p.y, haloR, 0, Math.PI * 2);
  }
  ctx.fill();

  ctx.fillStyle = VISUAL_COLORS.LANDMARK_CORE;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    const isTip = FINGERTIP_INDICES.has(i);
    const isControlTip = i === LANDMARK.THUMB_TIP || i === LANDMARK.INDEX_TIP;
    const radius = isControlTip ? 4.8 : isTip ? 3.8 : 3.0;
    ctx.moveTo(p.x + radius, p.y);
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
  }
  ctx.fill();

  // Crisp bright pinpoint centers
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    const isControlTip = i === LANDMARK.THUMB_TIP || i === LANDMARK.INDEX_TIP;
    const r = isControlTip ? 1.8 : 1.2;
    ctx.moveTo(p.x + r, p.y);
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  }
  ctx.fill();

  // 3. Dedicated Index Fingertip reticle (pluck cursor)
  const index = hand.indexTip;
  ctx.strokeStyle = isStretching ? 'rgba(216, 180, 254, 0.9)' : 'rgba(217, 255, 77, 0.72)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(index.x, index.y, 11 + Math.sin(timeSec * 8) * 1.1, 0, Math.PI * 2);
  ctx.stroke();

  // 4. Pinch energy lock indicator
  if (hand.isPinching) {
    const pp = hand.pinchPoint;
    const r = isStretching ? 20 : 15;
    const halo = r * 1.6;
    const sprites = getGlowSprites();
    if (sprites) {
      ctx.drawImage(
        isStretching ? sprites.pinchStretch : sprites.pinchIdle,
        pp.x - halo,
        pp.y - halo,
        halo * 2,
        halo * 2
      );
    }

    ctx.strokeStyle = isStretching ? '#ffffff' : VISUAL_COLORS.PINCH_RING_IDLE;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(pp.x, pp.y, r * 0.75, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}
