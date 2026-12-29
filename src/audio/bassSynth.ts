import { clamp } from '../utils/geometry';
import type { ActiveSynthVoice } from './guitarSynth';

const BASS_BUFFER_CACHE = new Map<string, AudioBuffer>();
const MAX_BASS_CACHE = 40;

function fastTanh(x: number): number {
  if (x <= -3) return -1;
  if (x >= 3) return 1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
}

/**
 * Generates a thick, woody Karplus-Strong bass string buffer with heavier
 * damping, controlled metallic snap on fast plucks, and accurate pitch tracking.
 */
function createKarplusStrongBassBuffer(
  context: BaseAudioContext,
  frequency: number,
  velocity: number,
  pluckPosition: number,
  durationSec: number
): AudioBuffer {
  const sampleRate = context.sampleRate;
  const totalSamples = Math.floor(sampleRate * durationSec);
  const buffer = context.createBuffer(1, totalSamples, sampleRate);
  const output = buffer.getChannelData(0);

  const safeFreq = clamp(frequency, 32, 320);
  const velBucket = Math.round(velocity * 5);
  const posBucket = Math.round(pluckPosition * 4);
  const cacheKey = `${context.sampleRate}|${Math.round(safeFreq * 2)}|${velBucket}|${posBucket}`;
  const cached = BASS_BUFFER_CACHE.get(cacheKey);
  if (cached) {
    BASS_BUFFER_CACHE.delete(cacheKey);
    BASS_BUFFER_CACHE.set(cacheKey, cached);
    return cached;
  }

  const exactPeriod = sampleRate / safeFreq;

  // Long sustain with low-treble damping
  const decay = clamp(0.9982 - (safeFreq - 41) * 0.000008, 0.994, 0.9986);
  const damp = clamp(0.56 + (1 - velocity) * 0.12, 0.5, 0.72);
  // Compensate for the phase delay introduced by the one-pole lowpass loop filter
  const lpDelay = damp / (1 - damp);
  const targetDelay = Math.max(4, exactPeriod - lpDelay);
  const delayLen = Math.max(4, Math.floor(targetDelay));
  const frac = targetDelay - delayLen;

  const delay = new Float32Array(delayLen);
  const brightness = clamp(0.18 + velocity * 0.45, 0.15, 0.72);
  let prevNoise = 0;

  for (let i = 0; i < delayLen; i += 1) {
    const rawNoise = Math.random() * 2 - 1;
    prevNoise = prevNoise * (1 - brightness) + rawNoise * brightness;
    const fundamental = Math.sin((2 * Math.PI * i) / delayLen) * 0.48;
    const secondHarmonic = Math.sin((4 * Math.PI * i) / delayLen) * 0.16 * velocity;
    delay[i] = prevNoise * 0.58 + fundamental + secondHarmonic;
  }

  // Smooth comb filter for rounded finger-plucked bass tone
  const pickOffset = Math.max(1, Math.floor(clamp(pluckPosition, 0.15, 0.85) * delayLen * 0.45));
  const loop = new Float32Array(delayLen);
  for (let i = 0; i < delayLen; i += 1) {
    loop[i] = delay[i] - 0.35 * delay[(i - pickOffset + delayLen) % delayLen];
  }

  let readIndex = 0;
  let prevSample = loop[delayLen - 1];
  let lastFiltered = 0;

  for (let i = 0; i < totalSamples; i += 1) {
    const curr = loop[readIndex];
    const interp = curr + frac * (prevSample - curr);
    prevSample = curr;

    const filtered = decay * ((1 - damp) * interp + damp * lastFiltered);
    lastFiltered = filtered;
    loop[readIndex] = filtered;

    let env = 1;
    if (i < 48) {
      env = i / 48;
    } else if (i > totalSamples - Math.floor(sampleRate * 0.12)) {
      env = (totalSamples - i) / Math.floor(sampleRate * 0.12);
    }

    output[i] = curr * env;
    readIndex = (readIndex + 1) % delayLen;
  }

  // Normalize peak then apply gentle soft-saturation to lift bass body RMS cleanly
  let peak = 0;
  for (let i = 0; i < totalSamples; i += 1) {
    const abs = Math.abs(output[i]);
    if (abs > peak) peak = abs;
  }
  const norm = peak > 0.0001 ? 1 / peak : 1;
  const drive = 1.75;
  const tanhNorm = fastTanh(drive);
  const scale = norm * drive;
  const outScale = 0.96 / tanhNorm;
  for (let i = 0; i < totalSamples; i += 1) {
    output[i] = fastTanh(output[i] * scale) * outScale;
  }

  if (BASS_BUFFER_CACHE.size >= MAX_BASS_CACHE) {
    const oldestKey = BASS_BUFFER_CACHE.keys().next().value;
    if (oldestKey !== undefined) BASS_BUFFER_CACHE.delete(oldestKey);
  }
  BASS_BUFFER_CACHE.set(cacheKey, buffer);

  return buffer;
}

export interface BassPluckOptions {
  context: AudioContext;
  destination: AudioNode;
  frequency: number;
  velocity: number;
  pan?: number;
  pluckPosition?: number;
}

/**
 * Triggers a rich polyphonic bass note combining Karplus-Strong string physics
 * with a deep sub-fundamental bloom and punchy low-mid growl.
 */
export function playBassNote({
  context,
  destination,
  frequency,
  velocity,
  pan = 0,
  pluckPosition = 0.35,
}: BassPluckOptions): ActiveSynthVoice {
  const now = context.currentTime;
  const safeVel = clamp(velocity, 0.14, 1.0);
  const safeFreq = clamp(frequency, 32, 320);
  const duration = clamp(4.1 - Math.log2(safeFreq / 40) * 0.45, 2.1, 4.3);

  const buffer = createKarplusStrongBassBuffer(
    context,
    safeFreq,
    safeVel,
    pluckPosition,
    duration
  );

  const source = context.createBufferSource();
  source.buffer = buffer;

  const velGain = Math.pow(safeVel, 1.15);

  // Sub-fundamental sine reinforces deep physical weight on headphones/monitors
  const subOsc = context.createOscillator();
  subOsc.type = 'sine';
  subOsc.frequency.value = safeFreq;

  const subGain = context.createGain();
  const subPeak = 0.36 + velGain * 0.38;
  subGain.gain.setValueAtTime(0.0001, now);
  subGain.gain.linearRampToValueAtTime(subPeak, now + 0.012);
  subGain.gain.exponentialRampToValueAtTime(subPeak * 0.65, now + 0.42);
  subGain.gain.exponentialRampToValueAtTime(0.0008, now + duration * 0.94);

  // Strong 2nd harmonic warmth uses psychoacoustic missing-fundamental perception
  // so deep bass notes (E1-E2) project clearly on small laptop speakers.
  const harmonicOsc = context.createOscillator();
  harmonicOsc.type = 'triangle';
  harmonicOsc.frequency.value = safeFreq * 2;

  const harmonicGain = context.createGain();
  const harmonicPeak = 0.18 + velGain * 0.34;
  harmonicGain.gain.setValueAtTime(0.0001, now);
  harmonicGain.gain.linearRampToValueAtTime(harmonicPeak, now + 0.008);
  harmonicGain.gain.exponentialRampToValueAtTime(harmonicPeak * 0.48, now + 0.36);
  harmonicGain.gain.exponentialRampToValueAtTime(0.0006, now + duration * 0.72);

  // Subtle 3rd harmonic finger-growl gives bass pluck clarity on compact speakers
  const growlOsc = context.createOscillator();
  growlOsc.type = 'triangle';
  growlOsc.frequency.value = safeFreq * 3;

  const growlGain = context.createGain();
  const growlPeak = 0.06 + velGain * 0.16;
  growlGain.gain.setValueAtTime(0.0001, now);
  growlGain.gain.linearRampToValueAtTime(growlPeak, now + 0.006);
  growlGain.gain.exponentialRampToValueAtTime(0.0005, now + Math.min(0.95, duration * 0.42));

  // Lowpass cabinet contour (open enough to retain laptop-speaker upper bass articulation)
  const cabFilter = context.createBiquadFilter();
  cabFilter.type = 'lowpass';
  cabFilter.frequency.setValueAtTime(clamp(750 + safeVel * 2400, 700, 3400), now);
  cabFilter.frequency.exponentialRampToValueAtTime(clamp(safeFreq * 5.2, 340, 1250), now + 0.85);
  cabFilter.Q.value = 1.05;

  // Upper-bass punch boost tuned for both headphones and laptop speakers
  const punchEq = context.createBiquadFilter();
  punchEq.type = 'peaking';
  punchEq.frequency.value = 128;
  punchEq.Q.value = 1.1;
  punchEq.gain.value = 4.8;

  // Master voice envelope with clear slow / normal / fast loudness contrast
  const gainNode = context.createGain();
  const peakGain = 0.28 + velGain * 0.94;
  gainNode.gain.setValueAtTime(0.0001, now);
  gainNode.gain.linearRampToValueAtTime(peakGain, now + 0.006);
  gainNode.gain.exponentialRampToValueAtTime(peakGain * 0.8, now + 0.28);
  gainNode.gain.exponentialRampToValueAtTime(0.0008, now + duration);

  const panner = context.createStereoPanner();
  panner.pan.value = clamp(pan, -0.5, 0.5);

  source.connect(cabFilter);
  harmonicOsc.connect(harmonicGain);
  harmonicGain.connect(cabFilter);
  growlOsc.connect(growlGain);
  growlGain.connect(cabFilter);
  cabFilter.connect(punchEq);
  subOsc.connect(subGain);
  subGain.connect(punchEq);
  punchEq.connect(gainNode);
  gainNode.connect(panner);
  panner.connect(destination);

  let cleaned = false;
  let resolveEnded!: () => void;
  const ended = new Promise<void>((resolve) => {
    resolveEnded = resolve;
  });

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      source.disconnect();
      subOsc.disconnect();
      subGain.disconnect();
      harmonicOsc.disconnect();
      harmonicGain.disconnect();
      growlOsc.disconnect();
      growlGain.disconnect();
      cabFilter.disconnect();
      punchEq.disconnect();
      gainNode.disconnect();
      panner.disconnect();
    } catch {
      // Ignore already disconnected nodes
    }
    resolveEnded();
  };

  source.onended = cleanup;

  source.start(now);
  subOsc.start(now);
  harmonicOsc.start(now);
  growlOsc.start(now);
  source.stop(now + duration);
  subOsc.stop(now + duration);
  harmonicOsc.stop(now + duration);
  growlOsc.stop(now + duration);

  const stop = (immediate = false) => {
    const t = context.currentTime;
    try {
      gainNode.gain.cancelScheduledValues(t);
      gainNode.gain.setValueAtTime(Math.max(gainNode.gain.value, 0.0001), t);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, t + (immediate ? 0.03 : 0.14));
      const stopAt = t + (immediate ? 0.04 : 0.16);
      source.stop(stopAt);
      subOsc.stop(stopAt);
      harmonicOsc.stop(stopAt);
      growlOsc.stop(stopAt);
    } catch {
      cleanup();
    }
  };

  return { stop, ended };
}
