import type { AudioEngineStatus, AudioSnapshot, InstrumentMode, PluckAudioParams } from '../types/audio';
import { AUDIO_DEFAULTS } from '../utils/constants';
import { clamp } from '../utils/geometry';
import { playBassNote } from './bassSynth';
import { playGuitarNote, type ActiveSynthVoice } from './guitarSynth';

/**
 * Generates a natural stereo hall/studio impulse response procedurally so reverb
 * runs 100% locally in the browser with zero external audio assets.
 */
function createImpulseResponse(
  context: AudioContext,
  durationSec = 2.1,
  decay = 2.8
): AudioBuffer {
  const rate = context.sampleRate;
  const length = Math.floor(rate * durationSec);
  const impulse = context.createBuffer(2, length, rate);

  for (let ch = 0; ch < 2; ch += 1) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      const env = Math.pow(1 - t, decay);
      // Slight gentle lowpass damping simulates warm room air absorption
      const white = Math.random() * 2 - 1;
      lp = lp * 0.35 + white * 0.65;
      // Soft initial pre-delay taper
      const preDelayFade = i < rate * 0.014 ? i / (rate * 0.014) : 1;
      data[i] = lp * env * preDelayFade * 0.55;
    }
  }
  return impulse;
}

/**
 * Dedicated low-latency polyphonic Web Audio engine for AIR GESTURE.
 * Manages a single AudioContext, master compression (anti-clipping), stereo
 * convolution reverb, active voice pooling, and clean teardown.
 */
export class AudioEngine {
  private context: AudioContext | null = null;
  private busGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;

  private activeVoices = new Set<ActiveSynthVoice>();
  private status: AudioEngineStatus = 'idle';
  private enabled = true;
  private volume: number = AUDIO_DEFAULTS.INITIAL_VOLUME;
  private mode: InstrumentMode = AUDIO_DEFAULTS.INITIAL_MODE;
  private reverbEnabled: boolean = AUDIO_DEFAULTS.REVERB_ENABLED;
  private error: string | null = null;
  private listeners = new Set<(snapshot: AudioSnapshot) => void>();

  public subscribe(listener: (snapshot: AudioSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSnapshot(): AudioSnapshot {
    return {
      status: this.status,
      enabled: this.enabled,
      volume: this.volume,
      mode: this.mode,
      reverbEnabled: this.reverbEnabled,
      activeVoices: this.activeVoices.size,
      error: this.error,
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  private updateGainRouting(): void {
    if (!this.context || !this.masterGain || !this.dryGain || !this.wetGain) return;
    const now = this.context.currentTime;
    // Slight headroom boost (1.25x at 100%) paired with the bus limiter gives strong,
    // clear laptop-speaker volume while keeping polyphonic chords distortion-free.
    const targetMaster = this.enabled ? this.volume * 1.25 : 0;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(targetMaster, now, 0.008);

    // Keep dry attack strong so reverb adds space without washing out loudness
    const targetWet = this.reverbEnabled ? 0.28 : 0;
    const targetDry = this.reverbEnabled ? 0.96 : 1.0;
    this.wetGain.gain.cancelScheduledValues(now);
    this.dryGain.gain.cancelScheduledValues(now);
    this.wetGain.gain.setTargetAtTime(targetWet, now, 0.02);
    this.dryGain.gain.setTargetAtTime(targetDry, now, 0.02);
  }

  /**
   * Initializes or resumes the shared AudioContext.
   * Must be called from a user gesture (e.g. START PLAYING button).
   */
  public async init(): Promise<boolean> {
    if (typeof window === 'undefined') return false;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    if (!AudioCtx) {
      this.status = 'unsupported';
      this.error = 'Web Audio API is not supported in this browser.';
      this.emit();
      return false;
    }

    try {
      if (!this.context) {
        this.status = 'initializing';
        this.error = null;
        this.emit();

        const ctx = new AudioCtx({ latencyHint: 'interactive' });
        this.context = ctx;

        // Voice summing bus -> Dry + Stereo Convolver Wet -> Master Gain -> Glue Compressor -> Brickwall Limiter -> Output
        this.busGain = ctx.createGain();
        this.busGain.gain.value = 1.0;

        this.dryGain = ctx.createGain();
        this.wetGain = ctx.createGain();

        this.convolver = ctx.createConvolver();
        this.convolver.buffer = createImpulseResponse(ctx, 1.9, 3.0);

        this.masterGain = ctx.createGain();

        // Transparent glue compression preserves slow/normal/fast pluck dynamics
        this.compressor = ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -6;
        this.compressor.knee.value = 12;
        this.compressor.ratio.value = 3.5;
        this.compressor.attack.value = 0.004;
        this.compressor.release.value = 0.12;

        // Safety brickwall limiter prevents digital clipping on loud chords
        this.limiter = ctx.createDynamicsCompressor();
        this.limiter.threshold.value = -1.2;
        this.limiter.knee.value = 0;
        this.limiter.ratio.value = 20;
        this.limiter.attack.value = 0.001;
        this.limiter.release.value = 0.06;

        this.busGain.connect(this.dryGain);
        this.busGain.connect(this.convolver);
        this.convolver.connect(this.wetGain);

        this.dryGain.connect(this.masterGain);
        this.wetGain.connect(this.masterGain);
        this.masterGain.connect(this.compressor);
        this.compressor.connect(this.limiter);
        this.limiter.connect(ctx.destination);

        ctx.onstatechange = () => {
          if (!this.context) return;
          if (this.context.state === 'running') {
            this.status = 'ready';
          } else if (this.context.state === 'suspended') {
            this.status = 'suspended';
          }
          this.emit();
        };

        this.updateGainRouting();
      }

      if (this.context.state === 'suspended') {
        await this.context.resume();
      }

      this.status = this.context.state === 'running' ? 'ready' : 'suspended';
      this.error = null;
      this.emit();
      return this.status === 'ready';
    } catch (err) {
      this.status = 'error';
      this.error =
        err instanceof Error ? err.message : 'Failed to initialize Web Audio engine.';
      this.emit();
      return false;
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.updateGainRouting();
    this.emit();
  }

  public setVolume(volume: number): void {
    this.volume = clamp(volume, 0, 1);
    this.updateGainRouting();
    this.emit();
  }

  public setMode(mode: InstrumentMode): void {
    this.mode = mode;
    this.emit();
  }

  public setReverbEnabled(enabled: boolean): void {
    this.reverbEnabled = enabled;
    this.updateGainRouting();
    this.emit();
  }

  public getStatus(): AudioEngineStatus {
    return this.status;
  }

  public isReady(): boolean {
    return this.context !== null && this.context.state === 'running';
  }

  /**
   * Triggers a polyphonic plucked string note. Silently no-ops if audio is muted
   * or not yet unlocked by a user gesture.
   */
  public pluck(params: PluckAudioParams): boolean {
    if (!this.enabled || !this.context || !this.busGain) {
      return false;
    }

    if (this.context.state === 'suspended') {
      // Attempt non-blocking resume; report suspended if browser blocks it
      void this.context.resume().catch(() => {});
      this.status = 'suspended';
      this.emit();
      return false;
    }

    // Voice stealing guard to preserve low latency under rapid strumming
    if (this.activeVoices.size >= AUDIO_DEFAULTS.MAX_POLYPHONY) {
      const oldest = this.activeVoices.values().next().value;
      if (oldest) {
        oldest.stop(true);
        this.activeVoices.delete(oldest);
      }
    }

    try {
      const voice =
        params.mode === 'bass'
          ? playBassNote({
              context: this.context,
              destination: this.busGain,
              frequency: params.frequency,
              velocity: params.velocity,
              pan: params.pan,
              pluckPosition: params.pluckPosition,
            })
          : playGuitarNote({
              context: this.context,
              destination: this.busGain,
              frequency: params.frequency,
              velocity: params.velocity,
              pan: params.pan,
              pluckPosition: params.pluckPosition,
            });

      this.activeVoices.add(voice);
      this.emit();

      void voice.ended.then(() => {
        this.activeVoices.delete(voice);
        this.emit();
      });

      return true;
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Audio playback error.';
      this.status = 'error';
      this.emit();
      return false;
    }
  }

  /** Gently stops all ringing notes (e.g. when clearing all strings) */
  public stopAllNotes(): void {
    this.activeVoices.forEach((voice) => voice.stop(false));
    this.activeVoices.clear();
    this.emit();
  }

  public dispose(): void {
    this.stopAllNotes();
    if (this.context) {
      const ctx = this.context;
      this.context = null;
      this.busGain = null;
      this.dryGain = null;
      this.wetGain = null;
      this.convolver = null;
      this.masterGain = null;
      this.compressor = null;
      this.limiter = null;
      void ctx.close().catch(() => {});
    }
    this.status = 'idle';
    this.emit();
  }
}

/** Shared audio engine instance reused across the whole app */
export const audioEngine = new AudioEngine();
