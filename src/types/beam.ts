import type { HandSide, Point2D } from './hand';
import type { NoteInfo } from './audio';

export type BeamStatus = 'stretching' | 'active';

export interface EnergyParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  alpha: number;
}

export interface PulseWave {
  /** Parametric position along string (0..1) */
  position: number;
  /** Speed in normalized units per second (positive or negative) */
  speed: number;
  /** Remaining intensity (0..1) */
  intensity: number;
  /** Creation time (ms) */
  createdAt: number;
}

export interface StringVibrationState {
  /** Whether string is visibly vibrating */
  isVibrating: boolean;
  /** Current peak amplitude in pixels */
  amplitude: number;
  /** Current vibration phase (radians) */
  phase: number;
  /** Visual angular frequency (rad/s) derived from pitch */
  visualFrequency: number;
  /** Exponential decay factor per second */
  decayRate: number;
  /** Parametric position where plucked (0..1) */
  pluckRatio: number;
  /** Signed normal direction of pluck (-1 or 1) */
  direction: number;
  /** Temporary extra glow intensity (0..1) */
  glowBoost: number;
  /** Active traveling energy pulses */
  pulses: PulseWave[];
}

export interface BeamString {
  id: string;
  start: Point2D;
  end: Point2D;
  /** Pixel length in canvas CSS pixels */
  lengthPx: number;
  /** Length normalized to viewport reference scale */
  lengthNorm: number;
  /** Fundamental frequency (Hz) */
  frequency: number;
  /** Nearest musical note metadata */
  note: NoteInfo;
  status: BeamStatus;
  active: boolean;
  createdAt: number;
  lastPluckTime: number;
  pluckCount: number;
  /** Seed used for subtle idle shimmer */
  shimmerSeed: number;
  vibration: StringVibrationState;
  particles: EnergyParticle[];
}

export interface BeamDraft {
  id: string;
  start: Point2D;
  end: Point2D;
  lengthPx: number;
  lengthNorm: number;
  frequency: number;
  note: NoteInfo;
  isValidLength: boolean;
  startedAt: number;
  shimmerSeed: number;
}

export interface PluckEvent {
  beamId: string;
  handSide: HandSide;
  intersection: Point2D;
  /** Parametric position along string (0..1) */
  ratio: number;
  /** Finger crossing speed in px/s */
  speed: number;
  /** Normalized pluck velocity (0..1) */
  velocity: number;
  /** Direction along string normal (+1 or -1) */
  direction: number;
  /** Normal vector component of crossing velocity */
  normalSpeed: number;
  frequency: number;
  note: NoteInfo;
  stringLengthPx: number;
  timestamp: number;
}
