'use strict';

/* ============================================================
   ОКТОНАВТЫ — аудио-движок (WebAudio, синтез, без файлов)
   ============================================================
   Все звуки генерируются на лету: OscillatorNode для тонов +
   переиспользуемый шумовой AudioBuffer для взрывов/попаданий.

   Браузер требует «жест пользователя» для старта AudioContext.
   unlock() вызывается на первый keydown / pointerdown / touchstart.
   ============================================================ */

class AudioEngine {
  constructor(volume = 0.30) {
    this.ctx = null;
    this.masterGain = null;
    this.muted = false;
    this.baseVolume = volume;
    this.noiseBuffer = null;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;

    try {
      this.ctx = new AC();
    } catch (e) {
      console.warn('[audio] AudioContext не создан:', e);
      return;
    }

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.baseVolume;
    this.masterGain.connect(this.ctx.destination);

    // Один 1-секундный шумовой буфер — переиспользуется во всех _noise()
    const sr = this.ctx.sampleRate;
    this.noiseBuffer = this.ctx.createBuffer(1, sr, sr);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < sr; i++) data[i] = Math.random() * 2 - 1;
  }

  /** Вызывается на первом пользовательском жесте. */
  unlock() {
    if (!this.ctx) this.init();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.masterGain) {
      this.masterGain.gain.value = muted ? 0 : this.baseVolume;
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /* -------- Базовые примитивы -------- */

  /**
   * Короткий тон с огибающей.
   * @param {object} o
   * @param {number} o.freq        стартовая частота (Гц)
   * @param {number} [o.freqEnd]   конечная (exponentialRamp); null = без свипа
   * @param {string} [o.type]      'sine' | 'square' | 'sawtooth' | 'triangle'
   * @param {number} [o.dur]       длительность (сек)
   * @param {number} [o.gain]      пиковая громкость (0..1)
   * @param {number} [o.attack]    attack (сек)
   * @param {number} [o.when]      задержка старта от «сейчас» (сек)
   */
  _tone({ freq, freqEnd = null, type = 'square', dur = 0.1, gain = 0.3, attack = 0.005, when = 0 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + when;

    const osc = this.ctx.createOscillator();
    const g   = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    }

    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  /** Шумовой burst с фильтром. */
  _noise({ dur = 0.2, gain = 0.3, filterFreq = 2000, filterType = 'lowpass', sweepTo = null, when = 0 }) {
    if (!this.ctx || this.muted || !this.noiseBuffer) return;
    const t0 = this.ctx.currentTime + when;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, t0);
    if (sweepTo !== null) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, sweepTo), t0 + dur);
    }

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(t0, 0, dur + 0.02);
  }

  /* -------- Игровые звуки -------- */

  /** Выстрел: короткий «пиу» с небольшим разбросом высоты. */
  fire() {
    const pitch = 0.9 + Math.random() * 0.2;
    this._tone({ freq: 900 * pitch, freqEnd: 300 * pitch, type: 'square', dur: 0.07, gain: 0.09 });
    this._tone({ freq: 1800 * pitch, freqEnd: 900 * pitch, type: 'sawtooth', dur: 0.03, gain: 0.035 });
  }

  /** Попадание в стену: сухой клик. */
  wallHit() {
    this._tone({ freq: 280, freqEnd: 140, type: 'triangle', dur: 0.06, gain: 0.09 });
    this._noise({ dur: 0.06, gain: 0.08, filterFreq: 4000, filterType: 'highpass' });
  }

  /** Взрыв лодки: низкий рокот + шум. */
  explosion() {
    this._tone({ freq: 140, freqEnd: 35, type: 'sawtooth', dur: 0.45, gain: 0.32 });
    this._noise({ dur: 0.40, gain: 0.28, filterFreq: 2000, sweepTo: 200, filterType: 'lowpass' });
  }

  /** Портал: восходящий аккорд из трёх синусов. */
  portal() {
    this._tone({ freq: 330, freqEnd: 990,  type: 'sine', dur: 0.40, gain: 0.14, when: 0.00 });
    this._tone({ freq: 440, freqEnd: 1320, type: 'sine', dur: 0.40, gain: 0.11, when: 0.07 });
    this._tone({ freq: 550, freqEnd: 1650, type: 'sine', dur: 0.40, gain: 0.08, when: 0.14 });
    this._noise({ dur: 0.50, gain: 0.05, filterFreq: 800, filterType: 'bandpass' });
  }

  /** Небольшой UI-клик (автоход, mute и т.п.). */
  uiClick() {
    this._tone({ freq: 660, freqEnd: 880, type: 'sine', dur: 0.07, gain: 0.07 });
  }

  /** Победа: короткая восходящая фанфара. */
  victory() {
    this._tone({ freq: 523, freqEnd: 523, type: 'square', dur: 0.10, gain: 0.12, when: 0.00 });
    this._tone({ freq: 659, freqEnd: 659, type: 'square', dur: 0.10, gain: 0.12, when: 0.12 });
    this._tone({ freq: 784, freqEnd: 784, type: 'square', dur: 0.10, gain: 0.12, when: 0.24 });
    this._tone({ freq: 1046, freqEnd: 1046, type: 'square', dur: 0.30, gain: 0.14, when: 0.36 });
  }
  
    /** Убийство врага: короткий «pop» вниз. */
  enemyKilled() {
    this._tone({ freq: 660, freqEnd: 220, type: 'square', dur: 0.10, gain: 0.13 });
    this._tone({ freq: 1320, freqEnd: 440, type: 'sine', dur: 0.08, gain: 0.07, when: 0.02 });
    this._noise({ dur: 0.08, gain: 0.06, filterFreq: 6000, filterType: 'highpass' });
  }
}