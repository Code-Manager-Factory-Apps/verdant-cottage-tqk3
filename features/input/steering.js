/**
 * Analog one-thumb drag steering with tap-and-hold fallback, mouse, and keyboard support.
 * Zero deadzone on drag; critically damped spring ease-back to center on release.
 */

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);

const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, [role="button"]';

export class SteeringInput {
  /**
   * @param {HTMLElement|null} canvas
   * @param {Object} [opts]
   * @param {number} [opts.dragRangePx] Pixels of horizontal drag for full [-1, 1] deflection.
   * @param {number} [opts.holdDelayMs=120] Delay before stationary tap-and-hold engages.
   * @param {number} [opts.holdRampMs=180] Ramp duration for tap-and-hold to reach full deflection.
   * @param {number} [opts.activeOmega=17] Spring angular frequency while actively steering.
   * @param {number} [opts.releaseOmega=11] Spring angular frequency when easing back to 0.
   */
  constructor(canvas, opts = {}) {
    this._canvas = canvas || null;
    this._opts = {
      dragRangePx: opts.dragRangePx ?? null,
      holdDelayMs: opts.holdDelayMs ?? 120,
      holdRampMs: opts.holdRampMs ?? 180,
      activeOmega: opts.activeOmega ?? 17,
      releaseOmega: opts.releaseOmega ?? 11,
    };

    this._enabled = true;

    // Pointer state
    this._pointerId = null;
    this._startX = 0;
    this._currentX = 0;
    this._downTime = 0;
    this._hasDragged = false;
    this._pointerSide = 0; // -1 left half, +1 right half for tap-and-hold

    // Keyboard state
    this._keyLeft = false;
    this._keyRight = false;
    this._keyRise = false;

    // Output / spring state
    this._targetNorm = 0;
    this._smoothedNorm = 0;
    this._velocityNorm = 0;

    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onKeyUp = this._handleKeyUp.bind(this);
    this._onBlur = this._handleBlur.bind(this);
    this._onVisibilityChange = this._handleVisibilityChange.bind(this);

    this._attach();
  }

  _attach() {
    if (this._canvas && typeof this._canvas.addEventListener === 'function') {
      this._canvas.addEventListener('pointerdown', this._onPointerDown);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pointermove', this._onPointerMove);
      window.addEventListener('pointerup', this._onPointerUp);
      window.addEventListener('pointercancel', this._onPointerUp);
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);
      window.addEventListener('blur', this._onBlur);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  _getDragRange() {
    if (typeof this._opts.dragRangePx === 'number' && this._opts.dragRangePx > 0) {
      return this._opts.dragRangePx;
    }
    const width = this._canvas?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 390) || 390;
    return clamp(width * 0.27, 68, 140);
  }

  _handlePointerDown(e) {
    if (!this._enabled) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target && typeof e.target.closest === 'function' && e.target.closest(INTERACTIVE_SELECTOR)) {
      return;
    }
    if (this._pointerId !== null) return;

    this._pointerId = e.pointerId ?? 'mouse';
    this._startX = e.clientX;
    this._currentX = e.clientX;
    this._downTime = performance.now();
    this._hasDragged = false;

    const rect = this._canvas?.getBoundingClientRect?.();
    if (rect && rect.width > 0) {
      this._pointerSide = e.clientX < rect.left + rect.width * 0.5 ? -1 : 1;
    } else {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
      this._pointerSide = e.clientX < vw * 0.5 ? -1 : 1;
    }

    if (this._canvas?.setPointerCapture && e.pointerId !== undefined) {
      try {
        this._canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported or pointer already released
      }
    }
  }

  _handlePointerMove(e) {
    if (!this._enabled) return;
    const pid = e.pointerId ?? 'mouse';
    if (this._pointerId !== pid) return;

    this._currentX = e.clientX;
    const dx = this._currentX - this._startX;
    const range = this._getDragRange();

    // Soft-clamp anchor so reversing direction after a long swipe responds immediately
    if (Math.abs(dx) > range) {
      this._startX = this._currentX - Math.sign(dx) * range;
    }

    if (Math.abs(dx) > 4) {
      this._hasDragged = true;
    }
  }

  _handlePointerUp(e) {
    const pid = e.pointerId ?? 'mouse';
    if (this._pointerId !== pid) return;

    if (this._canvas?.releasePointerCapture && e.pointerId !== undefined) {
      try {
        if (this._canvas.hasPointerCapture?.(e.pointerId)) {
          this._canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    }

    this._pointerId = null;
    this._hasDragged = false;
  }

  _handleKeyDown(e) {
    if (!this._enabled) return;
    if (e.target && typeof e.target.closest === 'function' && e.target.closest('input, textarea, select')) {
      return;
    }
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      this._keyLeft = true;
    } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      this._keyRight = true;
    } else if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'Space') {
      this._keyRise = true;
    }
  }

  _handleKeyUp(e) {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      this._keyLeft = false;
    } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      this._keyRight = false;
    } else if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'Space') {
      this._keyRise = false;
    }
  }

  _handleBlur() {
    if (this._canvas?.releasePointerCapture && typeof this._pointerId === 'number') {
      try {
        if (this._canvas.hasPointerCapture?.(this._pointerId)) {
          this._canvas.releasePointerCapture(this._pointerId);
        }
      } catch {
        // Ignore
      }
    }
    this._pointerId = null;
    this._hasDragged = false;
    this._keyLeft = false;
    this._keyRight = false;
    this._keyRise = false;
  }

  _handleVisibilityChange() {
    if (typeof document !== 'undefined' && document.hidden) {
      this._handleBlur();
    }
  }

  _computePointerTarget(now) {
    if (this._pointerId === null) return 0;

    const dx = this._currentX - this._startX;
    const range = this._getDragRange();
    // Zero deadzone: any dx maps proportionally to [-1, 1]
    const dragNorm = clamp(dx / range, -1, 1);

    if (this._hasDragged || Math.abs(dx) > 0.5) {
      return dragNorm;
    }

    // Tap-and-hold fallback when held stationary without dragging
    const heldMs = now - this._downTime;
    if (heldMs > this._opts.holdDelayMs) {
      const ramp = clamp((heldMs - this._opts.holdDelayMs) / this._opts.holdRampMs, 0, 1);
      return this._pointerSide * ramp;
    }

    return dragNorm;
  }

  /**
   * Enable or disable steering input processing.
   * @param {boolean} enabled
   */
  setEnabled(enabled) {
    this._enabled = Boolean(enabled);
    if (!this._enabled) {
      this._handleBlur();
      this._targetNorm = 0;
    }
  }

  /**
   * Advance steering spring and return current normalized steering state.
   * @param {number} dt Delta time in seconds.
   * @returns {{targetNorm: number, smoothedNorm: number, velocityNorm: number, active: boolean, holding: boolean}}
   */
  update(dt) {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    const now = performance.now();

    let keyTarget = 0;
    if (this._enabled) {
      if (this._keyLeft) keyTarget -= 1;
      if (this._keyRight) keyTarget += 1;
    }

    const pointerActive = this._enabled && this._pointerId !== null;
    const pointerTarget = pointerActive ? this._computePointerTarget(now) : 0;
    const active = Boolean(pointerActive || keyTarget !== 0);
    const holding = Boolean(this._enabled && (this._pointerId !== null || this._keyRise));

    this._targetNorm = this._enabled ? clamp(pointerTarget + keyTarget, -1, 1) : 0;

    if (safeDt > 0) {
      const omega = active ? this._opts.activeOmega : this._opts.releaseOmega;
      const diff = this._smoothedNorm - this._targetNorm;
      const exp = Math.exp(-omega * safeDt);
      const temp = (this._velocityNorm + omega * diff) * safeDt;
      this._velocityNorm = (this._velocityNorm - omega * temp) * exp;
      this._smoothedNorm = clamp(this._targetNorm + (diff + temp) * exp, -1, 1);

      if (
        this._targetNorm === 0 &&
        Math.abs(this._smoothedNorm) < 1e-4 &&
        Math.abs(this._velocityNorm) < 1e-3
      ) {
        this._smoothedNorm = 0;
        this._velocityNorm = 0;
      }
    }

    return {
      targetNorm: this._targetNorm,
      smoothedNorm: this._smoothedNorm,
      velocityNorm: this._velocityNorm,
      active,
      holding,
    };
  }

  /**
   * Reset all active inputs and spring state to 0.
   */
  reset() {
    this._handleBlur();
    this._targetNorm = 0;
    this._smoothedNorm = 0;
    this._velocityNorm = 0;
  }

  /**
   * Remove all DOM/window listeners.
   */
  destroy() {
    this.reset();
    if (this._canvas && typeof this._canvas.removeEventListener === 'function') {
      this._canvas.removeEventListener('pointerdown', this._onPointerDown);
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pointermove', this._onPointerMove);
      window.removeEventListener('pointerup', this._onPointerUp);
      window.removeEventListener('pointercancel', this._onPointerUp);
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
      window.removeEventListener('blur', this._onBlur);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
  }
}

export default SteeringInput;
