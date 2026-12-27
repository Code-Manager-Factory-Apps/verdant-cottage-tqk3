/**
 * Pure WebAudio procedural soundscape for Surf Slide.
 * Zero external assets; gesture-safe unlock; never throws when locked or muted.
 */

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);

// Major-pentatonic semitone offsets for musical combo coin chimes
const COIN_SCALE_SEMITONES = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

export class AudioEngine {
  /**
   * @param {boolean} [initialMuted=false]
   */
  constructor(initialMuted = false) {
    this._muted = Boolean(initialMuted);
    this._ctx = null;
    this._masterGain = null;
    this._noiseBuffer = null;

    // Ambient nodes
    this._ambientReady = false;
    this._iceFilter = null;
    this._iceGain = null;
    this._windFilter = null;
    this._windGain = null;
    this._iceSource = null;
    this._windSource = null;
  }

  _getAudioContextCtor() {
    if (typeof window === 'undefined') return null;
    return window.AudioContext || window.webkitAudioContext || null;
  }

  _ensureContext() {
    if (this._ctx) return this._ctx;
    const Ctor = this._getAudioContextCtor();
    if (!Ctor) return null;

    try {
      this._ctx = new Ctor();
      this._masterGain = this._ctx.createGain();
      this._masterGain.gain.value = this._muted ? 0 : 0.78;
      this._masterGain.connect(this._ctx.destination);
      this._noiseBuffer = this._createNoiseBuffer(this._ctx, 2.0);
      this._setupAmbient();
    } catch {
      this._ctx = null;
      this._masterGain = null;
      return null;
    }

    return this._ctx;
  }

  _createNoiseBuffer(ctx, durationSec) {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Slightly pink-weighted noise for warmer ice/wind texture
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = clamp((b0 + b1 + b2 + white * 0.18) * 1.4, -1, 1);
    }
    return buffer;
  }

  _setupAmbient() {
    if (!this._ctx || !this._masterGain || !this._noiseBuffer || this._ambientReady) return;
    try {
      const ctx = this._ctx;

      // Ice carve bed (bandpass filtered noise)
      const iceSource = ctx.createBufferSource();
      iceSource.buffer = this._noiseBuffer;
      iceSource.loop = true;

      const iceFilter = ctx.createBiquadFilter();
      iceFilter.type = 'bandpass';
      iceFilter.frequency.value = 1200;
      iceFilter.Q.value = 1.1;

      const iceGain = ctx.createGain();
      iceGain.gain.value = 0;

      iceSource.connect(iceFilter);
      iceFilter.connect(iceGain);
      iceGain.connect(this._masterGain);
      iceSource.start();

      // Wind rush bed (bandpass filtered noise, boosted during glide)
      const windSource = ctx.createBufferSource();
      windSource.buffer = this._noiseBuffer;
      windSource.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 420;
      windFilter.Q.value = 0.65;

      const windGain = ctx.createGain();
      windGain.gain.value = 0;

      windSource.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(this._masterGain);
      windSource.start();

      this._iceSource = iceSource;
      this._iceFilter = iceFilter;
      this._iceGain = iceGain;
      this._windSource = windSource;
      this._windFilter = windFilter;
      this._windGain = windGain;
      this._ambientReady = true;
    } catch {
      this._ambientReady = false;
    }
  }

  _canPlay() {
    if (this._muted) return false;
    if (!this._ctx || !this._masterGain) return false;
    return this._ctx.state === 'running';
  }

  _bindOneShotCleanup(source, ...nodes) {
    source.onended = () => {
      try {
        source.disconnect();
        for (const node of nodes) {
          node?.disconnect();
        }
      } catch {
        // Ignore already-disconnected nodes
      }
    };
  }

  /**
   * Unlock / resume WebAudio on user gesture. Safe to call repeatedly.
   */
  unlock() {
    try {
      const ctx = this._ensureContext();
      if (!ctx) return;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        const res = ctx.resume();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      }
    } catch {
      // Never throw when locked/blocked
    }
  }

  /**
   * @param {boolean} muted
   */
  setMuted(muted) {
    this._muted = Boolean(muted);
    if (!this._ctx || !this._masterGain) return;
    try {
      const now = this._ctx.currentTime;
      this._masterGain.gain.cancelScheduledValues?.(now);
      this._masterGain.gain.setTargetAtTime(this._muted ? 0 : 0.78, now, 0.03);
    } catch {
      // Ignore
    }
  }

  /**
   * @returns {boolean}
   */
  isMuted() {
    return this._muted;
  }

  /**
   * Update continuous ice-slide and wind-rush beds.
   * @param {{running?: boolean, speedNorm?: number, gliding?: boolean}} state
   */
  updateAmbient({ running = false, speedNorm = 0, gliding = false } = {}) {
    if (!this._ctx || !this._ambientReady) return;
    try {
      const now = this._ctx.currentTime;
      const spd = clamp(Number.isFinite(speedNorm) ? speedNorm : 0, 0, 1);

      if (!running || this._muted || this._ctx.state !== 'running') {
        this._iceGain.gain.setTargetAtTime(0, now, 0.07);
        this._windGain.gain.setTargetAtTime(0, now, 0.07);
        return;
      }

      const targetIceGain = gliding ? 0.015 : 0.045 + spd * 0.095;
      const targetIceFreq = gliding ? 900 : 950 + spd * 1450;

      const targetWindGain = gliding ? 0.14 + spd * 0.11 : 0.02 + spd * 0.075;
      const targetWindFreq = gliding ? 520 + spd * 420 : 280 + spd * 360;

      this._iceGain.gain.setTargetAtTime(targetIceGain, now, 0.08);
      this._iceFilter.frequency.setTargetAtTime(targetIceFreq, now, 0.08);

      this._windGain.gain.setTargetAtTime(targetWindGain, now, 0.08);
      this._windFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.08);
    } catch {
      // Ignore
    }
  }

  /**
   * Combo-pitched bright coin chime.
   * @param {number} [combo=0]
   */
  playCoin(combo = 0) {
    if (!this._canPlay()) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const idx = clamp(Math.floor(combo), 0, COIN_SCALE_SEMITONES.length - 1);
      const semitones = COIN_SCALE_SEMITONES[idx];
      const baseFreq = 660 * Math.pow(2, semitones / 12);

      // Fundamental chime
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(baseFreq, now);
      osc1.frequency.exponentialRampToValueAtTime(baseFreq * 1.5, now + 0.065);

      gain1.gain.setValueAtTime(0.001, now);
      gain1.gain.linearRampToValueAtTime(0.18, now + 0.01);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      osc1.connect(gain1);
      gain1.connect(this._masterGain);
      this._bindOneShotCleanup(osc1, gain1);
      osc1.start(now);
      osc1.stop(now + 0.24);

      // Sparkle overtone
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(baseFreq * 2, now + 0.02);

      gain2.gain.setValueAtTime(0.001, now + 0.02);
      gain2.gain.linearRampToValueAtTime(0.09, now + 0.035);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

      osc2.connect(gain2);
      gain2.connect(this._masterGain);
      this._bindOneShotCleanup(osc2, gain2);
      osc2.start(now + 0.02);
      osc2.stop(now + 0.22);
    } catch {
      // Ignore
    }
  }

  /**
   * Crisp two-tone fork junction chime.
   */
  playFork() {
    if (!this._canPlay()) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const notes = [523.25, 659.25];

      notes.forEach((freq, i) => {
        const t = now + i * 0.065;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.14, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);

        osc.connect(gain);
        gain.connect(this._masterGain);
        this._bindOneShotCleanup(osc, gain);
        osc.start(t);
        osc.stop(t + 0.24);
      });
    } catch {
      // Ignore
    }
  }

  /**
   * Glider wing-pop & airy whoosh.
   */
  playGliderOpen() {
    if (!this._canPlay()) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;

      // Wing snap/pop
      const popOsc = ctx.createOscillator();
      const popGain = ctx.createGain();
      popOsc.type = 'sine';
      popOsc.frequency.setValueAtTime(170, now);
      popOsc.frequency.exponentialRampToValueAtTime(420, now + 0.09);

      popGain.gain.setValueAtTime(0.001, now);
      popGain.gain.linearRampToValueAtTime(0.24, now + 0.012);
      popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

      popOsc.connect(popGain);
      popGain.connect(this._masterGain);
      this._bindOneShotCleanup(popOsc, popGain);
      popOsc.start(now);
      popOsc.stop(now + 0.18);

      // Airy whoosh
      if (this._noiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this._noiseBuffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(320, now);
        filter.frequency.exponentialRampToValueAtTime(1600, now + 0.28);
        filter.Q.value = 1.2;

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.22, now + 0.06);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

        noise.connect(filter);
        filter.connect(nGain);
        nGain.connect(this._masterGain);
        this._bindOneShotCleanup(noise, filter, nGain);
        noise.start(now);
        noise.stop(now + 0.45);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Light bouncy jump pop.
   */
  playJump() {
    if (!this._canPlay()) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(540, now + 0.12);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

      osc.connect(gain);
      gain.connect(this._masterGain);
      this._bindOneShotCleanup(osc, gain);
      osc.start(now);
      osc.stop(now + 0.17);
    } catch {
      // Ignore
    }
  }

  /**
   * Soft snow/ice landing thump.
   */
  playLand() {
    if (!this._canPlay()) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(44, now + 0.13);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

      osc.connect(gain);
      gain.connect(this._masterGain);
      this._bindOneShotCleanup(osc, gain);
      osc.start(now);
      osc.stop(now + 0.18);

      if (this._noiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this._noiseBuffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1100, now);
        filter.frequency.exponentialRampToValueAtTime(300, now + 0.14);

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.14, now + 0.01);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

        noise.connect(filter);
        filter.connect(nGain);
        nGain.connect(this._masterGain);
        this._bindOneShotCleanup(noise, filter, nGain);
        noise.start(now);
        noise.stop(now + 0.17);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Crash impact thud & snow splash.
   */
  playCrash() {
    if (!this._canPlay()) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;

      // Low impact drop
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(155, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.28);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(600, now);
      filter.frequency.exponentialRampToValueAtTime(110, now + 0.28);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.26, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this._masterGain);
      this._bindOneShotCleanup(osc, filter, gain);
      osc.start(now);
      osc.stop(now + 0.35);

      // Snow splash noise burst
      if (this._noiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this._noiseBuffer;

        const nFilter = ctx.createBiquadFilter();
        nFilter.type = 'bandpass';
        nFilter.frequency.setValueAtTime(1400, now);
        nFilter.frequency.exponentialRampToValueAtTime(260, now + 0.32);
        nFilter.Q.value = 0.8;

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.26, now + 0.015);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

        noise.connect(nFilter);
        nFilter.connect(nGain);
        nGain.connect(this._masterGain);
        this._bindOneShotCleanup(noise, nFilter, nGain);
        noise.start(now);
        noise.stop(now + 0.38);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Subtle crisp UI button click.
   */
  playClick() {
    if (!this._canPlay()) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(780, now);
      osc.frequency.exponentialRampToValueAtTime(480, now + 0.035);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

      osc.connect(gain);
      gain.connect(this._masterGain);
      this._bindOneShotCleanup(osc, gain);
      osc.start(now);
      osc.stop(now + 0.055);
    } catch {
      // Ignore
    }
  }

  /**
   * Joyful ascending chime when picking up a power-up.
   * @param {string} [type='flight']
   */
  playPowerUp(type = 'flight') {
    if (!this._canPlay()) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const notes = type === 'super' ? [523.25, 659.25, 783.99, 1046.5]
        : type === 'flight' ? [587.33, 739.99, 880, 1174.66]
        : [493.88, 659.25, 830.61, 987.77];

      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = now + i * 0.055;
        osc.type = i === notes.length - 1 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.16, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.connect(gain);
        gain.connect(this._masterGain);
        this._bindOneShotCleanup(osc, gain);
        osc.start(t);
        osc.stop(t + 0.26);
      });
    } catch {
      // Ignore
    }
  }

  /**
   * Gentle descending two-note cue when a power-up wears off.
   */
  playPowerUpEnd() {
    if (!this._canPlay()) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      [660, 440].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = now + i * 0.08;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.11, t + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        osc.connect(gain);
        gain.connect(this._masterGain);
        this._bindOneShotCleanup(osc, gain);
        osc.start(t);
        osc.stop(t + 0.18);
      });
    } catch {
      // Ignore
    }
  }

  /**
   * Crisp ice-shatter punch when Super smashes an obstacle.
   */
  playSmash() {
    if (!this._canPlay()) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.14);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain);
      gain.connect(this._masterGain);
      this._bindOneShotCleanup(osc, gain);
      osc.start(now);
      osc.stop(now + 0.2);
    } catch {
      // Ignore
    }
  }

  /**
   * Cute happy penguin chirp for near-misses and joyful moments.
   */
  playChirp() {
    if (!this._canPlay()) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(920, now);
      osc.frequency.exponentialRampToValueAtTime(1480, now + 0.07);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.1, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(gain);
      gain.connect(this._masterGain);
      this._bindOneShotCleanup(osc, gain);
      osc.start(now);
      osc.stop(now + 0.12);
    } catch {
      // Ignore
    }
  }

  /**
   * Silence and tear down WebAudio resources.
   */
  dispose() {
    try {
      this._iceSource?.stop();
      this._windSource?.stop();
      this._iceSource?.disconnect();
      this._windSource?.disconnect();
      this._iceFilter?.disconnect();
      this._iceGain?.disconnect();
      this._windFilter?.disconnect();
      this._windGain?.disconnect();
      this._masterGain?.disconnect();
      if (this._ctx && typeof this._ctx.close === 'function') {
        this._ctx.close().catch(() => {});
      }
    } catch {
      // Ignore
    }
    this._ambientReady = false;
    this._ctx = null;
    this._masterGain = null;
    this._noiseBuffer = null;
  }
}

export default AudioEngine;
