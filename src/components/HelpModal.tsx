import { memo } from 'react';
import { CloseIcon } from './Icons';

interface HelpModalProps {
  onClose: () => void;
}

export const HelpModal = memo(function HelpModal({ onClose }: HelpModalProps) {
  return (
    <div className="help-popover glass-panel" role="dialog" aria-label="Gesture instructions">
      <div className="help-header">
        <span className="panel-eyebrow">GESTURE GUIDE</span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close guide">
          <CloseIcon width={15} height={15} />
        </button>
      </div>

      <ul className="help-list">
        <li>
          <strong>1. Create a String</strong>
          <span>Pinch thumb + index on <em>both</em> hands simultaneously.</span>
        </li>
        <li>
          <strong>2. Tune the Pitch</strong>
          <span>
            Move hands apart. Short beam = high pitch; long beam = deep bass.
          </span>
        </li>
        <li>
          <strong>3. Lock in Place</strong>
          <span>Release either pinch to freeze the glowing string on screen.</span>
        </li>
        <li>
          <strong>4. Pluck to Play</strong>
          <span>
            Swipe one or both index fingers across any frozen beam. Faster
            swipes produce a brighter, stronger attack.
          </span>
        </li>
        <li>
          <strong>5. Multi-String Chords</strong>
          <span>Create multiple beams at different lengths and strum them together.</span>
        </li>
        <li>
          <strong>6. Clear Stage</strong>
          <span>Click <strong>Clear All</strong> or press <kbd>C</kbd>.</span>
        </li>
      </ul>
    </div>
  );
});
