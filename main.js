import * as THREE from 'three';
import { CAMERA } from './shared/constants.js';
import { computeAdaptiveVerticalFov } from './shared/biomes.js';
import { loadStats } from './shared/storage.js';
import { HudController } from './features/ui/hudController.js';
import { SteeringInput } from './features/input/steering.js';
import { AudioEngine } from './features/audio/audioEngine.js';
import { TrackModel } from './features/track/trackModel.js';
import { TrackBuilder } from './features/track/trackBuilder.js';
import { PenguinRig } from './features/penguin/penguinModel.js';
import { EffectsManager } from './features/vfx/effects.js';
import { EntityManager } from './features/entities/entityManager.js';
import { GhostManager } from './features/ghosts/ghostManager.js';
import { createSession } from './features/run/session.js';

const canvas = document.getElementById('gameCanvas');
const stats = loadStats();
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(CAMERA.BASE_FOV, 1, 0.1, 900);
let renderer = null;
let rendererFailure = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
} catch (error) {
  console.error('Surf Slide could not start WebGL.', error);
  rendererFailure = error;
}
const track = new TrackModel();
const trackBuilder = new TrackBuilder(scene, track);
const penguin = PenguinRig();
scene.add(penguin.group);
const ghosts = new GhostManager(scene, track);
const entities = new EntityManager(scene, track);
const effects = new EffectsManager(scene, renderer);
const audio = new AudioEngine(stats.muted);
const steering = new SteeringInput(canvas);
let session;
const hud = new HudController({
  onPlay: () => session.startRun(), onReplay: () => session.startRun(),
  onPause: () => session.pauseRun(), onResume: () => session.resumeRun(),
  onMenu: () => session.returnToMenu(), onToggleMute: () => session.toggleMute(),
});
hud.setMuted(stats.muted);
hud.updateMenuBest({ bestScore: stats.bestScore, bestDistance: stats.bestDistance });
session = createSession({ track, trackBuilder, penguin, ghosts, entities, effects, audio, steering, hud, camera, stats });

function showWebGLFailure(error) {
  const panel = document.createElement('section');
  panel.className = 'screen';
  panel.setAttribute('role', 'alert');
  panel.innerHTML = '<div class="modal-card"><p class="eyebrow">GRAPHICS UNAVAILABLE</p><h1>Surf Slide needs WebGL</h1><p class="modal-copy">Enable hardware acceleration or try a browser with WebGL support, then reload the game.</p><button class="primary-button" type="button"><span>RELOAD</span><b aria-hidden="true">↻</b></button></div>';
  panel.querySelector('button').addEventListener('click', () => window.location.reload());
  document.getElementById('app')?.append(panel);
  hud.showScreen('menu', { focus: false });
  console.error(error);
}
if (rendererFailure) showWebGLFailure(rendererFailure);

function resize() {
  if (!renderer) return;
  const width = Math.max(1, window.innerWidth), height = Math.max(1, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.fov = computeAdaptiveVerticalFov(camera.aspect, 82, 54, 95);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize, { passive: true });
window.addEventListener('orientationchange', resize, { passive: true });
resize();
document.addEventListener('visibilitychange', () => {
  if (document.hidden && session.state.running && !session.state.paused) session.pauseRun();
});

const hook = {};
for (const key of ['running', 'score', 'distance', 'coins', 'speed', 'mode', 'arm', 'gliding', 'best', 'bestDistance', 'lateral', 'paused', 'muted', 'nearMisses', 'activePowerUp', 'powerUpTimeLeft', 'airTime', 'lastAirTime', 'airHeight', 'runElapsed', 'smashes', 'landings', 'stage', 'stageName']) {
  Object.defineProperty(hook, key, { enumerable: true, get: () => session.state[key] });
}
Object.defineProperty(hook, 'ghostCount', { enumerable: true, get: () => ghosts.ghostCount });
Object.defineProperty(hook, 'ghostDistances', { enumerable: true, get: () => ghosts.ghostDistances });
Object.defineProperty(hook, 'fairness', { enumerable: true, get: () => entities.getFairnessLog() });
Object.defineProperty(hook, 'fastForward', { enumerable: true, value: (distance, opts) => session.fastForward(distance, opts) });
if (new URLSearchParams(window.location.search).get('debug') === '1') {
  Object.defineProperty(hook, 'debugJumpTo', { enumerable: true, value: (target) => session.debugJumpTo(target) });
}
Object.defineProperty(window, '__GAME__', { configurable: false, enumerable: true, value: Object.freeze(hook) });

let lastFrame = performance.now();
let accumulator = 0;
const STEP = 1 / 60;
function frameLoop(now) {
  requestAnimationFrame(frameLoop);
  const elapsed = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (session.state.running && !session.state.paused) {
    accumulator += elapsed;
    let steps = 0;
    while (accumulator >= STEP && steps < 6) { session.tick(STEP); accumulator -= STEP; steps += 1; }
    if (steps === 6) accumulator = 0;
  } else {
    accumulator = 0;
    if (session.state.mode === 'menu') session.updateShowcase(Math.max(elapsed, 1 / 120), now);
    else if (session.state.mode === 'over') {
      penguin.update(elapsed, { crashed: true });
      effects.update(elapsed, camera.position, penguin.group.position, { running: false });
    }
  }
  if (renderer) renderer.render(scene, camera);
}
requestAnimationFrame(frameLoop);
