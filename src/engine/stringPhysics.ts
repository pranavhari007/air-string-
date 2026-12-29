import type { BeamString, EnergyParticle, PluckEvent, StringVibrationState } from '../types/beam';
import { clamp, lerp, segmentUnitNormal } from '../utils/geometry';

export function createIdleVibration(frequency: number): StringVibrationState {
  // Higher pitch strings vibrate faster visually (kept in readable cinema range)
  const visualFreq = clamp(24 + Math.log2(Math.max(40, frequency) / 40) * 14, 24, 78);
  return {
    isVibrating: false,
    amplitude: 0,
    phase: 0,
    visualFrequency: visualFreq,
    decayRate: clamp(2.1 + frequency / 550, 2.0, 3.6),
    pluckRatio: 0.5,
    direction: 1,
    glowBoost: 0,
    pulses: [],
  };
}

/** Triggers a realistic standing-wave deflection, traveling energy pulses, and sparks */
export function triggerStringPluck(beam: BeamString, event: PluckEvent): void {
  const vib = beam.vibration;
  const maxAmp = clamp(16 + (beam.lengthPx / 320) * 12, 16, 30);

  vib.isVibrating = true;
  vib.amplitude = clamp(vib.amplitude * 0.45 + maxAmp * event.velocity, 8, 36);
  vib.phase = 0;
  vib.pluckRatio = clamp(event.ratio, 0.06, 0.94);
  vib.direction = event.direction;
  vib.glowBoost = clamp(0.6 + event.velocity * 0.4, 0.55, 1);

  // Two opposing energy pulse waves travel outward from the exact pluck intersection
  const pulseSpeed = clamp(1.4 + event.velocity * 1.1, 1.3, 2.8);
  vib.pulses.push(
    {
      position: event.ratio,
      speed: pulseSpeed,
      intensity: clamp(0.75 + event.velocity * 0.25, 0.7, 1),
      createdAt: event.timestamp,
    },
    {
      position: event.ratio,
      speed: -pulseSpeed,
      intensity: clamp(0.75 + event.velocity * 0.25, 0.7, 1),
      createdAt: event.timestamp,
    }
  );
  if (vib.pulses.length > 8) {
    vib.pulses.splice(0, vib.pulses.length - 8);
  }

  // Emit glowing burst particles perpendicular to the plucked string
  const normal = segmentUnitNormal(beam.start, beam.end);
  const count = Math.round(10 + event.velocity * 16);
  for (let i = 0; i < count; i += 1) {
    const spread = (Math.random() - 0.5) * 2;
    const speedMag = 45 + Math.random() * (135 * event.velocity + 60);
    const sideDir = Math.random() < 0.72 ? event.direction : -event.direction;
    const tangentX = -normal.y;
    const tangentY = normal.x;

    const vx = normal.x * sideDir * speedMag + tangentX * spread * 65;
    const vy = normal.y * sideDir * speedMag + tangentY * spread * 65;
    const maxLife = 0.28 + Math.random() * 0.42;

    const isWhite = Math.random() < 0.42;
    beam.particles.push({
      x: event.intersection.x + spread * 6,
      y: event.intersection.y + spread * 6,
      vx,
      vy,
      life: maxLife,
      maxLife,
      size: 1.4 + Math.random() * 2.8,
      color: isWhite ? '#ffffff' : Math.random() < 0.5 ? '#d8b4fe' : '#a855f7',
      alpha: 0.95,
    });
  }

  if (beam.particles.length > 80) {
    beam.particles.splice(0, beam.particles.length - 80);
  }

  beam.lastPluckTime = event.timestamp;
  beam.pluckCount += 1;
}

/**
 * Advances string vibration phase, exponential damping, traveling pulses,
 * burst sparks, and subtle ambient energy particles.
 */
export function updateStringPhysics(beam: BeamString, dtSec: number): void {
  const safeDt = clamp(dtSec, 0.001, 0.05);
  const vib = beam.vibration;

  if (vib.isVibrating) {
    vib.phase += vib.visualFrequency * safeDt;
    const decay = Math.exp(-vib.decayRate * safeDt);
    vib.amplitude *= decay;
    vib.glowBoost *= Math.exp(-3.1 * safeDt);

    if (vib.amplitude < 0.18 && vib.glowBoost < 0.02) {
      vib.amplitude = 0;
      vib.glowBoost = 0;
      vib.isVibrating = false;
    }
  } else {
    vib.glowBoost = Math.max(0, vib.glowBoost - safeDt * 2.4);
  }

  // Advance traveling pulses and prune expired ones
  for (let i = vib.pulses.length - 1; i >= 0; i -= 1) {
    const p = vib.pulses[i];
    p.position += p.speed * safeDt;
    p.intensity *= Math.exp(-2.8 * safeDt);
    if (p.position < -0.05 || p.position > 1.05 || p.intensity < 0.04) {
      vib.pulses.splice(i, 1);
    }
  }

  // Spawn sparse ambient plasma motes along the active energy beam
  if (beam.particles.length < 18 && Math.random() < safeDt * 5.5) {
    const t = Math.random();
    const x = lerp(beam.start.x, beam.end.x, t);
    const y = lerp(beam.start.y, beam.end.y, t);
    const normal = segmentUnitNormal(beam.start, beam.end);
    const drift = (Math.random() - 0.5) * 26;
    const maxLife = 0.65 + Math.random() * 0.7;

    beam.particles.push({
      x,
      y,
      vx: normal.x * drift,
      vy: normal.y * drift,
      life: maxLife,
      maxLife,
      size: 1.0 + Math.random() * 1.8,
      color: Math.random() < 0.35 ? '#ffffff' : '#c084fc',
      alpha: 0.62,
    });
  }

  // Integrate particles
  for (let i = beam.particles.length - 1; i >= 0; i -= 1) {
    const pt: EnergyParticle = beam.particles[i];
    pt.x += pt.vx * safeDt;
    pt.y += pt.vy * safeDt;
    pt.vx *= Math.exp(-2.4 * safeDt);
    pt.vy *= Math.exp(-2.4 * safeDt);
    pt.life -= safeDt;
    pt.alpha = clamp(pt.life / pt.maxLife, 0, 1);
    if (pt.life <= 0) {
      beam.particles.splice(i, 1);
    }
  }
}

/**
 * Evaluates the instantaneous perpendicular displacement of the vibrating
 * string at normalized coordinate `u` (0..1) using a damped fundamental +
 * 2nd harmonic standing-wave profile biased toward the pluck point.
 */
export function sampleStringDisplacement(beam: BeamString, u: number): number {
  const vib = beam.vibration;
  if (!vib.isVibrating || vib.amplitude <= 0.05) return 0;

  const env1 = Math.sin(Math.PI * u);
  const env2 = Math.sin(2 * Math.PI * u);
  const skew = Math.sin(Math.PI * vib.pluckRatio);
  const harmonicWeight = 0.24 * Math.abs(Math.cos(Math.PI * vib.pluckRatio));

  const fundamental = env1 * Math.cos(vib.phase) * (0.76 + 0.24 * skew);
  const second = env2 * Math.cos(vib.phase * 2.02) * harmonicWeight;

  return vib.direction * vib.amplitude * (fundamental + second);
}
