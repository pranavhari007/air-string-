import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraStatus } from '../types/debug';

export interface UseCameraResult {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  status: CameraStatus;
  error: string | null;
  isActive: boolean;
  startCamera: () => Promise<boolean>;
  stopCamera: () => void;
  toggleCamera: () => Promise<void>;
}

function mapCameraError(err: unknown): { status: CameraStatus; message: string } {
  if (!(err instanceof Error)) {
    return { status: 'error', message: 'Unable to access webcam.' };
  }

  switch (err.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return {
        status: 'denied',
        message: 'Camera permission was denied. Allow webcam access in your browser settings and retry.',
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        status: 'unavailable',
        message: 'No webcam device was found. Connect a camera and try again.',
      };
    case 'NotReadableError':
    case 'TrackStartError':
      return {
        status: 'unavailable',
        message: 'Your webcam is currently in use by another application.',
      };
    case 'OverconstrainedError':
      return {
        status: 'error',
        message: 'Camera does not support the requested video configuration.',
      };
    default:
      return {
        status: 'error',
        message: err.message || 'Unexpected webcam initialization error.',
      };
  }
}

export function useCamera(autoStart = true): UseCameraResult {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  const [status, setStatus] = useState<CameraStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    requestIdRef.current += 1;
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      video.srcObject = null;
    }
    if (mountedRef.current) {
      setStatus('idle');
      setError(null);
    }
  }, []);

  const startCamera = useCallback(async (): Promise<boolean> => {
    const requestId = ++requestIdRef.current;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setStatus('unavailable');
        setError('Webcam API (getUserMedia) is not supported in this browser.');
      }
      return false;
    }

    // Stop any previous stream before opening a new one
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (mountedRef.current && requestId === requestIdRef.current) {
      setStatus('requesting');
      setError(null);
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 60 },
        },
        audio: false,
      });

      if (!mountedRef.current || requestId !== requestIdRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return false;
      }

      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        try {
          await video.play();
        } catch (playErr) {
          // Ignore benign AbortError when a newer camera toggle/unmount interrupts play()
          if (
            !mountedRef.current ||
            requestId !== requestIdRef.current ||
            (playErr instanceof Error && playErr.name === 'AbortError')
          ) {
            if (!mountedRef.current || requestId !== requestIdRef.current) {
              stream.getTracks().forEach((track) => track.stop());
              if (streamRef.current === stream) streamRef.current = null;
              return false;
            }
          } else {
            throw playErr;
          }
        }
      }

      if (!mountedRef.current || requestId !== requestIdRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        if (streamRef.current === stream) streamRef.current = null;
        return false;
      }

      // Listen for unexpected camera disconnect
      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.onended = () => {
          if (mountedRef.current && streamRef.current === stream) {
            setStatus('unavailable');
            setError('Camera disconnected. Click Retry Camera to reconnect.');
          }
        };
      }

      setStatus('active');
      setError(null);
      return true;
    } catch (err) {
      if (!mountedRef.current || requestId !== requestIdRef.current) return false;
      const mapped = mapCameraError(err);
      setStatus(mapped.status);
      setError(mapped.message);
      return false;
    }
  }, []);

  const toggleCamera = useCallback(async () => {
    if (status === 'active' || status === 'requesting') {
      stopCamera();
    } else {
      await startCamera();
    }
  }, [status, startCamera, stopCamera]);

  useEffect(() => {
    mountedRef.current = true;
    if (autoStart) {
      void startCamera();
    }
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };
  }, [autoStart, startCamera]);

  return {
    videoRef,
    status,
    error,
    isActive: status === 'active',
    startCamera,
    stopCamera,
    toggleCamera,
  };
}
