import { useCallback, useEffect, useRef, useState } from 'react';
import { audioEngine } from './audio/audioEngine';
import { AudioControls } from './components/AudioControls';
import { ControlPanel } from './components/ControlPanel';
import { DebugPanel } from './components/DebugPanel';
import { HelpModal } from './components/HelpModal';
import { StartScreen } from './components/StartScreen';
import { StatusIndicator } from './components/StatusIndicator';
import { WebcamView } from './components/WebcamView';
import { useCamera } from './hooks/useCamera';
import { useGestureDetection } from './hooks/useGestureDetection';
import { useHandTracking } from './hooks/useHandTracking';
import type { AudioSnapshot, InstrumentMode } from './types/audio';
import type { LiveTelemetry } from './types/debug';

const INITIAL_TELEMETRY: LiveTelemetry = {
  fps: 0,
  handsCount: 0,
  leftPinching: false,
  rightPinching: false,
  leftGesturePhase: 'open',
  rightGesturePhase: 'open',
  leftPinchConfidence: 0,
  rightPinchConfidence: 0,
  beamCount: 0,
  stringCount: 0,
  audioStatus: 'idle',
  instrumentMode: 'guitar',
  lastNote: null,
  lastFrequency: null,
  lastStringLengthPx: null,
  lastPluckTime: null,
  lastPluckLabel: 'Waiting for pluck',
  isPlucking: false,
  isStretching: false,
  logs: [],
};

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hasStarted, setHasStarted] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showDebug, setShowDebug] = useState(true);
  const [debugCollapsed, setDebugCollapsed] = useState(false);
  const [audioSnapshot, setAudioSnapshot] = useState<AudioSnapshot>(() =>
    audioEngine.getSnapshot()
  );
  const [telemetry, setTelemetry] = useState<LiveTelemetry>(INITIAL_TELEMETRY);

  const camera = useCamera(true);
  const tracking = useHandTracking();

  // Subscribe to audio engine state updates and dispose cleanly on unmount
  useEffect(() => {
    const unsubscribe = audioEngine.subscribe(setAudioSnapshot);
    return () => {
      unsubscribe();
      audioEngine.dispose();
    };
  }, []);

  const handleTelemetry = useCallback((snapshot: LiveTelemetry) => {
    setTelemetry(snapshot);
  }, []);

  const gesture = useGestureDetection({
    videoRef: camera.videoRef,
    canvasRef,
    isCameraActive: camera.isActive,
    isTrackingReady: tracking.status === 'ready',
    instrumentMode: audioSnapshot.mode,
    detectForVideo: tracking.detectForVideo,
    onTelemetry: handleTelemetry,
  });

  const { addLog, clearAllBeams } = gesture;

  // Log camera / tracking error transitions cleanly
  useEffect(() => {
    if (camera.error) {
      addLog('error', `Camera: ${camera.error}`);
    }
  }, [camera.error, addLog]);

  useEffect(() => {
    if (tracking.error) {
      addLog('error', `AI Tracker: ${tracking.error}`);
    } else if (tracking.status === 'ready') {
      addLog('info', `HandLandmarker ready (${tracking.delegate ?? 'AUTO'})`);
    }
  }, [tracking.status, tracking.error, tracking.delegate, addLog]);

  // Global keyboard shortcut: C clears all beams & active string states
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key.toLowerCase() === 'c' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        clearAllBeams();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearAllBeams]);

  const handleStartPlaying = useCallback(async () => {
    const ok = await audioEngine.init();
    if (ok) {
      addLog('audio', 'Audio engine initialized & ready');
    } else {
      addLog('error', 'Audio engine failed to start');
    }
    if (!camera.isActive && camera.status === 'idle') {
      void camera.startCamera();
    }
    setHasStarted(true);
  }, [camera, addLog]);

  const handleEnableAudio = useCallback(async () => {
    const ok = await audioEngine.init();
    if (ok) {
      addLog('audio', 'Audio engine unlocked');
    }
  }, [addLog]);

  const handleToggleSound = useCallback(() => {
    const next = !audioEngine.getSnapshot().enabled;
    audioEngine.setEnabled(next);
    addLog('audio', next ? 'Sound unmuted' : 'Sound muted');
  }, [addLog]);

  const handleVolumeChange = useCallback((volume: number) => {
    audioEngine.setVolume(volume);
  }, []);

  const handleModeChange = useCallback((mode: InstrumentMode) => {
    audioEngine.setMode(mode);
  }, []);

  const handleToggleReverb = useCallback(() => {
    const next = !audioEngine.getSnapshot().reverbEnabled;
    audioEngine.setReverbEnabled(next);
    addLog('audio', next ? 'Stereo reverb ON' : 'Stereo reverb OFF');
  }, [addLog]);

  const handleRetryCamera = useCallback(() => {
    void camera.startCamera();
  }, [camera]);

  const handleToggleCamera = useCallback(() => {
    void camera.toggleCamera();
  }, [camera]);

  const handleToggleHelp = useCallback(() => setShowHelp((v) => !v), []);
  const handleCloseHelp = useCallback(() => setShowHelp(false), []);
  const handleToggleDebug = useCallback(() => setShowDebug((v) => !v), []);
  const handleToggleDebugCollapse = useCallback(() => setDebugCollapsed((v) => !v), []);
  const handleEnableAudioClick = useCallback(() => {
    void handleEnableAudio();
  }, [handleEnableAudio]);
  const handleStartClick = useCallback(() => {
    void handleStartPlaying();
  }, [handleStartPlaying]);

  return (
    <main className="app-shell">
      <WebcamView
        videoRef={camera.videoRef}
        canvasRef={canvasRef}
        cameraStatus={camera.status}
        cameraError={camera.error}
        trackingStatus={tracking.status}
        trackingError={tracking.error}
        onRetryCamera={handleRetryCamera}
        onRetryTracking={tracking.retryLoading}
      />

      <ControlPanel
        cameraStatus={camera.status}
        beamCount={telemetry.beamCount}
        showHelp={showHelp}
        showDebug={showDebug}
        onClearAll={clearAllBeams}
        onToggleCamera={handleToggleCamera}
        onToggleHelp={handleToggleHelp}
        onToggleDebug={handleToggleDebug}
      />

      <AudioControls
        audio={audioSnapshot}
        lastNote={telemetry.lastNote}
        lastFrequency={telemetry.lastFrequency}
        lastStringLengthPx={telemetry.lastStringLengthPx}
        isPlucking={telemetry.isPlucking}
        onToggleSound={handleToggleSound}
        onVolumeChange={handleVolumeChange}
        onModeChange={handleModeChange}
        onToggleReverb={handleToggleReverb}
        onEnableAudio={handleEnableAudioClick}
      />

      <StatusIndicator
        cameraStatus={camera.status}
        trackingStatus={tracking.status}
        audioStatus={audioSnapshot.status}
        delegate={tracking.delegate}
        handsCount={telemetry.handsCount}
        stringCount={telemetry.stringCount}
        isStretching={telemetry.isStretching}
        isPlucking={telemetry.isPlucking}
      />

      {showDebug && (
        <DebugPanel
          telemetry={telemetry}
          collapsed={debugCollapsed}
          onToggleCollapse={handleToggleDebugCollapse}
        />
      )}

      {showHelp && <HelpModal onClose={handleCloseHelp} />}

      {!hasStarted && (
        <StartScreen
          cameraStatus={camera.status}
          trackingStatus={tracking.status}
          audioError={audioSnapshot.error}
          onStart={handleStartClick}
        />
      )}
    </main>
  );
}
