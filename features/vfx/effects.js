import * as THREE from 'three';
import { COLORS } from '../../shared/constants.js';
import { BIOMES } from '../../shared/biomes.js';

const PARTICLE_COUNT = 240;
const rand = (a, b) => a + Math.random() * (b - a);

function makeSky() {
  const geometry = new THREE.SphereGeometry(620, 32, 20);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(COLORS.skyTop) },
      horizon: { value: new THREE.Color(COLORS.skyHorizon) },
      glowColor: { value: new THREE.Color(0x4d7380) },
    },
    vertexShader: 'varying vec3 vWorld; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vWorld=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }',
    fragmentShader: 'uniform vec3 top; uniform vec3 horizon; uniform vec3 glowColor; varying vec3 vWorld; void main(){ float h=normalize(vWorld).y; float t=smoothstep(-0.2,0.68,h); vec3 c=mix(horizon,top,t); float glow=pow(max(0.0,1.0-abs(h+0.02)*3.2),3.0); c+=glowColor*glow; gl_FragColor=vec4(c,1.0); }',
  });
  const dome = new THREE.Mesh(geometry, material);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  return dome;
}

function makeMountainGeometry(seed, height, width, depth) {
  const points = [
    new THREE.Vector2(-width * 0.5, 0),
    new THREE.Vector2(-width * 0.31, height * 0.72),
    new THREE.Vector2(-width * 0.17, height * 0.62),
    new THREE.Vector2(-width * 0.04, height),
    new THREE.Vector2(width * 0.09, height * 0.66),
    new THREE.Vector2(width * 0.22, height * 0.82),
    new THREE.Vector2(width * 0.38, height * 0.55),
    new THREE.Vector2(width * 0.5, 0),
  ];
  const shape = new THREE.Shape(points);
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
  geo.translate(0, 0, -depth * 0.5);
  const position = geo.attributes.position;
  const colors = [];
  const base = new THREE.Color(seed % 2 ? 0x6da9c9 : 0x82bbd6);
  const snow = new THREE.Color(0xf2fcff);
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    const t = THREE.MathUtils.smoothstep(y, height * 0.52, height * 0.88);
    const c = base.clone().lerp(snow, t);
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function makeEnvironment(renderer) {
  if (!renderer || !renderer.isWebGLRenderer) return null;
  let generator, envScene, texture;
  try {
    generator = new THREE.PMREMGenerator(renderer);
    envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x9fe5ff);
    const ambient = new THREE.HemisphereLight(0xdff8ff, 0x4c7f9a, 1.8);
    envScene.add(ambient);
    const cards = [
      [0x73ddff, 7, 4, 0, 2, -8],
      [0xffe6aa, 4, 3, 5, 1, -3],
      [0x67b9ff, 3, 6, -6, 3, 1],
    ];
    for (const [color, w, h, x, y, z] of cards) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color }));
      mesh.position.set(x, y, z);
      mesh.lookAt(0, 0, 0);
      envScene.add(mesh);
    }
    texture = generator.fromScene(envScene, 0.04, 0.1, 100).texture;
    texture.mapping = THREE.CubeUVReflectionMapping;
    return texture;
  } catch {
    return null;
  } finally {
    generator?.dispose();
    envScene?.traverse((object) => {
      object.geometry?.dispose?.();
      object.material?.dispose?.();
    });
  }
}

function makeStars() {
  const count = 140;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(0.12 + Math.random() * 0.85);
    const r = 520;
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({ color: 0xeaf6ff, size: 3.2, sizeAttenuation: true, transparent: true, opacity: 0.9, depthWrite: false, fog: false });
  const points = new THREE.Points(geo, mat);
  points.visible = false;
  points.renderOrder = -8;
  return points;
}

function makeAurora() {
  const group = new THREE.Group();
  const configs = [
    { color: 0x3ef5a8, y: 150, z: -260, rot: 0.14, phase: 0 },
    { color: 0x9b5cff, y: 175, z: -310, rot: -0.1, phase: 1.8 },
    { color: 0x55ffd8, y: 130, z: -220, rot: 0.06, phase: 3.4 },
  ];
  for (const cfg of configs) {
    const geo = new THREE.PlaneGeometry(280, 32, 16, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const t = x / 140;
      pos.setY(i, pos.getY(i) + Math.sin(t * 2.2 + cfg.phase) * 14);
      pos.setZ(i, Math.cos(t * 1.4) * 32);
    }
    geo.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({
      color: cfg.color, transparent: true, opacity: 0.34,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, cfg.y, cfg.z);
    mesh.rotation.z = cfg.rot;
    group.add(mesh);
  }
  group.visible = false;
  group.renderOrder = -7;
  return group;
}

function makeLanterns() {
  const count = 48;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const side = i % 2 ? 1 : -1;
    positions[i * 3] = side * (36 + (i % 5) * 9);
    positions[i * 3 + 1] = -8 + (i % 4) * 4.5;
    positions[i * 3 + 2] = -30 - Math.floor(i / 2) * 15;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({ color: 0xffc66d, size: 4.0, sizeAttenuation: true, transparent: true, opacity: 0.92, depthWrite: false, fog: true });
  const points = new THREE.Points(geo, mat);
  points.visible = false;
  return points;
}

/**
 * Manages sky dome, lighting, distant alpine canyon silhouettes, and bounded snow/burst particles.
 */
export class EffectsManager {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.WebGLRenderer|null} renderer
   */
  constructor(scene, renderer) {
    this.scene = scene;
    this.sky = makeSky();
    scene.add(this.sky);
    this.scene.fog = new THREE.Fog(COLORS.fog, 95, 360);

    this.sun = new THREE.DirectionalLight(0xfff4d5, 3.2);
    this.sun.position.set(-32, 58, 18);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.camera.left = -34;
    this.sun.shadow.camera.right = 34;
    this.sun.shadow.camera.top = 42;
    this.sun.shadow.camera.bottom = -24;
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.035;
    scene.add(this.sun, this.sun.target);

    this.fill = new THREE.HemisphereLight(0xe4faff, 0x5f91aa, 2.0);
    scene.add(this.fill);
    this.rim = new THREE.DirectionalLight(0x5de5ff, 1.55);
    this.rim.position.set(24, 18, -36);
    scene.add(this.rim);

    this.envMap = makeEnvironment(renderer);
    if (this.envMap) scene.environment = this.envMap;

    this.canyon = new THREE.Group();
    scene.add(this.canyon);
    this.mountainMaterials = [
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.02, fog: true }),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.01, fog: true }),
    ];
    for (let i = 0; i < 10; i++) {
      const side = i % 2 ? 1 : -1;
      const distance = 115 + Math.floor(i / 2) * 70;
      const height = 28 + (i % 3) * 10;
      const geo = makeMountainGeometry(i, height, 58 + (i % 4) * 14, 26 + (i % 3) * 8);
      const mountain = new THREE.Mesh(geo, this.mountainMaterials[i % 2]);
      mountain.position.set(side * (44 + (i % 3) * 17), -17 + (i % 2) * 5, -distance);
      mountain.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      mountain.receiveShadow = true;
      this.canyon.add(mountain);
    }

    this.particleGeo = new THREE.SphereGeometry(1, 6, 5);
    this.particleMats = {
      snow: new THREE.MeshBasicMaterial({ color: 0xf1fdff, transparent: true, opacity: 0.82, depthWrite: false }),
      coin: new THREE.MeshBasicMaterial({ color: COLORS.gold, transparent: true, opacity: 0.96, depthWrite: false }),
      glider: new THREE.MeshBasicMaterial({ color: 0x75edff, transparent: true, opacity: 0.88, depthWrite: false }),
      land: new THREE.MeshBasicMaterial({ color: 0xbaf8ff, transparent: true, opacity: 0.84, depthWrite: false }),
      crash: new THREE.MeshBasicMaterial({ color: 0xff9b74, transparent: true, opacity: 0.9, depthWrite: false }),
    };

    this.particles = [];
    this.stars = makeStars();
    this.sky.add(this.stars);
    this.auroraGroup = makeAurora();
    this.sky.add(this.auroraGroup);
    this.lanterns = makeLanterns();
    this.canyon.add(this.lanterns);

    this.biomeDuration = 2.0;
    this.biomeElapsed = 2.0;
    this.biomeFrom = null;
    this.biomeTo = null;
    this.activeDecor = BIOMES[0].decor;
    this._colorScratch = new THREE.Color();
    this.setBiome(BIOMES[0], true);
    this.free = [];
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const mesh = new THREE.Mesh(this.particleGeo, this.particleMats.snow);
      mesh.visible = false;
      mesh.renderOrder = 2;
      scene.add(mesh);
      const p = {
        mesh,
        life: 0,
        maxLife: 1,
        velocity: new THREE.Vector3(),
        kind: 'snow',
        baseScale: 0.05,
      };
      this.particles.push(p);
      this.free.push(p);
    }
    this.snowClock = 0;
  }

  _capturePalette() {
    return {
      skyTop: this.sky.material.uniforms.top.value.clone(),
      skyHorizon: this.sky.material.uniforms.horizon.value.clone(),
      skyGlow: this.sky.material.uniforms.glowColor.value.clone(),
      fog: this.scene.fog.color.clone(),
      sunColor: this.sun.color.clone(),
      fillSky: this.fill.color.clone(),
      fillGround: this.fill.groundColor.clone(),
      rimColor: this.rim.color.clone(),
      snowColor: this.particleMats.snow.color.clone(),
      canyonTint: this.mountainMaterials[0].color.clone(),
    };
  }

  _applyPalette(from, to, t) {
    const setLerp = (target, a, b) => { target.copy(a).lerp(b, t); };
    setLerp(this.sky.material.uniforms.top.value, from.skyTop, to.skyTop);
    setLerp(this.sky.material.uniforms.horizon.value, from.skyHorizon, to.skyHorizon);
    setLerp(this.sky.material.uniforms.glowColor.value, from.skyGlow, to.skyGlow);
    setLerp(this.scene.fog.color, from.fog, to.fog);
    if (this.scene.background?.isColor) setLerp(this.scene.background, from.skyTop, to.skyTop);
    setLerp(this.sun.color, from.sunColor, to.sunColor);
    setLerp(this.fill.color, from.fillSky, to.fillSky);
    setLerp(this.fill.groundColor, from.fillGround, to.fillGround);
    setLerp(this.rim.color, from.rimColor, to.rimColor);
    setLerp(this.particleMats.snow.color, from.snowColor, to.snowColor);
    for (const mat of this.mountainMaterials) setLerp(mat.color, from.canyonTint, to.canyonTint);
  }

  setBiome(biome, immediate = false) {
    if (!biome) return;
    this.activeDecor = biome.decor;
    this.stars.visible = biome.decor === 'stars' || biome.decor === 'aurora';
    this.auroraGroup.visible = biome.decor === 'aurora';
    this.lanterns.visible = biome.decor === 'harbour';

    const target = {
      skyTop: new THREE.Color(biome.skyTop),
      skyHorizon: new THREE.Color(biome.skyHorizon),
      skyGlow: new THREE.Color(biome.skyGlow),
      fog: new THREE.Color(biome.fog),
      sunColor: new THREE.Color(biome.sunColor),
      fillSky: new THREE.Color(biome.fillSky),
      fillGround: new THREE.Color(biome.fillGround),
      rimColor: new THREE.Color(biome.rimColor),
      snowColor: new THREE.Color(biome.snowColor),
      canyonTint: new THREE.Color(biome.canyonTint),
    };
    if (immediate) {
      this.biomeFrom = target;
      this.biomeTo = target;
      this.biomeElapsed = this.biomeDuration;
      this._applyPalette(target, target, 1);
      return;
    }
    this.biomeFrom = this._capturePalette();
    this.biomeTo = target;
    this.biomeElapsed = 0;
  }

  _emit(pos, count, kind, opts = {}) {
    if (!pos) return;
    for (let i = 0; i < count && this.free.length; i++) {
      const p = this.free.pop();
      p.kind = kind;
      p.maxLife = rand(opts.lifeMin || 0.4, opts.lifeMax || 1.05);
      p.life = p.maxLife;
      p.baseScale = rand(opts.scaleMin || 0.045, opts.scaleMax || 0.11);
      p.mesh.material = this.particleMats[kind] || this.particleMats.snow;
      p.mesh.position.set(
        pos.x + rand(-0.48, 0.48),
        pos.y + rand(-0.1, 0.8),
        pos.z + rand(-0.48, 0.48)
      );
      p.mesh.scale.setScalar(p.baseScale);
      p.mesh.visible = true;
      const spread = opts.spread || 1;
      p.velocity.set(
        rand(-spread, spread),
        rand(opts.upMin ?? 0.7, opts.upMax ?? 3.4),
        rand(-spread, spread)
      );
    }
  }

  emitCoinBurst(pos) {
    this._emit(pos, 18, 'coin', {
      spread: 4.5, upMin: 1.1, upMax: 5.2, scaleMin: 0.055, scaleMax: 0.13, lifeMin: 0.55, lifeMax: 1.25,
    });
  }

  emitGliderPop(pos) {
    this._emit(pos, 28, 'glider', {
      spread: 5.2, upMin: 0.1, upMax: 2.2, scaleMin: 0.04, scaleMax: 0.1, lifeMin: 0.45, lifeMax: 1.1,
    });
  }

  emitLandingSplash(pos) {
    this._emit(pos, 34, 'land', {
      spread: 6.2, upMin: 1.4, upMax: 5.8, scaleMin: 0.06, scaleMax: 0.16, lifeMin: 0.5, lifeMax: 1.2,
    });
  }

  emitCrashBurst(pos) {
    this._emit(pos, 42, 'crash', {
      spread: 5.5, upMin: 1.4, upMax: 6.1, scaleMin: 0.08, scaleMax: 0.2, lifeMin: 0.5, lifeMax: 1.4,
    });
  }

  /**
   * Advance sky/canyon tracking and active particle simulation.
   * @param {number} dt
   * @param {THREE.Vector3|null} cameraPos
   * @param {THREE.Vector3|null} playerPos
   * @param {{running?: boolean, onSlide?: boolean, gliding?: boolean, speedNorm?: number}} [state]
   */
  update(dt, cameraPos, playerPos, state = {}) {
    const safeDt = Math.max(0, Math.min(Number.isFinite(dt) ? dt : 0, 0.1));

    if (cameraPos) {
      this.sky.position.copy(cameraPos);
      this.sun.position.set(cameraPos.x - 32, cameraPos.y + 58, cameraPos.z + 18);
      this.sun.target.position.set(playerPos?.x || 0, playerPos?.y || 0, playerPos?.z || 0);
      this.canyon.position.z = Math.floor((playerPos?.z || 0) / 210) * 210;
    }

    if (state.running && playerPos && safeDt > 0) {
      this.snowClock += safeDt;
      const interval = state.onSlide ? 0.075 : 0.19;
      if (this.snowClock >= interval) {
        this.snowClock %= interval;
        this._emit(playerPos, state.onSlide ? 2 : 1, 'snow', {
          spread: state.onSlide ? 2.8 : 1.3,
          upMin: 0.1,
          upMax: 1.8,
          scaleMin: 0.025,
          scaleMax: 0.065,
          lifeMin: 0.55,
          lifeMax: 1.2,
        });
      }
    }

    if (safeDt <= 0) return;

    if (this.biomeFrom && this.biomeTo && this.biomeElapsed < this.biomeDuration) {
      this.biomeElapsed = Math.min(this.biomeDuration, this.biomeElapsed + safeDt);
      const t = THREE.MathUtils.smoothstep(this.biomeElapsed / this.biomeDuration, 0, 1);
      this._applyPalette(this.biomeFrom, this.biomeTo, t);
    }

    if (this.auroraGroup.visible) {
      const now = performance.now() * 0.001;
      this.auroraGroup.children.forEach((ribbon, idx) => {
        ribbon.material.opacity = 0.28 + 0.1 * Math.sin(now * (0.9 + idx * 0.3) + idx);
      });
    }

    for (const p of this.particles) {
      if (p.life <= 0) continue;
      p.life -= safeDt;
      if (p.life <= 0) {
        p.life = 0;
        p.mesh.visible = false;
        this.free.push(p);
        continue;
      }
      p.mesh.position.addScaledVector(p.velocity, safeDt);
      p.velocity.y -= (p.kind === 'snow' ? 0.25 : 5.2) * safeDt;
      p.velocity.multiplyScalar(Math.max(0, 1 - safeDt * (p.kind === 'snow' ? 0.15 : 0.48)));
      const t = p.life / p.maxLife;
      p.mesh.scale.setScalar(
        p.baseScale * (p.kind === 'crash' ? 0.55 + (1 - t) * 1.9 : 0.45 + t * 0.7)
      );
    }
  }

  /**
   * Immediately clear all active spray and burst particles back into the pool.
   */
  reset() {
    for (const p of this.particles) {
      p.life = 0;
      p.mesh.visible = false;
    }
    this.free = this.particles.slice();
    this.snowClock = 0;
  }

  _capturePalette() {
    return {
      skyTop: this.sky.material.uniforms.top.value.clone(),
      skyHorizon: this.sky.material.uniforms.horizon.value.clone(),
      skyGlow: this.sky.material.uniforms.glowColor.value.clone(),
      fog: this.scene.fog.color.clone(),
      sunColor: this.sun.color.clone(),
      fillSky: this.fill.color.clone(),
      fillGround: this.fill.groundColor.clone(),
      rimColor: this.rim.color.clone(),
      snowColor: this.particleMats.snow.color.clone(),
      canyonTint: this.mountainMaterials[0].color.clone(),
    };
  }

  _applyPalette(from, to, t) {
    const setLerp = (target, a, b) => { target.copy(a).lerp(b, t); };
    setLerp(this.sky.material.uniforms.top.value, from.skyTop, to.skyTop);
    setLerp(this.sky.material.uniforms.horizon.value, from.skyHorizon, to.skyHorizon);
    setLerp(this.sky.material.uniforms.glowColor.value, from.skyGlow, to.skyGlow);
    setLerp(this.scene.fog.color, from.fog, to.fog);
    if (this.scene.background?.isColor) setLerp(this.scene.background, from.skyTop, to.skyTop);
    setLerp(this.sun.color, from.sunColor, to.sunColor);
    setLerp(this.fill.color, from.fillSky, to.fillSky);
    setLerp(this.fill.groundColor, from.fillGround, to.fillGround);
    setLerp(this.rim.color, from.rimColor, to.rimColor);
    setLerp(this.particleMats.snow.color, from.snowColor, to.snowColor);
    for (const mat of this.mountainMaterials) setLerp(mat.color, from.canyonTint, to.canyonTint);
  }

  setBiome(biome, immediate = false) {
    if (!biome) return;
    this.activeDecor = biome.decor;
    this.stars.visible = biome.decor === 'stars' || biome.decor === 'aurora';
    this.auroraGroup.visible = biome.decor === 'aurora';
    this.lanterns.visible = biome.decor === 'harbour';

    const target = {
      skyTop: new THREE.Color(biome.skyTop),
      skyHorizon: new THREE.Color(biome.skyHorizon),
      skyGlow: new THREE.Color(biome.skyGlow),
      fog: new THREE.Color(biome.fog),
      sunColor: new THREE.Color(biome.sunColor),
      fillSky: new THREE.Color(biome.fillSky),
      fillGround: new THREE.Color(biome.fillGround),
      rimColor: new THREE.Color(biome.rimColor),
      snowColor: new THREE.Color(biome.snowColor),
      canyonTint: new THREE.Color(biome.canyonTint),
    };
    if (immediate) {
      this.biomeFrom = target;
      this.biomeTo = target;
      this.biomeElapsed = this.biomeDuration;
      this._applyPalette(target, target, 1);
      return;
    }
    this.biomeFrom = this._capturePalette();
    this.biomeTo = target;
    this.biomeElapsed = 0;
  }

  /**
   * Remove all created objects and dispose geometries, materials, and environment map.
   */
  dispose() {
    this.scene.remove(this.sky, this.sun, this.sun.target, this.fill, this.rim, this.canyon);
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.stars.geometry.dispose();
    this.stars.material.dispose();
    this.auroraGroup.traverse((object) => {
      object.geometry?.dispose?.();
      object.material?.dispose?.();
    });
    this.lanterns.geometry.dispose();
    this.lanterns.material.dispose();
    this.canyon.traverse((object) => object.geometry?.dispose?.());
    for (const material of this.mountainMaterials) material.dispose();
    for (const p of this.particles) this.scene.remove(p.mesh);
    this.particleGeo.dispose();
    for (const material of Object.values(this.particleMats)) material.dispose();
    if (this.envMap) {
      if (this.scene.environment === this.envMap) this.scene.environment = null;
      this.envMap.dispose();
    }
  }
}

export default EffectsManager;
