import type { FrequencyRange, InstrumentFrequencyRanges, InstrumentMode, NoteInfo } from '../types/audio';
import { BEAM_CONFIG, INSTRUMENT_FREQUENCY_RANGES } from '../utils/constants';
import { clamp } from '../utils/geometry';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function clampFrequency(frequency: number, range: FrequencyRange): number {
  return clamp(frequency, range.minHz, range.maxHz);
}

/**
 * Maps a normalized string length (relative to viewport diagonal) to a continuous
 * musical frequency using an inverse logarithmic relationship:
 *
 *   Short string  -> High pitch (f_max)
 *   Medium string -> Mid-range pitch
 *   Long string   -> Deep low pitch (f_min)
 *
 * Because both length and frequency are mapped logarithmically, equal proportional
 * changes in physical beam length always correspond to equal musical intervals.
 */
export function lengthToFrequency(
  lengthNorm: number,
  mode: InstrumentMode,
  ranges: InstrumentFrequencyRanges = INSTRUMENT_FREQUENCY_RANGES
): number {
  const range = ranges[mode];
  const minL = BEAM_CONFIG.MIN_LENGTH_NORM;
  const maxL = BEAM_CONFIG.MAX_LENGTH_NORM;

  const clampedL = clamp(lengthNorm, minL, maxL);
  const logMin = Math.log(minL);
  const logMax = Math.log(maxL);
  const t = clamp((Math.log(clampedL) - logMin) / (logMax - logMin), 0, 1);

  // f(t) = f_max * (f_min / f_max)^t  ==> inversely proportional to length
  const freq = range.maxHz * Math.pow(range.minHz / range.maxHz, t);
  return clampFrequency(freq, range);
}

/** Convenience helper converting pixel length + viewport diagonal to Hz */
export function lengthPxToFrequency(
  lengthPx: number,
  viewportDiagonal: number,
  mode: InstrumentMode,
  ranges: InstrumentFrequencyRanges = INSTRUMENT_FREQUENCY_RANGES
): { lengthNorm: number; frequency: number; note: NoteInfo } {
  const safeDiag = Math.max(400, viewportDiagonal);
  const lengthNorm = clamp(lengthPx / safeDiag, 0.01, 1.5);
  const frequency = lengthToFrequency(lengthNorm, mode, ranges);
  return {
    lengthNorm,
    frequency,
    note: frequencyToNote(frequency),
  };
}

/** Converts frequency in Hz to nearest equal-tempered musical note (A4 = 440 Hz) */
export function frequencyToNote(frequency: number): NoteInfo {
  const safeFreq = Math.max(20, frequency);
  const midiFloat = 69 + 12 * Math.log2(safeFreq / 440);
  const midi = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midi) * 100);
  const noteIndex = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const name = NOTE_NAMES[noteIndex];

  return {
    name,
    octave,
    label: `${name}${octave}`,
    cents,
    midi,
  };
}

/** Human-friendly pitch tier label for HUD feedback */
export function describeRegister(lengthNorm: number): string {
  if (lengthNorm < 0.16) return 'High';
  if (lengthNorm < 0.34) return 'Mid';
  return 'Bass';
}
