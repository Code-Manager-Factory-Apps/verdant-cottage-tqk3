export class HudController {
  constructor({ onPlay, onPause, onResume, onReplay, onMenu, onToggleMute } = {}) {
    this.callbacks = { onPlay, onPause, onResume, onReplay, onMenu, onToggleMute };
    this.elements = {
      app: document.getElementById('app'),
      canvas: document.getElementById('gameCanvas'),
      hud: document.getElementById('hud'),
      speedLines: document.getElementById('speedLines'),
      toast: document.getElementById('toastBanner'),
      stageBanner: document.getElementById('stageBanner'),
      hudStage: document.getElementById('hudStage'),
      menu: document.getElementById('screenMenu'),
      pause: document.getElementById('screenPause'),
      results: document.getElementById('screenResults'),
      distance: document.getElementById('hudDistance'),
      coins: document.getElementById('hudCoins'),
      speed: document.getElementById('hudSpeed'),
      score: document.getElementById('hudScore'),
      mode: document.getElementById('modeBadge'),
      hudSubbar: document.getElementById('hudSubbar'),
      powerUpHud: document.getElementById('powerUpHud'),
      powerUpRingFill: document.getElementById('powerUpRingFill'),
      powerUpName: document.getElementById('powerUpName'),
      powerUpTimer: document.getElementById('powerUpTimer'),
      ghostRaceHud: document.getElementById('ghostRaceHud'),
      ghostRaceLine: document.getElementById('ghostRaceLine'),
      menuBestScore: document.getElementById('menuBestScore'),
      menuBestDist: document.getElementById('menuBestDist'),
      resScore: document.getElementById('resScore'),
      resDistance: document.getElementById('resDistance'),
      resCoins: document.getElementById('resCoins'),
      resBest: document.getElementById('resBest'),
      resNewBest: document.getElementById('resNewBest'),
      resReason: document.getElementById('resReason'),
    };
    this.toastTimer = 0;
    this.stageBannerTimer = 0;
    this.muted = false;
    this.screen = 'menu';
    this.bind('btnPlay', 'onPlay');
    this.bind('btnPause', 'onPause');
    this.bind('btnResume', 'onResume');
    this.bind('btnReplay', 'onReplay');
    this.bind('btnPauseMenu', 'onMenu');
    this.bind('btnResultsMenu', 'onMenu');
    for (const id of ['btnMuteHud', 'btnMuteMenu', 'btnPauseMute']) {
      const button = document.getElementById(id);
      if (button) button.addEventListener('click', () => this.callbacks.onToggleMute?.());
    }
    this.showScreen('menu', { focus: false });
    this.setMuted(false);
  }

  bind(id, callbackName) {
    const button = document.getElementById(id);
    if (button) button.addEventListener('click', () => this.callbacks[callbackName]?.());
  }

  showScreen(screen, { focus = true } = {}) {
    const active = screen === 'pause' ? 'pause' : screen === 'results' ? 'results' : screen === 'menu' ? 'menu' : null;
    this.screen = screen;
    this.clearToast();
    this.clearStageBanner();
    for (const name of ['menu', 'pause', 'results']) {
      const element = this.elements[name];
      if (!element) continue;
      const visible = name === active;
      element.classList.toggle('hidden', !visible);
      element.setAttribute('aria-hidden', String(!visible));
    }
    this.elements.hud?.classList.toggle('hidden', screen !== 'playing');
    this.elements.hudSubbar?.classList.toggle('hidden', screen !== 'playing');
    if (screen !== 'playing') {
      this.elements.powerUpHud?.classList.add('hidden');
      this.elements.ghostRaceHud?.classList.add('hidden');
    }
    this.elements.speedLines?.classList.toggle('active', screen === 'playing' && this.speedNorm > 0.55);
    if (focus) {
      if (screen === 'playing') this.elements.canvas?.focus({ preventScroll: true });
      else if (active) this.elements[active]?.querySelector('h1,h2,button')?.focus({ preventScroll: true });
    }
  }

  updateHud({
    distance = 0,
    coins = 0,
    speedKmh = 0,
    score = 0,
    mode = 'slide',
    speedNorm = 0,
    activePowerUp = null,
    powerUpTimeLeft = 0,
    powerUpDuration = 1,
    ghostDistances = [],
    stage = 1,
    stageName = 'Daybreak Ice',
  } = {}) {
    this.speedNorm = Number.isFinite(speedNorm) ? speedNorm : 0;
    this.setText(this.elements.distance, this.integer(distance));
    this.setText(this.elements.coins, this.integer(coins));
    this.setText(this.elements.speed, this.integer(speedKmh));
    this.setText(this.elements.score, this.integer(score));
    this.setText(this.elements.hudStage, `STAGE ${this.integer(stage)} · ${String(stageName).toUpperCase()}`);
    const gliding = mode === 'glider' || mode === 'gliding';
    const flying = mode === 'flight';
    if (this.elements.mode) {
      this.elements.mode.textContent = flying ? 'FLIGHT' : gliding ? 'GLIDER' : activePowerUp === 'super' ? 'SUPER' : 'SLIDE';
      this.elements.mode.classList.toggle('glider', gliding);
      this.elements.mode.classList.toggle('flight', flying);
      this.elements.mode.classList.toggle('super', activePowerUp === 'super' && !gliding && !flying);
    }

    if (this.elements.powerUpHud) {
      const showPu = Boolean(activePowerUp && powerUpTimeLeft > 0);
      this.elements.powerUpHud.classList.toggle('hidden', !showPu);
      this.elements.powerUpHud.classList.remove('pu-flight', 'pu-super', 'pu-magnet');
      if (showPu) {
        this.elements.powerUpHud.classList.add(`pu-${activePowerUp}`);
        const label = activePowerUp === 'flight' ? 'FLIGHT' : activePowerUp === 'super' ? 'SUPER' : 'MAGNET';
        this.setText(this.elements.powerUpName, label);
        this.setText(this.elements.powerUpTimer, `${powerUpTimeLeft.toFixed(1)}s`);
        if (this.elements.powerUpRingFill) {
          const frac = Math.max(0, Math.min(1, powerUpTimeLeft / Math.max(0.1, powerUpDuration)));
          this.elements.powerUpRingFill.style.strokeDashoffset = String(94.25 * (1 - frac));
        }
      }
    }

    if (this.elements.ghostRaceHud && this.elements.ghostRaceLine) {
      const hasGhosts = Array.isArray(ghostDistances) && ghostDistances.length > 0;
      this.elements.ghostRaceHud.classList.toggle('hidden', !hasGhosts);
      if (hasGhosts) {
        const parts = [`YOU ${this.integer(distance)}m`];
        const rivals = ['BEST', '2ND BEST'];
        ghostDistances.slice(0, 2).forEach((rivalDistance, index) => {
          const gap = Math.floor(Number(rivalDistance) - Number(distance));
          if (!Number.isFinite(gap)) return;
          const relation = gap > 0 ? `${this.integer(gap)}m ahead` : gap < 0 ? `${this.integer(-gap)}m behind` : 'level';
          parts.push(`${rivals[index]} ${relation}`);
        });
        this.setText(this.elements.ghostRaceLine, parts.join(' • '));
      }
    }

    this.elements.speedLines?.classList.toggle('active', speedNorm > 0.55);
  }

  updateMenuBest({ bestScore = 0, bestDistance = 0 } = {}) {
    this.setText(this.elements.menuBestScore, this.integer(bestScore));
    this.setText(this.elements.menuBestDist, this.integer(bestDistance));
  }

  showResults({ score = 0, distance = 0, coins = 0, bestScore = 0, isNewBest = false, reason = '' } = {}) {
    this.setText(this.elements.resScore, this.integer(score));
    this.setText(this.elements.resDistance, this.integer(distance));
    this.setText(this.elements.resCoins, this.integer(coins));
    this.setText(this.elements.resBest, this.integer(bestScore));
    this.setText(this.elements.resReason, reason || 'That was a cool run.');
    this.elements.resNewBest?.classList.toggle('hidden', !isNewBest);
    this.showScreen('results');
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    for (const id of ['btnMuteHud', 'btnMuteMenu', 'btnPauseMute']) {
      const button = document.getElementById(id);
      if (!button) continue;
      button.classList.toggle('is-muted', this.muted);
      button.setAttribute('aria-label', this.muted ? 'Unmute sound' : 'Mute sound');
      button.setAttribute('title', this.muted ? 'Unmute sound' : 'Mute sound');
      button.setAttribute('aria-pressed', String(this.muted));
      if (id === 'btnPauseMute') button.innerHTML = `<span class="sound-icon" aria-hidden="true">♫</span> SOUND ${this.muted ? 'OFF' : 'ON'}`;
    }
  }

  showToast(text, accent = 'cyan') {
    const toast = this.elements.toast;
    if (!toast) return;
    if (this.screen !== 'playing') return;
    window.clearTimeout(this.toastTimer);
    toast.textContent = String(text ?? '');
    toast.classList.remove('accent-gold', 'accent-coral');
    if (accent === 'gold' || accent === 'coral') toast.classList.add(`accent-${accent}`);
    toast.classList.toggle('visible', Boolean(text));
    this.toastTimer = window.setTimeout(() => {
      toast.classList.remove('visible');
      toast.textContent = '';
    }, 2200);
  }

  clearToast() {
    window.clearTimeout(this.toastTimer);
    this.toastTimer = 0;
    if (!this.elements.toast) return;
    this.elements.toast.classList.remove('visible', 'accent-gold', 'accent-coral');
    this.elements.toast.textContent = '';
  }

  showStageBanner(stage, stageName) {
    const banner = this.elements.stageBanner;
    if (!banner || this.screen !== 'playing') return;
    window.clearTimeout(this.stageBannerTimer);
    banner.textContent = `STAGE ${this.integer(stage)} · ${String(stageName).toUpperCase()}`;
    banner.classList.add('visible');
    this.stageBannerTimer = window.setTimeout(() => {
      banner.classList.remove('visible');
      banner.textContent = '';
    }, 2500);
  }

  clearStageBanner() {
    window.clearTimeout(this.stageBannerTimer);
    this.stageBannerTimer = 0;
    if (!this.elements.stageBanner) return;
    this.elements.stageBanner.classList.remove('visible');
    this.elements.stageBanner.textContent = '';
  }

  integer(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.floor(number)).toLocaleString() : '0';
  }

  setText(element, value) {
    if (element) element.textContent = value;
  }
}
