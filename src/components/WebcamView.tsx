import { memo } from 'react';
import type { CameraStatus, TrackingStatus } from '../types/debug';
import { AlertIcon, CameraOffIcon, RefreshIcon } from './Icons';

interface WebcamViewProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  cameraStatus: CameraStatus;
  cameraError: string | null;
  trackingStatus: TrackingStatus;
  trackingError: string | null;
  onRetryCamera: () => void;
  onRetryTracking: () => void;
}

export const WebcamView = memo(function WebcamView({
  videoRef,
  canvasRef,
  cameraStatus,
  cameraError,
  trackingStatus,
  trackingError,
  onRetryCamera,
  onRetryTracking,
}: WebcamViewProps) {
  const showCameraFallback =
    cameraStatus === 'denied' ||
    cameraStatus === 'unavailable' ||
    cameraStatus === 'error';

  const showCameraOff = cameraStatus === 'idle';

  return (
    <div className="stage-container" aria-label="Webcam hand tracking stage">
      {/* Ambient backdrop visible when camera is off or denied */}
      <div className="stage-ambient-bg" />

      {/* Mirrored full-viewport webcam feed */}
      <video
        ref={videoRef}
        className={`webcam-video ${cameraStatus === 'active' ? 'is-visible' : ''}`}
        autoPlay
        playsInline
        muted
      />

      {/* Transparent holographic overlay canvas */}
      <canvas ref={canvasRef} className="gesture-canvas" />

      {/* Subtle camera-off state */}
      {showCameraOff && (
        <div className="stage-message glass-panel">
          <CameraOffIcon width={26} height={26} className="icon-muted" />
          <h3>Camera Paused</h3>
          <p>Turn the camera back on to track your hands and play virtual strings.</p>
          <button type="button" className="btn-primary btn-sm" onClick={onRetryCamera}>
            <RefreshIcon width={14} height={14} />
            Enable Camera
          </button>
        </div>
      )}

      {/* Clear error state for permission denial or missing webcam */}
      {showCameraFallback && (
        <div className="stage-message stage-error glass-panel" role="alert">
          <AlertIcon width={28} height={28} className="icon-danger" />
          <h3>
            {cameraStatus === 'denied'
              ? 'Camera Permission Denied'
              : cameraStatus === 'unavailable'
                ? 'Camera Unavailable'
                : 'Webcam Error'}
          </h3>
          <p>{cameraError || 'Unable to connect to your camera.'}</p>
          <button type="button" className="btn-primary btn-sm" onClick={onRetryCamera}>
            <RefreshIcon width={14} height={14} />
            Retry Camera
          </button>
        </div>
      )}

      {/* Non-blocking MediaPipe model loading / retry banner */}
      {!showCameraFallback && trackingStatus === 'error' && (
        <div className="tracking-banner glass-panel" role="alert">
          <AlertIcon width={16} height={16} className="icon-danger" />
          <span>{trackingError || 'Hand tracking model failed to load.'}</span>
          <button type="button" className="btn-ghost btn-xs" onClick={onRetryTracking}>
            Retry AI
          </button>
        </div>
      )}
    </div>
  );
});
