import { FilesetResolver, HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TrackingStatus } from '../types/debug';
import { MEDIAPIPE_CONFIG } from '../utils/constants';
import type { WorkerRequest, WorkerResponse } from '../workers/handTracking.worker';

export type LandmarkerLiteResult = Pick<HandLandmarkerResult, 'landmarks' | 'handednesses'>;

export interface HandDetectionOutput {
  result: LandmarkerLiteResult | null;
  inferenceMs: number;
  ranInference: boolean;
  isWorker: boolean;
}

export interface UseHandTrackingResult {
  status: TrackingStatus;
  error: string | null;
  delegate: 'GPU' | 'CPU' | null;
  detectForVideo: (video: HTMLVideoElement, timestampMs: number) => HandDetectionOutput;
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
  const workerRef = useRef<Worker | null>(null);
  const isWorkerModeRef = useRef<boolean>(false);

  const lastVideoTimeRef = useRef<number>(-1);
  const lastVideoSrcRef = useRef<MediaProvider | null>(null);
  const lastResultRef = useRef<LandmarkerLiteResult | null>(null);
  const lastInferenceMsRef = useRef<number>(0);

  // Worker in-flight backpressure & monotonic sequence guards
  const inFlightRef = useRef<boolean>(false);
  const creatingBitmapRef = useRef<boolean>(false);
  const seqCounterRef = useRef<number>(0);
  const minValidSeqRef = useRef<number>(0);
  const lastAppliedSeqRef = useRef<number>(0);
  const pendingWorkerResultRef = useRef<{
    seq: number;
    result: LandmarkerLiteResult;
    inferenceMs: number;
  } | null>(null);

  const mountedRef = useRef(true);

  const [status, setStatus] = useState<TrackingStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [delegate, setDelegate] = useState<'GPU' | 'CPU' | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const resetDetectionRefs = () => {
      lastResultRef.current = null;
      lastVideoTimeRef.current = -1;
      lastVideoSrcRef.current = null;
      inFlightRef.current = false;
      creatingBitmapRef.current = false;
      pendingWorkerResultRef.current = null;
      minValidSeqRef.current = seqCounterRef.current;
    };

    const initMainThreadFallback = async () => {
      isWorkerModeRef.current = false;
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

    const init = async () => {
      setStatus('loading');
      setError(null);
      resetDetectionRefs();

      const canUseWorker =
        typeof Worker !== 'undefined' && typeof createImageBitmap === 'function';

      if (!canUseWorker) {
        await initMainThreadFallback();
        return;
      }

      try {
        const worker = new Worker(
          new URL('../workers/handTracking.worker.ts', import.meta.url),
          { type: 'module' }
        );

        const workerReady = await new Promise<'GPU' | 'CPU'>((resolve, reject) => {
          const timeoutId = window.setTimeout(() => {
            reject(new Error('Worker initialization timed out'));
          }, 15000);

          const onMessage = (ev: MessageEvent<WorkerResponse>) => {
            const msg = ev.data;
            if (msg.type === 'ready') {
              window.clearTimeout(timeoutId);
              worker.removeEventListener('message', onMessage);
              worker.removeEventListener('error', onError);
              resolve(msg.delegate);
            } else if (msg.type === 'error') {
              window.clearTimeout(timeoutId);
              worker.removeEventListener('message', onMessage);
              worker.removeEventListener('error', onError);
              reject(new Error(msg.message));
            }
          };

          const onError = (err: ErrorEvent) => {
            window.clearTimeout(timeoutId);
            worker.removeEventListener('message', onMessage);
            worker.removeEventListener('error', onError);
            reject(new Error(err.message || 'Worker error'));
          };

          worker.addEventListener('message', onMessage);
          worker.addEventListener('error', onError);
          const initReq: WorkerRequest = { type: 'init' };
          worker.postMessage(initReq);
        });

        if (cancelled || !mountedRef.current) {
          const disposeReq: WorkerRequest = { type: 'dispose' };
          worker.postMessage(disposeReq);
          worker.terminate();
          return;
        }

        worker.addEventListener('message', (ev: MessageEvent<WorkerResponse>) => {
          const msg = ev.data;
          if (msg.type !== 'result') return;
          inFlightRef.current = false;
          // Reject stale or out-of-order frames
          if (msg.seq <= minValidSeqRef.current || msg.seq <= lastAppliedSeqRef.current) {
            return;
          }
          lastAppliedSeqRef.current = msg.seq;
          pendingWorkerResultRef.current = {
            seq: msg.seq,
            result: msg.result,
            inferenceMs: msg.inferenceMs,
          };
        });

        worker.addEventListener('error', () => {
          inFlightRef.current = false;
        });

        workerRef.current = worker;
        isWorkerModeRef.current = true;
        setDelegate(workerReady);
        setStatus('ready');
      } catch {
        // Fallback seamlessly to main-thread HandLandmarker if Worker fails
        if (workerRef.current) {
          workerRef.current.terminate();
          workerRef.current = null;
        }
        if (!cancelled && mountedRef.current) {
          await initMainThreadFallback();
        }
      }
    };

    void init();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (workerRef.current) {
        const disposeReq: WorkerRequest = { type: 'dispose' };
        try {
          workerRef.current.postMessage(disposeReq);
        } catch {
          // Ignore if worker already terminated
        }
        workerRef.current.terminate();
        workerRef.current = null;
      }
      if (landmarkerRef.current) {
        landmarkerRef.current.close();
        landmarkerRef.current = null;
      }
      isWorkerModeRef.current = false;
      resetDetectionRefs();
    };
  }, [attempt]);

  const detectForVideo = useCallback(
    (video: HTMLVideoElement, timestampMs: number): HandDetectionOutput => {
      if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
        return {
          result: null,
          inferenceMs: 0,
          ranInference: false,
          isWorker: isWorkerModeRef.current,
        };
      }

      // Reset cached frame state if the underlying video stream changed (e.g. camera restart)
      if (video.srcObject !== lastVideoSrcRef.current || video.currentTime < lastVideoTimeRef.current) {
        lastVideoSrcRef.current = video.srcObject;
        lastVideoTimeRef.current = -1;
        lastResultRef.current = null;
        pendingWorkerResultRef.current = null;
        minValidSeqRef.current = seqCounterRef.current;
        inFlightRef.current = false;
      }

      // 1. Dedicated Web Worker path (non-blocking, max 1 frame in flight)
      const worker = workerRef.current;
      if (isWorkerModeRef.current && worker) {
        let ranInference = false;
        const pending = pendingWorkerResultRef.current;
        if (pending) {
          pendingWorkerResultRef.current = null;
          lastResultRef.current = pending.result;
          lastInferenceMsRef.current = pending.inferenceMs;
          ranInference = true;
        }

        // Dispatch next frame only if no frame is currently in flight & video advanced
        if (
          !inFlightRef.current &&
          !creatingBitmapRef.current &&
          video.currentTime !== lastVideoTimeRef.current
        ) {
          lastVideoTimeRef.current = video.currentTime;
          creatingBitmapRef.current = true;
          const seq = ++seqCounterRef.current;

          // MediaPipe HandLandmarker downscales internally to ~224x224; capping the transferred
          // ImageBitmap to <= 640px wide cuts GPU/memory copy bandwidth by 4x with identical normalized landmarks.
          const srcW = video.videoWidth;
          const srcH = video.videoHeight;
          const bitmapPromise =
            srcW > 640
              ? createImageBitmap(video, {
                  resizeWidth: 640,
                  resizeHeight: Math.max(1, Math.round((srcH * 640) / srcW)),
                  resizeQuality: 'low',
                })
              : createImageBitmap(video);

          void bitmapPromise
            .then((bitmap) => {
              creatingBitmapRef.current = false;
              if (!mountedRef.current || workerRef.current !== worker || seq <= minValidSeqRef.current) {
                bitmap.close();
                return;
              }
              inFlightRef.current = true;
              const req: WorkerRequest = { type: 'frame', seq, bitmap, timestampMs };
              worker.postMessage(req, [bitmap]);
            })
            .catch(() => {
              creatingBitmapRef.current = false;
              inFlightRef.current = false;
            });
        }

        return {
          result: lastResultRef.current,
          inferenceMs: lastInferenceMsRef.current,
          ranInference,
          isWorker: true,
        };
      }

      // 2. Main-thread fallback path
      const landmarker = landmarkerRef.current;
      if (!landmarker) {
        return { result: null, inferenceMs: 0, ranInference: false, isWorker: false };
      }

      // Reuse cached result when the camera has not delivered a new video frame yet
      if (video.currentTime === lastVideoTimeRef.current) {
        return {
          result: lastResultRef.current,
          inferenceMs: lastInferenceMsRef.current,
          ranInference: false,
          isWorker: false,
        };
      }

      lastVideoTimeRef.current = video.currentTime;
      const t0 = performance.now();
      try {
        const result = landmarker.detectForVideo(video, timestampMs);
        const inferenceMs = performance.now() - t0;
        lastInferenceMsRef.current = inferenceMs;
        lastResultRef.current = result;
        return { result, inferenceMs, ranInference: true, isWorker: false };
      } catch {
        return {
          result: lastResultRef.current,
          inferenceMs: lastInferenceMsRef.current,
          ranInference: false,
          isWorker: false,
        };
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
