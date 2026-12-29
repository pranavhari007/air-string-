import type { CameraStatus, TrackingStatus } from '../types/debug';
import { PlayIcon } from './Icons';

interface StartScreenProps {
  cameraStatus: CameraStatus;
  trackingStatus: TrackingStatus;
  audioError: string | null;
  onStart: () => void;
}

export function StartScreen({
  cameraStatus,
  trackingStatus,
  audioError,
  onStart,
}: StartScreenProps) {
  return (
    <div className="start-overlay" role="dialog" aria-modal="true" aria-labelledby="air-gesture-title">
      <div className="start-card glass-panel">
        <div className="start-badge">Holographic Virtual Instrument</div>

        <h1 id="air-gesture-title" className="brand-title brand-title-xl">
          AIR GESTURE
        </h1>
        <p className="brand-subtitle brand-subtitle-lg">
          PLAY MUSIC WITH YOUR HANDS
        </p>

        <div className="start-steps">
          <div className="start-step">
            <span className="step-num">01</span>
            <div>
              <strong>Pinch Both Hands</strong>
              <span>Touch thumb &amp; index tips on each hand</span>
            </div>
          </div>
          <div className="start-step">
            <span className="step-num">02</span>
            <div>
              <strong>Stretch Energy Beam</strong>
              <span>Pull apart to tune length &amp; release to lock</span>
            </div>
          </div>
          <div className="start-step">
            <span className="step-num">03</span>
            <div>
              <strong>Pluck To Play</strong>
              <span>Swipe your index finger across any glowing string</span>
            </div>
          </div>
        </div>

        <div className="start-pitch-legend">
          <span>Short String → High Guitar</span>
          <span className="legend-sep">•</span>
          <span>Long String → Deep Bass</span>
        </div>

        <button type="button" className="btn-start" onClick={onStart}>
          <PlayIcon width={16} height={16} />
          START PLAYING
        </button>

        {audioError && <p className="inline-error">{audioError}</p>}

        <div className="start-system-meta">
          <span className={cameraStatus === 'active' ? 'meta-ok' : ''}>
            Camera: {cameraStatus === 'active' ? 'Ready' : cameraStatus === 'requesting' ? 'Requesting…' : cameraStatus}
          </span>
          <span className="legend-sep">|</span>
          <span className={trackingStatus === 'ready' ? 'meta-ok' : ''}>
            Hand AI: {trackingStatus === 'ready' ? 'Ready' : trackingStatus === 'loading' ? 'Loading model…' : trackingStatus}
          </span>
        </div>
      </div>
    </div>
  );
}
