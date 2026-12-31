import { lengthPxToFrequency } from '../audio/pitchMapper';
import type { InstrumentMode } from '../types/audio';
import type { BeamDraft, BeamString, PluckEvent } from '../types/beam';
import type { DualPinchState, HandSide } from '../types/hand';
import { BEAM_CONFIG, PINCH_CONFIG } from '../utils/constants';
import { areSegmentsNearDuplicate, distance, getViewportReferenceLength } from '../utils/geometry';
import { createIdleVibration, triggerStringPluck, updateStringPhysics } from './stringPhysics';

export interface BeamUpdateResult {
  draft: BeamDraft | null;
  createdBeam: BeamString | null;
  /** Hands currently engaged in stretching a beam (suppressed from plucking) */
  stretchingHands: Set<HandSide>;
}

/**
 * Owns the lifecycle of all energy beams / virtual guitar strings.
 *
 * Interaction contract:
 * 1. Both hands enter pinch state simultaneously.
 * 2. Moving hands apart stretches a live glowing draft beam.
 * 3. Releasing either pinch freezes & commits the beam permanently in place
 *    if it meets the minimum stretch distance and is not a duplicate.
 * 4. Existing beams remain fixed on screen regardless of later hand movement.
 */
export class BeamEngine {
  private beams: BeamString[] = [];
  private draft: BeamDraft | null = null;
  private isStretching = false;
  private nextId = 1;
  private lastCommitAt = -Infinity;
  private mode: InstrumentMode = 'guitar';
  private viewportDiagonal = 1400;

  public setViewport(width: number, height: number): void {
    this.viewportDiagonal = getViewportReferenceLength(width, height);
  }

  public setMode(mode: InstrumentMode): void {
    if (this.mode === mode) return;
    this.mode = mode;

    // Recalculate pitches immediately so existing strings respond to Guitar/Bass mode
    for (let i = 0; i < this.beams.length; i += 1) {
      const beam = this.beams[i];
      const mapped = lengthPxToFrequency(beam.lengthPx, this.viewportDiagonal, this.mode);
      beam.lengthNorm = mapped.lengthNorm;
      beam.frequency = mapped.frequency;
      beam.note = mapped.note;
      beam.vibration.visualFrequency = createIdleVibration(mapped.frequency).visualFrequency;
      beam.vibration.decayRate = createIdleVibration(mapped.frequency).decayRate;
    }
  }

  public getMode(): InstrumentMode {
    return this.mode;
  }

  public getBeams(): ReadonlyArray<BeamString> {
    return this.beams;
  }

  public getDraft(): BeamDraft | null {
    return this.draft;
  }

  public update(pinchState: DualPinchState, now: number, dtSec: number): BeamUpdateResult {
    // Advance physics on every frozen playable string
    for (let i = 0; i < this.beams.length; i += 1) {
      updateStringPhysics(this.beams[i], dtSec);
    }

    const left = pinchState.Left;
    const right = pinchState.Right;
    const bothPinching =
      left.isPinching &&
      right.isPinching &&
      left.pinchPoint !== null &&
      right.pinchPoint !== null;

    const stretchingHands = new Set<HandSide>();
    let createdBeam: BeamString | null = null;

    if (bothPinching && left.pinchPoint && right.pinchPoint) {
      stretchingHands.add('Left');
      stretchingHands.add('Right');

      const p1 = { x: left.pinchPoint.x, y: left.pinchPoint.y };
      const p2 = { x: right.pinchPoint.x, y: right.pinchPoint.y };
      const lenPx = distance(p1, p2);
      const mapped = lengthPxToFrequency(lenPx, this.viewportDiagonal, this.mode);
      const isValidLength = lenPx >= BEAM_CONFIG.MIN_STRETCH_PX;

      if (!this.isStretching || !this.draft) {
        this.isStretching = true;
        this.draft = {
          id: `draft-${this.nextId}`,
          start: p1,
          end: p2,
          lengthPx: lenPx,
          lengthNorm: mapped.lengthNorm,
          frequency: mapped.frequency,
          note: mapped.note,
          isValidLength,
          startedAt: now,
          shimmerSeed: Math.random() * Math.PI * 2,
        };
      } else {
        this.draft.start = p1;
        this.draft.end = p2;
        this.draft.lengthPx = lenPx;
        this.draft.lengthNorm = mapped.lengthNorm;
        this.draft.frequency = mapped.frequency;
        this.draft.note = mapped.note;
        this.draft.isValidLength = isValidLength;
      }
    } else if (this.isStretching && this.draft) {
      // Either hand released pinch (or tracking was lost past grace window) -> freeze beam
      const candidate = this.draft;
      this.isStretching = false;
      this.draft = null;

      const lostBothRecently =
        now - left.lastSeenAt > PINCH_CONFIG.TRACKING_LOSS_GRACE_MS &&
        now - right.lastSeenAt > PINCH_CONFIG.TRACKING_LOSS_GRACE_MS;

      const cooldownOk = now - this.lastCommitAt >= BEAM_CONFIG.COMMIT_SETTLE_MS;
      const heldLongEnough = now - candidate.startedAt >= BEAM_CONFIG.MIN_STRETCH_HOLD_MS;
      const isDuplicate = this.beams.some((existing) =>
        areSegmentsNearDuplicate(
          existing.start,
          existing.end,
          candidate.start,
          candidate.end,
          BEAM_CONFIG.DUPLICATE_DISTANCE_PX
        )
      );

      if (
        candidate.isValidLength &&
        heldLongEnough &&
        cooldownOk &&
        !isDuplicate &&
        !lostBothRecently
      ) {
        const beam: BeamString = {
          id: `string-${this.nextId}`,
          start: { x: candidate.start.x, y: candidate.start.y },
          end: { x: candidate.end.x, y: candidate.end.y },
          lengthPx: candidate.lengthPx,
          lengthNorm: candidate.lengthNorm,
          frequency: candidate.frequency,
          note: candidate.note,
          status: 'active',
          active: true,
          createdAt: now,
          lastPluckTime: 0,
          pluckCount: 0,
          shimmerSeed: candidate.shimmerSeed,
          vibration: createIdleVibration(candidate.frequency),
          particles: [],
        };

        this.nextId += 1;
        this.lastCommitAt = now;

        // Enforce maximum active beam count by dropping the oldest beam
        if (this.beams.length >= BEAM_CONFIG.MAX_BEAMS) {
          this.beams.shift();
        }
        this.beams.push(beam);
        createdBeam = beam;
      }
    }

    return {
      draft: this.draft,
      createdBeam,
      stretchingHands,
    };
  }

  public applyPluck(event: PluckEvent): BeamString | null {
    const beam = this.beams.find((b) => b.id === event.beamId);
    if (!beam) return null;
    triggerStringPluck(beam, event);
    return beam;
  }

  /** Creates a beam programmatically (useful for unit tests / accessibility / debugging) */
  public clearAll(): void {
    this.beams = [];
    this.draft = null;
    this.isStretching = false;
  }
}
