import * as THREE from 'three';
import { COLORS } from '../../shared/constants.js';

/**
 * Creates a swept delta wing BufferGeometry extending along +X (right) or -X (left).
 * @param {number} side - +1 for right wing, -1 for left wing.
 * @param {number} span - Wing half-span.
 * @param {number} rootChord - Chord length at center keel.
 * @param {number} sweepZ - Backward (+Z) sweep at the wingtip.
 * @param {number} dihedralY - Slight upward lift at the wingtip.
 */
function createDeltaWingGeometry(side, span, rootChord, sweepZ, dihedralY) {
  const s = side;
  // Vertices:
  // 0: root front (apex)
  // 1: root back (keel trailing edge)
  // 2: mid trailing edge (for swept/bat-wing cutout look)
  // 3: wingtip
  const positions = new Float32Array([
    0, 0.02, -rootChord * 0.55,
    0, 0.0, rootChord * 0.45,
    s * span * 0.48, dihedralY * 0.45, rootChord * 0.28,
    s * span, dihedralY, sweepZ,
  ]);

  const indices = side > 0
    ? [0, 1, 2, 0, 2, 3]
    : [0, 2, 1, 0, 3, 2];

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Creates a leading-edge trim strip for a delta wing.
 */
function createWingTrimGeometry(side, span, rootChord, sweepZ, dihedralY) {
  const s = side;
  const inset = 0.11;
  const positions = new Float32Array([
    0, 0.03, -rootChord * 0.55,
    0, 0.025, -rootChord * 0.55 + inset,
    s * span, dihedralY + 0.01, sweepZ,
    s * (span - 0.06), dihedralY + 0.005, sweepZ + inset * 0.85,
  ]);

  const indices = side > 0
    ? [0, 1, 2, 1, 3, 2]
    : [0, 2, 1, 1, 2, 3];

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Stylized low-poly 3D penguin & pop-open delta glider rig.
 * Local coordinates: +Y up, -Z forward (downhill), +X right.
 * World transform is applied to `group`; animated poses live on child `rigRoot`.
 */
export function PenguinRig(opts = {}) {
  const isGhost = Boolean(opts.ghost);
  const ghostTint = opts.ghostTint ?? 0x7df2ff;
  const ghostOpacity = opts.opacity ?? 0.42;

  const group = new THREE.Group();
  const rigRoot = new THREE.Group();
  group.add(rigRoot);

  // --- Glossy PBR Materials ---
  const bodyMat = new THREE.MeshStandardMaterial({
    color: COLORS.penguinBody,
    roughness: 0.3,
    metalness: 0.08,
    flatShading: true,
  });

  const bellyMat = new THREE.MeshStandardMaterial({
    color: COLORS.penguinBelly,
    roughness: 0.36,
    metalness: 0.04,
    flatShading: true,
  });

  const beakMat = new THREE.MeshStandardMaterial({
    color: COLORS.penguinBeak,
    roughness: 0.24,
    metalness: 0.08,
    flatShading: true,
  });

  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0x0d1321,
    roughness: 0.08,
    metalness: 0.22,
  });

  const catchlightMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
  });

  const cheekMat = new THREE.MeshStandardMaterial({
    color: 0xff8ca0,
    roughness: 0.45,
    metalness: 0.02,
  });

  const scarfMat = new THREE.MeshStandardMaterial({
    color: COLORS.coral,
    roughness: 0.4,
    metalness: 0.05,
    flatShading: true,
  });

  const packMat = new THREE.MeshStandardMaterial({
    color: 0x2a3b5f,
    roughness: 0.32,
    metalness: 0.22,
    flatShading: true,
  });

  const gliderWingMat = new THREE.MeshStandardMaterial({
    color: COLORS.gliderMain,
    roughness: 0.28,
    metalness: 0.12,
    side: THREE.DoubleSide,
    flatShading: true,
  });

  const gliderTrimMat = new THREE.MeshStandardMaterial({
    color: COLORS.gliderTrim,
    roughness: 0.22,
    metalness: 0.34,
    side: THREE.DoubleSide,
    flatShading: true,
  });

  const gliderStrutMat = new THREE.MeshStandardMaterial({
    color: 0xe6f4ff,
    roughness: 0.25,
    metalness: 0.55,
  });

  const ribbonMat = new THREE.MeshStandardMaterial({
    color: COLORS.gliderTrim,
    roughness: 0.35,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });

  // --- Body (Belly-slide pose looking forward toward -Z) ---
  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, 0.36, 0.02);
  bodyPivot.rotation.x = 0.18; // chest slightly lifted forward
  rigRoot.add(bodyPivot);

  const torsoGeo = new THREE.SphereGeometry(0.46, 10, 8);
  const torso = new THREE.Mesh(torsoGeo, bodyMat);
  torso.scale.set(0.98, 0.74, 1.34);
  torso.castShadow = true;
  bodyPivot.add(torso);

  // Cream belly (underside + chest)
  const bellyGeo = new THREE.SphereGeometry(0.42, 10, 8);
  const belly = new THREE.Mesh(bellyGeo, bellyMat);
  belly.scale.set(0.84, 0.56, 1.18);
  belly.position.set(0, -0.11, -0.04);
  bodyPivot.add(belly);

  // --- Head ---
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.34, -0.48);
  headPivot.rotation.x = -0.14; // keep head looking level/forward
  bodyPivot.add(headPivot);

  const headGeo = new THREE.SphereGeometry(0.35, 10, 8);
  const head = new THREE.Mesh(headGeo, bodyMat);
  head.scale.set(1.02, 0.94, 0.98);
  head.castShadow = true;
  headPivot.add(head);

  // Cream face mask
  const faceGeo = new THREE.SphereGeometry(0.3, 9, 8);
  const faceMask = new THREE.Mesh(faceGeo, bellyMat);
  faceMask.scale.set(0.88, 0.78, 0.68);
  faceMask.position.set(0, -0.04, -0.12);
  headPivot.add(faceMask);

  // Cute top crest tuft
  const tuftGeo = new THREE.ConeGeometry(0.055, 0.14, 5);
  const tuft1 = new THREE.Mesh(tuftGeo, bodyMat);
  tuft1.position.set(0, 0.34, -0.02);
  tuft1.rotation.x = 0.35;
  headPivot.add(tuft1);

  const tuft2 = new THREE.Mesh(tuftGeo, bodyMat);
  tuft2.scale.set(0.8, 0.8, 0.8);
  tuft2.position.set(0.04, 0.32, 0.05);
  tuft2.rotation.set(0.55, 0, -0.25);
  headPivot.add(tuft2);

  // Glossy eyes with catchlights
  const eyeGeo = new THREE.SphereGeometry(0.066, 8, 8);
  const catchGeo = new THREE.SphereGeometry(0.023, 6, 6);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(side * 0.16, 0.05, -0.27);
    headPivot.add(eye);

    const catchlight = new THREE.Mesh(catchGeo, catchlightMat);
    catchlight.position.set(side * 0.018, 0.024, -0.054);
    eye.add(catchlight);
  }

  // Rosy cheeks
  const cheekGeo = new THREE.SphereGeometry(0.064, 7, 6);
  for (const side of [-1, 1]) {
    const cheek = new THREE.Mesh(cheekGeo, cheekMat);
    cheek.scale.set(1.1, 0.72, 0.55);
    cheek.position.set(side * 0.21, -0.05, -0.22);
    headPivot.add(cheek);
  }

  // Tangerine beak
  const beakGeo = new THREE.ConeGeometry(0.095, 0.22, 6);
  const beak = new THREE.Mesh(beakGeo, beakMat);
  beak.rotation.x = -Math.PI / 2;
  beak.scale.set(1.15, 1.0, 0.72);
  beak.position.set(0, -0.03, -0.39);
  headPivot.add(beak);

  // --- Fluttering Coral Scarf ---
  const scarfNeckGeo = new THREE.TorusGeometry(0.28, 0.068, 6, 12);
  const scarfNeck = new THREE.Mesh(scarfNeckGeo, scarfMat);
  scarfNeck.rotation.x = Math.PI / 2 - 0.28;
  scarfNeck.position.set(0, 0.18, -0.34);
  bodyPivot.add(scarfNeck);

  const scarfTailPivot1 = new THREE.Group();
  scarfTailPivot1.position.set(0.09, 0.22, -0.14);
  bodyPivot.add(scarfTailPivot1);

  const scarfTailGeo = new THREE.BoxGeometry(0.11, 0.04, 0.36);
  const scarfTail1 = new THREE.Mesh(scarfTailGeo, scarfMat);
  scarfTail1.position.set(0, 0, 0.18);
  scarfTailPivot1.add(scarfTail1);

  const scarfTailTip1 = new THREE.Group();
  scarfTailTip1.position.set(0, 0, 0.34);
  scarfTailPivot1.add(scarfTailTip1);
  const scarfTipMesh1 = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.035, 0.28), scarfMat);
  scarfTipMesh1.position.set(0, 0, 0.14);
  scarfTailTip1.add(scarfTipMesh1);

  const scarfTailPivot2 = new THREE.Group();
  scarfTailPivot2.position.set(-0.07, 0.19, -0.13);
  bodyPivot.add(scarfTailPivot2);
  const scarfTail2 = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.036, 0.3), scarfMat);
  scarfTail2.position.set(0, 0, 0.15);
  scarfTailPivot2.add(scarfTail2);

  // --- Animated Flippers ---
  const flipperGeo = new THREE.SphereGeometry(0.17, 7, 6);
  const leftFlipperPivot = new THREE.Group();
  leftFlipperPivot.position.set(-0.41, 0.05, -0.18);
  bodyPivot.add(leftFlipperPivot);
  const leftFlipper = new THREE.Mesh(flipperGeo, bodyMat);
  leftFlipper.scale.set(1.65, 0.26, 0.68);
  leftFlipper.position.set(-0.2, -0.02, 0.05);
  leftFlipperPivot.add(leftFlipper);

  const rightFlipperPivot = new THREE.Group();
  rightFlipperPivot.position.set(0.41, 0.05, -0.18);
  bodyPivot.add(rightFlipperPivot);
  const rightFlipper = new THREE.Mesh(flipperGeo, bodyMat);
  rightFlipper.scale.set(1.65, 0.26, 0.68);
  rightFlipper.position.set(0.2, -0.02, 0.05);
  rightFlipperPivot.add(rightFlipper);

  // --- Bobbing Tail ---
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.02, 0.58);
  bodyPivot.add(tailPivot);
  const tailGeo = new THREE.ConeGeometry(0.14, 0.28, 5);
  const tail = new THREE.Mesh(tailGeo, bodyMat);
  tail.rotation.x = Math.PI / 2;
  tail.scale.set(1.2, 1.0, 0.55);
  tail.position.set(0, 0.02, 0.11);
  tailPivot.add(tail);

  // --- Webbed Tangerine Feet ---
  function createFoot() {
    const footPivot = new THREE.Group();
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.22), beakMat);
    pad.position.set(0, 0, 0.11);
    footPivot.add(pad);

    // Three webbed toes
    const toeGeo = new THREE.ConeGeometry(0.042, 0.12, 4);
    for (let i = -1; i <= 1; i++) {
      const toe = new THREE.Mesh(toeGeo, beakMat);
      toe.rotation.x = Math.PI / 2;
      toe.rotation.z = -i * 0.22;
      toe.scale.set(1.0, 1.0, 0.55);
      toe.position.set(i * 0.055, 0, 0.24);
      footPivot.add(toe);
    }
    return footPivot;
  }

  const leftFootPivot = createFoot();
  leftFootPivot.position.set(-0.2, -0.14, 0.52);
  bodyPivot.add(leftFootPivot);

  const rightFootPivot = createFoot();
  rightFootPivot.position.set(0.2, -0.14, 0.52);
  bodyPivot.add(rightFootPivot);

  // --- Compact Wing-Pack & Pop-Open Delta Hang-Glider ---
  const gliderMount = new THREE.Group();
  gliderMount.position.set(0, 0.34, 0.04);
  bodyPivot.add(gliderMount);

  // Compact pack housing on the penguin's back
  const packHousing = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.14, 0.34), packMat);
  packHousing.castShadow = true;
  gliderMount.add(packHousing);

  const packTrim = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.045, 0.12), gliderTrimMat);
  packTrim.position.set(0, 0.06, 0.02);
  gliderMount.add(packTrim);

  // Glider frame pivot (lifts up slightly when open)
  const gliderFrame = new THREE.Group();
  gliderFrame.position.set(0, 0.08, 0);
  gliderMount.add(gliderFrame);

  // Center keel bar
  const keelMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.05, 6), gliderStrutMat);
  keelMesh.rotation.x = Math.PI / 2;
  gliderFrame.add(keelMesh);

  // Left & right delta wings
  const wingSpan = 1.52;
  const rootChord = 1.05;
  const sweepZ = 0.62;
  const dihedralY = 0.16;

  const leftWingPivot = new THREE.Group();
  leftWingPivot.position.set(-0.04, 0.02, 0);
  gliderFrame.add(leftWingPivot);
  leftWingPivot.add(new THREE.Mesh(createDeltaWingGeometry(-1, wingSpan, rootChord, sweepZ, dihedralY), gliderWingMat));
  leftWingPivot.add(new THREE.Mesh(createWingTrimGeometry(-1, wingSpan, rootChord, sweepZ, dihedralY), gliderTrimMat));

  const rightWingPivot = new THREE.Group();
  rightWingPivot.position.set(0.04, 0.02, 0);
  gliderFrame.add(rightWingPivot);
  rightWingPivot.add(new THREE.Mesh(createDeltaWingGeometry(1, wingSpan, rootChord, sweepZ, dihedralY), gliderWingMat));
  rightWingPivot.add(new THREE.Mesh(createWingTrimGeometry(1, wingSpan, rootChord, sweepZ, dihedralY), gliderTrimMat));

  // Wingtip ribbons
  const ribbonGeo = new THREE.PlaneGeometry(0.08, 0.56, 1, 4);
  ribbonGeo.translate(0, -0.28, 0);
  ribbonGeo.rotateX(Math.PI / 2);

  const leftRibbonPivot = new THREE.Group();
  leftRibbonPivot.position.set(-wingSpan * 0.96, dihedralY, sweepZ);
  leftWingPivot.add(leftRibbonPivot);
  leftRibbonPivot.add(new THREE.Mesh(ribbonGeo, ribbonMat));

  const rightRibbonPivot = new THREE.Group();
  rightRibbonPivot.position.set(wingSpan * 0.96, dihedralY, sweepZ);
  rightWingPivot.add(rightRibbonPivot);
  rightRibbonPivot.add(new THREE.Mesh(ribbonGeo, ribbonMat));

  // A-frame struts connecting glider to penguin shoulders
  const strutGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.52, 5);
  const leftStrut = new THREE.Mesh(strutGeo, gliderStrutMat);
  leftStrut.position.set(-0.24, -0.18, -0.06);
  leftStrut.rotation.z = -0.58;
  gliderFrame.add(leftStrut);

  const rightStrut = new THREE.Mesh(strutGeo, gliderStrutMat);
  rightStrut.position.set(0.24, -0.18, -0.06);
  rightStrut.rotation.z = 0.58;
  gliderFrame.add(rightStrut);

  // Power-up aura ring (hidden for ghosts or when no power-up active)
  const auraGeo = new THREE.TorusGeometry(0.78, 0.045, 10, 28);
  const auraMat = new THREE.MeshBasicMaterial({
    color: 0xffd23f,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const auraMesh = new THREE.Mesh(auraGeo, auraMat);
  auraMesh.rotation.x = Math.PI / 2;
  auraMesh.position.y = 0.12;
  auraMesh.visible = false;
  if (!isGhost) rigRoot.add(auraMesh);

  // --- Animation State ---
  let time = 0;
  let gliderOpen = 0;
  let gliderVel = 0;
  let waddleTimer = 0;
  let hopTimer = 0;
  let spinTimer = 0;
  let activePowerUp = null;
  let crashActive = false;
  let crashTime = 0;
  let smoothedSteer = 0;

  function applyGliderTransform(openAmount, bankAmount) {
    // Clamp visual folding so negative/overshoot stays clean
    const scaleXZ = THREE.MathUtils.lerp(0.11, 1.0, Math.max(0, openAmount));
    const scaleY = THREE.MathUtils.lerp(0.25, 1.0, Math.max(0, openAmount));
    const foldSweep = THREE.MathUtils.lerp(1.18, 0.0, THREE.MathUtils.clamp(openAmount, 0, 1.2));

    gliderFrame.position.y = THREE.MathUtils.lerp(0.01, 0.34, Math.max(0, openAmount));
    gliderFrame.scale.set(scaleXZ, scaleY, THREE.MathUtils.lerp(0.26, 1.0, Math.max(0, openAmount)));
    gliderFrame.visible = openAmount > 0.02;

    leftWingPivot.rotation.y = foldSweep;
    rightWingPivot.rotation.y = -foldSweep;
    leftWingPivot.rotation.z = THREE.MathUtils.lerp(-0.45, 0.04, Math.max(0, openAmount));
    rightWingPivot.rotation.z = THREE.MathUtils.lerp(0.45, -0.04, Math.max(0, openAmount));

    gliderFrame.rotation.z = bankAmount * 0.22;

    const showStruts = openAmount > 0.25;
    leftStrut.visible = showStruts;
    rightStrut.visible = showStruts;
  }

  function reset() {
    time = 0;
    gliderOpen = 0;
    gliderVel = 0;
    waddleTimer = 0;
    hopTimer = 0;
    spinTimer = 0;
    activePowerUp = null;
    auraMesh.visible = false;
    auraMesh.rotation.set(Math.PI / 2, 0, 0);
    auraMesh.scale.set(1, 1, 1);
    crashActive = false;
    crashTime = 0;
    smoothedSteer = 0;

    rigRoot.position.set(0, 0, 0);
    rigRoot.rotation.set(0, 0, 0);
    rigRoot.scale.set(1, 1, 1);
    bodyPivot.rotation.set(0.18, 0, 0);
    headPivot.rotation.set(-0.14, 0, 0);

    leftFlipperPivot.rotation.set(0.1, 0.12, 0.18);
    rightFlipperPivot.rotation.set(0.1, -0.12, -0.18);
    tailPivot.rotation.set(0.08, 0, 0);
    leftFootPivot.rotation.set(-0.25, 0, 0);
    rightFootPivot.rotation.set(-0.25, 0, 0);
    scarfTailPivot1.rotation.set(0.14, 0, 0);
    scarfTailTip1.rotation.set(0, 0, 0);
    scarfTailPivot2.rotation.set(0.1, 0, 0);
    leftRibbonPivot.rotation.set(0, 0, 0);
    rightRibbonPivot.rotation.set(0, 0, 0);

    applyGliderTransform(0, 0);
  }

  function triggerWaddle() {
    waddleTimer = 0.48;
  }

  function triggerHop() {
    hopTimer = 0.44;
  }

  function triggerSpin() {
    spinTimer = 0.46;
  }

  function setPowerUp(type) {
    activePowerUp = type || null;
    if (isGhost || !activePowerUp) {
      auraMesh.visible = false;
      return;
    }
    auraMesh.visible = true;
    if (activePowerUp === 'super') auraMat.color.setHex(0xffb703);
    else if (activePowerUp === 'flight') auraMat.color.setHex(0x00e5ff);
    else auraMat.color.setHex(0x52ffb8);
  }

  function triggerCrash() {
    crashActive = true;
    crashTime = 0;
  }

  function update(dt, state) {
    const step = Math.min(Math.max(dt || 0, 0), 0.05);
    time += step;

    const {
      steerNorm = 0,
      bankRad = 0,
      speedNorm = 0,
      mode = 'slide',
      airHeight = 0,
      waddlePulse = 0,
      crashed = false,
    } = state || {};

    if (crashed && !crashActive) {
      triggerCrash();
    }

    if (waddlePulse > 0 && waddleTimer <= 0.05) {
      waddleTimer = Math.max(waddleTimer, 0.32 * Math.min(1, waddlePulse));
    }

    const safeSteer = Number.isFinite(steerNorm) ? steerNorm : 0;
    const safeBank = Number.isFinite(bankRad) ? bankRad : 0;

    // Smooth steering for secondary motion
    const steerLerp = 1 - Math.exp(-12 * step);
    smoothedSteer += (safeSteer - smoothedSteer) * steerLerp;

    // --- Glider Pop-Open Spring (with overshoot) ---
    const wingsOut = mode === 'glider' || mode === 'flight';
    const targetOpen = wingsOut ? 1.0 : 0.0;
    const stiffness = wingsOut ? 190 : 140;
    const damping = wingsOut ? 12.5 : 18;
    const force = (targetOpen - gliderOpen) * stiffness;
    gliderVel += force * step;
    gliderVel *= Math.exp(-damping * step);
    gliderOpen += gliderVel * step;
    if (Math.abs(targetOpen - gliderOpen) < 0.002 && Math.abs(gliderVel) < 0.005) {
      gliderOpen = targetOpen;
      gliderVel = 0;
    }

    // --- Crash Spin & Tumble ---
    if (crashActive) {
      crashTime += step;
      rigRoot.rotation.y += step * 11.5;
      rigRoot.rotation.x += step * 6.8;
      rigRoot.rotation.z += step * 5.2;
      rigRoot.position.y = Math.max(0, Math.sin(Math.min(crashTime, 0.6) * Math.PI) * 0.45);
      applyGliderTransform(Math.max(0, gliderOpen), 0);
      return;
    }

    // --- Timers ---
    if (waddleTimer > 0) waddleTimer = Math.max(0, waddleTimer - step);
    if (hopTimer > 0) hopTimer = Math.max(0, hopTimer - step);
    if (spinTimer > 0) spinTimer = Math.max(0, spinTimer - step);
    const spinEnv = spinTimer > 0 ? (1 - spinTimer / 0.46) * Math.PI * 2 : 0;

    const isGliding = mode === 'glider' || mode === 'flight' || gliderOpen > 0.35;
    const isAirborne = airHeight > 0.06 || hopTimer > 0 || mode === 'flight';

    // --- Waddle & Hop Secondary Motion ---
    const waddleEnv = waddleTimer > 0 ? Math.sin((waddleTimer / 0.48) * Math.PI) : 0;
    const waddleRoll = waddleEnv * Math.sin(time * 28) * 0.28;
    const waddleYaw = waddleEnv * Math.sin(time * 28) * 0.16;

    const hopEnv = hopTimer > 0 ? Math.sin((hopTimer / 0.44) * Math.PI) : 0;
    const tuckFactor = isAirborne ? Math.max(hopEnv, THREE.MathUtils.clamp(airHeight * 0.8, 0, 1)) : 0;

    // --- Banking & Leaning ---
    const bankAmount = safeBank !== 0 ? safeBank : -smoothedSteer * 0.38;
    rigRoot.rotation.z = bankAmount + waddleRoll;
    rigRoot.rotation.y = -smoothedSteer * 0.18 + waddleYaw + spinEnv;

    if (auraMesh.visible) {
      auraMesh.rotation.z = time * 2.8;
      const pulse = 1 + Math.sin(time * 7.5) * 0.08;
      auraMesh.scale.set(pulse, pulse, 1);
    }

    // Subtle pitch: level/nose-up during glider or hop, belly-slide pitch otherwise
    const glidePitch = isGliding ? -0.06 + Math.sin(time * 3.2) * 0.03 : 0;
    const hopPitch = hopEnv * 0.22;
    rigRoot.rotation.x = glidePitch + hopPitch;

    // Squash & stretch on hop
    const stretch = 1 + hopEnv * 0.14;
    const squash = 1 / Math.sqrt(stretch);
    rigRoot.scale.set(squash, stretch, squash);
    rigRoot.position.y = isGliding ? Math.sin(time * 3.8) * 0.06 : 0;

    // Head looks into the turn
    headPivot.rotation.y = -smoothedSteer * 0.28;
    headPivot.rotation.z = -smoothedSteer * 0.12;
    headPivot.rotation.x = -0.14 + (isGliding ? -0.08 : 0);

    // --- Flippers ---
    const flapSpeed = 7.5 + speedNorm * 6.5;
    if (isGliding) {
      // Spread out holding onto glider frame
      leftFlipperPivot.rotation.set(0.2, 0.15, 0.65);
      rightFlipperPivot.rotation.set(0.2, -0.15, -0.65);
    } else if (tuckFactor > 0.2) {
      // Tuck flippers in during hop
      leftFlipperPivot.rotation.set(0.35, 0.55, -0.35);
      rightFlipperPivot.rotation.set(0.35, -0.55, 0.35);
    } else {
      // Playful paddling / balancing on slide
      const flap = Math.sin(time * flapSpeed) * (0.18 + speedNorm * 0.14);
      leftFlipperPivot.rotation.set(0.1, 0.12 + flap * 0.5, 0.18 + flap + smoothedSteer * 0.22);
      rightFlipperPivot.rotation.set(0.1, -0.12 - flap * 0.5, -0.18 - flap + smoothedSteer * 0.22);
    }

    // --- Bobbing Tail & Kicking Feet ---
    const wagSpeed = 9 + speedNorm * 7;
    tailPivot.rotation.y = Math.sin(time * wagSpeed) * (0.22 + waddleEnv * 0.35);
    tailPivot.rotation.x = 0.08 + Math.cos(time * wagSpeed * 0.5) * 0.1;

    const kickAmp = isGliding ? 0.08 : 0.18 + speedNorm * 0.12;
    leftFootPivot.rotation.x = -0.25 + Math.sin(time * wagSpeed) * kickAmp;
    rightFootPivot.rotation.x = -0.25 - Math.sin(time * wagSpeed) * kickAmp;

    // --- Fluttering Coral Scarf ---
    const flutterSpeed = 12 + speedNorm * 14 + (isGliding ? 8 : 0);
    const flutterAmp = 0.16 + speedNorm * 0.22 + (isGliding ? 0.15 : 0);
    scarfTailPivot1.rotation.x = 0.14 + Math.sin(time * flutterSpeed) * flutterAmp;
    scarfTailPivot1.rotation.y = -smoothedSteer * 0.35 + Math.cos(time * flutterSpeed * 0.7) * 0.16;
    scarfTailTip1.rotation.x = Math.sin(time * flutterSpeed - 0.8) * flutterAmp * 1.25;

    scarfTailPivot2.rotation.x = 0.1 + Math.cos(time * flutterSpeed * 1.1) * flutterAmp * 0.9;
    scarfTailPivot2.rotation.y = -smoothedSteer * 0.3 - Math.sin(time * flutterSpeed * 0.65) * 0.15;

    // --- Glider & Wingtip Ribbons ---
    applyGliderTransform(gliderOpen, bankAmount);
    if (gliderOpen > 0.1) {
      const ribWave = Math.sin(time * (14 + speedNorm * 10));
      leftRibbonPivot.rotation.x = ribWave * 0.28;
      leftRibbonPivot.rotation.y = -smoothedSteer * 0.25 + Math.cos(time * 11) * 0.15;
      rightRibbonPivot.rotation.x = -ribWave * 0.28;
      rightRibbonPivot.rotation.y = -smoothedSteer * 0.25 - Math.cos(time * 11) * 0.15;
    }
  }

  if (isGhost) {
    group.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = false;
        child.receiveShadow = false;
        const cloned = child.material.clone();
        cloned.transparent = true;
        cloned.opacity = ghostOpacity;
        cloned.depthWrite = false;
        if (cloned.isMeshStandardMaterial) {
          cloned.emissive = new THREE.Color(ghostTint);
          cloned.emissiveIntensity = 0.45;
        }
        if (cloned.color) cloned.color.lerp(new THREE.Color(ghostTint), 0.55);
        child.material = cloned;
      }
    });
  }

  // Initialize in clean slide pose
  reset();

  return {
    group,
    update,
    triggerWaddle,
    triggerHop,
    triggerSpin,
    setPowerUp,
    triggerCrash,
    reset,
  };
}
