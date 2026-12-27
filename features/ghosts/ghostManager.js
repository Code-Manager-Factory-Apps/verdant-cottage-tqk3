import * as THREE from 'three';
import { PenguinRig } from '../penguin/penguinModel.js';
import { getPipeOffset } from '../track/trackModel.js';
import { loadGhostRuns, saveGhostRun } from '../../shared/storage.js';

const ARM_NAMES = ['center', 'left', 'right'];
const SAMPLE_INTERVAL = 0.2;

const round2 = (value) => Math.round(value * 100) / 100;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/**
 * Manages recording of the active player run and replay of up to two
 * top saved ghost rivals along the actual 3D track.
 */
export class GhostManager {
  constructor(scene, trackModel) {
    this.scene = scene;
    this.trackModel = trackModel;
    this.rigs = [
      PenguinRig({ ghost: true, ghostTint: 0x64f3ff, opacity: 0.44 }),
      PenguinRig({ ghost: true, ghostTint: 0xc77dff, opacity: 0.36 }),
    ];
    for (const rig of this.rigs) {
      rig.group.visible = false;
      this.scene.add(rig.group);
    }

    this._savedRuns = [];
    this._ghostDistances = [];
    this._recording = [];
    this._lastSampleTime = -SAMPLE_INTERVAL;
    this._latestSample = null;

    this._negTangent = new THREE.Vector3();
    this._orientMat = new THREE.Matrix4();
    this._orientQuat = new THREE.Quaternion();
    this._rollQuat = new THREE.Quaternion();
    this._localZ = new THREE.Vector3(0, 0, 1);
  }

  /**
   * Load top saved ghost runs and reset both rival rigs for a new run.
   */
  startRun() {
    this._savedRuns = loadGhostRuns();
    this._ghostDistances = this._savedRuns.map(() => 0);
    this._recording = [];
    this._lastSampleTime = -SAMPLE_INTERVAL;
    this._latestSample = null;

    for (let i = 0; i < this.rigs.length; i += 1) {
      this.rigs[i].reset();
      this.rigs[i].group.visible = i < this._savedRuns.length;
    }
  }

  /**
   * Hide all ghost rival rigs (e.g., on menu or results screen).
   */
  hideAll() {
    for (const rig of this.rigs) {
      rig.group.visible = false;
    }
  }

  /**
   * Record a player trajectory sample at fixed intervals without dropping
   * samples past 600 so long runs preserve full trajectories for resampling.
   */
  recordSample(t, s, u, arm, air = 0, gliding = false) {
    if (!Number.isFinite(t) || t < 0 || !Number.isFinite(s) || s < 0 || !Number.isFinite(u)) {
      return;
    }
    const armCode = arm === 'left' ? 1 : arm === 'right' ? 2 : 0;
    const safeAir = Number.isFinite(air) && air > 0 ? round2(air) : 0;
    const sample = [
      round2(t),
      round2(s),
      round2(u),
      armCode,
      safeAir,
      gliding ? 1 : 0,
    ];
    this._latestSample = sample;

    if (t - this._lastSampleTime < SAMPLE_INTERVAL - 1e-6) {
      return;
    }
    this._lastSampleTime = t;
    this._recording.push(sample);
  }

  /**
   * Finalize the current run with endpoint fidelity and persist if top-2.
   * Aborted runs should not call finishRun.
   */
  finishRun(distance, score) {
    const safeDistance = Number.isFinite(distance) && distance > 0 ? round2(distance) : 0;

    if (this._recording.length === 0) {
      if (this._latestSample) {
        this._recording.push([
          this._latestSample[0],
          Math.max(this._latestSample[1], safeDistance),
          this._latestSample[2],
          this._latestSample[3],
          this._latestSample[4],
          this._latestSample[5],
        ]);
      } else {
        this._recording.push([0, safeDistance, 0, 0, 0, 0]);
      }
    } else {
      const last = this._recording[this._recording.length - 1];
      if (this._latestSample && (this._latestSample[0] > last[0] || safeDistance > last[1])) {
        const endT = this._latestSample[0] > last[0]
          ? this._latestSample[0]
          : round2(last[0] + SAMPLE_INTERVAL);
        const endS = Math.max(last[1], this._latestSample[1], safeDistance);
        this._recording.push([
          endT,
          endS,
          this._latestSample[2],
          this._latestSample[3],
          this._latestSample[4],
          this._latestSample[5],
        ]);
      } else if (safeDistance > last[1]) {
        this._recording.push([
          round2(last[0] + SAMPLE_INTERVAL),
          safeDistance,
          last[2],
          last[3],
          0,
          0,
        ]);
      }
    }

    this._savedRuns = saveGhostRun({
      distance,
      score,
      samples: this._recording,
    });
    return this._savedRuns;
  }

  _sampleGhostAt(samples, t) {
    if (!samples || samples.length === 0) {
      return null;
    }
    if (t <= samples[0][0]) {
      return samples[0];
    }
    const lastIdx = samples.length - 1;
    if (t >= samples[lastIdx][0]) {
      return samples[lastIdx];
    }

    let lo = 0;
    let hi = lastIdx;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (samples[mid][0] <= t) lo = mid;
      else hi = mid;
    }
    const a = samples[lo];
    const b = samples[hi];
    const span = Math.max(0.001, b[0] - a[0]);
    const alpha = clamp((t - a[0]) / span, 0, 1);

    return [
      t,
      a[1] + (b[1] - a[1]) * alpha,
      a[2] + (b[2] - a[2]) * alpha,
      alpha < 0.5 ? a[3] : b[3],
      a[4] + (b[4] - a[4]) * alpha,
      alpha < 0.5 ? a[5] : b[5],
    ];
  }

  /**
   * Advance and pose active ghost rival rigs by unpaused run time.
   * Finished rivals are hidden while retaining their final distances.
   */
  update(dt, runElapsed) {
    const t = Number.isFinite(runElapsed) && runElapsed >= 0 ? runElapsed : 0;
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;

    for (let i = 0; i < this.rigs.length; i += 1) {
      const run = this._savedRuns[i];
      const rig = this.rigs[i];
      if (!run || !Array.isArray(run.samples) || run.samples.length === 0) {
        rig.group.visible = false;
        continue;
      }

      const lastSample = run.samples[run.samples.length - 1];
      if (t > lastSample[0]) {
        rig.group.visible = false;
        this._ghostDistances[i] = Math.max(run.distance || 0, lastSample[1]);
        continue;
      }

      const sample = this._sampleGhostAt(run.samples, t);
      if (!sample) {
        rig.group.visible = false;
        continue;
      }

      rig.group.visible = true;
      const [, gs, gu, armCode, gAir, gGliding] = sample;
      this._ghostDistances[i] = gs;

      const arm = ARM_NAMES[armCode] || 'center';
      const frame = this.trackModel.sample(gs, arm);
      const halfWidth = Math.max(0.01, frame.halfWidth || 4.6);
      const pipe = gGliding
        ? { yLift: 0, bankAngle: 0 }
        : (this.trackModel.getPipeOffset
          ? this.trackModel.getPipeOffset(gu, halfWidth)
          : getPipeOffset(gu, halfWidth));

      const pipeY = Number.isFinite(pipe.yLift) ? pipe.yLift : 0;
      const pipeBank = Number.isFinite(pipe.bankAngle) ? pipe.bankAngle : 0;
      const rideHeight = (gGliding ? 0.82 : 0.66) + gAir;

      rig.group.position
        .copy(frame.pos)
        .addScaledVector(frame.right, gu)
        .addScaledVector(frame.up, pipeY + rideHeight);

      const steerNorm = clamp(gu / halfWidth, -1, 1);
      const roll = gGliding
        ? -steerNorm * 0.34
        : pipeBank * 0.65 - steerNorm * 0.14;

      this._negTangent.copy(frame.tangent).negate();
      this._orientMat.makeBasis(frame.right, frame.up, this._negTangent);
      this._orientQuat.setFromRotationMatrix(this._orientMat);
      this._rollQuat.setFromAxisAngle(this._localZ, Number.isFinite(roll) ? roll : 0);
      this._orientQuat.multiply(this._rollQuat);
      rig.group.quaternion.copy(this._orientQuat);

      rig.update(safeDt, {
        steerNorm,
        bankRad: gGliding ? -steerNorm * 0.22 : -steerNorm * 0.14,
        speedNorm: 0.4,
        mode: gGliding ? 'glider' : 'slide',
        airHeight: gAir,
        waddlePulse: t * 4.5,
        crashed: false,
      });
    }
  }

  get ghostCount() {
    return this._savedRuns.length;
  }

  get ghostDistances() {
    return this._ghostDistances.slice(0, this._savedRuns.length);
  }
}
