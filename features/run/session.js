import * as THREE from 'three';
import { CAMERA, PLAYER, POWERUPS, SCORE, SPEED } from '../../shared/constants.js';
import { BIOMES, computeAdaptiveVerticalFov, getStageInfo } from '../../shared/biomes.js';
import { getPipeOffset } from '../track/trackModel.js';
import { saveBest, saveMuted } from '../../shared/storage.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const damp = (a, b, lambda, dt) => THREE.MathUtils.damp(a, b, lambda, dt);

export function createSession({ track, trackBuilder, penguin, ghosts, entities, effects, audio, steering, hud, camera, stats }) {
  const state = {
    running: false, paused: false, mode: 'menu', arm: 'center', gliding: false,
    score: 0, distance: 0, coins: 0, speed: SPEED.START,
    best: stats.bestScore, bestDistance: stats.bestDistance, lateral: 0, s: 30, muted: stats.muted,
    nearMisses: 0, activePowerUp: null, powerUpTimeLeft: 0, powerUpDuration: 1,
    airTime: 0, lastAirTime: 0, airHeight: 0, runElapsed: 0, smashes: 0, landings: 0,
    debugRun: false, stage: 1, stageName: BIOMES[0].name,
  };
  const target = new THREE.Vector3(), cameraPosition = new THREE.Vector3();
  const negTangent = new THREE.Vector3(), orientMat = new THREE.Matrix4(), orientQuat = new THREE.Quaternion();
  const rollQuat = new THREE.Quaternion(), localZ = new THREE.Vector3(0, 0, 1);
  let lateralSpeed = 0, forkLockIndex = -1, jumpVelocity = 0, hopActive = false;

  function getCameraRig(aspect, glider, speedFrac) {
    const safeAspect = Number.isFinite(aspect) && aspect > 0.05 ? aspect : 1;
    const portraitT = clamp((1 - safeAspect) / 0.55, 0, 1);
    const gliderScale = glider ? 1.22 : 1;
    const followZ = THREE.MathUtils.lerp(5.8, 4.8, portraitT) * gliderScale;
    const followY = THREE.MathUtils.lerp(2.9, 3.8, portraitT) * gliderScale;
    const targetY = THREE.MathUtils.lerp(2.55, 2.15, portraitT) * (glider ? 1.18 : 1);
    const lookAhead = THREE.MathUtils.lerp(14, 13, portraitT);
    const desiredHFov = glider ? 95 : 82 + speedFrac * 12;
    const maxVFov = THREE.MathUtils.lerp(70, 58, portraitT) + (glider ? 6 : 0);
    const desiredFov = Math.min(maxVFov, computeAdaptiveVerticalFov(safeAspect, desiredHFov, 54, 95));
    return { followZ, followY, targetY, lookAhead, desiredFov };
  }

  function updateCamera(frame, dt, glider, snap = false) {
    const speedFrac = clamp((state.speed - SPEED.START) / (SPEED.MAX - SPEED.START), 0, 1);
    const rig = getCameraRig(camera.aspect, glider, speedFrac);
    target.copy(frame.pos).addScaledVector(frame.up, rig.targetY + state.airHeight * 0.72).addScaledVector(frame.tangent, rig.lookAhead);
    cameraPosition.copy(frame.pos).addScaledVector(frame.up, rig.followY + state.airHeight * 0.92).addScaledVector(frame.tangent, -rig.followZ);
    if (snap) camera.position.copy(cameraPosition);
    else camera.position.lerp(cameraPosition, 1 - Math.exp(-4.4 * dt));
    camera.fov = snap ? rig.desiredFov : damp(camera.fov, rig.desiredFov, glider ? 2.4 : 3.2, dt);
    camera.updateProjectionMatrix(); camera.up.copy(frame.up); camera.lookAt(target);
  }

  function placePenguin(s, dt, steerNorm, glider, snap = false) {
    const frame = track.sample(s, state.arm);
    const limit = glider ? PLAYER.GLIDER_LATERAL_LIMIT : PLAYER.LATERAL_LIMIT;
    const targetU = steerNorm * limit * frame.halfWidth;
    lateralSpeed = snap ? targetU : damp(lateralSpeed, targetU, glider ? 3.2 : 6.2, dt);
    state.lateral = lateralSpeed / Math.max(0.01, frame.halfWidth);
    const playerU = glider ? lateralSpeed : clamp(lateralSpeed, -frame.halfWidth * 0.92, frame.halfWidth * 0.92);
    const pipe = glider ? { yLift: 0, bankAngle: 0 } : getPipeOffset(playerU, frame.halfWidth);
    state.airHeight = Math.max(0, state.airHeight);
    const rideHeight = (glider ? 0.82 : 0.66) + state.airHeight;
    penguin.group.position.copy(frame.pos).addScaledVector(frame.right, playerU).addScaledVector(frame.up, pipe.yLift + rideHeight);
    negTangent.copy(frame.tangent).negate(); orientMat.makeBasis(frame.right, frame.up, negTangent); orientQuat.setFromRotationMatrix(orientMat);
    const roll = glider ? -steerNorm * 0.34 : pipe.bankAngle * 0.65 - steerNorm * 0.14;
    rollQuat.setFromAxisAngle(localZ, Number.isFinite(roll) ? roll : 0); orientQuat.multiply(rollQuat);
    if (snap) penguin.group.quaternion.copy(orientQuat); else penguin.group.quaternion.slerp(orientQuat, 1 - Math.exp(-8 * dt));
    penguin.update(dt, { steerNorm, bankRad: glider ? -steerNorm * 0.22 : -steerNorm * 0.14,
      speedNorm: (state.speed - SPEED.START) / (SPEED.MAX - SPEED.START),
      mode: state.activePowerUp === 'flight' ? 'flight' : glider ? 'glider' : 'slide',
      airHeight: state.airHeight, waddlePulse: state.runElapsed * 5, crashed: false });
    return { frame, playerPos: penguin.group.position, playerU };
  }

  function syncStage(immediate = false) {
    const { stage, biome } = getStageInfo(state.distance);
    if (!immediate && stage === state.stage) return false;
    const changed = stage !== state.stage;
    state.stage = stage;
    state.stageName = biome.name;
    effects.setBiome(biome, immediate);
    trackBuilder.setBiome(biome, immediate);
    if (!immediate && changed && state.running) {
      hud.showStageBanner(stage, biome.name);
    }
    return changed;
  }

  function clearRun() {
    track.reset(); trackBuilder.reset(); entities.reset(); effects.reset(); penguin.reset();
    penguin.group.quaternion.identity(); steering.reset(); lateralSpeed = 0; state.airHeight = 0; jumpVelocity = 0; hopActive = false;
    Object.assign(state, { s: 0, distance: 0, coins: 0, score: 0, speed: SPEED.START, arm: 'center', lateral: 0,
      gliding: false, mode: 'slide', nearMisses: 0, activePowerUp: null, powerUpTimeLeft: 0, powerUpDuration: 1,
      airTime: 0, lastAirTime: 0, runElapsed: 0, smashes: 0, landings: 0, debugRun: false, stage: 1, stageName: BIOMES[0].name });
    forkLockIndex = -1;
    syncStage(true);
  }

  function startRun() {
    audio.unlock(); clearRun(); state.running = true; state.paused = false;
    ghosts.startRun(); steering.setEnabled(true); hud.showScreen('playing');
    const riding = placePenguin(state.s, 0, 0, false, true); trackBuilder.update(state.s); entities.update(0, state.s, state.arm, state.speed);
    updateCamera(riding.frame, 0, false, true); refreshHud();
  }
  function pauseRun() { if (!state.running || state.paused) return; state.paused = true; steering.setEnabled(false); audio.updateAmbient({ running: false }); hud.showScreen('pause'); }
  function resumeRun() { if (!state.running || !state.paused) return; state.paused = false; steering.setEnabled(true); audio.unlock(); hud.showScreen('playing'); }
  function returnToMenu() {
    clearRun(); state.running = false; state.paused = false; state.mode = 'menu'; state.s = 30;
    ghosts.hideAll(); steering.setEnabled(false); steering.reset();
    trackBuilder.update(30); penguin.reset(); updateCamera(track.sample(30, 'center'), 0, false, true); hud.showScreen('menu'); refreshHud();
  }
  function toggleMute() { state.muted = !state.muted; audio.setMuted(state.muted); saveMuted(state.muted); hud.setMuted(state.muted); }
  function endRun(reason) {
    if (!state.running) return;
    state.running = false; state.paused = false; state.mode = 'over'; state.gliding = false; hopActive = false;
    syncStage(true);
    state.activePowerUp = null; state.powerUpTimeLeft = 0; penguin.setPowerUp(null); steering.setEnabled(false); audio.updateAmbient({ running: false }); audio.playCrash();
    effects.emitCrashBurst(penguin.group.position); penguin.triggerCrash();
    const finalScore = Math.max(0, Math.floor(state.score)), finalDistance = Math.max(0, Math.floor(state.distance));
    let saved = { bestScore: state.best, bestDistance: state.bestDistance, isNewBest: false };
    if (!state.debugRun) {
      ghosts.finishRun(finalDistance, finalScore); saved = saveBest(finalScore, finalDistance);
      state.best = saved.bestScore; state.bestDistance = saved.bestDistance;
    } else ghosts.hideAll();
    hud.updateMenuBest({ bestScore: state.best, bestDistance: state.bestDistance });
    hud.showResults({ score: finalScore, distance: finalDistance, coins: state.coins, bestScore: state.best, isNewBest: saved.isNewBest, reason });
    refreshHud();
  }
  function selectFork(segment) {
    if (segment.type !== 'fork' || state.s < segment.sSplit || forkLockIndex === segment.forkIndex) return;
    state.arm = state.lateral < -0.07 ? 'left' : 'right'; forkLockIndex = segment.forkIndex; state.score += SCORE.FORK_BONUS;
    penguin.triggerWaddle(); audio.playFork(); hud.showToast(`${state.arm.toUpperCase()} LINE  +${SCORE.FORK_BONUS}`, state.arm === segment.riskArm ? 'gold' : 'cyan');
  }
  function triggerHop(big = false) {
    if (state.gliding || state.activePowerUp === 'flight') return;
    hopActive = true; state.airTime = 0; jumpVelocity = big ? PLAYER.BIG_HOP_VEL : PLAYER.HOP_VEL;
    state.airHeight = Math.max(state.airHeight, 0.12); penguin.triggerHop(); if (big) penguin.triggerSpin(); audio.playJump();
  }
  function activatePowerUp(type) {
    if (!type) return;
    const duration = type === 'flight' ? POWERUPS.FLIGHT_DURATION : type === 'super' ? POWERUPS.SUPER_DURATION : POWERUPS.MAGNET_DURATION;
    state.activePowerUp = type; state.powerUpDuration = duration; state.powerUpTimeLeft = duration;
    if (type === 'flight') { state.mode = 'flight'; hopActive = false; jumpVelocity = 0; state.airHeight = Math.max(state.airHeight, POWERUPS.FLIGHT_MIN_AIR + 0.6); }
    penguin.setPowerUp(type); penguin.triggerSpin(); audio.playPowerUp(type); audio.playChirp(); effects.emitGliderPop(penguin.group.position);
    hud.showToast(type === 'flight' ? 'FLIGHT! HOLD TO RISE' : type === 'super' ? 'SUPER! SMASH OBSTACLES' : 'FISH MAGNET!', type === 'super' ? 'gold' : 'cyan');
  }
  function endPowerUp() {
    const prev = state.activePowerUp; state.activePowerUp = null; state.powerUpTimeLeft = 0; penguin.setPowerUp(null); audio.playPowerUpEnd(); effects.emitCoinBurst(penguin.group.position);
    if (prev === 'flight' && !state.gliding) { state.mode = 'slide'; hopActive = true; jumpVelocity = -2.2; }
    hud.showToast('POWER-UP ENDED', 'cyan');
  }
  function enterGlider(segment) {
    if (!segment || segment.type !== 'glider' || state.s < segment.sRampEnd || state.s >= segment.sGapEnd || state.gliding) return;
    hopActive = false; jumpVelocity = 0; state.gliding = true; state.mode = 'glider'; state.speed = Math.max(state.speed, SPEED.GLIDER_SPEED);
    state.airHeight = 0.25; penguin.triggerHop(); audio.playGliderOpen(); effects.emitGliderPop(penguin.group.position); hud.showToast('WINGS OPEN!', 'cyan');
  }
  function refreshHud() {
    hud.updateHud({ distance: state.distance, coins: state.coins, speedKmh: state.speed * 3.6, score: state.score, mode: state.mode,
      speedNorm: (state.speed - SPEED.START) / (SPEED.MAX - SPEED.START), activePowerUp: state.activePowerUp,
      powerUpTimeLeft: state.powerUpTimeLeft, powerUpDuration: state.powerUpDuration, ghostDistances: ghosts.ghostDistances,
      stage: state.stage, stageName: state.stageName });
  }
  function tick(dt) {
    if (!state.running || state.paused) return;
    const steer = steering.update(dt), previousS = state.s;
    state.runElapsed += dt;
    state.speed = Math.min(SPEED.MAX, state.speed + SPEED.RAMP_PER_SEC * dt); state.s += state.speed * dt; state.distance = state.s;
    if (state.activePowerUp) { state.powerUpTimeLeft = Math.max(0, state.powerUpTimeLeft - dt); if (state.powerUpTimeLeft <= 0) endPowerUp(); }
    for (const segment of track.getSegmentsInRange(previousS, state.s)) {
      if (segment.type === 'fork' && previousS < segment.sSplit && state.s >= segment.sSplit) selectFork(segment);
      if (segment.type === 'fork' && previousS < segment.sRejoin && state.s >= segment.sRejoin) state.arm = 'center';
    }
    const segment = track.getSegmentAt(state.s);
    let airborneMode;
    if (state.activePowerUp === 'flight' && !state.gliding) {
      state.mode = 'flight'; const targetAir = steer.holding ? POWERUPS.FLIGHT_MAX_AIR : POWERUPS.FLIGHT_MIN_AIR;
      state.airHeight = damp(state.airHeight, targetAir, steer.holding ? 3.8 : 2.6, dt); airborneMode = true;
    } else if (segment.type === 'glider' && state.s >= segment.sRampEnd && state.s < segment.sGapEnd) {
      if (!state.gliding) enterGlider(segment);
      const gapT = clamp((state.s - segment.sRampEnd) / Math.max(1, segment.sGapEnd - segment.sRampEnd), 0, 1);
      state.airHeight = (2.8 + (steer.holding ? 0.65 : 0)) * Math.sin(Math.PI * gapT); airborneMode = true;
    } else if (state.gliding) {
      state.gliding = false; state.mode = state.activePowerUp === 'flight' ? 'flight' : 'slide'; state.airHeight = 0; jumpVelocity = 0; hopActive = false;
      state.score += SCORE.LANDING_BONUS; state.landings += 1; audio.playLand(); effects.emitLandingSplash(penguin.group.position); hud.showToast(`SMOOTH LANDING  +${SCORE.LANDING_BONUS}`, 'gold'); airborneMode = state.activePowerUp === 'flight';
    } else if (hopActive) {
      state.airTime += dt; jumpVelocity -= PLAYER.GRAVITY * dt; state.airHeight += jumpVelocity * dt;
      if (state.airHeight <= 0) {
        state.airHeight = 0; jumpVelocity = 0; hopActive = false; state.lastAirTime = state.airTime; state.airTime = 0;
        audio.playLand(); if (state.lastAirTime >= 1.35) { state.score += SCORE.BIG_AIR_BONUS; hud.showToast(`BIG AIR ${state.lastAirTime.toFixed(1)}s  +${SCORE.BIG_AIR_BONUS}`, 'gold'); }
        state.landings += 1;
      }
      airborneMode = false;
    } else { state.airHeight = 0; airborneMode = false; }
    const riding = placePenguin(state.s, dt, steer.smoothedNorm, airborneMode);
    const corridor = riding.frame.halfWidth * (airborneMode ? 1.05 : 0.95);
    if (Math.abs(riding.playerU) > corridor) { endRun(state.gliding ? 'You drifted beyond the glider corridor.' : 'You slid over the ice rail.'); return; }
    entities.update(dt, state.s, state.arm, state.speed, riding.playerPos, state.activePowerUp === 'magnet');
    const collision = entities.checkCollisions(riding.playerPos, state.s, riding.playerU, state.mode, state.arm, { invincible: state.activePowerUp === 'super' });
    if (collision.hitObstacle) { endRun(state.gliding ? 'A mid-air obstacle caught your wing.' : 'A snow obstacle blocked your line.'); return; }
    if (collision.smashedObstacles.length) {
      const count = collision.smashedObstacles.length, bonus = count * POWERUPS.SMASH_BONUS; state.score += bonus; state.smashes += count;
      for (const pos of collision.smashedObstacles) effects.emitCrashBurst(pos);
      penguin.triggerWaddle(); audio.playSmash(); hud.showToast(`SMASH!  +${bonus}`, 'gold');
    }
    if (collision.powerUpCollected) activatePowerUp(collision.powerUpCollected);
    if (collision.nearMiss) { state.nearMisses++; state.score += SCORE.NEAR_MISS_BONUS; hud.showToast(`NEAR MISS  +${SCORE.NEAR_MISS_BONUS}`, 'gold'); if (collision.nearMissPos) effects.emitCoinBurst(collision.nearMissPos); penguin.triggerSpin(); audio.playChirp(); audio.playCoin(3); }
    if (collision.hitBigRamp && !state.gliding) triggerHop(true); else if (collision.hitRamp && !state.gliding) triggerHop(false);
    if (collision.coinsCollected.length) { state.coins += collision.coinsCollected.length; state.score += collision.coinsCollected.length * SCORE.COIN_VALUE; for (const pos of collision.coinsCollected) effects.emitCoinBurst(pos); audio.playCoin(Math.min(10, state.coins - 1)); }
    state.score += Math.max(0, state.s - previousS) * SCORE.PER_METER;
    syncStage(false);
    if (!state.debugRun) ghosts.recordSample(state.runElapsed, state.s, riding.playerU, state.arm, state.airHeight, state.gliding);
    ghosts.update(dt, state.runElapsed); trackBuilder.update(state.s, dt); updateCamera(riding.frame, dt, airborneMode);
    effects.update(dt, camera.position, riding.playerPos, { running: true, gliding: airborneMode, speedNorm: (state.speed - SPEED.START) / (SPEED.MAX - SPEED.START), onSlide: !airborneMode && state.airHeight <= 0.05 });
    audio.updateAmbient({ running: true, speedNorm: (state.speed - SPEED.START) / (SPEED.MAX - SPEED.START), gliding: airborneMode }); refreshHud();
  }
  function debugJumpTo(targetName) {
    const power = ['flight', 'super', 'third', 'magnet'].includes(targetName);
    const destination = power ? { s: 176, arm: 'center' } : track.getDebugTarget(targetName, state.s);
    if (!power && targetName === 'fork') { destination.s = Math.max(0, destination.s - 2); destination.arm = 'center'; }
    else if (!power && !['glider'].includes(targetName)) destination.s = Math.max(0, destination.s - 12);
    state.running = true; state.paused = false; state.mode = 'slide'; state.gliding = false; state.activePowerUp = null; state.powerUpTimeLeft = 0;
    state.s = Math.max(0, destination.s); state.distance = state.s; state.arm = destination.arm; state.lateral = 0; state.nearMisses = 0;
    state.debugRun = true; forkLockIndex = -1; lateralSpeed = 0; state.airHeight = 0; jumpVelocity = 0; hopActive = false; state.airTime = 0;
    penguin.setPowerUp(null); steering.reset(); steering.setEnabled(true); ghosts.hideAll(); hud.showScreen('playing');
    trackBuilder.update(state.s); entities.reset();
    if (power) entities.spawnDebugEncounter(targetName, state.s, state.arm);
    else if (!['fork', 'glider'].includes(targetName)) entities.spawnDebugEncounter(targetName, state.s, state.arm);
    entities.update(0, state.s, state.arm, state.speed);
    const riding = placePenguin(state.s, 0, 0, false, true); updateCamera(riding.frame, 0, false, true); syncStage(true); refreshHud();
    return { s: state.s, mode: state.mode, arm: state.arm };
  }
  function fastForward(distanceMeters, { immediate = false } = {}) {
    const parsed = Number(distanceMeters);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) {
      throw new RangeError(`Invalid fastForward distance: ${distanceMeters}`);
    }
    if (!state.running) startRun();
    const targetDistance = parsed;
    state.s = targetDistance;
    state.distance = targetDistance;
    state.arm = 'center';
    state.lateral = 0;
    state.airHeight = 0;
    hopActive = false;
    jumpVelocity = 0;
    lateralSpeed = 0;
    state.debugRun = true;
    syncStage(immediate);
    trackBuilder.update(state.s, 0);
    entities.reset();
    entities.update(0, state.s, state.arm, state.speed);
    const riding = placePenguin(state.s, 0, 0, false, true);
    updateCamera(riding.frame, 0, false, true);
    refreshHud();
    return { stage: state.stage, stageName: state.stageName, distance: state.distance };
  }
  function updateShowcase(dt, now) {
    const s = 30 + Math.sin(now * 0.00022) * 2.5, frame = track.sample(s, 'center');
    penguin.group.position.copy(frame.pos).addScaledVector(frame.up, 0.66); negTangent.copy(frame.tangent).negate();
    orientMat.makeBasis(frame.right, frame.up, negTangent); penguin.group.quaternion.setFromRotationMatrix(orientMat);
    penguin.update(dt, { steerNorm: 0, bankRad: 0, speedNorm: 0.28, mode: 'slide', airHeight: 0, waddlePulse: now * 0.0015, crashed: false });
    trackBuilder.update(s); updateCamera(frame, dt, false); effects.update(dt, camera.position, penguin.group.position, { running: false });
  }
  return { state, startRun, pauseRun, resumeRun, returnToMenu, toggleMute, tick, debugJumpTo, fastForward, updateShowcase, refreshHud };
}
