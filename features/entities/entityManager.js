import * as THREE from 'three';
import { COLORS, PLAYER, POWERUPS, SPEED, TRACK } from '../../shared/constants.js';
import { getPipeOffset } from '../track/trackModel.js';

const LANE_OFFSETS = Object.freeze([-2.6, 0, 2.6]);
const GLIDER_LANE_OFFSETS = Object.freeze([-3.1, 0, 3.1]);
const SAFE_START_S = 62;
const RECYCLE_BEHIND_S = 18;
const SPAWN_AHEAD_S = 160;
const MIN_PASSABLE_GAP = 1.85;
const MAX_CLUSTER_WIDTH_RATIO = 0.55;
const MAX_SAFE_LATERAL_SPEED = 6.5;
const MAX_FAIRNESS_LOG = 40;

const OBSTACLE_DIMS = Object.freeze({
  wall: { halfU: 1.18, halfS: 0.46, height: 1.42, shadowRadius: 1.28, beaconY: 2.25 },
  boulder: { halfU: 0.94, halfS: 0.94, height: 1.38, shadowRadius: 1.15, beaconY: 2.25 },
  cone: { halfU: 0.58, halfS: 0.58, height: 1.45, shadowRadius: 0.85, beaconY: 2.25 },
  buoy: { halfU: 0.95, halfS: 0.95, height: 1.1, shadowRadius: 0, beaconY: 1.75 },
});

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function createSeededRng(seed) {
  let state = (Math.floor(seed) || 1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pooled manager for coins (golden fish charms & turquoise bonus rings),
 * passable obstacles (snow walls, boulders, cones, glider buoys), and jump ramps.
 */
export class EntityManager {
  constructor(scene, trackModel) {
    this.scene = scene;
    this.trackModel = trackModel;

    this.root = new THREE.Group();
    this.root.name = 'EntityManagerRoot';
    this.scene.add(this.root);

    this._rng = createSeededRng(trackModel?.seed ?? 1);
    this._spawnedToS = 0;
    this._lastScheduledSegIndex = -1;
    this._playerS = 0;
    this._currentSpeed = SPEED.START;
    this._clearUntilSByArm = { center: SAFE_START_S, left: SAFE_START_S, right: SAFE_START_S };
    this._prevGroupByArm = { center: null, left: null, right: null };
    this._fairnessLog = [];
    this._scheduled = new Set();

    // Scratch math objects (zero per-frame allocations)
    this._mat = new THREE.Matrix4();
    this._quat = new THREE.Quaternion();
    this._bankQuat = new THREE.Quaternion();
    this._zAxis = new THREE.Vector3();
    this._localZ = new THREE.Vector3(0, 0, 1);
    this._pipeScratch = { yLift: 0, bankAngle: 0 };

    this._coinsCollected = [];
    this._smashedObstacles = [];
    this._collisionResult = {
      coinsCollected: this._coinsCollected,
      smashedObstacles: this._smashedObstacles,
      hitObstacle: false,
      hitRamp: false,
      hitBigRamp: false,
      powerUpCollected: null,
      powerUpPos: null,
      nearMiss: false,
      nearMissPos: null,
    };
    this._nextPowerUpIndex = 0;

    this._assets = this._createSharedAssets();
    this._pools = {
      fish: [],
      ring: [],
      wall: [],
      boulder: [],
      cone: [],
      buoy: [],
      ramp: [],
      bigRamp: [],
      pu_flight: [],
      pu_super: [],
      pu_magnet: [],
    };
    this._active = [];

    this._initPools();
  }

  _createSharedAssets() {
    const goldMat = new THREE.MeshStandardMaterial({
      color: COLORS.gold,
      emissive: 0x664000,
      emissiveIntensity: 0.35,
      metalness: 0.55,
      roughness: 0.25,
    });
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x1ee6ff,
      emissive: 0x006b8f,
      emissiveIntensity: 0.45,
      metalness: 0.35,
      roughness: 0.2,
    });
    const snowMat = new THREE.MeshStandardMaterial({
      color: COLORS.snow,
      roughness: 0.55,
      metalness: 0.05,
    });
    const obstacleDarkMat = new THREE.MeshStandardMaterial({
      color: 0x241b42,
      emissive: 0x0e0820,
      emissiveIntensity: 0.25,
      roughness: 0.45,
      metalness: 0.14,
      flatShading: true,
    });
    const obstacleTrimDarkMat = new THREE.MeshStandardMaterial({
      color: 0x150f29,
      roughness: 0.5,
      metalness: 0.18,
    });
    const hazardStripeMat = new THREE.MeshStandardMaterial({
      color: 0xff4428,
      emissive: 0x8f1a06,
      emissiveIntensity: 0.48,
      roughness: 0.32,
      metalness: 0.08,
    });
    const hazardAmberMat = new THREE.MeshStandardMaterial({
      color: 0xffb024,
      emissive: 0x7a4200,
      emissiveIntensity: 0.35,
      roughness: 0.28,
      metalness: 0.1,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x070d20,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xff3626,
      emissive: 0xff2211,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.05,
    });
    const rampMat = new THREE.MeshStandardMaterial({
      color: COLORS.gliderMain,
      emissive: 0x004a66,
      emissiveIntensity: 0.3,
      roughness: 0.22,
      metalness: 0.25,
    });

    // Fish geometry parts
    const fishBodyGeo = new THREE.OctahedronGeometry(0.36, 1);
    fishBodyGeo.scale(0.55, 0.72, 1.25);
    const fishTailGeo = new THREE.ConeGeometry(0.24, 0.34, 4);
    fishTailGeo.rotateX(Math.PI / 2);

    // Bonus ring parts
    const ringTorusGeo = new THREE.TorusGeometry(0.62, 0.13, 8, 18);
    const ringCoreGeo = new THREE.OctahedronGeometry(0.2, 0);

    // Chunky barrier block (wall) parts
    const wallBodyGeo = new THREE.BoxGeometry(2.35, 1.32, 0.92);
    const wallCapGeo = new THREE.BoxGeometry(2.44, 0.24, 0.98);
    const wallStripeGeo = new THREE.BoxGeometry(2.4, 0.26, 0.96);

    // Chunky dark rock (boulder) parts
    const boulderMainGeo = new THREE.IcosahedronGeometry(0.94, 0);
    const boulderCapGeo = new THREE.IcosahedronGeometry(0.62, 0);
    const boulderBandGeo = new THREE.TorusGeometry(0.84, 0.11, 6, 12);
    boulderBandGeo.rotateX(Math.PI / 2);

    // Chunky hazard pylon (cone) parts
    const coneBaseGeo = new THREE.BoxGeometry(1.16, 0.18, 1.16);
    const coneBodyGeo = new THREE.ConeGeometry(0.54, 1.34, 8);
    const coneStripeGeo = new THREE.CylinderGeometry(0.3, 0.41, 0.32, 8);

    // Glider buoy parts
    const buoyCoreGeo = new THREE.OctahedronGeometry(0.76, 0);
    const buoyRingGeo = new THREE.TorusGeometry(0.98, 0.14, 6, 14);
    buoyRingGeo.rotateX(Math.PI / 2);

    // Ground contact shadow disc & floating danger chevron beacon
    const shadowDiscGeo = new THREE.CircleGeometry(1, 18);
    shadowDiscGeo.rotateX(-Math.PI / 2);
    const beaconConeGeo = new THREE.ConeGeometry(0.34, 0.56, 3);
    beaconConeGeo.rotateX(Math.PI);
    const beaconRingGeo = new THREE.TorusGeometry(0.42, 0.055, 6, 16);

    // Wedge ramp geometry (width 2.0, height 0.62, length 3.0, sloping up toward -Z)
    const rampShape = new THREE.Shape();
    rampShape.moveTo(0, 0);
    rampShape.lineTo(3.0, 0);
    rampShape.lineTo(3.0, 0.62);
    rampShape.closePath();
    const rampGeo = new THREE.ExtrudeGeometry(rampShape, {
      depth: 2.0,
      bevelEnabled: false,
    });
    // Orient so width is X (-1..1), base sits on Y=0, high end at -Z (-1.5)
    rampGeo.rotateY(Math.PI / 2);
    rampGeo.translate(-1.0, 0, 1.5);
    const rampChevronGeo = new THREE.BoxGeometry(1.3, 0.06, 0.35);

    return {
      materials: [
        goldMat, ringMat, obstacleDarkMat, obstacleTrimDarkMat,
        hazardStripeMat, hazardAmberMat, shadowMat, beaconMat, rampMat,
      ],
      geometries: [
        fishBodyGeo, fishTailGeo, ringTorusGeo, ringCoreGeo,
        wallBodyGeo, wallCapGeo, wallStripeGeo,
        boulderMainGeo, boulderCapGeo, boulderBandGeo,
        coneBaseGeo, coneBodyGeo, coneStripeGeo,
        buoyCoreGeo, buoyRingGeo,
        shadowDiscGeo, beaconConeGeo, beaconRingGeo,
        rampGeo, rampChevronGeo,
      ],
      goldMat,
      ringMat,
      obstacleDarkMat,
      obstacleTrimDarkMat,
      hazardStripeMat,
      hazardAmberMat,
      shadowMat,
      beaconMat,
      rampMat,
      fishBodyGeo,
      fishTailGeo,
      ringTorusGeo,
      ringCoreGeo,
      wallBodyGeo,
      wallCapGeo,
      wallStripeGeo,
      boulderMainGeo,
      boulderCapGeo,
      boulderBandGeo,
      coneBaseGeo,
      coneBodyGeo,
      coneStripeGeo,
      buoyCoreGeo,
      buoyRingGeo,
      shadowDiscGeo,
      beaconConeGeo,
      beaconRingGeo,
      rampGeo,
      rampChevronGeo,
    };
  }

  _buildContactShadow(radius) {
    const disc = new THREE.Mesh(this._assets.shadowDiscGeo, this._assets.shadowMat);
    disc.scale.set(radius, 1, radius * 0.78);
    disc.position.y = 0.03;
    return disc;
  }

  _buildWarningBeacon(y) {
    const beacon = new THREE.Group();
    const chevron = new THREE.Mesh(this._assets.beaconConeGeo, this._assets.beaconMat);
    const halo = new THREE.Mesh(this._assets.beaconRingGeo, this._assets.hazardAmberMat);
    beacon.add(chevron, halo);
    beacon.position.y = y;
    beacon.userData.baseY = y;
    return beacon;
  }

  _buildFishMesh() {
    const group = new THREE.Group();
    const spinner = new THREE.Group();
    const body = new THREE.Mesh(this._assets.fishBodyGeo, this._assets.goldMat);
    const tail = new THREE.Mesh(this._assets.fishTailGeo, this._assets.goldMat);
    tail.position.z = 0.48;
    spinner.add(body, tail);
    spinner.position.y = 0.75;
    group.add(spinner);
    return { group, spinner, beacon: null };
  }

  _buildRingMesh() {
    const group = new THREE.Group();
    const spinner = new THREE.Group();
    const torus = new THREE.Mesh(this._assets.ringTorusGeo, this._assets.ringMat);
    const core = new THREE.Mesh(this._assets.ringCoreGeo, this._assets.goldMat);
    spinner.add(torus, core);
    spinner.position.y = 0.95;
    group.add(spinner);
    return { group, spinner, beacon: null };
  }

  _buildWallMesh() {
    const group = new THREE.Group();
    const shadow = this._buildContactShadow(OBSTACLE_DIMS.wall.shadowRadius);
    const body = new THREE.Mesh(this._assets.wallBodyGeo, this._assets.obstacleDarkMat);
    body.position.y = 0.66;
    const cap = new THREE.Mesh(this._assets.wallCapGeo, this._assets.obstacleTrimDarkMat);
    cap.position.y = 1.38;
    const stripe1 = new THREE.Mesh(this._assets.wallStripeGeo, this._assets.hazardStripeMat);
    stripe1.position.y = 0.45;
    const stripe2 = new THREE.Mesh(this._assets.wallStripeGeo, this._assets.hazardAmberMat);
    stripe2.position.y = 0.95;
    const beacon = this._buildWarningBeacon(OBSTACLE_DIMS.wall.beaconY);
    group.add(shadow, body, cap, stripe1, stripe2, beacon);
    return { group, spinner: null, beacon };
  }

  _buildBoulderMesh() {
    const group = new THREE.Group();
    const shadow = this._buildContactShadow(OBSTACLE_DIMS.boulder.shadowRadius);
    const main = new THREE.Mesh(this._assets.boulderMainGeo, this._assets.obstacleDarkMat);
    main.position.y = 0.72;
    const cap = new THREE.Mesh(this._assets.boulderCapGeo, this._assets.obstacleTrimDarkMat);
    cap.position.set(0.18, 1.15, -0.1);
    const band = new THREE.Mesh(this._assets.boulderBandGeo, this._assets.hazardStripeMat);
    band.position.y = 0.72;
    const beacon = this._buildWarningBeacon(OBSTACLE_DIMS.boulder.beaconY);
    group.add(shadow, main, cap, band, beacon);
    return { group, spinner: null, beacon };
  }

  _buildConeMesh() {
    const group = new THREE.Group();
    const shadow = this._buildContactShadow(OBSTACLE_DIMS.cone.shadowRadius);
    const base = new THREE.Mesh(this._assets.coneBaseGeo, this._assets.obstacleTrimDarkMat);
    base.position.y = 0.09;
    const body = new THREE.Mesh(this._assets.coneBodyGeo, this._assets.hazardStripeMat);
    body.position.y = 0.76;
    const stripe = new THREE.Mesh(this._assets.coneStripeGeo, this._assets.hazardAmberMat);
    stripe.position.y = 0.74;
    const beacon = this._buildWarningBeacon(OBSTACLE_DIMS.cone.beaconY);
    group.add(shadow, base, body, stripe, beacon);
    return { group, spinner: null, beacon };
  }

  _buildBuoyMesh() {
    const group = new THREE.Group();
    const spinner = new THREE.Group();
    const core = new THREE.Mesh(this._assets.buoyCoreGeo, this._assets.obstacleDarkMat);
    const ring = new THREE.Mesh(this._assets.buoyRingGeo, this._assets.hazardStripeMat);
    spinner.add(core, ring);
    const beacon = this._buildWarningBeacon(OBSTACLE_DIMS.buoy.beaconY);
    group.add(spinner, beacon);
    return { group, spinner, beacon };
  }

  _buildRampMesh() {
    const group = new THREE.Group();
    const wedge = new THREE.Mesh(this._assets.rampGeo, this._assets.rampMat);
    const chevron1 = new THREE.Mesh(this._assets.rampChevronGeo, this._assets.goldMat);
    chevron1.position.set(0, 0.24, 0.35);
    chevron1.rotation.x = 0.204;
    const chevron2 = new THREE.Mesh(this._assets.rampChevronGeo, this._assets.goldMat);
    chevron2.position.set(0, 0.44, -0.55);
    chevron2.rotation.x = 0.204;
    group.add(wedge, chevron1, chevron2);
    return { group, spinner: null, beacon: null };
  }

  _buildBigRampMesh() {
    const { group } = this._buildRampMesh();
    group.scale.set(1.25, 1.48, 1.5);
    return { group, spinner: null, beacon: null };
  }

  _buildPowerUpMesh(type) {
    const group = new THREE.Group();
    const spinner = new THREE.Group();
    spinner.position.y = 1.05;
    group.add(spinner);

    const colorHex = type === 'flight' ? 0x00e5ff : type === 'super' ? 0xffb703 : 0x52ffb8;
    const coreMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 0.55,
      metalness: 0.35,
      roughness: 0.2,
    });
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: colorHex,
      emissiveIntensity: 0.4,
      metalness: 0.5,
      roughness: 0.15,
    });

    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.46, 1), coreMat);
    spinner.add(core);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.06, 8, 24), ringMat);
    ring.rotation.x = Math.PI / 3;
    spinner.add(ring);

    if (type === 'flight') {
      const wingGeo = new THREE.BoxGeometry(0.65, 0.08, 0.28);
      const wingL = new THREE.Mesh(wingGeo, ringMat);
      wingL.position.set(-0.52, 0.05, 0);
      wingL.rotation.z = 0.25;
      const wingR = new THREE.Mesh(wingGeo, ringMat);
      wingR.position.set(0.52, 0.05, 0);
      wingR.rotation.z = -0.25;
      spinner.add(wingL, wingR);
    }

    const shadow = new THREE.Mesh(this._assets.shadowDiscGeo, this._assets.shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.03;
    shadow.scale.setScalar(1.35);
    group.add(shadow);

    return { group, spinner, beacon: null };
  }

  _initPools() {
    const counts = {
      fish: 96,
      ring: 32,
      wall: 18,
      boulder: 24,
      cone: 24,
      buoy: 18,
      ramp: 12,
      bigRamp: 8,
      pu_flight: 4,
      pu_super: 4,
      pu_magnet: 4,
    };

    const builders = {
      fish: () => this._buildFishMesh(),
      ring: () => this._buildRingMesh(),
      wall: () => this._buildWallMesh(),
      boulder: () => this._buildBoulderMesh(),
      cone: () => this._buildConeMesh(),
      buoy: () => this._buildBuoyMesh(),
      ramp: () => this._buildRampMesh(),
      bigRamp: () => this._buildBigRampMesh(),
      pu_flight: () => this._buildPowerUpMesh('flight'),
      pu_super: () => this._buildPowerUpMesh('super'),
      pu_magnet: () => this._buildPowerUpMesh('magnet'),
    };

    for (const kind of Object.keys(counts)) {
      const pool = this._pools[kind];
      for (let i = 0; i < counts[kind]; i += 1) {
        const { group, spinner, beacon } = builders[kind]();
        group.visible = false;
        this.root.add(group);
        const isPowerUp = kind.startsWith('pu_');
        pool.push({
          kind,
          category: kind === 'fish' || kind === 'ring'
            ? 'coin'
            : kind === 'ramp'
              ? 'ramp'
              : kind === 'bigRamp'
                ? 'bigRamp'
                : isPowerUp
                  ? 'powerup'
                  : 'obstacle',
          powerUpType: isPowerUp ? kind.slice(3) : null,
          mesh: group,
          spinner,
          beacon: beacon || null,
          pos: new THREE.Vector3(),
          s: 0,
          u: 0,
          arm: 'center',
          extraY: 0,
          phase: 0,
          collected: false,
          triggered: false,
          nearMissed: false,
          pendingNearMiss: false,
          active: false,
        });
      }
    }
  }

  _acquire(kind) {
    const pool = this._pools[kind];
    if (!pool || pool.length === 0) return null;
    const item = pool.pop();
    item.active = true;
    item.collected = false;
    item.triggered = false;
    item.nearMissed = false;
    item.pendingNearMiss = false;
    item.mesh.visible = true;
    this._active.push(item);
    return item;
  }

  _releaseAt(index) {
    const item = this._active[index];
    item.active = false;
    item.mesh.visible = false;
    this._pools[item.kind].push(item);
    const last = this._active.length - 1;
    if (index !== last) {
      this._active[index] = this._active[last];
    }
    this._active.pop();
  }

  _placeEntity(kind, s, u, arm = 'center', extraY = 0) {
    const item = this._acquire(kind);
    if (!item) return null;

    const sample = this.trackModel.sample(s, arm);
    const isGap = Boolean(sample.isGap || sample.surfaceType === 'gap');
    const pipe = isGap
      ? { yLift: 0, bankAngle: 0 }
      : getPipeOffset(u, sample.halfWidth);

    item.s = s;
    item.u = u;
    item.arm = arm;
    item.extraY = extraY;
    item.phase = s * 0.25 + u * 0.4;

    // World position on the track surface (or glider arc)
    item.pos.copy(sample.pos)
      .addScaledVector(sample.right, u)
      .addScaledVector(sample.up, pipe.yLift + extraY);

    item.mesh.position.copy(item.pos);

    // Build orientation aligned to (right, up, -tangent) + pipe bank rotation
    this._zAxis.copy(sample.tangent).negate();
    this._mat.makeBasis(sample.right, sample.up, this._zAxis);
    this._quat.setFromRotationMatrix(this._mat);
    if (pipe.bankAngle !== 0) {
      this._bankQuat.setFromAxisAngle(this._localZ, pipe.bankAngle);
      this._quat.multiply(this._bankQuat);
    }
    item.mesh.quaternion.copy(this._quat);

    // Offset collision center vertically for coins/ramps so 3D distance matches player height
    if (kind === 'fish') {
      item.pos.addScaledVector(sample.up, 0.75);
    } else if (kind === 'ring') {
      item.pos.addScaledVector(sample.up, 0.95);
    }

    return item;
  }

  _estimateSpeedAt(s) {
    return Math.min(SPEED.MAX, Math.sqrt(SPEED.START * SPEED.START + 2 * SPEED.RAMP_PER_SEC * Math.max(0, s)));
  }

  _getEffectiveSpeed(s) {
    return Math.max(this._currentSpeed || SPEED.START, this._estimateSpeedAt(s));
  }

  _getRampClearUntilS(sRamp) {
    // Ramp triggers up to +1.65m past sRamp; short hop lasts ~0.45s (use 0.47s for 60Hz margin)
    const rampSpeed = this._getEffectiveSpeed(sRamp);
    const latestLandingS = sRamp + 1.65 + rampSpeed * 0.47;
    const landSpeed = this._getEffectiveSpeed(latestLandingS);
    return latestLandingS + landSpeed * 0.85;
  }

  _isSafeFromObstacles(s, u, arm) {
    for (let i = 0; i < this._active.length; i += 1) {
      const item = this._active[i];
      if (!item.active || item.category !== 'obstacle') continue;
      if (item.arm !== arm && item.arm !== 'center' && arm !== 'center') continue;
      if (Math.abs(item.s - s) > 3.6) continue;
      const dims = OBSTACLE_DIMS[item.kind];
      if (dims && Math.abs(item.u - u) < dims.halfU + 0.95) return false;
    }
    return true;
  }

  _spawnCoinArc(sStart, count, stepS, uStart, uEnd, arm = 'center', useRings = false, arcHeight = 0) {
    for (let i = 0; i < count; i += 1) {
      const t = count > 1 ? i / (count - 1) : 0.5;
      const s = sStart + i * stepS;
      const u = uStart + (uEnd - uStart) * t;
      if (!this._isSafeFromObstacles(s, u, arm)) continue;
      const lift = arcHeight > 0 ? Math.sin(Math.PI * t) * arcHeight : 0;
      const kind = useRings && (i === Math.floor(count / 2) || i === count - 1) ? 'ring' : 'fish';
      this._placeEntity(kind, s, u, arm, lift);
    }
  }

  _computeFreeIntervals(obstacles, corridorHalf) {
    const sorted = obstacles
      .map((o) => ({ left: o.u - o.halfU, right: o.u + o.halfU }))
      .sort((a, b) => a.left - b.left);
    const gaps = [];
    let cursor = -corridorHalf;
    for (let i = 0; i < sorted.length; i += 1) {
      const seg = sorted[i];
      if (seg.left > cursor) {
        gaps.push({
          left: cursor,
          right: seg.left,
          width: seg.left - cursor,
          center: (cursor + seg.left) * 0.5,
        });
      }
      if (seg.right > cursor) cursor = seg.right;
    }
    if (cursor < corridorHalf) {
      gaps.push({
        left: cursor,
        right: corridorHalf,
        width: corridorHalf - cursor,
        center: (cursor + corridorHalf) * 0.5,
      });
    }
    return gaps;
  }

  _verifyObstacleGroup(s, arm, obstacles, corridorHalf, effSpeed, prevGroup, isGlider) {
    if (!obstacles.length) return null;
    const maxWidth = (TRACK.HALF_WIDTH * 2) * (isGlider ? 0.6 : MAX_CLUSTER_WIDTH_RATIO);
    let occupiedWidth = 0;
    for (let i = 0; i < obstacles.length; i += 1) {
      occupiedWidth += obstacles[i].halfU * 2;
    }
    if (occupiedWidth > maxWidth) return null;

    const gaps = this._computeFreeIntervals(obstacles, corridorHalf)
      .filter((g) => g.width >= MIN_PASSABLE_GAP);
    if (!gaps.length) return null;

    let chosenGap = gaps[0];
    if (prevGroup) {
      const dt = Math.max(0.1, (s - prevGroup.s) / effSpeed);
      const maxTravel = dt * MAX_SAFE_LATERAL_SPEED;
      const reachable = gaps.filter((g) => {
        const safeMin = g.left + PLAYER.RADIUS;
        const safeMax = g.right - PLAYER.RADIUS;
        return prevGroup.gapCenter >= safeMin - maxTravel && prevGroup.gapCenter <= safeMax + maxTravel;
      });
      if (!reachable.length) return null;
      reachable.sort((a, b) => Math.abs(a.center - prevGroup.gapCenter) - Math.abs(b.center - prevGroup.gapCenter));
      chosenGap = reachable[0];
    } else {
      gaps.sort((a, b) => b.width - a.width);
      chosenGap = gaps[0];
    }

    const leadS = Math.max(0, s - this._playerS);
    const reactionTime = leadS / effSpeed;
    return { chosenGap, occupiedWidth, reactionTime };
  }

  _spawnObstacleGroup(s, arm, difficulty, isGlider = false, preferLane = null) {
    const clearUntilS = Math.max(this._clearUntilSByArm[arm] ?? SAFE_START_S, this._clearUntilSByArm.center);
    if (s < SAFE_START_S || s < clearUntilS) return null;

    const prevGroup = this._prevGroupByArm[arm] || this._prevGroupByArm.center;
    const effSpeed = this._getEffectiveSpeed(s);
    if (prevGroup && prevGroup.arm === arm && s - prevGroup.s < Math.max(22, effSpeed * 0.85)) {
      return null;
    }

    const offsets = isGlider ? GLIDER_LANE_OFFSETS : LANE_OFFSETS;
    const corridorHalf = TRACK.HALF_WIDTH * (isGlider ? PLAYER.GLIDER_LATERAL_LIMIT : PLAYER.LATERAL_LIMIT);
    const kinds = isGlider ? ['buoy'] : ['wall', 'boulder', 'cone'];

    let accepted = null;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const openLane = preferLane !== null && attempt === 0 ? preferLane : Math.floor(this._rng() * 3);
      // Gentle difficulty ramp: single obstacles early, pairs later
      const allowPair = difficulty >= 0.22;
      const twoObstacles = allowPair && this._rng() < (0.25 + difficulty * 0.45);
      const candidates = [];
      for (let lane = 0; lane < 3; lane += 1) {
        if (lane === openLane) continue;
        if (!twoObstacles && lane !== (openLane + 1 + Math.floor(this._rng() * 2)) % 3) continue;
        const kind = kinds[Math.floor(this._rng() * kinds.length)];
        const dims = OBSTACLE_DIMS[kind];
        const jitterU = isGlider ? 0 : (this._rng() - 0.5) * 0.28;
        const u = clamp(offsets[lane] + jitterU, -corridorHalf + dims.halfU, corridorHalf - dims.halfU);
        const extraY = isGlider ? (this._rng() - 0.5) * 0.45 : 0;
        candidates.push({ kind, u, halfU: dims.halfU, extraY });
      }
      const check = this._verifyObstacleGroup(s, arm, candidates, corridorHalf, effSpeed, prevGroup, isGlider);
      if (check) {
        accepted = { candidates, check };
        break;
      }
    }

    // Guaranteed-safe single-obstacle fallback if all random candidates failed
    if (!accepted) {
      const prevCenter = prevGroup ? prevGroup.gapCenter : 0;
      const fallbackLane = prevCenter <= 0 ? 2 : 0;
      const kind = isGlider ? 'buoy' : 'cone';
      const dims = OBSTACLE_DIMS[kind];
      const candidates = [{ kind, u: offsets[fallbackLane], halfU: dims.halfU, extraY: 0 }];
      const check = this._verifyObstacleGroup(s, arm, candidates, corridorHalf, effSpeed, prevGroup, isGlider);
      if (!check) return null;
      accepted = { candidates, check };
    }

    const { candidates, check } = accepted;
    for (let i = 0; i < candidates.length; i += 1) {
      const obs = candidates[i];
      this._placeEntity(obs.kind, s, obs.u, arm, obs.extraY);
    }

    const entry = {
      s: Number(s.toFixed(2)),
      arm,
      kind: candidates.map((o) => o.kind).join('+'),
      side: candidates.length === 1
        ? (candidates[0].u < -0.5 ? 'left' : candidates[0].u > 0.5 ? 'right' : 'center')
        : 'cluster',
      width: Number(check.occupiedWidth.toFixed(2)),
      gapLeft: Number(check.chosenGap.left.toFixed(2)),
      gapRight: Number(check.chosenGap.right.toFixed(2)),
      gapWidth: Number(check.chosenGap.width.toFixed(2)),
      gapCenter: Number(check.chosenGap.center.toFixed(2)),
      reactionTime: Number(check.reactionTime.toFixed(2)),
      reachable: true,
    };

    this._prevGroupByArm[arm] = entry;
    this._fairnessLog.push(entry);
    if (this._fairnessLog.length > MAX_FAIRNESS_LOG) {
      this._fairnessLog.shift();
    }
    return check.chosenGap.center;
  }

  _populateSegment(seg) {
    if (seg.type === 'fork') {
      const base = seg.sSplit;
      const difficulty = clamp((base - SAFE_START_S) / 700, 0, 1);
      // Approach telegraph coins (no obstacles near sSplit)
      this._spawnCoinArc(base - 14, 4, 3.2, -1.2, 1.2, 'center', false, 0);

      // Populate both arms independently between sSplit + 16 and sRejoin - 14
      const arms = ['left', 'right'];
      for (const arm of arms) {
        const isRisk = arm === seg.riskArm;
        const armDiff = isRisk ? Math.min(1, difficulty + 0.3) : difficulty;

        const r1 = base + 20;
        const r2 = base + 48;
        const r3 = base + 76;

        const open1 = this._spawnObstacleGroup(r1, arm, armDiff, false);
        const open2 = r2 < seg.sRejoin - 14 ? this._spawnObstacleGroup(r2, arm, armDiff, false) : null;
        const open3 = isRisk && r3 < seg.sRejoin - 12 ? this._spawnObstacleGroup(r3, arm, armDiff, false) : null;

        if (isRisk) {
          this._spawnCoinArc(base + 10, 5, 3.0, 0, open1 ?? 0, arm, true, 0);
          this._spawnCoinArc(r1 + 4, 5, 3.2, open1 ?? 0, open2 ?? (open1 ?? 0), arm, true, 0);
          if (open3 !== null) {
            this._spawnCoinArc(r2 + 4, 4, 3.0, open2 ?? 0, open3, arm, true, 0);
          }
        } else {
          this._spawnCoinArc(base + 10, 4, 3.2, 0, open1 ?? 0, arm, false, 0);
          const rampU = open2 ?? (open1 ?? 0);
          const rampS = r2 + 10;
          this._placeEntity('ramp', rampS, rampU, arm, 0);
          this._clearUntilSByArm[arm] = Math.max(this._clearUntilSByArm[arm], this._getRampClearUntilS(rampS));
          this._spawnCoinArc(rampS + 3, 3, 2.5, rampU, rampU, arm, false, 1.2);
        }
      }

      // Enforce >= 0.8s clear runway after fork merge (sRejoin)
      const mergeSpeed = this._getEffectiveSpeed(seg.sRejoin);
      const mergeClear = Math.max(
        seg.sRejoin + Math.max(26, mergeSpeed * 0.85),
        this._clearUntilSByArm.left,
        this._clearUntilSByArm.right,
      );
      this._clearUntilSByArm.center = Math.max(this._clearUntilSByArm.center, mergeClear);

      // Post-rejoin reward coins
      this._spawnCoinArc(seg.sRejoin + 3, 4, 3.2, 0, 0, 'center', false, 0);
      return;
    }

    if (seg.type === 'glider') {
      const difficulty = clamp((seg.sRampStart - SAFE_START_S) / 700, 0, 1);
      // Guiding line up the launch ramp (no obstacles on ramp)
      this._spawnCoinArc(seg.sRampStart + 3, 5, 3.0, 0, 0, 'center', true, 0.25);

      const gapStart = seg.sRampEnd + 10;
      const gapEnd = seg.sGapEnd - 10;
      const rowPositions = [gapStart + 18, gapStart + 46, gapStart + 72];

      let prevOpen = 0;
      for (let i = 0; i < rowPositions.length; i += 1) {
        const rs = rowPositions[i];
        if (rs >= gapEnd) break;
        const openU = this._spawnObstacleGroup(rs, 'center', difficulty, true);
        const targetU = openU !== null ? openU : prevOpen;
        const startS = i === 0 ? gapStart : rowPositions[i - 1] + 4;
        const span = Math.max(8, rs - startS - 2);
        const count = 4;
        this._spawnCoinArc(startS, count, span / count, prevOpen, targetU, 'center', true, 0.3);
        prevOpen = targetU;
      }

      // Enforce >= 0.8s clear runway after glider landing (sGapEnd)
      const landSpeed = this._getEffectiveSpeed(seg.sGapEnd);
      this._clearUntilSByArm.center = Math.max(this._clearUntilSByArm.center, seg.sGapEnd + Math.max(28, landSpeed * 0.9));

      // Final sweep down toward landing pad + hazard-free welcome-back coins
      this._spawnCoinArc(seg.sGapEnd - 16, 4, 3.2, prevOpen, 0, 'center', true, 0);
      this._spawnCoinArc(seg.sGapEnd + 6, 4, 3.5, 0, 0, 'center', false, 0);
      if (seg.sGapEnd >= POWERUPS.MIN_SPAWN_S) {
        this._placeEntity(`pu_${this._powerUpForCycle(Math.floor(seg.sGapStart / 402))}`, seg.sGapEnd + 16, 0, 'center', 0);
      }
    }
  }

  _powerUpForCycle(cycle) {
    const types = ['flight', 'super', 'magnet'];
    return types[((cycle % types.length) + types.length) % types.length];
  }

  _populateTrackCycle(base) {
    const difficulty = clamp((base + 180 - SAFE_START_S) / 700, 0, 1);
    if (base === 0) {
      this._spawnCoinArc(10, 5, 3, 0, 1.8, 'center');
      this._placeEntity('ramp', 30, 0, 'center');
      this._clearUntilSByArm.center = Math.max(this._clearUntilSByArm.center, this._getRampClearUntilS(30));
      this._spawnCoinArc(33, 4, 2.5, 0, 0, 'center', true, 1.3);
      this._spawnCoinArc(46, 4, 3, 0, 0, 'center');
    }
    const postFork = base + 184;
    const approach = base + 218;
    const late = base + 236;
    const open = this._spawnObstacleGroup(postFork, 'center', difficulty, false);
    if (open !== null) this._spawnCoinArc(postFork - 10, 4, 2.7, 0, open, 'center');
    const rampS = base + 204;
    const big = base > 0;
    const rampU = open ?? 0;
    this._placeEntity(big ? 'bigRamp' : 'ramp', rampS, rampU, 'center');
    this._clearUntilSByArm.center = Math.max(this._clearUntilSByArm.center, this._getRampClearUntilS(rampS) + (big ? 10 : 0));
    this._spawnCoinArc(rampS + 4, 5, 3, rampU, rampU, 'center', true, big ? 3 : 1.8);
    const nextOpen = this._spawnObstacleGroup(approach, 'center', difficulty, false);
    if (nextOpen !== null) this._spawnCoinArc(approach - 9, 3, 2.8, open ?? 0, nextOpen, 'center');
    this._spawnCoinArc(late - 12, 4, 3, nextOpen ?? open ?? 0, 0, 'center');
    if (base + POWERUPS.MIN_SPAWN_S < base + 402) {
      const type = this._powerUpForCycle(Math.floor(base / 402));
      this._placeEntity(`pu_${type}`, base + 190, nextOpen ?? 0, 'center');
    }
  }

  update(dt, playerS, activeArm = 'center', currentSpeed = SPEED.START, playerPos = null, magnetActive = false) {
    const safeS = Number.isFinite(playerS) ? playerS : 0;
    this._playerS = safeS;
    if (Number.isFinite(currentSpeed) && currentSpeed > 0) {
      this._currentSpeed = currentSpeed;
    }

    // 1. Recycle entities behind the camera
    for (let i = this._active.length - 1; i >= 0; i -= 1) {
      const item = this._active[i];
      if (item.collected || item.s < safeS - RECYCLE_BEHIND_S) {
        this._releaseAt(i);
      }
    }

    // 2. Spawn deterministic course events ahead of the player. Event keys avoid
    // duplicate pools when the track's overlapping segment query returns the same row.
    const horizon = safeS + SPAWN_AHEAD_S;
    const from = Math.max(0, safeS - 24);
    const firstCycle = Math.max(0, Math.floor(from / 402));
    const lastCycle = Math.floor(horizon / 402);
    for (let cycle = firstCycle; cycle <= lastCycle; cycle += 1) {
      const base = cycle * 402;
      if ((cycle === 0 && horizon >= 60) || (base + 236 >= from && base + 184 <= horizon)) {
        const key = `track:${cycle}`;
        if (!this._scheduled.has(key)) {
          this._scheduled.add(key);
          this._populateTrackCycle(base);
        }
      }
    }
    const segments = this.trackModel.getSegmentsInRange(from, horizon);
    for (const seg of segments) {
      const eventS = seg.type === 'fork' ? seg.sSplit : seg.sRampStart;
      const key = `${seg.type}:${Math.floor(eventS / 402)}`;
      if (this._scheduled.has(key)) continue;
      this._scheduled.add(key);
      this._populateSegment(seg);
    }
    this._spawnedToS = Math.max(this._spawnedToS, horizon);

    // 3. Animate spinning coins, buoys & floating danger beacons (zero allocations)
    const step = Number.isFinite(dt) ? Math.min(dt, 0.1) : 0.016;
    for (let i = 0; i < this._active.length; i += 1) {
      const item = this._active[i];
      if (item.beacon) {
        item.phase += step * 4.2;
        item.beacon.position.y = item.beacon.userData.baseY + Math.sin(item.phase) * 0.16;
        const pulse = 1 + Math.sin(item.phase * 1.5) * 0.14;
        item.beacon.scale.setScalar(pulse);
      }
      if (!item.spinner) continue;
      if (item.category === 'coin') {
        item.spinner.rotation.y += step * 2.8;
        item.phase += step * 3.4;
        item.spinner.position.y = (item.kind === 'ring' ? 0.95 : 0.75) + Math.sin(item.phase) * 0.12;
        if (magnetActive && playerPos && item.active && !item.collected) {
          const dist = item.pos.distanceTo(playerPos);
          if (dist < POWERUPS.MAGNET_RADIUS) {
            const pull = 1 - Math.exp(-10.5 * step);
            item.pos.lerp(playerPos, pull);
            item.mesh.position.copy(item.pos);
            item.s = playerS + (item.s - playerS) * (1 - pull);
          }
        }
      } else if (item.category === 'powerup') {
        item.spinner.rotation.y += step * 2.4;
        item.spinner.rotation.z = Math.sin(item.phase * 1.4) * 0.15;
        item.phase += step * 3.2;
        item.spinner.position.y = 1.05 + Math.sin(item.phase) * 0.18;
      } else if (item.kind === 'buoy') {
        item.spinner.rotation.y += step * 1.4;
        item.phase += step * 2.6;
        item.spinner.position.y = Math.sin(item.phase) * 0.22;
      }
    }
  }

  checkCollisions(playerPos, playerS, playerU, mode = 'slide', activeArm = 'center', options = {}) {
    const invincible = Boolean(options.invincible);
    this._coinsCollected.length = 0;
    this._smashedObstacles.length = 0;
    this._collisionResult.hitObstacle = false;
    this._collisionResult.hitRamp = false;
    this._collisionResult.hitBigRamp = false;
    this._collisionResult.powerUpCollected = null;
    this._collisionResult.powerUpPos = null;
    this._collisionResult.nearMiss = false;
    this._collisionResult.nearMissPos = null;

    if (!playerPos) return this._collisionResult;

    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;
    const fishRadiusSq = (PLAYER.RADIUS + 0.95) * (PLAYER.RADIUS + 0.95);
    const ringRadiusSq = (PLAYER.RADIUS + 1.25) * (PLAYER.RADIUS + 1.25);

    for (let i = 0; i < this._active.length; i += 1) {
      const item = this._active[i];
      if (!item.active || item.collected) continue;
      if (item.arm !== 'center' && item.arm !== activeArm) continue;

      if (item.category === 'obstacle' && item.pendingNearMiss && !item.nearMissed && playerS > item.s + 1.2) {
        item.nearMissed = true;
        item.pendingNearMiss = false;
        this._collisionResult.nearMiss = true;
        this._collisionResult.nearMissPos = item.pos;
      }

      if (Math.abs(item.s - playerS) > 3.5) continue;

      if (item.category === 'coin') {
        const dx = item.pos.x - px;
        const dy = item.pos.y - py;
        const dz = item.pos.z - pz;
        const distSq = dx * dx + dy * dy + dz * dz;
        const limitSq = item.kind === 'ring' ? ringRadiusSq : fishRadiusSq;
        if (distSq <= limitSq) {
          item.collected = true;
          item.mesh.visible = false;
          this._coinsCollected.push(item.pos);
        }
        continue;
      }

      if (item.category === 'powerup') {
        const dx = item.pos.x - px;
        const dy = item.pos.y - py;
        const dz = item.pos.z - pz;
        const limitSq = (PLAYER.RADIUS + 1.35) * (PLAYER.RADIUS + 1.35);
        if (dx * dx + dy * dy + dz * dz <= limitSq) {
          item.collected = true;
          item.mesh.visible = false;
          this._collisionResult.powerUpCollected = item.powerUpType;
          this._collisionResult.powerUpPos = item.pos;
        }
        continue;
      }

      if (item.category === 'ramp' || item.category === 'bigRamp') {
        if (!item.triggered && mode !== 'glider' && mode !== 'flight') {
          if (Math.abs(item.s - playerS) <= 1.85 && Math.abs(item.u - playerU) <= 1.45 && Math.abs(py - item.pos.y) <= 1.6) {
            item.triggered = true;
            if (item.category === 'bigRamp') this._collisionResult.hitBigRamp = true;
            else this._collisionResult.hitRamp = true;
          }
        }
        continue;
      }

      // Obstacles (forgiving ~80% hitboxes + near-miss detection)
      if (item.kind === 'buoy') {
        if (mode !== 'glider') continue;
        const dx = item.pos.x - px;
        const dy = item.pos.y - py;
        const dz = item.pos.z - pz;
        const distSq = dx * dx + dy * dy + dz * dz;
        const hitLimit = OBSTACLE_DIMS.buoy.halfU * 0.8 + PLAYER.RADIUS * 0.42;
        const nearLimit = hitLimit + 0.55;
        if (distSq <= hitLimit * hitLimit) {
          this._collisionResult.hitObstacle = true;
        } else if (!item.nearMissed && !item.pendingNearMiss && distSq <= nearLimit * nearLimit) {
          item.pendingNearMiss = true;
        }
        continue;
      }

      // Ground obstacles (wall, boulder, cone)
      if (mode === 'glider') continue;

      if (item.kind === 'wall') {
        if (py > item.pos.y + 1.38) continue;
        const du = Math.abs(item.u - playerU);
        const ds = Math.abs(item.s - playerS);
        const hitU = OBSTACLE_DIMS.wall.halfU * 0.8 + PLAYER.RADIUS * 0.42;
        const hitS = OBSTACLE_DIMS.wall.halfS * 0.82 + PLAYER.RADIUS * 0.38;
        if (ds <= hitS && du <= hitU) {
          this._collisionResult.hitObstacle = true;
        } else if (!item.nearMissed && !item.pendingNearMiss && ds <= hitS + 0.45 && du <= hitU + 0.55) {
          item.pendingNearMiss = true;
        }
      } else if (item.kind === 'boulder') {
        if (py > item.pos.y + 1.25) continue;
        const dx = item.pos.x - px;
        const dz = item.pos.z - pz;
        const distSq = dx * dx + dz * dz;
        const hitLimit = OBSTACLE_DIMS.boulder.halfU * 0.8 + PLAYER.RADIUS * 0.42;
        const nearLimit = hitLimit + 0.52;
        if (distSq <= hitLimit * hitLimit) {
          this._collisionResult.hitObstacle = true;
        } else if (!item.nearMissed && !item.pendingNearMiss && distSq <= nearLimit * nearLimit) {
          item.pendingNearMiss = true;
        }
      } else if (item.kind === 'cone') {
        if (py > item.pos.y + 1.2) continue;
        const dx = item.pos.x - px;
        const dz = item.pos.z - pz;
        const distSq = dx * dx + dz * dz;
        const hitLimit = OBSTACLE_DIMS.cone.halfU * 0.8 + PLAYER.RADIUS * 0.42;
        const nearLimit = hitLimit + 0.48;
        if (distSq <= hitLimit * hitLimit) {
          this._collisionResult.hitObstacle = true;
        } else if (!item.nearMissed && !item.pendingNearMiss && distSq <= nearLimit * nearLimit) {
          item.pendingNearMiss = true;
        }
      }
    }

    // If invincible (Super power-up), smash any hit obstacle instead of ending the run
    if (this._collisionResult.hitObstacle && invincible) {
      this._collisionResult.hitObstacle = false;
      for (let i = 0; i < this._active.length; i += 1) {
        const item = this._active[i];
        if (!item.active || item.collected || item.category !== 'obstacle') continue;
        if (item.arm !== 'center' && item.arm !== activeArm) continue;
        if (Math.abs(item.s - playerS) <= 2.6 && Math.abs(item.u - playerU) <= 2.2) {
          item.collected = true;
          item.mesh.visible = false;
          this._smashedObstacles.push(item.pos);
        }
      }
    }

    if (this._collisionResult.hitObstacle) {
      this._collisionResult.nearMiss = false;
      this._collisionResult.nearMissPos = null;
    }

    return this._collisionResult;
  }

  spawnDebugPowerUp(type, playerS, arm = 'center') {
    const normalized = type === 'third' ? 'magnet' : type;
    if (normalized !== 'flight' && normalized !== 'super' && normalized !== 'magnet') return;
    // Ensure _populateSegment has run first, then clear nearby obstacles so debug test is deterministic
    this.update(0, playerS, arm, this._currentSpeed);
    for (let i = this._active.length - 1; i >= 0; i -= 1) {
      const item = this._active[i];
      if (item.category === 'obstacle' && item.s >= playerS - 2 && item.s <= playerS + 36) {
        this._releaseAt(i);
      }
    }
    this._placeEntity(`pu_${normalized}`, playerS + 3.5, 0, arm, 0);
    if (normalized === 'super') {
      // Ensure an obstacle is right ahead so Super can visibly smash through it
      this._placeEntity('boulder', playerS + 11, 0, arm, 0);
    } else if (normalized === 'magnet') {
      // Ensure nearby fish are ahead so Magnet visibly pulls them in
      this._spawnCoinArc(playerS + 7, 6, 2.5, -2.5, 2.5, arm, false, 0);
    }
  }

  spawnDebugEncounter(kind, playerS, arm = 'center') {
    const normalized = kind === 'third' ? 'magnet' : kind;
    if (['flight', 'super', 'magnet'].includes(normalized)) {
      this.update(0, playerS, arm, this._currentSpeed);
      for (let i = this._active.length - 1; i >= 0; i -= 1) {
        const item = this._active[i];
        if (item.s >= playerS - 2 && item.s <= playerS + 28) this._releaseAt(i);
      }
      const item = this._placeEntity(`pu_${normalized}`, playerS + 12, 0, arm, 0);
      if (normalized === 'super') this._placeEntity('boulder', playerS + 22, 0, arm, 0);
      if (normalized === 'magnet') this._spawnCoinArc(playerS + 7, 6, 2.5, -2.5, 2.5, arm, false, 0);
      return item;
    }
    const allowed = ['fish', 'ring', 'wall', 'boulder', 'cone', 'buoy', 'ramp', 'bigRamp'];
    if (!allowed.includes(normalized)) return null;
    this.update(0, playerS, arm, this._currentSpeed);
    for (let i = this._active.length - 1; i >= 0; i -= 1) {
      const item = this._active[i];
      if (item.s >= playerS - 2 && item.s <= playerS + 28) this._releaseAt(i);
    }
    const item = this._placeEntity(normalized, playerS + 12, 0, arm, 0);
    return item;
  }

  getFairnessLog() {
    return this._fairnessLog.slice();
  }

  reset() {
    for (let i = this._active.length - 1; i >= 0; i -= 1) {
      this._releaseAt(i);
    }
    this._spawnedToS = 0;
    this._scheduled.clear();
    this._lastScheduledSegIndex = -1;
    this._playerS = 0;
    this._currentSpeed = SPEED.START;
    this._clearUntilSByArm.center = SAFE_START_S;
    this._clearUntilSByArm.left = SAFE_START_S;
    this._clearUntilSByArm.right = SAFE_START_S;
    this._prevGroupByArm.center = null;
    this._prevGroupByArm.left = null;
    this._prevGroupByArm.right = null;
    this._fairnessLog.length = 0;
    this._rng = createSeededRng(this.trackModel?.seed ?? 1);
    this._nextPowerUpIndex = 0;
    this._coinsCollected.length = 0;
    this._smashedObstacles.length = 0;
    this._collisionResult.hitObstacle = false;
    this._collisionResult.hitRamp = false;
    this._collisionResult.hitBigRamp = false;
    this._collisionResult.powerUpCollected = null;
    this._collisionResult.powerUpPos = null;
    this._collisionResult.nearMiss = false;
    this._collisionResult.nearMissPos = null;
  }
}
