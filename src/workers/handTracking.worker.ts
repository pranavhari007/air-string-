import { FilesetResolver, HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import { MEDIAPIPE_CONFIG } from '../utils/constants';

export type WorkerRequest =
  | { type: 'init' }
  | { type: 'frame'; seq: number; bitmap: ImageBitmap; timestampMs: number }
  | { type: 'dispose' };

export type WorkerResponse =
  | { type: 'ready'; delegate: 'GPU' | 'CPU' }
  | { type: 'error'; message: string }
  | {
      type: 'result';
      seq: number;
      result: Pick<HandLandmarkerResult, 'landmarks' | 'handednesses'>;
      inferenceMs: number;
    };

let landmarker: HandLandmarker | null = null;
let lastTimestampMs = -1;

async function resolveVisionFileset() {
  try {
    return await FilesetResolver.forVisionTasks(MEDIAPIPE_CONFIG.LOCAL_WASM_PATH);
  } catch {
    return FilesetResolver.forVisionTasks(MEDIAPIPE_CONFIG.CDN_WASM_PATH);
  }
}

async function initLandmarker(): Promise<'GPU' | 'CPU'> {
  const vision = await resolveVisionFileset();
  const baseOptions = {
    numHands: MEDIAPIPE_CONFIG.NUM_HANDS,
    minHandDetectionConfidence: MEDIAPIPE_CONFIG.MIN_HAND_DETECTION_CONFIDENCE,
    minHandPresenceConfidence: MEDIAPIPE_CONFIG.MIN_HAND_PRESENCE_CONFIDENCE,
    minTrackingConfidence: MEDIAPIPE_CONFIG.MIN_TRACKING_CONFIDENCE,
    runningMode: 'VIDEO' as const,
  };

  try {
    landmarker = await HandLandmarker.createFromOptions(vision, {
      ...baseOptions,
      baseOptions: { modelAssetPath: MEDIAPIPE_CONFIG.LOCAL_MODEL_PATH, delegate: 'GPU' },
    });
    return 'GPU';
  } catch {
    try {
      landmarker = await HandLandmarker.createFromOptions(vision, {
        ...baseOptions,
        baseOptions: { modelAssetPath: MEDIAPIPE_CONFIG.LOCAL_MODEL_PATH, delegate: 'CPU' },
      });
      return 'CPU';
    } catch {
      const cdnVision = await FilesetResolver.forVisionTasks(MEDIAPIPE_CONFIG.CDN_WASM_PATH);
      try {
        landmarker = await HandLandmarker.createFromOptions(cdnVision, {
          ...baseOptions,
          baseOptions: { modelAssetPath: MEDIAPIPE_CONFIG.CDN_MODEL_PATH, delegate: 'GPU' },
        });
        return 'GPU';
      } catch {
        landmarker = await HandLandmarker.createFromOptions(cdnVision, {
          ...baseOptions,
          baseOptions: { modelAssetPath: MEDIAPIPE_CONFIG.CDN_MODEL_PATH, delegate: 'CPU' },
        });
        return 'CPU';
      }
    }
  }
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      const delegate = await initLandmarker();
      const res: WorkerResponse = { type: 'ready', delegate };
      self.postMessage(res);
    } catch (err) {
      const res: WorkerResponse = {
        type: 'error',
        message: err instanceof Error ? err.message : 'Worker HandLandmarker init failed.',
      };
      self.postMessage(res);
    }
    return;
  }

  if (msg.type === 'frame') {
    const { seq, bitmap, timestampMs } = msg;
    try {
      if (!landmarker) {
        return;
      }
      // MediaPipe VIDEO mode requires strictly monotonically increasing timestamps
      const safeTs = timestampMs > lastTimestampMs ? timestampMs : lastTimestampMs + 1;
      lastTimestampMs = safeTs;

      const t0 = performance.now();
      const raw = landmarker.detectForVideo(bitmap, safeTs);
      const inferenceMs = performance.now() - t0;

      const res: WorkerResponse = {
        type: 'result',
        seq,
        result: {
          landmarks: raw.landmarks,
          handednesses: raw.handednesses,
        },
        inferenceMs,
      };
      self.postMessage(res);
    } catch {
      // Return empty result on transient frame error so main thread clears in-flight lock
      const res: WorkerResponse = {
        type: 'result',
        seq,
        result: { landmarks: [], handednesses: [] },
        inferenceMs: 0,
      };
      self.postMessage(res);
    } finally {
      bitmap.close();
    }
    return;
  }

  if (msg.type === 'dispose') {
    if (landmarker) {
      landmarker.close();
      landmarker = null;
    }
    lastTimestampMs = -1;
  }
});
