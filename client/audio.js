/**
 * Web Audio API による控えめな電子音システム
 * ミュートボタン対応。ブラウザの自動再生制限に配慮してユーザー操作後にAudioContextを初期化する。
 */
class SoundController {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  _ensureContext() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  playTone(freq, durationSec = 0.04, type = 'square', gainLevel = 0.025) {
    if (this.muted) return;
    this._ensureContext();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(gainLevel, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec);
  }

  keyClick() {
    this.playTone(720, 0.018, 'square', 0.015);
  }

  uiClick() {
    this.playTone(540, 0.03, 'triangle', 0.025);
  }

  success() {
    this.playTone(660, 0.06, 'sine', 0.035);
    setTimeout(() => this.playTone(880, 0.08, 'sine', 0.035), 65);
  }

  warning() {
    this.playTone(260, 0.11, 'sawtooth', 0.03);
    setTimeout(() => this.playTone(220, 0.14, 'sawtooth', 0.03), 120);
  }
}

export const sound = new SoundController();
