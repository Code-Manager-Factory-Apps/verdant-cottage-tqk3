import * as THREE from 'three';
import { COLORS, TRACK } from '../../shared/constants.js';
import { BIOMES } from '../../shared/biomes.js';

const CHUNK = TRACK.SEGMENT_STEP;
const BEHIND = 24;
const AHEAD = 208;
const COLS = 17;
const ROWS = 5;
const mod = (n, m) => ((n % m) + m) % m;
const iceColor = new THREE.Color(COLORS.iceBase);
const railColor = new THREE.Color(COLORS.iceRail);
const riskColor = new THREE.Color(COLORS.riskAccent);

function makeGeometry(track, start, arm = 'center') {
  const positions = [], colors = [], indices = [];
  const branch = arm === 'center' ? ['center'] : [arm];
  for (const activeArm of branch) {
    const vertexStart = positions.length / 3;
    for (let row = 0; row <= ROWS; row++) {
      const s = start + CHUNK * row / ROWS;
      const frame = track.sample(s, activeArm);
      const phase = mod(s, 402);
      const rampIn = phase > 238 && phase < 250 ? Math.sin((phase - 238) / 12 * Math.PI / 2) * 0.9 : 0;
      const rampOut = phase >= 382 && phase < 394 ? (1 - (phase - 382) / 12) * 0.38 : 0;
      for (let col = 0; col <= COLS; col++) {
        const q = col / COLS * 2 - 1;
        const half = frame.halfWidth;
        const u = q * half;
        const bowl = 0.62 * q * q + 1.03 * Math.pow(Math.max(0, (Math.abs(q) - 0.72) / 0.28), 2);
        const p = frame.pos.clone().addScaledVector(frame.right, u).addScaledVector(frame.up, bowl + rampIn + rampOut);
        positions.push(p.x, p.y, p.z);
        const edge = Math.pow(Math.abs(q), 5);
        const shade = iceColor.clone().lerp(railColor, edge * 0.82);
        const frost = 0.94 + 0.06 * Math.sin(s * 0.44 + q * 8);
        colors.push(shade.r * frost, shade.g * frost, shade.b * frost);
      }
    }
    for (let row = 0; row < ROWS; row++) for (let col = 0; col < COLS; col++) {
      const a = vertexStart + row * (COLS + 1) + col;
      const b = a + COLS + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export class TrackBuilder {
  constructor(scene, track) {
    this.scene = scene;
    this.track = track;
    this.chunks = [];
    this.disposed = false;
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.24, metalness: 0.08, side: THREE.DoubleSide });
    this.rimMaterial = new THREE.MeshStandardMaterial({ color: COLORS.iceRail, roughness: 0.28, metalness: 0.04, emissive: 0x6acfff, emissiveIntensity: 0.18 });
    this.riskMaterial = new THREE.MeshStandardMaterial({ color: COLORS.riskAccent, emissive: COLORS.riskAccent, emissiveIntensity: 0.55, roughness: 0.42 });
    this.biomeDuration = 2.0;
    this.biomeElapsed = 2.0;
    this.biomeFrom = null;
    this.biomeTo = null;
    this._buildWorld();
    this.setBiome(BIOMES[0], true);
  }

  _buildWorld() {
    const scene = this.scene;
    scene.background = new THREE.Color(COLORS.skyTop);
    scene.fog = new THREE.Fog(COLORS.fog, 95, 690);
    this.hemiLight = new THREE.HemisphereLight(0xdff8ff, 0x4c79a5, 1.55);
    scene.add(this.hemiLight);
    const sun = new THREE.DirectionalLight(0xfff8e9, 2.25);
    sun.position.set(-80, 135, 65); sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -90; sun.shadow.camera.right = 90;
    sun.shadow.camera.top = 120; sun.shadow.camera.bottom = -80;
    this.sunLight = sun;
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0x7ad8ff, 0.7);
    fill.position.set(65, 36, -44);
    this.fillLight = fill;
    scene.add(fill);

    this.mountainGroup = new THREE.Group(); scene.add(this.mountainGroup);
    this.mountainMeshes = [];
    this.mountainPeaks = [];
    const palette = [0xaad7f3, 0x8dbfe2, 0xc2e6f8, 0x759ec7];
    for (let i = 0; i < 28; i++) {
      const radius = 23 + (i * 13 % 34);
      const height = 28 + (i * 19 % 62);
      const geom = new THREE.ConeGeometry(radius, height, 5 + i % 3, 1);
      const mat = new THREE.MeshStandardMaterial({ color: palette[i % palette.length], roughness: 0.93, flatShading: true });
      const peak = new THREE.Mesh(geom, mat);
      peak.position.set((i % 2 ? 1 : -1) * (80 + (i % 5) * 17), height * 0.45 - 4, (i - 14) * 54);
      peak.rotation.y = i * 1.73;
      peak.userData.paletteIdx = i % 4;
      this.mountainGroup.add(peak); this.mountainMeshes.push(peak); this.mountainPeaks.push(peak);
      if (i % 3 === 0) {
        const cap = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.43, height * 0.34, 5), new THREE.MeshStandardMaterial({ color: 0xf0fbff, roughness: 0.84, flatShading: true }));
        cap.position.set(peak.position.x, height * 0.79, peak.position.z); cap.rotation.y = peak.rotation.y;
        this.mountainGroup.add(cap); this.mountainMeshes.push(cap);
      }
    }
    this.rimGeo = new THREE.BoxGeometry(0.13, 0.12, CHUNK);
    this.riskGeo = new THREE.BoxGeometry(0.32, 0.12, 0.65);
  }

  _newChunk() {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    mesh.frustumCulled = true; mesh.castShadow = true; mesh.receiveShadow = true;
    this.scene.add(mesh);
    const rims = [-1, 1].map(() => { const m = new THREE.Mesh(this.rimGeo, this.rimMaterial); this.scene.add(m); return m; });
    const marker = new THREE.Mesh(this.riskGeo, this.riskMaterial); this.scene.add(marker);
    const item = { mesh, rims, marker, start: NaN };
    this.chunks.push(item);
    return item;
  }

  _place(item, start) {
    const midPhase = mod(start + CHUNK * 0.5, 402);
    const branchMode = midPhase > 68 && midPhase < 174;
    if (branchMode) {
      // One shared mesh carries both fork ribbons and rejoins exactly at their endpoints.
      const left = makeGeometry(this.track, start, 'left');
      const right = makeGeometry(this.track, start, 'right');
      const merged = new THREE.BufferGeometry();
      const ps = [...left.attributes.position.array, ...right.attributes.position.array];
      const cs = [...left.attributes.color.array, ...right.attributes.color.array];
      const offset = left.attributes.position.count;
      merged.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3));
      merged.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3));
      merged.setIndex([...left.index.array, ...Array.from(right.index.array, n => n + offset)]);
      merged.computeVertexNormals(); merged.computeBoundingSphere();
      left.dispose(); right.dispose();
      item.mesh.geometry.dispose(); item.mesh.geometry = merged;
    } else {
      const next = makeGeometry(this.track, start, 'center');
      item.mesh.geometry.dispose(); item.mesh.geometry = next;
    }
    item.start = start;
    const phase = mod(start + CHUNK / 2, 402);
    const gap = phase >= 250 && phase < 382;
    item.mesh.visible = !gap;
    const frame = this.track.sample(start + CHUNK / 2, branchMode ? 'right' : 'center');
    for (let side = 0; side < 2; side++) {
      const sign = side ? 1 : -1;
      const p = frame.pos.clone().addScaledVector(frame.right, sign * (frame.halfWidth + 0.14)).addScaledVector(frame.up, 0.18);
      item.rims[side].position.copy(p);
      item.rims[side].quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), frame.tangent);
      item.rims[side].visible = !gap;
    }
    const markerOn = Math.floor(start / CHUNK) % 4 === 1 && !gap;
    const mp = frame.pos.clone().addScaledVector(frame.right, frame.halfWidth + 0.34).addScaledVector(frame.up, 0.23);
    item.marker.position.copy(mp); item.marker.quaternion.copy(item.rims[1].quaternion); item.marker.visible = markerOn;
  }

  _capturePalette() {
    return {
      iceTint: this.material.color.clone(),
      railColor: this.rimMaterial.color.clone(),
      railEmissive: this.rimMaterial.emissive.clone(),
      railEmissiveIntensity: this.rimMaterial.emissiveIntensity,
      riskColor: this.riskMaterial.color.clone(),
      hemiSky: this.hemiLight.color.clone(),
      hemiGround: this.hemiLight.groundColor.clone(),
      sunColor: this.sunLight.color.clone(),
      fillColor: this.fillLight.color.clone(),
      mountains: [0, 1, 2, 3].map((idx) => {
        const peak = this.mountainPeaks.find((m) => m.userData.paletteIdx === idx);
        return peak ? peak.material.color.clone() : new THREE.Color(0xaad7f3);
      }),
    };
  }

  _applyPalette(from, to, t) {
    this.material.color.copy(from.iceTint).lerp(to.iceTint, t);
    this.rimMaterial.color.copy(from.railColor).lerp(to.railColor, t);
    this.rimMaterial.emissive.copy(from.railEmissive).lerp(to.railEmissive, t);
    this.rimMaterial.emissiveIntensity = THREE.MathUtils.lerp(from.railEmissiveIntensity, to.railEmissiveIntensity, t);
    this.riskMaterial.color.copy(from.riskColor).lerp(to.riskColor, t);
    this.riskMaterial.emissive.copy(from.riskColor).lerp(to.riskColor, t);
    this.hemiLight.color.copy(from.hemiSky).lerp(to.hemiSky, t);
    this.hemiLight.groundColor.copy(from.hemiGround).lerp(to.hemiGround, t);
    this.sunLight.color.copy(from.sunColor).lerp(to.sunColor, t);
    this.fillLight.color.copy(from.fillColor).lerp(to.fillColor, t);
    for (const peak of this.mountainPeaks) {
      const idx = peak.userData.paletteIdx;
      peak.material.color.copy(from.mountains[idx]).lerp(to.mountains[idx], t);
    }
  }

  setBiome(biome, immediate = false) {
    if (!biome) return;
    const spireScale = biome.spireScale || 1;
    const widthScale = spireScale > 1.4 ? 0.68 : 1;
    this.mountainGroup.scale.set(widthScale, spireScale, 1);

    const target = {
      iceTint: new THREE.Color(biome.iceTint),
      railColor: new THREE.Color(biome.railColor),
      railEmissive: new THREE.Color(biome.railEmissive),
      railEmissiveIntensity: biome.railEmissiveIntensity,
      riskColor: new THREE.Color(biome.riskColor),
      hemiSky: new THREE.Color(biome.fillSky),
      hemiGround: new THREE.Color(biome.fillGround),
      sunColor: new THREE.Color(biome.sunColor),
      fillColor: new THREE.Color(biome.rimColor),
      mountains: biome.mountainPalette.map((c) => new THREE.Color(c)),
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

  update(s, dt = 0) {
    if (this.disposed || !Number.isFinite(s)) return;
    if (dt > 0 && this.biomeFrom && this.biomeTo && this.biomeElapsed < this.biomeDuration) {
      this.biomeElapsed = Math.min(this.biomeDuration, this.biomeElapsed + dt);
      const t = THREE.MathUtils.smoothstep(this.biomeElapsed / this.biomeDuration, 0, 1);
      this._applyPalette(this.biomeFrom, this.biomeTo, t);
    }
    const first = Math.max(0, Math.floor((s - BEHIND) / CHUNK) * CHUNK);
    const end = Math.floor((s + AHEAD) / CHUNK) * CHUNK;
    const starts = [];
    for (let d = first; d <= end; d += CHUNK) starts.push(d);
    let index = 0;
    for (const start of starts) {
      const item = this.chunks[index++] || this._newChunk();
      if (item.start !== start) this._place(item, start);
    }
    for (; index < this.chunks.length; index++) this.chunks[index].mesh.visible = false, this.chunks[index].rims.forEach(m => m.visible = false), this.chunks[index].marker.visible = false;
    this.mountainGroup.position.copy(this.track.sample(s, 'center').pos);
  }

  reset() { this.update(30); }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const item of this.chunks) {
      this.scene.remove(item.mesh); item.mesh.geometry.dispose();
      item.rims.forEach(m => this.scene.remove(m)); this.scene.remove(item.marker);
    }
    this.material.dispose(); this.rimMaterial.dispose(); this.riskMaterial.dispose();
    this.rimGeo.dispose(); this.riskGeo.dispose();
    for (const mesh of this.mountainMeshes) { this.scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); }
    this.scene.remove(this.mountainGroup);
  }
}
