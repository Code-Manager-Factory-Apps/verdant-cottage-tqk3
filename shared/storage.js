/**
 * Safe localStorage persistence for Surf Slide v2 stats, audio mute state, and ghost runs.
 * Provides in-memory session fallback when storage is unavailable or writes are blocked.
 */

const STORAGE_KEY = 'surf_slide_v2_stats';
const GHOST_STORAGE_KEY = 'surf_slide_v2_ghosts';
const MAX_GHOST_RUNS = 2;
const MAX_GHOST_SAMPLES = 600;

const DEFAULT_STATS = Object.freeze({
  bestScore: 0,
  bestDistance: 0,
  muted: false,
});

let sessionStats = { ...DEFAULT_STATS };
let sessionStatsActive = false;

let sessionGhosts = [];
let sessionGhostsActive = false;

function getStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access errors (e.g. private mode / sandboxed iframe).
  }
  return null;
}

function toNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  return Math.floor(num);
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function sanitizeStats(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_STATS };
  }
  return {
    bestScore: toNonNegativeInt(raw.bestScore),
    bestDistance: toNonNegativeInt(raw.bestDistance),
    muted: Boolean(raw.muted),
  };
}

function writeStats(stats) {
  sessionStats = { ...stats };
  const storage = getStorage();
  if (!storage) {
    sessionStatsActive = true;
    return;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(stats));
    sessionStatsActive = false;
  } catch {
    sessionStatsActive = true;
  }
}

function sanitizeSample(raw) {
  if (!Array.isArray(raw) || raw.length < 6) {
    return null;
  }
  const t = raw[0];
  const s = raw[1];
  const u = raw[2];
  const armRaw = raw[3];
  const air = raw[4];
  const glidingRaw = raw[5];

  if (
    typeof t !== 'number' || !Number.isFinite(t) || t < 0
    || typeof s !== 'number' || !Number.isFinite(s) || s < 0
    || typeof u !== 'number' || !Number.isFinite(u)
    || typeof armRaw !== 'number' || !Number.isFinite(armRaw)
    || typeof air !== 'number' || !Number.isFinite(air)
  ) {
    return null;
  }

  const armInt = Math.trunc(armRaw);
  const armCode = armInt === 1 ? 1 : armInt === 2 ? 2 : 0;
  const safeAir = air > 0 ? round2(air) : 0;
  const gliding = glidingRaw === true
    || (typeof glidingRaw === 'number' && Number.isFinite(glidingRaw) && glidingRaw !== 0)
    ? 1
    : 0;

  return [round2(t), round2(s), round2(u), armCode, safeAir, gliding];
}

function resampleSamples(samples, maxSamples = MAX_GHOST_SAMPLES) {
  if (samples.length <= maxSamples) {
    return samples.map((sample) => [...sample]);
  }
  if (maxSamples <= 1) {
    return [[...samples[0]]];
  }
  const out = [];
  const lastIndex = samples.length - 1;
  for (let i = 0; i < maxSamples; i += 1) {
    const idx = Math.round((i * lastIndex) / (maxSamples - 1));
    out.push([...samples[idx]]);
  }
  return out;
}

function sanitizeSamples(rawSamples) {
  if (!Array.isArray(rawSamples)) {
    return [];
  }
  const valid = [];
  for (let i = 0; i < rawSamples.length; i += 1) {
    const clean = sanitizeSample(rawSamples[i]);
    if (clean) {
      valid.push(clean);
    }
  }
  if (valid.length === 0) {
    return [];
  }

  valid.sort((a, b) => a[0] - b[0]);

  const ordered = [];
  for (let i = 0; i < valid.length; i += 1) {
    const sample = valid[i];
    if (ordered.length > 0 && sample[0] === ordered[ordered.length - 1][0]) {
      ordered[ordered.length - 1] = sample;
    } else {
      ordered.push(sample);
    }
  }

  return resampleSamples(ordered, MAX_GHOST_SAMPLES);
}

function sanitizeGhostRun(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.samples)) {
    return null;
  }
  const samples = sanitizeSamples(raw.samples);
  if (samples.length === 0) {
    return null;
  }
  return {
    distance: toNonNegativeInt(raw.distance),
    score: toNonNegativeInt(raw.score),
    samples,
  };
}

function cloneGhostRuns(runs) {
  return runs.map((run) => ({
    distance: run.distance,
    score: run.score,
    samples: run.samples.map((sample) => [...sample]),
  }));
}

function rankGhostRuns(runs) {
  return runs
    .slice()
    .sort((a, b) => (b.distance - a.distance) || (b.score - a.score))
    .slice(0, MAX_GHOST_RUNS);
}

/**
 * Load persisted player stats and mute preference.
 * @returns {{ bestScore: number, bestDistance: number, muted: boolean }}
 */
export function loadStats() {
  if (sessionStatsActive) {
    return { ...sessionStats };
  }
  const storage = getStorage();
  if (!storage) {
    return { ...sessionStats };
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_STATS };
    }
    const parsed = JSON.parse(raw);
    const clean = sanitizeStats(parsed);
    sessionStats = { ...clean };
    return clean;
  } catch {
    return { ...DEFAULT_STATS };
  }
}

/**
 * Persist best score and best distance independently if either improved.
 * @param {number} score
 * @param {number} distance
 * @returns {{ bestScore: number, bestDistance: number, isNewBest: boolean }}
 */
export function saveBest(score, distance) {
  const current = loadStats();
  const nextScore = toNonNegativeInt(score);
  const nextDistance = toNonNegativeInt(distance);

  const isNewBest = nextScore > current.bestScore || nextDistance > current.bestDistance;
  const bestScore = Math.max(current.bestScore, nextScore);
  const bestDistance = Math.max(current.bestDistance, nextDistance);

  if (isNewBest) {
    writeStats({
      bestScore,
      bestDistance,
      muted: current.muted,
    });
  }

  return {
    bestScore,
    bestDistance,
    isNewBest,
  };
}

/**
 * Persist mute preference.
 * @param {boolean} muted
 */
export function saveMuted(muted) {
  const current = loadStats();
  writeStats({
    bestScore: current.bestScore,
    bestDistance: current.bestDistance,
    muted: Boolean(muted),
  });
}

/**
 * Load up to 2 best ghost runs from localStorage (or session fallback).
 * @returns {Array<{ distance: number, score: number, samples: Array<number[]> }>}
 */
export function loadGhostRuns() {
  if (sessionGhostsActive) {
    return cloneGhostRuns(sessionGhosts);
  }
  const storage = getStorage();
  if (!storage) {
    return cloneGhostRuns(sessionGhosts);
  }
  try {
    const raw = storage.getItem(GHOST_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const valid = [];
    for (let i = 0; i < parsed.length; i += 1) {
      const clean = sanitizeGhostRun(parsed[i]);
      if (clean) {
        valid.push(clean);
      }
    }
    const ranked = rankGhostRuns(valid);
    sessionGhosts = cloneGhostRuns(ranked);
    return ranked;
  } catch {
    return [];
  }
}

/**
 * Record a completed run and keep the top 2 ghost runs by distance then score.
 * @param {{ distance: number, score: number, samples: Array<number[]> }} run
 * @returns {Array<{ distance: number, score: number, samples: Array<number[]> }>}
 */
export function saveGhostRun(run) {
  const entry = sanitizeGhostRun(run);
  if (!entry) {
    return loadGhostRuns();
  }
  const existing = loadGhostRuns();
  const next = rankGhostRuns([...existing, entry]);
  sessionGhosts = cloneGhostRuns(next);

  const storage = getStorage();
  if (!storage) {
    sessionGhostsActive = true;
    return cloneGhostRuns(next);
  }
  try {
    storage.setItem(GHOST_STORAGE_KEY, JSON.stringify(next));
    sessionGhostsActive = false;
  } catch {
    sessionGhostsActive = true;
  }
  return cloneGhostRuns(next);
}
