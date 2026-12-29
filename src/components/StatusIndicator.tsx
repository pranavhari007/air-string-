import { memo } from 'react';
import type { AudioEngineStatus } from '../types/audio';
import type { CameraStatus, TrackingStatus } from '../types/debug';

interface StatusIndicatorProps {
  cameraStatus: CameraStatus;
  trackingStatus: TrackingStatus;
  audioStatus: AudioEngineStatus;
  delegate: 'GPU' | 'CPU' | null;
  handsCount: number;
  stringCount: number;
  isStretching: boolean;
  isPlucking: boolean;
}

export const StatusIndicator = memo(function StatusIndicator({
  cameraStatus,
  trackingStatus,
  audioStatus,
  delegate,
  handsCount,
  stringCount,
  isStretching,
  isPlucking,
}: StatusIndicatorProps) {
  const camTone =
    cameraStatus === 'active'
      ? 'ok'
      : cameraStatus === 'requesting'
        ? 'warn'
        : 'err';

  const aiTone =
    trackingStatus === 'ready'
      ? 'ok'
      : trackingStatus === 'loading'
        ? 'warn'
        : trackingStatus === 'error'
          ? 'err'
          : 'idle';

  const audioTone =
    audioStatus === 'ready'
      ? 'ok'
      : audioStatus === 'initializing' || audioStatus === 'suspended'
        ? 'warn'
        : audioStatus === 'error' || audioStatus === 'unsupported'
          ? 'err'
          : 'idle';

  return (
    <div className="status-strip" aria-live="polite">
      <span className={`status-pill is-${camTone}`}>
        <i className="status-dot" />
        CAM {cameraStatus === 'active' ? 'ON' : cameraStatus.toUpperCase()}
      </span>

      <span className={`status-pill is-${aiTone}`}>
        <i className="status-dot" />
        AI {trackingStatus === 'ready' ? (delegate ? `READY · ${delegate}` : 'READY') : trackingStatus.toUpperCase()}
      </span>

      <span className={`status-pill is-${audioTone}`}>
        <i className="status-dot" />
        AUDIO {audioStatus.toUpperCase()}
      </span>

      <span className="status-pill is-neutral">
        HANDS {handsCount}/2
      </span>

      <span className="status-pill is-neutral">
        STRINGS {stringCount}
      </span>

      {isStretching && (
        <span className="status-pill is-beam">
          <i className="status-dot" />
          STRETCHING BEAM
        </span>
      )}

      {isPlucking && (
        <span className="status-pill is-pluck">
          <i className="status-dot" />
          PLUCK!
        </span>
      )}
    </div>
  );
});
