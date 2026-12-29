# AIR GESTURE

**Play Music With Your Hands** — A 100% browser-based AI hand tracking and holographic virtual air guitar powered by React, TypeScript, MediaPipe HandLandmarker, HTML5 Canvas, and Web Audio API.

## Quick Start

```powershell
cd air-gesture
npm install
npm run dev
```

Open the local Vite URL in a modern desktop browser (Chrome / Edge / Firefox) with a webcam.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start Vite development server (`http://localhost:5173`) |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run verify:logic` | Run core unit checks (pinch hysteresis, beam engine, pitch mapping, pluck detector, cover mapping) |
| `npm run build` | Type-check and build production bundle (`dist/`) |
| `npm run preview` | Preview the production build locally |

## How It Works

1. **Webcam & Coordinate Sync** (`useCamera.ts`, `geometry.ts`): Full-screen mirrored `object-fit: cover` webcam feed with exact aspect-ratio projection mapping so landmarks, energy beams, and pluck detection align pixel-perfectly.
2. **AI Hand Tracking & Smoothing** (`useHandTracking.ts`, `handSmoothing.ts`): MediaPipe `HandLandmarker` (`VIDEO` mode, up to 2 hands, 21 landmarks/hand) bundled with local WASM + `public/models/hand_landmarker.task` (with automatic CDN + CPU fallback). Adaptive velocity-aware smoothing eliminates jitter while keeping fast plucks responsive.
3. **Pinch Detection with Hysteresis** (`pinchDetection.ts`): Euclidean distance between thumb tip (`4`) and index tip (`8`) normalized by hand bounding-box diagonal, with independent Left/Right hysteresis (`0.24` activate / `0.34` release) and tracking-loss grace window.
4. **Energy Beam Creation** (`beamEngine.ts`): Pinch both hands to stretch a live white-and-violet energy beam preview. Release either pinch to freeze the beam permanently on screen as a playable virtual guitar string. Rejects too-short stretches and jitter duplicates.
5. **String-Length Pitch Mapping** (`pitchMapper.ts`): Continuous logarithmic inverse mapping (`f` inversely proportional to beam length):
   - Guitar mode: `82.41 Hz` (E2) to `659.25 Hz` (E5)
   - Bass mode: `41.20 Hz` (E1) to `246.94 Hz` (B3)
6. **Real-Time String Pluck Detection** (`pluckDetector.ts`): Segment-to-segment intersection between previous/current index fingertip positions (`8`) and every active frozen string. Filters stationary jitter, checks perpendicular crossing velocity and tracking confidence, and enforces per-string cooldowns.
7. **Karplus-Strong Guitar & Bass Synthesis** (`audioEngine.ts`, `guitarSynth.ts`, `bassSynth.ts`): Polyphonic plucked-string synthesis using Karplus-Strong delay loops, fractional-delay intonation, pluck-position comb filtering, velocity-sensitive brightness envelopes, body resonance EQ, stereo panning, dynamics compression, and procedural stereo convolution reverb.

## Controls & Shortcuts

- **START PLAYING**: Initializes/unlocks the Web Audio `AudioContext`.
- **Clear All** / **`C`**: Removes all energy beams and stops ringing notes.
- **Cam ON/OFF**: Toggle webcam feed and release camera tracks cleanly.
- **Guitar / Bass**: Switch instrument mode (live-remaps existing strings).
- **Sound ON/OFF & Volume**: Mute/unmute and control master level.
- **Reverb ON/OFF**: Toggle procedural stereo convolution reverb.
- **Guide**: Toggle gesture instructions popover.
- **Debug**: Toggle/collapse the live bottom-right telemetry panel.
