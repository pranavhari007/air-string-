import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import fs from 'node:fs/promises';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const tmpOut = path.join(os.tmpdir(), `air-gesture-verify-${Date.now()}.mjs`);

const entrySource = `
export { PinchDetector } from './src/engine/pinchDetection';
export { BeamEngine } from './src/engine/beamEngine';
export { PluckDetector } from './src/audio/pluckDetector';
export { lengthToFrequency, lengthPxToFrequency, frequencyToNote } from './src/audio/pitchMapper';
export { computeVideoCoverTransform, mapLandmarkToMirroredCanvas, segmentIntersection, computeBoundingBox } from './src/utils/geometry';
export { sampleStringDisplacement, triggerStringPluck, updateStringPhysics } from './src/engine/stringPhysics';
export { BEAM_CONFIG, PINCH_CONFIG, PLUCK_CONFIG, INSTRUMENT_FREQUENCY_RANGES } from './src/utils/constants';
`;

await build({
  stdin: { contents: entrySource, resolveDir: rootDir, loader: 'ts' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: tmpOut,
});

const mod = await import(pathToFileURL(tmpOut).href);
const {
  PinchDetector,
  BeamEngine,
  PluckDetector,
  lengthToFrequency,
  lengthPxToFrequency,
  frequencyToNote,
  computeVideoCoverTransform,
  mapLandmarkToMirroredCanvas,
  segmentIntersection,
  computeBoundingBox,
  sampleStringDisplacement,
  triggerStringPluck,
  updateStringPhysics,
  BEAM_CONFIG,
  PINCH_CONFIG,
  PLUCK_CONFIG,
  INSTRUMENT_FREQUENCY_RANGES,
} = mod;

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const fakeBox = computeBoundingBox([
  { x: 0, y: 0 },
  { x: 200, y: 200 },
]);

test('Pinch detection requires sustained confirmation & hysteresis prevents flickering', () => {
  const detector = new PinchDetector();
  const diag = fakeBox.diagonal;
  const confirmWait = PINCH_CONFIG.CONFIRM_HOLD_MS + 15;

  // Scenario A & B: Open palm / normal movement above activate threshold -> never activates
  let s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.45, y: 0 }, fakeBox, 100);
  assert.equal(s.isPinching, false);
  assert.equal(s.phase, 'open');

  // Normalized 0.30 is between ACTIVATE (0.21) and RELEASE (0.33) -> should NOT activate
  s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.30, y: 0 }, fakeBox, 150);
  assert.equal(s.isPinching, false);

  // Scenario C & E: Brief tapping / thumb approaching index briefly (< CONFIRM_HOLD_MS) -> MUST NOT activate
  s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.16, y: 0 }, fakeBox, 200);
  assert.equal(s.isPinching, false, 'Single-frame proximity must NOT activate pinch');
  assert.equal(s.phase, 'confirming');
  s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.16, y: 0 }, fakeBox, 240);
  assert.equal(s.isPinching, false, 'Brief proximity under confirmHoldMs must NOT activate');
  // Fingers separate -> resets confirmation timer
  s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.38, y: 0 }, fakeBox, 270);
  assert.equal(s.isPinching, false);
  assert.equal(s.phase, 'open');

  // Low-confidence tracking spike -> MUST NOT activate
  s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.12, y: 0 }, fakeBox, 300, 0.25);
  assert.equal(s.isPinching, false);
  s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.12, y: 0 }, fakeBox, 500, 0.25);
  assert.equal(s.isPinching, false, 'Low-confidence hand must NOT trigger pinch');

  // Scenario F: Intentional sustained pinch >= CONFIRM_HOLD_MS -> MUST activate
  s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.16, y: 0 }, fakeBox, 600, 0.92);
  assert.equal(s.isPinching, false);
  s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.16, y: 0 }, fakeBox, 600 + confirmWait, 0.92);
  assert.equal(s.isPinching, true, 'Sustained intentional pinch must activate');
  assert.equal(s.phase, 'pinching');

  // Move to hysteresis deadband (0.28) — MUST remain pinched!
  s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.28, y: 0 }, fakeBox, 800, 0.92);
  assert.equal(s.isPinching, true, 'Should remain pinched inside hysteresis band');

  // Scenario G: Move above release threshold (0.40) -> MUST release
  s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.40, y: 0 }, fakeBox, 900, 0.92);
  assert.equal(s.isPinching, false, 'Should release above release threshold');
  assert.equal(s.phase, 'open');

  // Scenario H: Intentional sustained pinch again after release -> MUST activate again
  detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.15, y: 0 }, fakeBox, 1000, 0.92);
  s = detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.15, y: 0 }, fakeBox, 1000 + confirmWait, 0.92);
  assert.equal(s.isPinching, true, 'Re-pinching after release must activate');
});

test('Left and right hands maintain independent pinch states', () => {
  const detector = new PinchDetector();
  const diag = fakeBox.diagonal;
  const confirmWait = PINCH_CONFIG.CONFIRM_HOLD_MS + 15;
  detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.1, y: 0 }, fakeBox, 100);
  detector.updateHand('Left', { x: 0, y: 0 }, { x: diag * 0.1, y: 0 }, fakeBox, 100 + confirmWait);
  detector.updateHand('Right', { x: 0, y: 0 }, { x: diag * 0.6, y: 0 }, fakeBox, 100 + confirmWait);
  const st = detector.getState();
  assert.equal(st.Left.isPinching, true);
  assert.equal(st.Right.isPinching, false);
});

test('False-positive regression: tapping, moving, and sub-threshold overlaps never create strings', () => {
  const engine = new BeamEngine();
  engine.setViewport(1280, 720);
  const detector = new PinchDetector();
  const diag = fakeBox.diagonal;

  // Rapid tapping on both hands (each tap < CONFIRM_HOLD_MS)
  for (let t = 0; t < 1000; t += 100) {
    const l = detector.updateHand('Left', { x: 200, y: 300 }, { x: 200 + diag * 0.14, y: 300 }, fakeBox, t, 0.95);
    const r = detector.updateHand('Right', { x: 700, y: 300 }, { x: 700 + diag * 0.14, y: 300 }, fakeBox, t, 0.95);
    const res = engine.update({ Left: l, Right: r }, t, 0.016);
    assert.equal(res.createdBeam, null);

    const lOpen = detector.updateHand('Left', { x: 220, y: 310 }, { x: 220 + diag * 0.45, y: 310 }, fakeBox, t + 50, 0.95);
    const rOpen = detector.updateHand('Right', { x: 720, y: 310 }, { x: 720 + diag * 0.45, y: 310 }, fakeBox, t + 50, 0.95);
    const res2 = engine.update({ Left: lOpen, Right: rOpen }, t + 50, 0.016);
    assert.equal(res2.createdBeam, null);
  }
  assert.equal(engine.getBeams().length, 0, 'Tapping must never create beams');

  // Brief two-hand stretch (< MIN_STRETCH_HOLD_MS) -> MUST NOT commit
  const briefPinch = {
    Left: { isPinching: true, phase: 'pinching', pinchConfidence: 0.9, distance: 0.1, pinchPoint: { x: 250, y: 360 }, lastChangedAt: 1000, lastSeenAt: 1100, active: true },
    Right: { isPinching: true, phase: 'pinching', pinchConfidence: 0.9, distance: 0.1, pinchPoint: { x: 650, y: 360 }, lastChangedAt: 1000, lastSeenAt: 1100, active: true },
  };
  engine.update(briefPinch, 1100, 0.016);
  briefPinch.Left.isPinching = false;
  const briefCommit = engine.update(briefPinch, 1140, 0.016);
  assert.equal(briefCommit.createdBeam, null, 'Sub-120ms stretch must NOT create a beam');
  assert.equal(engine.getBeams().length, 0);
});

test('BeamEngine rejects too-short beams, creates valid beams, rejects duplicates, persists', () => {
  const engine = new BeamEngine();
  engine.setViewport(1280, 720);

  // Both pinch too close (< MIN_STRETCH_PX)
  let pinch = {
    Left: { isPinching: true, distance: 0.1, pinchPoint: { x: 300, y: 300 }, lastChangedAt: 0, lastSeenAt: 100, active: true },
    Right: { isPinching: true, distance: 0.1, pinchPoint: { x: 330, y: 300 }, lastChangedAt: 0, lastSeenAt: 100, active: true },
  };
  let r = engine.update(pinch, 100, 0.016);
  assert.equal(r.draft?.isValidLength, false);

  // Release -> should NOT create beam
  pinch.Left.isPinching = false;
  r = engine.update(pinch, 200, 0.016);
  assert.equal(r.createdBeam, null);
  assert.equal(engine.getBeams().length, 0);

  // Valid stretch (300px) held >= MIN_STRETCH_HOLD_MS
  pinch = {
    Left: { isPinching: true, distance: 0.1, pinchPoint: { x: 300, y: 360 }, lastChangedAt: 300, lastSeenAt: 400, active: true },
    Right: { isPinching: true, distance: 0.1, pinchPoint: { x: 600, y: 360 }, lastChangedAt: 300, lastSeenAt: 400, active: true },
  };
  engine.update(pinch, 400, 0.016);
  pinch.Right.isPinching = false;
  r = engine.update(pinch, 550, 0.016);
  assert.ok(r.createdBeam, 'Valid beam should be created on release');
  assert.equal(engine.getBeams().length, 1);

  const originalStart = { ...r.createdBeam.start };
  const originalEnd = { ...r.createdBeam.end };

  // Move hands wildly without pinching -> existing beam MUST stay frozen
  pinch.Left.pinchPoint = { x: 900, y: 100 };
  pinch.Right.pinchPoint = { x: 100, y: 650 };
  engine.update(pinch, 700, 0.016);
  assert.deepEqual(engine.getBeams()[0].start, originalStart);
  assert.deepEqual(engine.getBeams()[0].end, originalEnd);

  // Duplicate attempt near same endpoints -> should be rejected
  pinch = {
    Left: { isPinching: true, distance: 0.1, pinchPoint: { x: 308, y: 364 }, lastChangedAt: 800, lastSeenAt: 850, active: true },
    Right: { isPinching: true, distance: 0.1, pinchPoint: { x: 595, y: 356 }, lastChangedAt: 800, lastSeenAt: 850, active: true },
  };
  engine.update(pinch, 850, 0.016);
  pinch.Left.isPinching = false;
  r = engine.update(pinch, 1000, 0.016);
  assert.equal(r.createdBeam, null, 'Duplicate beam should be rejected');
  assert.equal(engine.getBeams().length, 1);

  // Second distinct beam -> allowed
  pinch = {
    Left: { isPinching: true, distance: 0.1, pinchPoint: { x: 180, y: 200 }, lastChangedAt: 1100, lastSeenAt: 1150, active: true },
    Right: { isPinching: true, distance: 0.1, pinchPoint: { x: 980, y: 200 }, lastChangedAt: 1100, lastSeenAt: 1150, active: true },
  };
  engine.update(pinch, 1150, 0.016);
  pinch.Left.isPinching = false;
  r = engine.update(pinch, 1300, 0.016);
  assert.ok(r.createdBeam);
  assert.equal(engine.getBeams().length, 2);

  // Pitch comparison: short beam (300px) MUST be higher pitched than long beam (800px)
  const [shortBeam, longBeam] = engine.getBeams();
  const shortGuitarFreq = shortBeam.frequency;
  const longGuitarFreq = longBeam.frequency;
  assert.ok(shortGuitarFreq > longGuitarFreq, 'Short string must have higher pitch than long string');

  // Switch to Bass mode -> pitches immediately drop into Bass range
  engine.setMode('bass');
  const [shortBass, longBass] = engine.getBeams();
  assert.ok(shortBass.frequency < shortGuitarFreq, 'Bass mode must lower pitch');
  assert.ok(longBass.frequency < longGuitarFreq, 'Bass mode must lower long string pitch');
  assert.ok(longBass.frequency >= INSTRUMENT_FREQUENCY_RANGES.bass.minHz);
  assert.ok(shortBass.frequency <= INSTRUMENT_FREQUENCY_RANGES.bass.maxHz);

  // Clear All removes all beams
  engine.clearAll();
  assert.equal(engine.getBeams().length, 0);
});

test('Logarithmic inverse pitch mapping strictly decreases with length', () => {
  const shortG = lengthToFrequency(0.08, 'guitar');
  const midG = lengthToFrequency(0.24, 'guitar');
  const longG = lengthToFrequency(0.65, 'guitar');
  assert.ok(shortG > midG && midG > longG);

  const shortB = lengthToFrequency(0.08, 'bass');
  const longB = lengthToFrequency(0.65, 'bass');
  assert.ok(shortB > longB);
  assert.ok(longB < longG);

  const a4 = frequencyToNote(440);
  assert.equal(a4.label, 'A4');
  assert.equal(a4.cents, 0);

  const mapped = lengthPxToFrequency(400, 1468, 'guitar');
  assert.ok(mapped.note.label.length >= 2);
});

test('PluckDetector triggers on crossing, ignores stationary fingers, respects cooldown', () => {
  const engine = new BeamEngine();
  engine.setViewport(1280, 720);
  const p = {
    Left: { isPinching: true, distance: 0.1, pinchPoint: { x: 200, y: 360 }, lastChangedAt: 0, lastSeenAt: 100, active: true },
    Right: { isPinching: true, distance: 0.1, pinchPoint: { x: 700, y: 360 }, lastChangedAt: 0, lastSeenAt: 100, active: true },
  };
  engine.update(p, 100, 0.016);
  p.Left.isPinching = false;
  engine.update(p, 250, 0.016);
  const beams = engine.getBeams();

  const detector = new PluckDetector();
  const makeHand = (x, y, side = 'Right') => ({
    side,
    confidence: 0.9,
    landmarks: [],
    normalizedLandmarks: [],
    bbox: fakeBox,
    normalizedBbox: fakeBox,
    thumbTip: { x, y },
    indexTip: { x, y },
    pinchPoint: { x, y },
    pinchDistance: 0.8,
    isPinching: false,
    lastSeenAt: 0,
  });

  // Frame 1: finger above string
  assert.equal(detector.detect([makeHand(450, 320)], beams, 1000).length, 0);
  // Frame 2: finger crosses downward rapidly across string at y=360
  const hit1 = detector.detect([makeHand(450, 395)], beams, 1020);
  assert.equal(hit1.length, 1);
  assert.ok(hit1[0].velocity > 0.5);
  assert.ok(Math.abs(hit1[0].intersection.y - 360) < 0.01);

  // Frame 3: immediate bounce back within cooldown -> MUST be suppressed
  const hitBounce = detector.detect([makeHand(450, 320)], beams, 1040);
  assert.equal(hitBounce.length, 0);

  // Stationary finger jitter -> MUST NOT trigger
  assert.equal(detector.detect([makeHand(450, 361)], beams, 1250).length, 0);
  assert.equal(detector.detect([makeHand(451, 359)], beams, 1270).length, 0);

  // After cooldown, intentional crossing MUST trigger again
  detector.detect([makeHand(450, 320)], beams, 1400);
  const hit2 = detector.detect([makeHand(450, 410)], beams, 1430);
  assert.equal(hit2.length, 1);

  // Trigger physics & verify string vibrates then decays smoothly
  engine.applyPluck(hit2[0]);
  const vibBeam = engine.getBeams()[0];
  assert.equal(vibBeam.vibration.isVibrating, true);
  assert.ok(Math.abs(sampleStringDisplacement(vibBeam, 0.5)) > 1);
  for (let i = 0; i < 120; i += 1) {
    updateStringPhysics(vibBeam, 0.03);
  }
  assert.equal(vibBeam.vibration.isVibrating, false);
});

test('Mirrored object-fit:cover coordinate transform maps accurately', () => {
  // 16:9 webcam in 4:3 viewport
  const t = computeVideoCoverTransform(1280, 720, 800, 600);
  assert.ok(t.drawHeight === 600);
  assert.ok(t.drawWidth > 800);
  assert.ok(t.offsetX < 0);

  const center = mapLandmarkToMirroredCanvas({ x: 0.5, y: 0.5, z: 0 }, t);
  assert.ok(Math.abs(center.x - 400) < 0.01);
  assert.ok(Math.abs(center.y - 300) < 0.01);

  // Mirroring check: raw left (x=0.2) maps to right side of screen (>400)
  const mirrored = mapLandmarkToMirroredCanvas({ x: 0.2, y: 0.5, z: 0 }, t);
  assert.ok(mirrored.x > 400);

  // Segment intersection check
  const cross = segmentIntersection(
    { x: 50, y: 0 },
    { x: 50, y: 100 },
    { x: 0, y: 50 },
    { x: 100, y: 50 }
  );
  assert.ok(cross);
  assert.equal(cross.point.x, 50);
  assert.equal(cross.point.y, 50);
  assert.equal(cross.u, 0.5);
});

await fs.unlink(tmpOut).catch(() => {});
console.log(`\nALL ${passed} CORE LOGIC CHECKS PASSED`);
