import type { InstrumentFrequencyRanges } from '../types/audio';

/** Official MediaPipe Hands 21-landmark connection topology */
export const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  // Thumb
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  // Index finger
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  // Middle finger
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  // Ring finger
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  // Pinky
  [13, 17],
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20],
];

export const LANDMARK = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  PINKY_MCP: 17,
} as const;

/** Normalized pinch distance hysteresis thresholds (relative to hand bounding-box diagonal) */
export const PINCH_CONFIG = {
  ACTIVATE_THRESHOLD: 0.21,
  RELEASE_THRESHOLD: 0.33,
  CONFIRM_HOLD_MS: 110,
  MIN_HOLD_MS: 45,
  MIN_CONFIDENCE: 0.5,
  TRACKING_LOSS_GRACE_MS: 220,
} as const;

/** Beam creation & persistence configuration */
export const BEAM_CONFIG = {
  MIN_STRETCH_PX: 70,
  MIN_STRETCH_HOLD_MS: 120,
  MIN_LENGTH_NORM: 0.06,
  MAX_LENGTH_NORM: 0.72,
  DUPLICATE_DISTANCE_PX: 26,
  MAX_BEAMS: 16,
  COMMIT_SETTLE_MS: 160,
} as const;

/** Real-time pluck detection tuning */
export const PLUCK_CONFIG = {
  COOLDOWN_MS: 145,
  MIN_SEGMENT_PX: 3.5,
  MIN_SPEED_PX_PER_SEC: 140,
  MAX_SPEED_PX_PER_SEC: 2400,
  MIN_CONFIDENCE: 0.45,
  MAX_TRACKING_GAP_MS: 180,
  NEAR_STRING_HOVER_PX: 42,
} as const;

/** Configurable logarithmic frequency ranges for Guitar and Bass */
export const INSTRUMENT_FREQUENCY_RANGES: InstrumentFrequencyRanges = {
  guitar: {
    // Long string -> E2 (82.41 Hz), Short string -> E5 (659.25 Hz)
    minHz: 82.41,
    maxHz: 659.25,
  },
  bass: {
    // Long string -> E1 (41.20 Hz), Short string -> B3 (246.94 Hz)
    minHz: 41.2,
    maxHz: 246.94,
  },
};

/** MediaPipe asset locations (local first, official CDN fallback) */
export const MEDIAPIPE_CONFIG = {
  LOCAL_WASM_PATH: '/wasm',
  CDN_WASM_PATH: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm',
  LOCAL_MODEL_PATH: '/models/hand_landmarker.task',
  CDN_MODEL_PATH:
    'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  NUM_HANDS: 2,
  MIN_HAND_DETECTION_CONFIDENCE: 0.55,
  MIN_HAND_PRESENCE_CONFIDENCE: 0.55,
  MIN_TRACKING_CONFIDENCE: 0.5,
} as const;

/** Visual theme tokens shared by Canvas renderer */
export const VISUAL_COLORS = {
  LANDMARK_CORE: '#d9ff4d',
  LANDMARK_GLOW: 'rgba(184, 255, 44, 0.85)',
  LANDMARK_TIP_CORE: '#f4ff99',
  SKELETON_LINE: 'rgba(255, 46, 76, 0.92)',
  SKELETON_GLOW: 'rgba(255, 32, 72, 0.55)',
  BEAM_CORE: '#ffffff',
  BEAM_INNER_VIOLET: '#d8b4fe',
  BEAM_VIOLET: '#8b5cf6',
  BEAM_DEEP_VIOLET: '#5b21b6',
  BEAM_INVALID: 'rgba(248, 113, 113, 0.72)',
  PLUCK_FLASH: '#ffffff',
  PULSE_VIOLET: '#c084fc',
  PINCH_RING_ACTIVE: '#e9d5ff',
  PINCH_RING_IDLE: 'rgba(217, 255, 77, 0.55)',
} as const;

export const AUDIO_DEFAULTS = {
  INITIAL_VOLUME: 0.8,
  INITIAL_MODE: 'guitar' as const,
  REVERB_ENABLED: true,
  MAX_POLYPHONY: 16,
} as const;

export const DEBUG_CONFIG = {
  MAX_LOGS: 18,
  UI_REFRESH_MS: 120,
} as const;
