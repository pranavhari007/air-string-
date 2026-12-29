import { memo } from 'react';
import type { CameraStatus } from '../types/debug';
import { CameraIcon, CameraOffIcon, DebugIcon, HelpIcon, TrashIcon } from './Icons';

interface ControlPanelProps {
  cameraStatus: CameraStatus;
  beamCount: number;
  showHelp: boolean;
  showDebug: boolean;
  onClearAll: () => void;
  onToggleCamera: () => void;
  onToggleHelp: () => void;
  onToggleDebug: () => void;
}

export const ControlPanel = memo(function ControlPanel({
  cameraStatus,
  beamCount,
  showHelp,
  showDebug,
  onClearAll,
  onToggleCamera,
  onToggleHelp,
  onToggleDebug,
}: ControlPanelProps) {
  const isCamOn = cameraStatus === 'active' || cameraStatus === 'requesting';

  return (
    <header className="top-hud">
      <div className="brand-lockup glass-panel">
        <div className="brand-orb" aria-hidden="true" />
        <div>
          <h1 className="brand-title">AIR GESTURE</h1>
          <p className="brand-subtitle">PLAY MUSIC WITH YOUR HANDS</p>
        </div>
      </div>

      <nav className="action-dock glass-panel" aria-label="Application controls">
        <button
          type="button"
          className="dock-btn dock-btn-danger"
          onClick={onClearAll}
          disabled={beamCount === 0}
          title="Clear all energy beams (Shortcut: C)"
        >
          <TrashIcon width={14} height={14} />
          <span>Clear All</span>
          <kbd>C</kbd>
        </button>

        <button
          type="button"
          className={`dock-btn ${isCamOn ? 'is-active' : ''}`}
          onClick={onToggleCamera}
          title={isCamOn ? 'Turn camera off' : 'Turn camera on'}
        >
          {isCamOn ? <CameraIcon width={14} height={14} /> : <CameraOffIcon width={14} height={14} />}
          <span>{isCamOn ? 'Cam ON' : 'Cam OFF'}</span>
        </button>

        <button
          type="button"
          className={`dock-btn ${showHelp ? 'is-active' : ''}`}
          onClick={onToggleHelp}
          title="Gesture guide"
        >
          <HelpIcon width={14} height={14} />
          <span>Guide</span>
        </button>

        <button
          type="button"
          className={`dock-btn ${showDebug ? 'is-active' : ''}`}
          onClick={onToggleDebug}
          title="Toggle debug panel"
        >
          <DebugIcon width={14} height={14} />
          <span>Debug</span>
        </button>
      </nav>
    </header>
  );
});
