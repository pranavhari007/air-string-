import { useCallback, useEffect, useMemo, useRef } from 'react';
import { audioEngine } from '../audio/audioEngine';
import { PluckDetector } from '../audio/pluckDetector';
import { BeamEngine } from '../engine/beamEngine';
import { renderScene } from '../engine/canvasRenderer';
import { HandSmoother } from '../engine/handSmoothing';
import { PinchDetector } from '../engine/pinchDetection';
import type { InstrumentMode, NoteInfo } from '../types/audio';
import type { PluckEvent } from '../types/beam';
import type { DebugLogEntry, LiveTelemetry } from '../types/debug';
import type { BoundingBox, HandSide, NormalizedLandmark, TrackedHand } from '../types/hand';
import { DEBUG_CONFIG, LANDMARK } from '../utils/constants';
import {
  clamp,
  computeBoundingBox,
  computeVideoCoverTransform,
  mapLandmarkToMirroredCanvas,
} from '../utils/geometry';
import type { HandDetectionOutput, LandmarkerLiteResult } from './useHandTracking';

export interface UseGestureDetectionOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  isCameraActive: boolean;
  isTrackingReady: boolean;
  instrumentMode: InstrumentMode;
  detectForVideo: (video: HTMLVideoElement, timestampMs: number) => HandDetectionOutput;
  onTelemetry: (snapshot: LiveTelemetry) => void;
}

export interface UseGestureDetectionResult {
  clearAllBeams: () => void;
  getTelemetrySnapshot: () => LiveTelemetry;
  addLog: (type: DebugLogEntry['type'], message: string) => void;
}

function formatClock(): string {
  const d = new Date();
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function computeMirroredNormalizedBbox(
  landmarks: ReadonlyArray<NormalizedLandmark>
): BoundingBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < landmarks.length; i += 1) {
    const mx = 1 - landmarks[i].x;
    const my = landmarks[i].y;
    if (mx < minX) minX = mx;
    if (my < minY) minY = my;
    if (mx > maxX) maxX = mx;
    if (my > maxY) maxY = my;
  }
  const width = Math.max(0, maxX - minX);
  const height = Math.max(0, maxY - minY);
  return {
    minX,
    minY,
    maxX,
    maxY,
    width,
    height,
    diagonal: Math.hypot(width, height),
  };
}

function computeAdaptiveDetectInterval(
  avgInferenceMs: number,
  idleLong: boolean,
  isWorker: boolean
): number {
  if (idleLong) return Math.max(95, avgInferenceMs * 1.4);
  if (isWorker) {
    // Leave GPU/CPU headroom between worker dispatches so main-thread rAF stays smooth
    if (avgInferenceMs <= 16) return 20;
    if (avgInferenceMs <= 30) return 33;
    if (avgInferenceMs <= 55) return 50;
    return 66;
  }
  if (avgInferenceMs <= 14) return 16;
  if (avgInferenceMs <= 26) return 32;
  if (avgInferenceMs <= 45) return 50;
  if (avgInferenceMs <= 75) return 75;
  return 100;
}

/**
 * Resolves two detected hands into distinct 'Left' / 'Right' slots adjusted
 * for the horizontally mirrored webcam feed. Handles the real-world MediaPipe
 * case where both hands briefly report the same handedness label by falling
 * back to screen X ordering.
 */
function assignDistinctHandSides(result: LandmarkerLiteResult): HandSide[] {
  const count = result.landmarks.length;
  if (count === 0) return [];

  const rawSides: HandSide[] = result.landmarks.map((_, i) => {
    const label = result.handednesses?.[i]?.[0]?.categoryName;
    // Flip label because webcam feed is mirrored horizontally
    if (label === 'Left') return 'Right';
    if (label === 'Right') return 'Left';
    const wristX = 1 - result.landmarks[i][LANDMARK.WRIST].x;
    return wristX < 0.5 ? 'Left' : 'Right';
  });

  if (count === 2 && rawSides[0] === rawSides[1]) {
    const x0 = 1 - result.landmarks[0][LANDMARK.WRIST].x;
    const x1 = 1 - result.landmarks[1][LANDMARK.WRIST].x;
    return x0 <= x1 ? ['Left', 'Right'] : ['Right', 'Left'];
  }

  return rawSides;
}

export function useGestureDetection({
  videoRef,
  canvasRef,
  isCameraActive,
  isTrackingReady,
  instrumentMode,
  detectForVideo,
  onTelemetry,
}: UseGestureDetectionOptions): UseGestureDetectionResult {
  const smootherRef = useRef(new HandSmoother());
  const pinchDetectorRef = useRef(new PinchDetector());
  const beamEngineRef = useRef(new BeamEngine());
  const pluckDetectorRef = useRef(new PluckDetector());

  const rafRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);
  const lastTelemetryEmitRef = useRef<number>(0);
  const fpsFramesRef = useRef<number>(0);
  const fpsWindowStartRef = useRef<number>(0);
  const currentFpsRef = useRef<number>(0);
  const logSeqRef = useRef<number>(1);
  const logsRef = useRef<DebugLogEntry[]>([]);
  const lastEmittedKeyRef = useRef<string>('');
  const idleCanvasPaintedRef = useRef<boolean>(false);

  const lastNoteRef = useRef<NoteInfo | null>(null);
  const lastFreqRef = useRef<number | null>(null);
  const lastLenRef = useRef<number | null>(null);
  const lastPluckTimeRef = useRef<number | null>(null);
  const lastPluckLabelRef = useRef<string>('Waiting for pluck');
  const prevPinchRef = useRef<{ Left: boolean; Right: boolean }>({ Left: false, Right: false });
  const viewportRef = useRef<{ width: number; height: number }>({ width: 1280, height: 720 });
  const currentHandsCountRef = useRef<number>(0);
  const isStretchingRef = useRef<boolean>(false);

  const onTelemetryRef = useRef(onTelemetry);
  onTelemetryRef.current = onTelemetry;

  const detectForVideoRef = useRef(detectForVideo);
  detectForVideoRef.current = detectForVideo;

  const isCameraActiveRef = useRef(isCameraActive);
  isCameraActiveRef.current = isCameraActive;

  const isTrackingReadyRef = useRef(isTrackingReady);
  isTrackingReadyRef.current = isTrackingReady;

  const instrumentModeRef = useRef<InstrumentMode>(instrumentMode);
  instrumentModeRef.current = instrumentMode;

  const addLog = useCallback((type: DebugLogEntry['type'], message: string) => {
    const entry: DebugLogEntry = {
      id: logSeqRef.current++,
      time: formatClock(),
      type,
      message,
    };
    const next = [entry, ...logsRef.current];
    if (next.length > DEBUG_CONFIG.MAX_LOGS) {
      next.length = DEBUG_CONFIG.MAX_LOGS;
    }
    logsRef.current = next;
  }, []);

  const getTelemetrySnapshot = useCallback((): LiveTelemetry => {
    const beams = beamEngineRef.current.getBeams();
    const pinch = pinchDetectorRef.current.getState();
    const now = performance.now();
    const isPlucking =
      lastPluckTimeRef.current !== null && now - lastPluckTimeRef.current < 320;

    return {
      fps: currentFpsRef.current,
      handsCount: currentHandsCountRef.current,
      leftPinching: pinch.Left.isPinching,
      rightPinching: pinch.Right.isPinching,
      leftGesturePhase: pinch.Left.phase,
      rightGesturePhase: pinch.Right.phase,
      leftPinchConfidence: pinch.Left.pinchConfidence,
      rightPinchConfidence: pinch.Right.pinchConfidence,
      beamCount: beams.length,
      stringCount: beams.filter((b) => b.active).length,
      audioStatus: audioEngine.getStatus(),
      instrumentMode: instrumentModeRef.current,
      lastNote: lastNoteRef.current,
      lastFrequency: lastFreqRef.current,
      lastStringLengthPx: lastLenRef.current,
      lastPluckTime: lastPluckTimeRef.current,
      lastPluckLabel: lastPluckLabelRef.current,
      isPlucking,
      isStretching: isStretchingRef.current,
      logs: logsRef.current,
    };
  }, []);

  const emitTelemetry = useCallback(
    (force = false, now = performance.now()) => {
      if (!force && now - lastTelemetryEmitRef.current < DEBUG_CONFIG.UI_REFRESH_MS) {
        return;
      }
      const snap = getTelemetrySnapshot();
      const key = `${snap.fps}|${snap.handsCount}|${snap.leftPinching}|${snap.rightPinching}|${snap.leftGesturePhase}|${snap.rightGesturePhase}|${Math.round(snap.leftPinchConfidence * 100)}|${Math.round(snap.rightPinchConfidence * 100)}|${snap.beamCount}|${snap.stringCount}|${snap.audioStatus}|${snap.instrumentMode}|${snap.lastPluckTime}|${snap.isPlucking}|${snap.isStretching}|${logSeqRef.current}`;
      if (!force && key === lastEmittedKeyRef.current) {
        return;
      }
      lastEmittedKeyRef.current = key;
      lastTelemetryEmitRef.current = now;
      onTelemetryRef.current(snap);
    },
    [getTelemetrySnapshot]
  );

  // Sync instrument mode changes to existing virtual strings immediately
  useEffect(() => {
    beamEngineRef.current.setMode(instrumentMode);
    addLog('audio', `Switched to ${instrumentMode.toUpperCase()} mode`);
    emitTelemetry(true);
  }, [instrumentMode, addLog, emitTelemetry]);

  const clearAllBeams = useCallback(() => {
    const count = beamEngineRef.current.getBeams().length;
    beamEngineRef.current.clearAll();
    pluckDetectorRef.current.reset();
    audioEngine.stopAllNotes();
    lastNoteRef.current = null;
    lastFreqRef.current = null;
    lastLenRef.current = null;
    lastPluckTimeRef.current = null;
    lastPluckLabelRef.current = 'Cleared all strings';
    addLog('beam', count > 0 ? `Cleared ${count} string${count === 1 ? '' : 's'}` : 'Cleared stage');
    emitTelemetry(true);
  }, [addLog, emitTelemetry]);

  // High-DPI canvas sizing & responsive viewport sync matching the stage container
  useEffect(() => {
    const resize = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.parentElement?.getBoundingClientRect();
      const width = rect && rect.width > 0 ? rect.width : window.innerWidth;
      const height = rect && rect.height > 0 ? rect.height : window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      viewportRef.current = { width, height };
      beamEngineRef.current.setViewport(width, height);
      idleCanvasPaintedRef.current = false;
    };

    resize();
    window.addEventListener('resize', resize);

    let observer: ResizeObserver | null = null;
    const container = canvasRef.current?.parentElement;
    if (container && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(resize);
      observer.observe(container);
    }

    return () => {
      window.removeEventListener('resize', resize);
      observer?.disconnect();
    };
  }, [canvasRef]);

  // Main real-time requestAnimationFrame loop (decoupled from React renders & adaptive to MediaPipe speed)
  useEffect(() => {
    lastFrameTimeRef.current = performance.now();
    fpsWindowStartRef.current = lastFrameTimeRef.current;

    let lastDetectAt = -Infinity;
    let avgInferenceMs = 16;
    let lastHandSeenAt = performance.now();
    let cachedTrackedHands: TrackedHand[] = [];
    let isWorkerMode = true;
    const presentSides = new Set<HandSide>();

    const onVisibilityChange = () => {
      if (!document.hidden) {
        const now = performance.now();
        lastFrameTimeRef.current = now;
        fpsFramesRef.current = 0;
        fpsWindowStartRef.current = now;
        idleCanvasPaintedRef.current = false;
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const tick = (now: number) => {
      if (document.hidden) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      const canvas = canvasRef.current;
      const video = videoRef.current;
      const dtSec = clamp((now - lastFrameTimeRef.current) / 1000, 0.001, 0.05);
      lastFrameTimeRef.current = now;

      // Smooth rolling FPS measurement
      fpsFramesRef.current += 1;
      const fpsElapsed = now - fpsWindowStartRef.current;
      if (fpsElapsed >= 500) {
        currentFpsRef.current = Math.round((fpsFramesRef.current * 1000) / fpsElapsed);
        fpsFramesRef.current = 0;
        fpsWindowStartRef.current = now;
      }

      const { width, height } = viewportRef.current;
      const canTrack =
        Boolean(video) &&
        isCameraActiveRef.current &&
        isTrackingReadyRef.current &&
        (video?.readyState ?? 0) >= 2;

      let trackedHands = cachedTrackedHands;
      let ranDetectionThisFrame = false;

      if (!canTrack) {
        if (cachedTrackedHands.length > 0) {
          cachedTrackedHands = [];
          trackedHands = cachedTrackedHands;
        }
        presentSides.clear();
      } else if (video) {
        const idleLong = cachedTrackedHands.length === 0 && now - lastHandSeenAt > 1200;
        const detectIntervalMs = computeAdaptiveDetectInterval(avgInferenceMs, idleLong, isWorkerMode);

        // In worker mode, always poll cheaply for completed results, but gate new dispatches
        // by detectIntervalMs via lastDispatchAt inside this loop.
        if (isWorkerMode || now - lastDetectAt >= detectIntervalMs) {
          const canDispatchWorker = !isWorkerMode || now - lastDetectAt >= detectIntervalMs;
          const detection = canDispatchWorker
            ? detectForVideoRef.current(video, now)
            : { result: null, inferenceMs: avgInferenceMs, ranInference: false, isWorker: true };
          isWorkerMode = detection.isWorker;
          if (detection.ranInference) {
            avgInferenceMs = avgInferenceMs * 0.72 + detection.inferenceMs * 0.28;
            lastDetectAt = now;
            ranDetectionThisFrame = true;
          }

          const result = detection.result;
          if (ranDetectionThisFrame || !isWorkerMode) {
            presentSides.clear();

            if (result && result.landmarks.length > 0) {
              lastHandSeenAt = now;
              const nextHands: TrackedHand[] = [];
              const sides = assignDistinctHandSides(result);
              const transform = computeVideoCoverTransform(
                video.videoWidth,
                video.videoHeight,
                width,
                height
              );

              for (let i = 0; i < result.landmarks.length; i += 1) {
                const side = sides[i];
                const rawLandmarks = result.landmarks[i];
                const confidence = result.handednesses?.[i]?.[0]?.score ?? 0.8;

                const smoothedNorm = smootherRef.current.smooth(side, rawLandmarks, now);
                const canvasPts = smoothedNorm.map((lm) =>
                  mapLandmarkToMirroredCanvas(lm, transform)
                );
                const bbox = computeBoundingBox(canvasPts);
                const normalizedBbox = computeMirroredNormalizedBbox(smoothedNorm);

                const thumbTip = canvasPts[LANDMARK.THUMB_TIP];
                const indexTip = canvasPts[LANDMARK.INDEX_TIP];
                const pinchInfo = pinchDetectorRef.current.updateHand(
                  side,
                  thumbTip,
                  indexTip,
                  bbox,
                  now,
                  confidence
                );

                presentSides.add(side);

                nextHands.push({
                  side,
                  confidence,
                  landmarks: canvasPts,
                  normalizedLandmarks: smoothedNorm,
                  bbox,
                  normalizedBbox,
                  thumbTip,
                  indexTip,
                  pinchPoint: pinchInfo.pinchPoint ?? {
                    x: (thumbTip.x + indexTip.x) * 0.5,
                    y: (thumbTip.y + indexTip.y) * 0.5,
                  },
                  pinchDistance: pinchInfo.distance,
                  isPinching: pinchInfo.isPinching,
                  lastSeenAt: now,
                });
              }

              cachedTrackedHands = nextHands;
              trackedHands = nextHands;
            } else if (ranDetectionThisFrame || cachedTrackedHands.length > 0) {
              cachedTrackedHands = [];
              trackedHands = cachedTrackedHands;
            }
          }
        }
      }

      if (!canTrack || ranDetectionThisFrame) {
        pinchDetectorRef.current.markMissingHands(presentSides, now);
        smootherRef.current.prune(presentSides, now);
      }
      currentHandsCountRef.current = trackedHands.length;

      const pinchState = pinchDetectorRef.current.getState();

      // Log pinch edge transitions cleanly
      (['Left', 'Right'] as const).forEach((side) => {
        const curr = pinchState[side].isPinching;
        if (curr !== prevPinchRef.current[side]) {
          prevPinchRef.current[side] = curr;
          addLog('pinch', `${side} hand ${curr ? 'PINCHED' : 'released'}`);
        }
      });

      // Update energy beam stretching / creation / string vibration physics
      const beamUpdate = beamEngineRef.current.update(pinchState, now, dtSec);
      isStretchingRef.current = beamUpdate.draft !== null;

      let shouldForceEmit = false;

      if (beamUpdate.createdBeam) {
        const b = beamUpdate.createdBeam;
        addLog(
          'beam',
          `Created ${b.note.label} (${Math.round(b.frequency)} Hz, ${Math.round(b.lengthPx)}px)`
        );
        lastNoteRef.current = b.note;
        lastFreqRef.current = b.frequency;
        lastLenRef.current = b.lengthPx;
        shouldForceEmit = true;
      }

      // Real-time finger pluck detection across all completed virtual strings (only on fresh detection)
      const beams = beamEngineRef.current.getBeams();
      if (ranDetectionThisFrame && beams.length > 0 && trackedHands.length > 0) {
        const plucks: PluckEvent[] = pluckDetectorRef.current.detect(
          trackedHands,
          beams,
          now,
          beamUpdate.stretchingHands
        );

        for (let i = 0; i < plucks.length; i += 1) {
          const ev = plucks[i];
          const pluckedBeam = beamEngineRef.current.applyPluck(ev);
          if (!pluckedBeam) continue;

          // Spatial stereo pan maps screen X position into -0.65 .. +0.65
          const pan = clamp((ev.intersection.x / Math.max(1, width)) * 2 - 1, -0.65, 0.65);

          audioEngine.pluck({
            frequency: pluckedBeam.frequency,
            velocity: ev.velocity,
            mode: instrumentModeRef.current,
            pan,
            pluckPosition: clamp(ev.ratio, 0.12, 0.88),
          });

          lastNoteRef.current = pluckedBeam.note;
          lastFreqRef.current = pluckedBeam.frequency;
          lastLenRef.current = pluckedBeam.lengthPx;
          lastPluckTimeRef.current = now;
          lastPluckLabelRef.current = `${pluckedBeam.note.label} · ${ev.handSide} (${Math.round(
            ev.velocity * 100
          )}%)`;

          addLog(
            'pluck',
            `Plucked ${pluckedBeam.note.label} (${Math.round(pluckedBeam.frequency)} Hz) · vel ${Math.round(
              ev.velocity * 100
            )}%`
          );
          shouldForceEmit = true;
        }
      }

      // Render holographic overlay (skip redundant clear+vignette when stage is completely idle)
      const isStageIdle = trackedHands.length === 0 && beams.length === 0 && !beamUpdate.draft;
      if (canvas && (!isStageIdle || !idleCanvasPaintedRef.current)) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const dpr = canvas.width / Math.max(1, width);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          renderScene({
            ctx,
            width,
            height,
            timeSec: now / 1000,
            hands: trackedHands,
            beams,
            draft: beamUpdate.draft,
            stretchingHands: beamUpdate.stretchingHands,
          });
          idleCanvasPaintedRef.current = isStageIdle;
        }
      }

      emitTelemetry(shouldForceEmit, now);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      smootherRef.current.reset();
      pinchDetectorRef.current.reset();
      pluckDetectorRef.current.reset();
    };
  }, [canvasRef, videoRef, addLog, emitTelemetry]);

  return useMemo(
    () => ({
      clearAllBeams,
      getTelemetrySnapshot,
      addLog,
    }),
    [clearAllBeams, getTelemetrySnapshot, addLog]
  );
}
