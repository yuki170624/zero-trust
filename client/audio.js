/**
 * Web Audio API による控えめな電子音（任意補助・サウンドレスでも完全成立）
 */
class SoundController {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  _ensureCtx() {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  _beep(freq, durationSec, type = 'sine', gainVal = 0.04) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.value = gainVal;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const now = ctx.currentTime;
      osc.start(now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
      osc.stop(now + durationSec);
    } catch {
      // サウンドなし環境では無視
    }
  }

  uiClick() {
    this._beep(620, 0.04, 'square', 0.025);
  }

  keyClick() {
    this._beep(440, 0.02, 'triangle', 0.02);
  }

  success() {
    this._beep(580, 0.07, 'sine', 0.04);
    setTimeout(() => this._beep(860, 0.11, 'sine', 0.04), 75);
  }

  warning() {
    this._beep(260, 0.14, 'sawtooth', 0.035);
  }

  notify() {
    this._beep(740, 0.06, 'sine', 0.035);
    setTimeout(() => this._beep(920, 0.08, 'sine', 0.03), 65);
  }
}

export const sound = new SoundController();
