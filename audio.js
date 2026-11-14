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
    this.sfxGain = null;
    this.musicGain = null;
    this.muted = false;
    this.musicMuted = false;
    this.musicVolume = 0.6;
    this.baseVolume = volume;
    this.noiseBuffer = null;

    this._musicActive = false;
    this._musicTimer = null;
    this._musicFadeTimer = null;
    this._musicStep = 0;
    this._musicNextTime = 0;
    this._musicPattern = null;
    this._PATTERNS = {
      level: [
        220, 330, 440, 330,
        220, 330, 440, 523.25,
        220, 330, 440, 330,
        220, 330, 392, 330,
      ],
    };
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
    this.masterGain.gain.value = this.baseVolume;
    this.masterGain.connect(this.ctx.destination);

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = this.muted ? 0 : 1;
    this.sfxGain.connect(this.masterGain);

    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0;
    this.musicGain.connect(this.masterGain);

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
    if (this.sfxGain) this.sfxGain.gain.value = muted ? 0 : 1;
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /* -------- Музыка -------- */

  setMusicMuted(muted) {
    this.musicMuted = muted;
    if (this.musicGain && this._musicActive) {
      this.musicGain.gain.value = muted ? 0 : this.musicVolume;
    }
  }

  setMusicVolume(v) {
    this.musicVolume = Math.max(0, Math.min(1, v));
    if (this.musicGain && this._musicActive) {
      this.musicGain.gain.value = this.musicMuted ? 0 : this.musicVolume;
    }
  }

  toggleMusicMute() {
    this.setMusicMuted(!this.musicMuted);
    return this.musicMuted;
  }

  startMusic(preset = 'level') {
    if (!this.ctx) return;
    this._musicPattern = this._PATTERNS[preset] || this._PATTERNS.level;
    this._musicActive = true;
    this._musicStep = 0;
    this._musicNextTime = this.ctx.currentTime + 0.05;

    if (this._musicFadeTimer) {
      clearTimeout(this._musicFadeTimer);
      this._musicFadeTimer = null;
    }

    if (this.musicGain) {
      const t = this.ctx.currentTime;
      this.musicGain.gain.cancelScheduledValues(t);
      this.musicGain.gain.setValueAtTime(this.musicGain.gain.value, t);
      this.musicGain.gain.linearRampToValueAtTime(
        this.musicMuted ? 0.0001 : this.musicVolume,
        t + 0.2
      );
    }

    if (this._musicTimer) clearInterval(this._musicTimer);
    this._musicTimer = setInterval(() => this._musicSchedule(), 100);
  }

  stopMusic(fadeMs = 300) {
    if (!this.ctx) return;
    this._musicActive = false;

    if (this.musicGain) {
      const t = this.ctx.currentTime;
      this.musicGain.gain.cancelScheduledValues(t);
      this.musicGain.gain.setValueAtTime(this.musicGain.gain.value, t);
      this.musicGain.gain.linearRampToValueAtTime(0.0001, t + fadeMs / 1000);
    }

    if (this._musicFadeTimer) clearTimeout(this._musicFadeTimer);
    this._musicFadeTimer = setTimeout(() => {
      if (this._musicTimer) {
        clearInterval(this._musicTimer);
        this._musicTimer = null;
      }
      this._musicFadeTimer = null;
    }, fadeMs + 50);
  }

  _musicSchedule() {
    if (!this.ctx || !this._musicActive || !this._musicPattern) return;

    // Защита от «догоняния» после throttling в фоновой вкладке
    if (this.ctx.currentTime - this._musicNextTime > 1.0) {
      this._musicNextTime = this.ctx.currentTime + 0.05;
    }

    const lookahead = 0.15;
    const stepDur = 0.20;
    while (this._musicNextTime < this.ctx.currentTime + lookahead) {
      const note = this._musicPattern[this._musicStep % this._musicPattern.length];
      if (note !== null && note !== undefined && note !== 0 && !this.musicMuted) {
        this._musicPlayNote(note, this._musicNextTime, stepDur * 0.85);
      }
      this._musicNextTime += stepDur;
      this._musicStep++;
    }
  }

  _musicPlayNote(freq, when, dur) {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const g   = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, when);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(0.35, when + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(g);
    g.connect(this.musicGain);
    osc.start(when);
    osc.stop(when + dur + 0.02);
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
    g.connect(this.sfxGain);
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
    g.connect(this.sfxGain);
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

  /** Потеря жизни: низкий «удар». */
  hpLost() {
    this._tone({ freq: 200, freqEnd: 80, type: 'square', dur: 0.18, gain: 0.18 });
    this._tone({ freq: 400, freqEnd: 200, type: 'sawtooth', dur: 0.10, gain: 0.08, when: 0.02 });
  }

  /** Тик-предупреждение таймера (последние 10 секунд). */
  timeWarning() {
    this._tone({ freq: 1200, freqEnd: 1200, type: 'square', dur: 0.05, gain: 0.10 });
  }

  /** Бонус к очкам: восходящее «дзынь». */
  bonusScore() {
    this._tone({ freq: 880, freqEnd: 1760, type: 'sine', dur: 0.15, gain: 0.12 });
    this._tone({ freq: 1320, freqEnd: 2640, type: 'sine', dur: 0.20, gain: 0.08, when: 0.08 });
  }

  /** Подбор бонуса: восходящее «вззынь». */
  pickup() {
    this._tone({ freq: 660, freqEnd: 1320, type: 'sine', dur: 0.15, gain: 0.13 });
    this._tone({ freq: 990, freqEnd: 1980, type: 'sine', dur: 0.10, gain: 0.08, when: 0.06 });
  }

  /** Истечение эффекта: нисходящее «пффф». */
  powerupExpired() {
    this._tone({ freq: 880, freqEnd: 330, type: 'triangle', dur: 0.18, gain: 0.08 });
  }
}