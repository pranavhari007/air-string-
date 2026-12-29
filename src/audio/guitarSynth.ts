import { clamp } from '../utils/geometry';

export interface ActiveSynthVoice {
  stop: (immediate?: boolean) => void;
  ended: Promise<void>;
}

const GUITAR_BUFFER_CACHE = new Map<string, AudioBuffer>();
const MAX_BUFFER_CACHE = 40;

function fastTanh(x: number): number {
  if (x <= -3) return -1;
  if (x >= 3) return 1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
}

/**
 * Generates a realistic plucked guitar string buffer using the Karplus-Strong
 * physical modeling algorithm with fractional delay tuning, pluck-position
 * comb filtering, and velocity-dependent pick/finger excitation.
 */
function createKarplusStrongGuitarBuffer(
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

  const safeFreq = clamp(frequency, 60, 1400);
  const velBucket = Math.round(velocity * 5);
  const posBucket = Math.round(pluckPosition * 4);
  const cacheKey = `${context.sampleRate}|${Math.round(safeFreq * 2)}|${velBucket}|${posBucket}`;
  const cached = GUITAR_BUFFER_CACHE.get(cacheKey);
  if (cached) {
    GUITAR_BUFFER_CACHE.delete(cacheKey);
    GUITAR_BUFFER_CACHE.set(cacheKey, cached);
    return cached;
  }

  const exactPeriod = sampleRate / safeFreq;

  // Subtle damping coefficient for realistic wooden guitar treble roll-off
  const damp = clamp(0.46 + (1 - velocity) * 0.12, 0.42, 0.58);
  // Compensate for the phase delay introduced by the one-pole lowpass loop filter
  const lpDelay = damp / (1 - damp);
  const targetDelay = Math.max(2, exactPeriod - lpDelay);
  const delayLen = Math.max(2, Math.floor(targetDelay));
  const frac = targetDelay - delayLen;

  // Initialize delay line with filtered noise + gentle sinusoidal body hint
  const delay = new Float32Array(delayLen);
  const brightness = clamp(0.28 + velocity * 0.65, 0.2, 0.95);

  let prevNoise = 0;
  for (let i = 0; i < delayLen; i += 1) {
    const rawNoise = Math.random() * 2 - 1;
    // Soft lowpass on excitation for softer plucks, brighter for fast plucks
    prevNoise = prevNoise * (1 - brightness) + rawNoise * brightness;
    const bodyHint = Math.sin((2 * Math.PI * i) / delayLen) * 0.22;
    delay[i] = prevNoise * 0.85 + bodyHint;
  }

  // Apply pluck-position comb filter (simulates plucking near bridge vs sound hole)
  const clampedPos = clamp(pluckPosition, 0.1, 0.9);
  const pickOffset = Math.max(1, Math.floor(clampedPos * delayLen * 0.5));
  const excited = new Float32Array(delayLen);
  for (let i = 0; i < delayLen; i += 1) {
    const delayedIdx = (i - pickOffset + delayLen) % delayLen;
    excited[i] = delay[i] - 0.55 * delay[delayedIdx];
  }

  // Pitch-dependent decay factor: higher notes decay naturally faster than low strings
  const decay = clamp(0.9968 - (safeFreq - 82) * 0.0000042, 0.991, 0.9972);

  let readIndex = 0;
  let prevSample = excited[delayLen - 1];
  let lastFiltered = 0;

  for (let i = 0; i < totalSamples; i += 1) {
    const curr = excited[readIndex];
    const nextIdx = (readIndex + 1) % delayLen;

    // Interpolate backward between delayLen (curr) and delayLen + 1 (prevSample)
    // so the effective fractional delay is exactly delayLen + frac samples.
    const interpolated = curr + frac * (prevSample - curr);
    prevSample = curr;

    // Classic Karplus-Strong weighted averaging low-pass loop
    const filtered = decay * ((1 - damp) * interpolated + damp * lastFiltered);
    lastFiltered = filtered;
    excited[readIndex] = filtered;

    // Gentle attack ramp (avoid click on sample 0) + smooth tail fade
    let env = 1;
    if (i < 24) {
      env = i / 24;
    } else if (i > totalSamples - Math.floor(sampleRate * 0.08)) {
      env = (totalSamples - i) / Math.floor(sampleRate * 0.08);
    }

    output[i] = curr * env;
    readIndex = nextIdx;
  }

  // Normalize peak then apply gentle soft-saturation to lift ringing string body RMS
  // without losing natural plucked acoustic dynamics or clipping.
  let peak = 0;
  for (let i = 0; i < totalSamples; i += 1) {
    const abs = Math.abs(output[i]);
    if (abs > peak) peak = abs;
  }
  const norm = peak > 0.0001 ? 1 / peak : 1;
  const drive = 1.9;
  const tanhNorm = fastTanh(drive);
  const scale = norm * drive;
  const outScale = 0.96 / tanhNorm;
  for (let i = 0; i < totalSamples; i += 1) {
    output[i] = fastTanh(output[i] * scale) * outScale;
  }

  if (GUITAR_BUFFER_CACHE.size >= MAX_BUFFER_CACHE) {
    const oldestKey = GUITAR_BUFFER_CACHE.keys().next().value;
    if (oldestKey !== undefined) GUITAR_BUFFER_CACHE.delete(oldestKey);
  }
  GUITAR_BUFFER_CACHE.set(cacheKey, buffer);

  return buffer;
}

export interface GuitarPluckOptions {
  context: AudioContext;
  destination: AudioNode;
  frequency: number;
  velocity: number;
  pan?: number;
  pluckPosition?: number;
}

/**
 * Triggers a polyphonic guitar note with Karplus-Strong string synthesis,
 * body resonance filtering, velocity-sensitive brilliance, and stereo panning.
 */
export function playGuitarNote({
  context,
  destination,
  frequency,
  velocity,
  pan = 0,
  pluckPosition = 0.28,
}: GuitarPluckOptions): ActiveSynthVoice {
  const now = context.currentTime;
  const safeVel = clamp(velocity, 0.12, 1.0);
  const safeFreq = clamp(frequency, 65, 1400);
  // Longer sustain on lower guitar strings
  const duration = clamp(3.4 - Math.log2(safeFreq / 80) * 0.45, 1.5, 3.6);

  const buffer = createKarplusStrongGuitarBuffer(
    context,
    safeFreq,
    safeVel,
    pluckPosition,
    duration
  );

  const source = context.createBufferSource();
  source.buffer = buffer;

  // Dynamic brightness lowpass filter (opens on fast pluck, decays smoothly)
  const brightnessFilter = context.createBiquadFilter();
  brightnessFilter.type = 'lowpass';
  const peakCutoff = clamp(safeFreq * (4.0 + safeVel * 9.0), 1100, 13000);
  const tailCutoff = clamp(safeFreq * 2.8, 540, 4200);
  brightnessFilter.frequency.setValueAtTime(peakCutoff, now);
  brightnessFilter.frequency.exponentialRampToValueAtTime(tailCutoff, now + duration * 0.72);
  brightnessFilter.Q.value = 0.75;

  // Acoustic body resonance peaking EQ (warm hollow body, audible on small speakers)
  const bodyEq = context.createBiquadFilter();
  bodyEq.type = 'peaking';
  bodyEq.frequency.value = clamp(safeFreq < 150 ? 155 : 230, 120, 290);
  bodyEq.Q.value = 1.25;
  bodyEq.gain.value = 5.2;

  // Soft pick/nail transient harmonic shimmer (stronger on fast plucks)
  const sparkleEq = context.createBiquadFilter();
  sparkleEq.type = 'highshelf';
  sparkleEq.frequency.value = 2600;
  sparkleEq.gain.value = -2.5 + safeVel * 6.0;

  // Velocity-scaled amplitude envelope with clear slow / normal / fast loudness contrast
  const velGain = Math.pow(safeVel, 1.15);
  const gainNode = context.createGain();
  const peakGain = 0.24 + velGain * 0.96;
  gainNode.gain.setValueAtTime(0.0001, now);
  gainNode.gain.linearRampToValueAtTime(peakGain, now + 0.005);
  gainNode.gain.exponentialRampToValueAtTime(peakGain * 0.78, now + 0.18);
  gainNode.gain.exponentialRampToValueAtTime(0.0008, now + duration);

  // Stereo panner places strings spatially across the stage
  const panner = context.createStereoPanner();
  panner.pan.value = clamp(pan, -0.75, 0.75);

  // Subtle fundamental warmth layer for fuller lower guitar notes on laptop speakers
  const bodyOsc = context.createOscillator();
  bodyOsc.type = 'triangle';
  bodyOsc.frequency.value = safeFreq;

  const bodyOscGain = context.createGain();
  const bodyLevel = safeFreq < 220 ? 0.22 * (0.3 + velGain * 0.7) : 0.1 * (0.3 + velGain * 0.7);
  bodyOscGain.gain.setValueAtTime(0.0001, now);
  bodyOscGain.gain.linearRampToValueAtTime(bodyLevel, now + 0.01);
  bodyOscGain.gain.exponentialRampToValueAtTime(0.0005, now + Math.min(1.8, duration * 0.65));

  source.connect(brightnessFilter);
  bodyOsc.connect(bodyOscGain);
  bodyOscGain.connect(brightnessFilter);
  brightnessFilter.connect(bodyEq);
  bodyEq.connect(sparkleEq);
  sparkleEq.connect(gainNode);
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
      bodyOsc.disconnect();
      bodyOscGain.disconnect();
      brightnessFilter.disconnect();
      bodyEq.disconnect();
      sparkleEq.disconnect();
      gainNode.disconnect();
      panner.disconnect();
    } catch {
      // Node already disconnected
    }
    resolveEnded();
  };

  source.onended = cleanup;

  source.start(now);
  bodyOsc.start(now);
  source.stop(now + duration);
  bodyOsc.stop(now + duration);

  const stop = (immediate = false) => {
    const t = context.currentTime;
    try {
      gainNode.gain.cancelScheduledValues(t);
      gainNode.gain.setValueAtTime(Math.max(gainNode.gain.value, 0.0001), t);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, t + (immediate ? 0.03 : 0.12));
      const stopAt = t + (immediate ? 0.04 : 0.14);
      source.stop(stopAt);
      bodyOsc.stop(stopAt);
    } catch {
      cleanup();
    }
  };

  return { stop, ended };
}
