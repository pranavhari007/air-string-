import { memo } from 'react';
import type { LiveTelemetry } from '../types/debug';
import { ChevronDownIcon, DebugIcon } from './Icons';

interface DebugPanelProps {
  telemetry: LiveTelemetry;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export const DebugPanel = memo(function DebugPanel({
  telemetry,
  collapsed,
  onToggleCollapse,
}: DebugPanelProps) {
  return (
    <aside
      className={`debug-panel glass-panel ${collapsed ? 'is-collapsed' : ''}`}
      aria-label="Debug telemetry panel"
    >
      <button
        type="button"
        className="debug-header"
        onClick={onToggleCollapse}
        aria-expanded={!collapsed}
      >
        <span className="debug-title">
          <DebugIcon width={13} height={13} />
          TELEMETRY
        </span>
        <span className="debug-fps">{telemetry.fps} FPS</span>
        <ChevronDownIcon
          width={14}
          height={14}
          className={`debug-chevron ${collapsed ? 'rotated' : ''}`}
        />
      </button>

      {!collapsed && (
        <div className="debug-body">
          <div className="debug-grid">
            <div className="debug-stat">
              <span>Hands</span>
              <strong>{telemetry.handsCount} / 2</strong>
            </div>
            <div className="debug-stat">
              <span>Audio</span>
              <strong className={`tone-${telemetry.audioStatus}`}>
                {telemetry.audioStatus.toUpperCase()}
              </strong>
            </div>
            <div className="debug-stat">
              <span>L Pinch</span>
              <strong className={telemetry.leftPinching ? 'is-on' : ''}>
                {telemetry.leftPinching
                  ? `PINCH (${Math.round(telemetry.leftPinchConfidence * 100)}%)`
                  : telemetry.leftGesturePhase === 'confirming'
                    ? `HOLD (${Math.round(telemetry.leftPinchConfidence * 100)}%)`
                    : `OPEN (${Math.round(telemetry.leftPinchConfidence * 100)}%)`}
              </strong>
            </div>
            <div className="debug-stat">
              <span>R Pinch</span>
              <strong className={telemetry.rightPinching ? 'is-on' : ''}>
                {telemetry.rightPinching
                  ? `PINCH (${Math.round(telemetry.rightPinchConfidence * 100)}%)`
                  : telemetry.rightGesturePhase === 'confirming'
                    ? `HOLD (${Math.round(telemetry.rightPinchConfidence * 100)}%)`
                    : `OPEN (${Math.round(telemetry.rightPinchConfidence * 100)}%)`}
              </strong>
            </div>
            <div className="debug-stat">
              <span>Beams</span>
              <strong>{telemetry.beamCount}</strong>
            </div>
            <div className="debug-stat">
              <span>Strings</span>
              <strong>{telemetry.stringCount}</strong>
            </div>
            <div className="debug-stat debug-span-2">
              <span>Last Note</span>
              <strong>
                {telemetry.lastNote && telemetry.lastFrequency
                  ? `${telemetry.lastNote.label} (${telemetry.lastFrequency.toFixed(1)} Hz)`
                  : '—'}
              </strong>
            </div>
            <div className="debug-stat debug-span-2">
              <span>Last Pluck</span>
              <strong>{telemetry.lastPluckLabel}</strong>
            </div>
          </div>

          <div className="debug-log">
            <div className="debug-log-header">RECENT EVENTS</div>
            {telemetry.logs.length === 0 ? (
              <div className="debug-log-empty">No events yet</div>
            ) : (
              <ul>
                {telemetry.logs.slice(0, 6).map((entry) => (
                  <li key={entry.id} className={`log-${entry.type}`}>
                    <time>{entry.time}</time>
                    <span>{entry.message}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </aside>
  );
});
