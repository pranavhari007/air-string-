import { memo } from 'react';
import type { AudioSnapshot, InstrumentMode, NoteInfo } from '../types/audio';
import { VolumeIcon, VolumeMuteIcon, WaveIcon } from './Icons';

interface AudioControlsProps {
  audio: AudioSnapshot;
  lastNote: NoteInfo | null;
  lastFrequency: number | null;
  lastStringLengthPx: number | null;
  isPlucking: boolean;
  onToggleSound: () => void;
  onVolumeChange: (volume: number) => void;
  onModeChange: (mode: InstrumentMode) => void;
  onToggleReverb: () => void;
  onEnableAudio: () => void;
}

export const AudioControls = memo(function AudioControls({
  audio,
  lastNote,
  lastFrequency,
  lastStringLengthPx,
  isPlucking,
  onToggleSound,
  onVolumeChange,
  onModeChange,
  onToggleReverb,
  onEnableAudio,
}: AudioControlsProps) {
  const needsUnlock = audio.status === 'idle' || audio.status === 'suspended';

  return (
    <aside
      className={`audio-panel glass-panel ${isPlucking ? 'is-plucked' : ''}`}
      aria-label="Audio controls"
    >
      <div className="audio-header">
        <span className="panel-eyebrow">SOUND ENGINE</span>
        <span className={`pluck-indicator ${isPlucking ? 'active' : ''}`}>
          <i />
          {isPlucking ? 'PLUCKED' : 'READY'}
        </span>
      </div>

      {/* Live note / frequency / string length readout */}
      <div className="note-readout">
        <div className="note-primary">
          <span className="note-symbol">{lastNote ? lastNote.label : '--'}</span>
          <span className="note-meta-label">
            {audio.mode === 'bass' ? 'BASS' : 'GUITAR'}
          </span>
        </div>
        <div className="note-metrics">
          <div>
            <label>FREQ</label>
            <span>{lastFrequency ? `${lastFrequency.toFixed(1)} Hz` : '—'}</span>
          </div>
          <div>
            <label>LENGTH</label>
            <span>{lastStringLengthPx ? `${Math.round(lastStringLengthPx)} px` : '—'}</span>
          </div>
        </div>
      </div>

      {/* Guitar / Bass segmented switch */}
      <div className="mode-toggle" role="radiogroup" aria-label="Instrument mode">
        <button
          type="button"
          role="radio"
          aria-checked={audio.mode === 'guitar'}
          className={`mode-btn ${audio.mode === 'guitar' ? 'active' : ''}`}
          onClick={() => onModeChange('guitar')}
        >
          Guitar
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={audio.mode === 'bass'}
          className={`mode-btn ${audio.mode === 'bass' ? 'active' : ''}`}
          onClick={() => onModeChange('bass')}
        >
          Bass
        </button>
      </div>

      {/* Master volume slider */}
      <div className="slider-row">
        <button
          type="button"
          className={`icon-chip ${audio.enabled ? 'is-on' : 'is-off'}`}
          onClick={onToggleSound}
          title={audio.enabled ? 'Mute audio' : 'Unmute audio'}
          aria-label={audio.enabled ? 'Mute audio' : 'Unmute audio'}
        >
          {audio.enabled ? <VolumeIcon width={15} height={15} /> : <VolumeMuteIcon width={15} height={15} />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={audio.volume}
          onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
          className="volume-slider"
          aria-label="Master volume"
        />
        <span className="volume-value">{Math.round(audio.volume * 100)}%</span>
      </div>

      {/* Quick toggles */}
      <div className="audio-footer-row">
        <button
          type="button"
          className={`toggle-pill ${audio.enabled ? 'active' : ''}`}
          onClick={onToggleSound}
        >
          Sound {audio.enabled ? 'ON' : 'OFF'}
        </button>
        <button
          type="button"
          className={`toggle-pill ${audio.reverbEnabled ? 'active' : ''}`}
          onClick={onToggleReverb}
        >
          <WaveIcon width={14} height={14} />
          Reverb {audio.reverbEnabled ? 'ON' : 'OFF'}
        </button>
      </div>

      {needsUnlock && (
        <button type="button" className="btn-primary btn-xs btn-full" onClick={onEnableAudio}>
          Activate Audio Engine
        </button>
      )}
    </aside>
  );
});
