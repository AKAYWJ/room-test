'use strict';

(function () {
  class SoundEffects {
    constructor() {
      this._ctx = null;
      this._muted = false;
    }

    isMuted() {
      return this._muted;
    }

    setMuted(muted) {
      this._muted = Boolean(muted);
    }

    toggleMute() {
      this._muted = !this._muted;
      return this._muted;
    }

    unlock() {
      try {
        if (typeof window === 'undefined') return;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;

        if (!this._ctx) {
          this._ctx = new AudioCtx();
        }
        if (this._ctx && this._ctx.state === 'suspended') {
          const p = this._ctx.resume();
          if (p && typeof p.catch === 'function') {
            p.catch(() => {});
          }
        }
      } catch (_err) {
        // Safely degrade in restricted or unsupported audio environments
      }
    }

    _playTone(freqStart, freqEnd, duration, type, volume, delay) {
      if (!this._ctx || this._muted) return;
      try {
        const now = this._ctx.currentTime + (delay || 0);
        const osc = this._ctx.createOscillator();
        const gain = this._ctx.createGain();

        osc.type = type || 'square';
        osc.frequency.setValueAtTime(freqStart, now);
        if (freqEnd !== freqStart) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
        }

        gain.gain.setValueAtTime(volume || 0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

        osc.connect(gain);
        gain.connect(this._ctx.destination);
        osc.start(now);
        osc.stop(now + duration + 0.01);
      } catch (_err) {
        // Ignore audio scheduling failures
      }
    }

    _playNoise(duration, volume, delay) {
      if (!this._ctx || this._muted) return;
      try {
        const now = this._ctx.currentTime + (delay || 0);
        const sampleRate = this._ctx.sampleRate || 44100;
        const length = Math.max(1, Math.floor(sampleRate * duration));
        const buffer = this._ctx.createBuffer(1, length, sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < length; i++) {
          data[i] = Math.random() * 2 - 1;
        }

        const src = this._ctx.createBufferSource();
        src.buffer = buffer;

        const filter = this._ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(900, now);
        filter.frequency.exponentialRampToValueAtTime(160, now + duration);

        const gain = this._ctx.createGain();
        gain.gain.setValueAtTime(volume || 0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(this._ctx.destination);
        src.start(now);
      } catch (_err) {
        // Ignore audio scheduling failures
      }
    }

    play(eventName) {
      if (this._muted) return;
      if (!this._ctx) {
        this.unlock();
      }
      if (!this._ctx) return;

      try {
        switch (eventName) {
          case 'fire':
            this._playTone(540, 140, 0.09, 'square', 0.09, 0);
            break;
          case 'hit_brick':
            this._playTone(190, 90, 0.08, 'triangle', 0.12, 0);
            this._playNoise(0.06, 0.09, 0);
            break;
          case 'hit_steel':
            this._playTone(880, 620, 0.07, 'square', 0.08, 0);
            this._playTone(1240, 960, 0.06, 'triangle', 0.06, 0.015);
            break;
          case 'tank_explode':
            this._playNoise(0.28, 0.18, 0);
            this._playTone(160, 38, 0.28, 'sawtooth', 0.13, 0);
            break;
          case 'player_hit':
            this._playNoise(0.36, 0.2, 0);
            this._playTone(300, 55, 0.35, 'sawtooth', 0.15, 0);
            break;
          case 'powerup':
            this._playTone(523.25, 523.25, 0.08, 'square', 0.09, 0);
            this._playTone(659.25, 659.25, 0.08, 'square', 0.09, 0.07);
            this._playTone(783.99, 783.99, 0.08, 'square', 0.09, 0.14);
            this._playTone(1046.5, 1046.5, 0.14, 'square', 0.1, 0.21);
            break;
          case 'stage_clear':
            this._playTone(440, 440, 0.1, 'square', 0.1, 0);
            this._playTone(554.37, 554.37, 0.1, 'square', 0.1, 0.11);
            this._playTone(659.25, 659.25, 0.1, 'square', 0.1, 0.22);
            this._playTone(880, 880, 0.24, 'square', 0.11, 0.33);
            break;
          case 'game_over':
            this._playTone(392, 370, 0.16, 'sawtooth', 0.11, 0);
            this._playTone(349.23, 330, 0.16, 'sawtooth', 0.11, 0.17);
            this._playTone(311.13, 293.66, 0.18, 'sawtooth', 0.11, 0.34);
            this._playTone(261.63, 180, 0.38, 'sawtooth', 0.12, 0.52);
            break;
          case 'victory':
            this._playTone(523.25, 523.25, 0.1, 'square', 0.1, 0);
            this._playTone(659.25, 659.25, 0.1, 'square', 0.1, 0.1);
            this._playTone(783.99, 783.99, 0.1, 'square', 0.1, 0.2);
            this._playTone(1046.5, 1046.5, 0.14, 'square', 0.11, 0.3);
            this._playTone(783.99, 783.99, 0.09, 'square', 0.1, 0.45);
            this._playTone(1046.5, 1046.5, 0.32, 'square', 0.12, 0.55);
            break;
          default:
            break;
        }
      } catch (_err) {
        // Ignore playback errors
      }
    }
  }

  const exported = {
    SoundEffects,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    globalThis.TankBattle = Object.assign(globalThis.TankBattle || {}, exported);
  }
})();
