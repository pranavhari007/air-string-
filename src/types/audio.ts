export type InstrumentMode = 'guitar' | 'bass';

export type AudioEngineStatus =
  | 'idle'
  | 'initializing'
  | 'ready'
  | 'suspended'
  | 'error'
  | 'unsupported';

export interface FrequencyRange {
  minHz: number;
  maxHz: number;
}

export interface InstrumentFrequencyRanges {
  guitar: FrequencyRange;
  bass: FrequencyRange;
}

export interface NoteInfo {
  name: string;
  octave: number;
  /** Human-readable label, e.g. "E3" */
  label: string;
  /** Offset from equal-tempered pitch in cents */
  cents: number;
  /** Nearest MIDI note number */
  midi: number;
}

export interface PluckAudioParams {
  frequency: number;
  /** Normalized pluck strength (0.1..1.0) */
  velocity: number;
  /** Mode for synthesis engine */
  mode: InstrumentMode;
  /** Stereo pan (-1 left .. +1 right) */
  pan?: number;
  /** Parametric pluck position along string (0..1); near 0 or 1 sounds brighter */
  pluckPosition?: number;
}

export interface AudioSnapshot {
  status: AudioEngineStatus;
  enabled: boolean;
  volume: number;
  mode: InstrumentMode;
  reverbEnabled: boolean;
  activeVoices: number;
  error: string | null;
}
