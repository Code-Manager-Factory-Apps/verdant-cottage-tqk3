import * as THREE from 'three';
import { TRACK } from '../../shared/constants.js';

const CYCLE = 402;
const FORK_SPLIT = 68;
const FORK_REJOIN = 174;
const GAP_START = 250;
const GAP_END = 382;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const fract = (x) => x - Math.floor(x);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Deterministic downhill course. Distances are measured along the course in metres. */
export class TrackModel {
  constructor() {
    this.cycleLength = CYCLE;
    this.reset();
  }

  reset() {
    this._segments = new Map();
  }

  _basePoint(s) {
    // Broad alpine bends keep the view alive while the local grade stays predictable.
    const bend = 5.2 * Math.sin(s * 0.0061) + 1.25 * Math.sin(s * 0.0157 + 0.8);
    const rise = -s * Math.sin(TRACK.BASE_PITCH_DEG * Math.PI / 180) + 1.8 * Math.sin(s * 0.009);
    return V(bend, rise, s * Math.cos(TRACK.BASE_PITCH_DEG * Math.PI / 180));
  }

  _center(s, arm = 'center') {
    const p = this._basePoint(s);
    if (arm !== 'left' && arm !== 'right') return p;
    const phase = ((s % CYCLE) + CYCLE) % CYCLE;
    if (phase <= FORK_SPLIT || phase >= FORK_REJOIN) return p;
    const side = arm === 'right' ? 1 : -1;
    const t = (phase - FORK_SPLIT) / (FORK_REJOIN - FORK_SPLIT);
    const offset = TRACK.MAX_FORK_OFFSET * Math.sin(Math.PI * t) * 0.5;
    const before = this._basePoint(s - 0.05);
    const after = this._basePoint(s + 0.05);
    const tangent = after.sub(before).normalize();
    const right = tangent.clone().cross(V(0, 1, 0)).normalize();
    return p.addScaledVector(right, side * offset);
  }

  _frame(s, arm = 'center') {
    const p = this._center(s, arm);
    const a = this._center(s - 0.2, arm);
    const b = this._center(s + 0.2, arm);
    const tangent = b.sub(a).normalize();
    const right = tangent.clone().cross(V(0, 1, 0)).normalize();
    // Re-orthogonalize to avoid accumulated numerical skew at tight turns.
    const up = right.clone().cross(tangent).normalize();
    right.copy(tangent).cross(up).normalize();
    return { pos: p, right, up, tangent };
  }

  getPipeOffset(u, halfWidth = TRACK.HALF_WIDTH) {
    return getPipeOffset(u, halfWidth);
  }

  sample(s, arm = 'center') {
    const distance = Math.max(0, Number.isFinite(s) ? s : 0);
    const branch = arm === 'left' || arm === 'right' ? arm : 'center';
    const frame = this._frame(distance, branch);
    const localS = ((distance % CYCLE) + CYCLE) % CYCLE;
    const inLanding = localS >= GAP_END && localS < GAP_END + 12;
    const halfWidth = inLanding ? TRACK.LANDING_HALF_WIDTH : TRACK.HALF_WIDTH;
    return { ...frame, halfWidth, s: distance, arm: branch, isGap: localS >= GAP_START && localS < GAP_END };
  }

  getSegmentsInRange(a, b) {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
    const first = Math.max(0, Math.floor(lo / CYCLE) - 1);
    const last = Math.floor(hi / CYCLE) + 1;
    const out = [];
    for (let cycle = first; cycle <= last; cycle++) {
      const base = cycle * CYCLE;
      const fork = {
        type: 'fork', s: base + FORK_SPLIT, sSplit: base + FORK_SPLIT,
        sRejoin: base + FORK_REJOIN, sEnd: base + FORK_REJOIN,
        riskArm: cycle % 2 ? 'right' : 'left', forkIndex: cycle,
      };
      const glider = {
        type: 'glider', s: base + GAP_START - 12, sRampStart: base + GAP_START - 12,
        sRampEnd: base + GAP_START, sGapStart: base + GAP_START,
        sGapEnd: base + GAP_END, sLandingEnd: base + GAP_END + 12,
      };
      if (fork.sRejoin >= lo && fork.sSplit <= hi) out.push(fork);
      if (glider.sLandingEnd >= lo && glider.sRampStart <= hi) out.push(glider);
    }
    return out.sort((x, y) => x.s - y.s);
  }

  getSegmentAt(s) {
    const x = Math.max(0, Number.isFinite(s) ? s : 0);
    const phase = x % CYCLE;
    const base = Math.floor(x / CYCLE) * CYCLE;
    if (phase >= GAP_START - 12 && phase < GAP_END + 12) {
      return this.getSegmentsInRange(x, x).find((v) => v.type === 'glider');
    }
    if (phase >= FORK_SPLIT && phase <= FORK_REJOIN) {
      return this.getSegmentsInRange(x, x).find((v) => v.type === 'fork');
    }
    return { type: 'track', s: base, sStart: base, sEnd: base + CYCLE };
  }

  getDebugTarget(target, fromS = 0) {
    const names = { fork: 68, glider: 246, flight: 176, super: 176, magnet: 176, third: 176, ramp: 242, bigRamp: 242, obstacle: 188, fish: 196 };
    const phase = names[target] ?? 30;
    const cycle = Math.max(0, Math.floor(Math.max(0, fromS) / CYCLE));
    let s = cycle * CYCLE + phase;
    if (s < fromS - 10) s += CYCLE;
    return { s, arm: target === 'fork' ? 'left' : 'center' };
  }
}

/** Bowl profile used by riders and track edge geometry. */
export function getPipeOffset(u, halfWidth = TRACK.HALF_WIDTH) {
  const q = clamp(u / Math.max(0.01, halfWidth), -1, 1);
  const bowl = 0.62 * q * q;
  const wallStart = 0.72;
  const wallT = clamp((Math.abs(q) - wallStart) / (1 - wallStart), 0, 1);
  const yLift = bowl + 1.03 * wallT * wallT;
  const bankAngle = -Math.sign(q) * (0.32 * Math.abs(q) + 0.55 * wallT);
  return { yLift, bankAngle };
}
