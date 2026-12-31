import type { AudioEngineStatus, InstrumentMode, NoteInfo } from './audio';
import type { PinchGesturePhase } from './hand';

export type CameraStatus =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'denied'
  | 'unavailable'
  | 'error';

export type TrackingStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface DebugLogEntry {
  id: number;
  time: string;
  type: 'info' | 'pinch' | 'beam' | 'pluck' | 'audio' | 'error';
  message: string;
}

export interface LiveTelemetry {
  fps: number;
  handsCount: number;
  leftPinching: boolean;
  rightPinching: boolean;
  leftGesturePhase: PinchGesturePhase;
  rightGesturePhase: PinchGesturePhase;
  leftPinchConfidence: number;
  rightPinchConfidence: number;
  beamCount: number;
  stringCount: number;
  audioStatus: AudioEngineStatus;
  instrumentMode: InstrumentMode;
  lastNote: NoteInfo | null;
  lastFrequency: number | null;
  lastStringLengthPx: number | null;
  lastPluckTime: number | null;
  lastPluckLabel: string;
  isPlucking: boolean;
  isStretching: boolean;
  logs: DebugLogEntry[];
}
