import { FilesetResolver, HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TrackingStatus } from '../types/debug';
import { MEDIAPIPE_CONFIG } from '../utils/constants';

export interface UseHandTrackingResult {
  status: TrackingStatus;
  error: string | null;
  delegate: 'GPU' | 'CPU' | null;
  detectForVideo: (video: HTMLVideoElement, timestampMs: number) => HandLandmarkerResult | null;
  retryLoading: () => void;
}

async function resolveVisionFileset() {
  try {
    return await FilesetResolver.forVisionTasks(MEDIAPIPE_CONFIG.LOCAL_WASM_PATH);
  } catch {
    return FilesetResolver.forVisionTasks(MEDIAPIPE_CONFIG.CDN_WASM_PATH);
  }
}

async function createLandmarkerWithFallback(): Promise<{
  landmarker: HandLandmarker;
  delegate: 'GPU' | 'CPU';
}> {
  const vision = await resolveVisionFileset();
  const baseOptions = {
    numHands: MEDIAPIPE_CONFIG.NUM_HANDS,
    minHandDetectionConfidence: MEDIAPIPE_CONFIG.MIN_HAND_DETECTION_CONFIDENCE,
    minHandPresenceConfidence: MEDIAPIPE_CONFIG.MIN_HAND_PRESENCE_CONFIDENCE,
    minTrackingConfidence: MEDIAPIPE_CONFIG.MIN_TRACKING_CONFIDENCE,
    runningMode: 'VIDEO' as const,
  };

  // Attempt local model directly (avoids redundant HEAD requests that browsers may abort)
  try {
    const landmarker = await HandLandmarker.createFromOptions(vision, {
      ...baseOptions,
      baseOptions: { modelAssetPath: MEDIAPIPE_CONFIG.LOCAL_MODEL_PATH, delegate: 'GPU' },
    });
    return { landmarker, delegate: 'GPU' };
  } catch {
    // Graceful CPU fallback when WebGL GPU delegate isn't available
    try {
      const landmarker = await HandLandmarker.createFromOptions(vision, {
        ...baseOptions,
        baseOptions: { modelAssetPath: MEDIAPIPE_CONFIG.LOCAL_MODEL_PATH, delegate: 'CPU' },
      });
      return { landmarker, delegate: 'CPU' };
    } catch {
      // Final fallback to official CDN WASM + model if local assets are missing or blocked
      const cdnVision = await FilesetResolver.forVisionTasks(MEDIAPIPE_CONFIG.CDN_WASM_PATH);
      try {
        const landmarker = await HandLandmarker.createFromOptions(cdnVision, {
          ...baseOptions,
          baseOptions: { modelAssetPath: MEDIAPIPE_CONFIG.CDN_MODEL_PATH, delegate: 'GPU' },
        });
        return { landmarker, delegate: 'GPU' };
      } catch {
        const landmarker = await HandLandmarker.createFromOptions(cdnVision, {
          ...baseOptions,
          baseOptions: { modelAssetPath: MEDIAPIPE_CONFIG.CDN_MODEL_PATH, delegate: 'CPU' },
        });
        return { landmarker, delegate: 'CPU' };
      }
    }
  }
}

export function useHandTracking(): UseHandTrackingResult {
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const lastVideoTimeRef = useRef<number>(-1);
  const lastVideoSrcRef = useRef<MediaProvider | null>(null);
  const lastResultRef = useRef<HandLandmarkerResult | null>(null);
  const mountedRef = useRef(true);

  const [status, setStatus] = useState<TrackingStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [delegate, setDelegate] = useState<'GPU' | 'CPU' | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const init = async () => {
      setStatus('loading');
      setError(null);
      try {
        const { landmarker, delegate: usedDelegate } = await createLandmarkerWithFallback();
        if (cancelled || !mountedRef.current) {
          landmarker.close();
          return;
        }
        landmarkerRef.current = landmarker;
        setDelegate(usedDelegate);
        setStatus('ready');
      } catch (err) {
        if (cancelled || !mountedRef.current) return;
        setStatus('error');
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to initialize MediaPipe HandLandmarker.'
        );
      }
    };

    void init();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (landmarkerRef.current) {
        landmarkerRef.current.close();
        landmarkerRef.current = null;
      }
      lastResultRef.current = null;
      lastVideoTimeRef.current = -1;
      lastVideoSrcRef.current = null;
    };
  }, [attempt]);

  const detectForVideo = useCallback(
    (video: HTMLVideoElement, timestampMs: number): HandLandmarkerResult | null => {
      const landmarker = landmarkerRef.current;
      if (!landmarker || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
        return null;
      }

      // Reset cached frame state if the underlying video stream changed (e.g. camera restart)
      if (video.srcObject !== lastVideoSrcRef.current || video.currentTime < lastVideoTimeRef.current) {
        lastVideoSrcRef.current = video.srcObject;
        lastVideoTimeRef.current = -1;
        lastResultRef.current = null;
      }

      // Reuse cached result when the camera has not delivered a new video frame yet
      if (video.currentTime === lastVideoTimeRef.current) {
        return lastResultRef.current;
      }

      lastVideoTimeRef.current = video.currentTime;
      try {
        const result = landmarker.detectForVideo(video, timestampMs);
        lastResultRef.current = result;
        return result;
      } catch {
        return lastResultRef.current;
      }
    },
    []
  );

  const retryLoading = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  return {
    status,
    error,
    delegate,
    detectForVideo,
    retryLoading,
  };
}
