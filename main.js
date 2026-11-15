'use strict';

/* ============================================================
   ОКТОНАВТЫ — PWA ретро-шутер
   Шаг 6: враги — движение по сетке к игроку, с wrap, очки
   ============================================================
   Символы карты:
     ' '  вода (проходимо)
     '#'  стена (разрушаемо, блокирует и игрока, и врагов)
     'N'  портал (переход на след. уровень)
     'E'  точка спавна врага (после парсинга → вода)
     '*'  точка спавна бонуса (после парсинга → вода)
   Если в карте нет 'E' — враги генерируются автоматически.
   Если нет '*' — бонусы генерируются по таймеру.
   ============================================================ */


/* ------------------------------------------------------------
   0. УТИЛИТЫ
   ------------------------------------------------------------ */
const easeOutQuad = t => 1 - (1 - t) * (1 - t);
const wrapInt     = (v, n) => ((v % n) + n) % n;

/**
 * Кратчайшая знаковая дельта с учётом зацикливания.
 * Результат всегда в (-size/2, size/2].
 * Пример: delta(295, 5, 300) = 10 (через границу, вправо).
 */
function wrapDelta(from, to, size) {
  if (size <= 0) return 0;
  // ВАЖНО: сначала берём остаток по модулю — иначе при разрыве |to−from| > size
  // (игрок ушёл за шов на несколько шагов, px=605 при mapW=300) одного
  // вычитания/прибавления не хватало, и функция возвращала мусор,
  // приводя к «ложным» коллизиям и «пропущенным» попаданиям.
  let d = (to - from) % size;
  if (d >  size / 2) d -= size;
  else if (d < -size / 2) d += size;
  return d;
}

const DIR_VECTORS = {
  up:    [0, -1],
  down:  [0,  1],
  left:  [-1, 0],
  right: [ 1, 0],
};

function findFreeCell(map, cx, cy, maxRadius = 8) {
  const isFree = (x, y) => {
    const t = map.getTile(wrapInt(x, map.width), wrapInt(y, map.height));
    return t !== CONFIG.SYMBOLS.WALL;
  };
  if (isFree(cx, cy)) return { x: cx, y: cy };

  for (let r = 1; r <= maxRadius; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        if (isFree(cx + dx, cy + dy)) return { x: cx + dx, y: cy + dy };
      }
    }
  }
  return null;
}

/**
 * Безопасная точка спавна: не стена, не портал и не соседняя с порталом.
 * Критично для перехода между уровнями: если спавн попадает на клетку
 * портала следующего уровня, игрок тут же переходит дальше — каскад.
 */
function findSafeSpawn(map, cx, cy, maxRadius = 12) {
  const isSafe = (x, y) => {
    const xx = wrapInt(x, map.width);
    const yy = wrapInt(y, map.height);
    const t = map.getTile(xx, yy);
    if (t === CONFIG.SYMBOLS.WALL || t === CONFIG.SYMBOLS.PORTAL) return false;
    // Не спавним вплотную к порталу (4 соседа по сторонам)
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of dirs) {
      const t2 = map.getTile(wrapInt(xx + dx, map.width), wrapInt(yy + dy, map.height));
      if (t2 === CONFIG.SYMBOLS.PORTAL) return false;
    }
    return true;
  };
  if (isSafe(cx, cy)) return { x: cx, y: cy };

  for (let r = 1; r <= maxRadius; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        if (isSafe(cx + dx, cy + dy)) return { x: cx + dx, y: cy + dy };
      }
    }
  }
  return null;
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}


/* ------------------------------------------------------------
   1. КОНФИГУРАЦИЯ
   ------------------------------------------------------------ */
const CONFIG = {
  TARGET_TILES_H: 20,
  MAX_TILES_W:    24,

  MIN_TILE: 14,
  MAX_TILE: 48,
  STAGE_MARGIN: 20,

  BOTTOM_MARGIN: 3,
  H_DEADZONE:    0.25,

  MOVE_DURATION: 120,
  INPUT_REPEAT:  120,
  TICK_INTERVAL: 300,

  FIRE_COOLDOWN:          180,
  PROJECTILE_SPEED:       22,
  PROJECTILE_MAX_TRAVEL:  28,
  AUTOFIRE_WITH_AUTOPILOT: false,

  // --- Враги ---
  ENEMY_STEP_INTERVAL:  700,   // мс между шагами
  ENEMY_MOVE_DURATION:  220,   // мс анимации шага
  ENEMY_SAFE_DIST:      12,    // тайлов от старта игрока (автоспавн)
  ENEMY_DENSITY:        800,   // одна клетка ↔ один враг на N клеток карты
  ENEMY_MAX_COUNT:      40,    // потолок автогенерации
  ENEMY_KILL_SCORE:     100,

  // --- Бонусы ---
  POWERUPS: {
    TYPES: ['hp', 'triple', 'speed', 'shield'],
    DURATION: {
      triple: 8000,               // мс
      speed:  8000,
      shield: 6000,
    },
    SPAWN_INTERVAL:  15000,       // мс между автоспавнами
    MAX_ON_MAP:      3,           // одновременно на карте
    SPAWN_SAFE_DIST: 8,           // тайлов от игрока
    HP_OVERFLOW_SCORE: 50,        // очков, если HP уже максимум
    TRIPLE_OFFSET:   0.2,         // сдвиг боковых пуль (в тайлах)
    SPEED_MOVE_MULT: 0.6,         // скорость шага при Speed
    SPEED_FIRE_MULT: 0.7,         // кулдаун огня при Speed
  },

  // --- Виды (зум) ---
  ZOOM_PRESETS: [
    { name: 'close',  label: 'Близко',  icon: '🔍', tilesH: 20,   maxTilesW: 24, mode: 'full' },
    { name: 'medium', label: 'Средне',  icon: '🔎', tilesH: 40,   maxTilesW: 40, mode: 'simple' },
    { name: 'far',    label: 'Карта',   icon: '🗺', tilesH: null, maxTilesW: null, mode: 'overview' },
  ],

  // --- Игрок и таймер ---
  PLAYER_MAX_HP:       3,        // жизней на уровень
  INVULN_TIME:         1500,     // мс неуязвимости после удара
  LEVEL_TIME_LIMIT:    90,       // сек на уровень
  SPEED_BONUS_PER_SEC: 50,       // очков за каждую сэкономленную секунду
  HP_BONUS_PER:        200,      // очков за каждую жизнь при победе
  MUSIC_VOLUME_DEFAULT: 0.6,     // 0..1, громкость фоновой музыки

  SHAKE_TIME:   450,
  SHAKE_AMOUNT: 14,

  AUDIO_VOLUME: 0.30,

  SYMBOLS: { WATER: ' ', WALL: '#', PORTAL: 'N', ENEMY: 'E', POWERUP: '*' },

  COLORS: {
    water:      '#06121c',
    waterGrid:  'rgba(0, 200, 255, 0.06)',
    wallFill:   '#132530',
    wallStroke: 'rgba(0, 255, 200, 0.45)',
    wallGlow:   'rgba(0, 255, 200, 0.18)',
    portal:     '#00ffa8',
    portalCore: '#eafff6',
    boat:       '#ffb020',
    boatEdge:   '#fff2c9',
    boatJet:    '#00e5ff',
    bullet:     '#00e5ff',
    bulletCore: '#eaffff',
    enemyFill:  '#a01030',
    enemyEdge:  '#ff3b5c',
    enemyCore:  '#ffe0e6',
  },
};


/* ------------------------------------------------------------
   2. КАРТА
   ------------------------------------------------------------ */
class GameMap {
  constructor(rows) {
    this.height = rows.length;
    this.width  = Math.max(...rows.map(r => r.length));
    this.grid   = rows.map(row => {
      const chars = row.split('');
      while (chars.length < this.width) chars.push(CONFIG.SYMBOLS.WATER);
      return chars;
    });
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  getTile(x, y) {
    if (!this.inBounds(x, y)) return CONFIG.SYMBOLS.WALL;
    return this.grid[y][x];
  }

  getTileWorld(wx, wy) {
    const x = wrapInt(Math.floor(wx), this.width);
    const y = wrapInt(Math.floor(wy), this.height);
    return this.grid[y][x];
  }

  setTileWorld(wx, wy, ch) {
    const x = wrapInt(Math.floor(wx), this.width);
    const y = wrapInt(Math.floor(wy), this.height);
    this.grid[y][x] = ch;
  }

  render(ctx, tile, time, cam, viewTilesW, viewTilesH, mode = 'full') {
    const camX  = Math.floor(cam.x);
    const camY  = Math.floor(cam.y);
    const fracX = cam.x - camX;
    const fracY = cam.y - camY;

    // На «далеко» (overview) — не рисуем лишнюю строку/столбец с wrap,
    // иначе карта продублируется за краем
    const xLimit = Math.min(viewTilesW + 1, this.width);
    const yLimit = Math.min(viewTilesH + 1, this.height);
    const isOverview = (mode === 'overview');

    ctx.fillStyle = CONFIG.COLORS.water;
    ctx.fillRect(0, 0, xLimit * tile, yLimit * tile);

    // Сетка воды — только в близком и среднем видах
    if (!isOverview) {
      ctx.strokeStyle = CONFIG.COLORS.waterGrid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i <= xLimit; i++) {
        const px = (i - fracX) * tile;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, yLimit * tile);
      }
      for (let i = 0; i <= yLimit; i++) {
        const py = (i - fracY) * tile;
        ctx.moveTo(0, py);
        ctx.lineTo(xLimit * tile, py);
      }
      ctx.stroke();
    }

    for (let sy = 0; sy < yLimit; sy++) {
      const wy = camY + sy;
      for (let sx = 0; sx < xLimit; sx++) {
        const wx = camX + sx;
        const ch = this.grid[wrapInt(wy, this.height)][wrapInt(wx, this.width)];
        if (ch === CONFIG.SYMBOLS.WATER) continue;

        const screenX = (sx - fracX) * tile;
        const screenY = (sy - fracY) * tile;

        if (ch === CONFIG.SYMBOLS.WALL) {
          this._drawWall(ctx, screenX, screenY, tile, mode);
        } else if (ch === CONFIG.SYMBOLS.PORTAL) {
          this._drawPortal(ctx, screenX, screenY, tile, time, mode);
        }
      }
    }
  }

  _drawWall(ctx, px, py, tile, mode) {
    if (mode === 'overview') {
      // На «далеко» — плоская заливка тайла, без обводки и свечения
      ctx.fillStyle = CONFIG.COLORS.wallFill;
      ctx.fillRect(px, py, tile, tile);
      return;
    }

    const inset = Math.max(1, tile * 0.06);
    const size  = tile - inset * 2;

    ctx.fillStyle = CONFIG.COLORS.wallFill;
    ctx.fillRect(px + inset, py + inset, size, size);

    if (mode === 'simple') {
      // На «средне» — простой контур без shadowBlur (дешевле при 1600 тайлах)
      ctx.strokeStyle = CONFIG.COLORS.wallStroke;
      ctx.lineWidth   = 1;
      ctx.strokeRect(px + inset + 0.5, py + inset + 0.5, size - 1, size - 1);
      return;
    }

    ctx.save();
    ctx.strokeStyle = CONFIG.COLORS.wallStroke;
    ctx.lineWidth   = Math.max(1, tile * 0.07);
    ctx.shadowBlur  = tile * 0.35;
    ctx.shadowColor = CONFIG.COLORS.wallGlow;
    ctx.strokeRect(px + inset, py + inset, size, size);
    ctx.restore();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.fillRect(px + inset, py + inset, size, size * 0.18);
  }

  /**
   * Изометрическая стена: «брусок» высотой H над полом.
   * Верхняя грань — светлее, передняя — темнее, рёбра — неоновые.
   */
  _drawWallIso(ctx, px, py, tile, H, mode) {
    const inset = Math.max(1, tile * 0.06);
    const size = tile - inset * 2;
    const topY = py - H;
    const faceBottom = topY + size + H;

    // 1) Тень на «полу» — тонкая тёмная полоса под передней гранью
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(px + inset, faceBottom - tile * 0.02, size, tile * 0.10);

    // 2) Передняя грань (тёмная, «фасад»)
    ctx.fillStyle = '#0a1822';
    ctx.fillRect(px + inset, topY + size, size, H);

    // 3) Верхняя грань (светлая — «крышка»)
    ctx.fillStyle = '#255273';
    ctx.fillRect(px + inset, topY, size, size);

    // 4) Блик на верхней грани (имитация отражения неба)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.fillRect(px + inset, topY, size, size * 0.22);

    // 5) Вертикальная линия-стык между гранями (тёмная, для объёма)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px + inset, topY + size + 0.5);
    ctx.lineTo(px + inset + size, topY + size + 0.5);
    ctx.stroke();

    // 6) Неоновая обводка — только в «полном» режиме
    if (mode !== 'simple') {
      ctx.strokeStyle = CONFIG.COLORS.wallStroke;
      ctx.lineWidth = Math.max(1, tile * 0.05);
      // контур верхней грани
      ctx.strokeRect(px + inset, topY, size, size);
      // вертикальные рёбра передней грани
      ctx.beginPath();
      ctx.moveTo(px + inset + 0.5, topY + size);
      ctx.lineTo(px + inset + 0.5, faceBottom);
      ctx.moveTo(px + inset + size - 0.5, topY + size);
      ctx.lineTo(px + inset + size - 0.5, faceBottom);
      ctx.stroke();
    } else {
      // в simple — только тонкий контур верхней грани без свечения
      ctx.strokeStyle = 'rgba(0, 255, 200, 0.18)';
      ctx.lineWidth = 1;
      ctx.strokeRect(px + inset + 0.5, topY + 0.5, size - 1, size - 1);
    }
  }

  _drawPortal(ctx, px, py, tile, time, mode = 'full') {
    const cx = px + tile / 2;
    const cy = py + tile / 2;
    const pulse = 0.5 + 0.5 * Math.sin(time * 0.004);

    if (mode === 'overview') {
      // На «далеко» — маленькая мерцающая точка
      ctx.fillStyle = CONFIG.COLORS.portal;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1.5, tile * 0.4 * (0.7 + 0.3 * pulse)), 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (mode === 'simple') {
      // На «средне» — кольцо без вращающихся дуг и свечения
      ctx.strokeStyle = CONFIG.COLORS.portal;
      ctx.lineWidth   = Math.max(1, tile * 0.08);
      ctx.beginPath();
      ctx.arc(cx, cy, tile * 0.32, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = CONFIG.COLORS.portalCore;
      ctx.beginPath();
      ctx.arc(cx, cy, tile * (0.10 + 0.04 * pulse), 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    ctx.save();
    ctx.translate(cx, cy);

    const glowR = tile * 0.5;
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, glowR);
    grad.addColorStop(0, 'rgba(0, 255, 168, 0.35)');
    grad.addColorStop(1, 'rgba(0, 255, 168, 0.00)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, glowR, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.rotate(time * 0.0015);
    ctx.strokeStyle = CONFIG.COLORS.portal;
    ctx.lineWidth   = Math.max(1.5, tile * 0.075);
    ctx.shadowBlur  = tile * 0.6;
    ctx.shadowColor = CONFIG.COLORS.portal;
    ctx.lineCap     = 'round';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, tile * (0.22 + i * 0.07), i * 2.1, i * 2.1 + 1.5);
      ctx.stroke();
    }
    ctx.restore();

    ctx.shadowBlur  = tile * 0.4;
    ctx.shadowColor = CONFIG.COLORS.portalCore;
    ctx.beginPath();
    ctx.arc(0, 0, tile * (0.10 + 0.04 * pulse), 0, Math.PI * 2);
    ctx.fillStyle = CONFIG.COLORS.portalCore;
    ctx.fill();

    ctx.restore();
  }
}


/* ------------------------------------------------------------
   3. ИГРОК
   ------------------------------------------------------------ */
class Player {
  constructor() {
    this.px = 0; this.py = 0;
    this.originPx = 0; this.originPy = 0;
    this.targetPx = 0; this.targetPy = 0;
    this.moveT = 1;
    this.moveDuration = CONFIG.MOVE_DURATION;
    this.hp = CONFIG.PLAYER_MAX_HP;
    this.invulnTimer = 0;
    this.onArrive = null;
  }

  spawn(tx, ty) {
    this.px = tx + 0.5;
    this.py = ty + 0.5;
    this.originPx = this.px;
    this.originPy = this.py;
    this.targetPx = this.px;
    this.targetPy = this.py;
    this.moveT = 1;
  }

  isMoving() {
    return this.moveT < 1;
  }

  startMove(dx, dy, duration) {
    this.originPx = this.px;
    this.originPy = this.py;
    this.targetPx = this.px + dx;
    this.targetPy = this.py + dy;
    this.moveT = 0;
    this.moveDuration = duration || CONFIG.MOVE_DURATION;
  }

  update(dt) {
    if (this.invulnTimer > 0) {
      this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    }
    if (this.moveT >= 1) return;
    this.moveT = Math.min(1, this.moveT + dt / this.moveDuration);
    const t = easeOutQuad(this.moveT);
    this.px = this.originPx + (this.targetPx - this.originPx) * t;
    this.py = this.originPy + (this.targetPy - this.originPy) * t;
    if (this.moveT >= 1) this.onArrive?.(this.px, this.py);
  }

  render(ctx, tile, cam, time, mode = 'full', mapW = 0, mapH = 0) {
    if (this.invulnTimer > 0 && Math.floor(time / 80) % 2 === 0) return;

    // В overview лодка ходит по бесконечной сетке (px не зацикливается),
    // а камера прибита к (0,0) — позицию надо обернуть, иначе лодка
    // «уезжает» за край и пропадает.
    let px = this.px;
    let py = this.py;
    if (mode === 'overview' && mapW > 0 && mapH > 0) {
      px = wrapInt(px, mapW);
      py = wrapInt(py, mapH);
    }
    const cx = (px - cam.x) * tile;
    const cy = (py - cam.y) * tile;

    if (mode === 'overview') {
      // На «далеко» — маленький яркий треугольник-маркер
      const s = Math.max(3, tile * 0.9);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = CONFIG.COLORS.boat;
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.5);
      ctx.lineTo(s * 0.4, s * 0.4);
      ctx.lineTo(-s * 0.4, s * 0.4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }

    const s  = tile;

    const moving = this.isMoving() ? 1 : 0.35;
    const pulse  = 0.5 + 0.5 * Math.sin(time * 0.006);
    const flame  = moving * (0.4 + 0.6 * pulse);

    ctx.save();
    ctx.translate(cx, cy);

    ctx.globalAlpha = 0.25 + 0.5 * flame;
    ctx.fillStyle = CONFIG.COLORS.boatJet;
    ctx.beginPath();
    ctx.moveTo(-s * 0.10, s * 0.22);
    ctx.lineTo(0,          s * 0.30 + s * 0.22 * flame);
    ctx.lineTo( s * 0.10, s * 0.22);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.shadowBlur  = s * 0.7;
    ctx.shadowColor = CONFIG.COLORS.boat;
    ctx.beginPath();
    ctx.moveTo(0,           -s * 0.40);
    ctx.lineTo( s * 0.28,    s * 0.20);
    ctx.lineTo( s * 0.12,    s * 0.34);
    ctx.lineTo(0,            s * 0.22);
    ctx.lineTo(-s * 0.12,    s * 0.34);
    ctx.lineTo(-s * 0.28,    s * 0.20);
    ctx.closePath();
    ctx.fillStyle   = CONFIG.COLORS.boat;
    ctx.fill();
    ctx.lineWidth   = Math.max(1, s * 0.045);
    ctx.strokeStyle = CONFIG.COLORS.boatEdge;
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(0, -s * 0.02, s * 0.09, 0, Math.PI * 2);
    ctx.fillStyle = '#0b1b24';
    ctx.fill();

    ctx.restore();
  }
}


/* ------------------------------------------------------------
   4. ВРАГ
   ------------------------------------------------------------
   Двигается по сетке к игроку, с учётом wrap. Медленнее игрока.
   gx, gy — целые «логические» клетки; px, py — плавная позиция.
   ------------------------------------------------------------ */
class Enemy {
  constructor(gx, gy) {
    this.gx = gx; this.gy = gy;
    this.px = gx + 0.5;
    this.py = gy + 0.5;
    this.originPx = this.px;
    this.originPy = this.py;
    this.targetPx = this.px;
    this.targetPy = this.py;
    this.moveT = 1;
    this.moveDuration = CONFIG.ENEMY_MOVE_DURATION;
    // Расфазировка, чтобы все не шагали синхронно
    this.stepTimer = Math.random() * CONFIG.ENEMY_STEP_INTERVAL;
    this.alive = true;
  }

  isMoving() {
    return this.moveT < 1;
  }

  startMove(dx, dy, mapW, mapH) {
    this.originPx = this.px;
    this.originPy = this.py;
    this.targetPx = this.px + dx;
    this.targetPy = this.py + dy;
    this.moveT = 0;
  }

  update(dt, mapW, mapH) {
    if (this.moveT >= 1) return;
    this.moveT = Math.min(1, this.moveT + dt / this.moveDuration);
    const t = easeOutQuad(this.moveT);
    this.px = this.originPx + (this.targetPx - this.originPx) * t;
    this.py = this.originPy + (this.targetPy - this.originPy) * t;

    if (this.moveT >= 1) {
      this.gx = wrapInt(Math.floor(this.px), mapW);
      this.gy = wrapInt(Math.floor(this.py), mapH);
      // После перехода через границу — вернуть px, py в нормальный диапазон,
      // чтобы рендер не «уезжал» на тысячи тайлов
      this.px = this.gx + 0.5;
      this.py = this.gy + 0.5;
      this.originPx = this.px;
      this.originPy = this.py;
      this.targetPx = this.px;
      this.targetPy = this.py;
    }
  }

  render(ctx, tile, cam, time, mapW, mapH, mode = 'full') {
    let cx, cy;
    if (mode === 'overview') {
      // В overview камера прибита к (0,0) — берём прямые координаты,
      // оборачивая на случай выхода за верх (py мог стать отрицательным).
      cx = wrapInt(this.px, mapW) * tile;
      cy = wrapInt(this.py, mapH) * tile;
    } else {
      // Следящая камера: ближайшая к камере репрезентация через wrap
      const wx = cam.x + wrapDelta(cam.x, this.px, mapW);
      const wy = cam.y + wrapDelta(cam.y, this.py, mapH);
      cx = (wx - cam.x) * tile;
      cy = (wy - cam.y) * tile;
    }

    // Если за пределами экрана — не рисуем (быстрый отсев)
    if (cx < -tile || cx > cam.__viewW + tile || cy < -tile || cy > cam.__viewH + tile) {
      return;
    }

    if (mode === 'overview') {
      // На «далеко» — маленькая красная точка
      const r = Math.max(1.5, tile * 0.6);
      ctx.fillStyle = CONFIG.COLORS.enemyEdge;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    const s = tile;
    const pulse = 0.5 + 0.5 * Math.sin(time * 0.008 + this.gx * 0.3);

    ctx.save();
    ctx.translate(cx, cy);

    // Внешнее свечение
    ctx.shadowBlur  = s * 0.8 * (0.5 + 0.5 * pulse);
    ctx.shadowColor = CONFIG.COLORS.enemyEdge;

    // Ромб-корпус
    ctx.beginPath();
    ctx.moveTo(0,           -s * 0.38);
    ctx.lineTo(s * 0.32,     0);
    ctx.lineTo(0,            s * 0.38);
    ctx.lineTo(-s * 0.32,    0);
    ctx.closePath();
    ctx.fillStyle   = CONFIG.COLORS.enemyFill;
    ctx.fill();
    ctx.lineWidth   = Math.max(1, s * 0.05);
    ctx.strokeStyle = CONFIG.COLORS.enemyEdge;
    ctx.stroke();

    // Глаз-ядро
    ctx.shadowBlur  = s * 0.5;
    ctx.shadowColor = CONFIG.COLORS.enemyCore;
    ctx.beginPath();
    ctx.arc(0, 0, s * (0.09 + 0.02 * pulse), 0, Math.PI * 2);
    ctx.fillStyle   = CONFIG.COLORS.enemyCore;
    ctx.fill();

    ctx.restore();
  }
}


/* ------------------------------------------------------------
   4b. БОНУС
   ------------------------------------------------------------
   Неподвижный объект на карте. При наезде лодкой — активируется.
   Рендерится с учётом wrap, как Enemy.
   ------------------------------------------------------------ */
class PowerUp {
  constructor(gx, gy, type) {
    this.gx = gx; this.gy = gy;
    this.px = gx + 0.5;
    this.py = gy + 0.5;
    this.type = type;
    this.alive = true;
    this.bobT = Math.random() * Math.PI * 2;
  }

  render(ctx, tile, cam, time, mapW, mapH, mode = 'full') {
    let cx, cy;
    if (mode === 'overview') {
      cx = wrapInt(this.px, mapW) * tile;
      cy = wrapInt(this.py, mapH) * tile;
    } else {
      const wx = cam.x + wrapDelta(cam.x, this.px, mapW);
      const wy = cam.y + wrapDelta(cam.y, this.py, mapH);
      cx = (wx - cam.x) * tile;
      cy = (wy - cam.y) * tile;
    }

    if (cx < -tile || cx > cam.__viewW + tile || cy < -tile || cy > cam.__viewH + tile) return;

    if (mode === 'overview') {
      // На «далеко» — маленькая цветная точка по типу бонуса
      const colors = {
        hp:     '#ff3b5c',
        triple: '#00e5ff',
        speed:  '#00ff88',
        shield: '#c060ff',
      };
      ctx.fillStyle = colors[this.type] || '#ffffff';
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1.5, tile * 0.7), 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    const s = tile;
    const pulse = 0.5 + 0.5 * Math.sin(time * 0.005 + this.bobT);
    const bob = Math.sin(time * 0.003 + this.bobT) * s * 0.06;

    const colors = {
      hp:     { fill: '#7a1535', stroke: '#ff3b5c', glow: '#ff3b5c', glyph: '♥' },
      triple: { fill: '#0a4560', stroke: '#00e5ff', glow: '#00e5ff', glyph: '⚡' },
      speed:  { fill: '#0a5030', stroke: '#00ff88', glow: '#00ff88', glyph: '»' },
      shield: { fill: '#3a1560', stroke: '#c060ff', glow: '#c060ff', glyph: '◈' },
    };
    const c = colors[this.type] || colors.hp;

    ctx.save();
    ctx.translate(cx, cy + bob);

    const glowR = s * 0.55;
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, glowR);
    grad.addColorStop(0, c.glow + '99');
    grad.addColorStop(1, c.glow + '00');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, glowR * (0.75 + 0.25 * pulse), 0, Math.PI * 2);
    ctx.fill();

    const r = s * 0.30;
    ctx.shadowBlur = s * 0.7;
    ctx.shadowColor = c.glow;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 2;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = c.fill;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, s * 0.05);
    ctx.strokeStyle = c.stroke;
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.font = `bold ${Math.round(s * 0.34)}px "Courier New", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(c.glyph, 0, s * 0.02);

    ctx.restore();
  }
}


/* ------------------------------------------------------------
   5. СНАРЯД
   ------------------------------------------------------------ */
class Projectile {
  constructor(x, y, vx, vy, maxTravel) {
    this.x = x; this.y = y;
    this.vx = vx; this.vy = vy;
    this.traveled = 0;
    this.maxTravel = maxTravel;
    this.alive = true;
  }
}


/* ------------------------------------------------------------
   6. ЧАСТИЦЫ
   ------------------------------------------------------------ */
class Particles {
  constructor() { this.items = []; }

  clear() { this.items.length = 0; }

  burst(tx, ty, count = 24, palette = ['#ff6b35', '#ffb020']) {
    for (let i = 0; i < count; i++) {
      const a  = Math.random() * Math.PI * 2;
      const sp = 2 + Math.random() * 6;
      const life = 0.5 + Math.random() * 0.5;
      this.items.push({
        x: tx, y: ty,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life, maxLife: life,
        color: palette[(Math.random() * palette.length) | 0],
        size:  0.06 + Math.random() * 0.10,
      });
    }
  }

  update(dt) {
    const s = dt / 1000;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const p = this.items[i];
      p.x += p.vx * s;
      p.y += p.vy * s;
      p.vx *= 0.96;
      p.vy *= 0.96;
      p.life -= s;
      if (p.life <= 0) this.items.splice(i, 1);
    }
  }

  render(ctx, tile, cam) {
    if (!this.items.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.items) {
      const sx = (p.x - cam.x) * tile;
      const sy = (p.y - cam.y) * tile;
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(sx, sy, p.size * tile, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}


/* ------------------------------------------------------------
   6b. ЛОГГЕР
   ------------------------------------------------------------
   Кольцевой буфер на N событий. При L — скачивает .txt.
   Содержимое доступно через window.__game.log.dump() в консоли.
   ------------------------------------------------------------ */
class Logger {
  constructor(capacity = 5000) {
    this.capacity = capacity;
    this.buffer = [];
    this.startTime = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  }

  push(type, msg) {
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const t = Math.round(now - this.startTime);
    this.buffer.push(`[T+${t}ms] ${type}: ${msg}`);
    if (this.buffer.length > this.capacity) {
      this.buffer.splice(0, this.buffer.length - this.capacity);
    }
  }

  dump() {
    return this.buffer.join('\n');
  }

  download() {
    try {
      const text = this.dump();
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.href = url;
      a.download = `oktonavty-log-${ts}.txt`;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        a.remove();
      }, 1000);
    } catch (err) {
      console.error('[logger] download failed', err);
    }
  }
}


/* ------------------------------------------------------------
   7. ИГРА
   ------------------------------------------------------------ */
class Game {
  constructor(canvas, levelIndex = 0) {
    this.canvas = canvas;
    this.ctx    = canvas.getContext('2d', { alpha: false });
    this.levelIndex = levelIndex;

    // Вид (зум): индекс пресета и текущий режим рендера
    this.zoomIdx = 0;
    this._restoreZoomFromStorage();
    this.zoomMode = CONFIG.ZOOM_PRESETS[this.zoomIdx].mode;

    // Изометрия (oblique top-down) — отдельный тумблер, независим от зума
    this.isoMode = false;
    this._restoreIsoFromStorage();

    this.log = new Logger(5000);
    this._hbAccum = 0;

    this.audio = new AudioEngine(CONFIG.AUDIO_VOLUME);
    this.audio.setMusicVolume(CONFIG.MUSIC_VOLUME_DEFAULT);
    this._restoreMutedFromStorage();
    this._restoreMusicMutedFromStorage();
    this._restoreMusicVolumeFromStorage();
    this._bindAudioUnlock();
    this._bindMuteButton();
    this._bindMusicButton();
    this._bindMusicVolumeSlider();
    this._bindZoomButton();
    this._bindIsoButton();

    this.viewTilesW = 12;
    this.viewTilesH = 20;
    this.tile       = 30;
    this.viewW      = 0;
    this.viewH      = 0;

    this.camera = { x: 0, y: 0, __viewW: 0, __viewH: 0 };

    this.lastTime = 0;
    this._lastDt = 16;
    this.elapsed  = 0;

    this.dirStack     = [];
    this.moveCooldown = 0;
    this.autopilot    = false;
    this.tickTimer    = 0;
    this.firing       = false;
    this.fireCooldown = 0;

    this.projectiles = [];
    this.enemies     = [];
    this.powerups    = [];
    this.score       = 0;
    this.elapsedLevel = 0;
    this._lastTimerSec = null;

    this.activeEffects = { triple: 0, speed: 0, shield: 0 };
    this._powerupSpawnTimer = 0;
    this._powerupAutoSpawnEnabled = false;

    this.particles = new Particles();
    this.shake = { time: 0, total: 0, amount: 0 };

    this.state = 'playing';
    this.overlayTimer = null;

    this.map = null;
    this.player = new Player();
    this.player.onArrive = (px, py) => this.onPlayerArrive(px, py);

    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => this.resize());
    window.addEventListener('keydown', e => this.onKey(e, true));
    window.addEventListener('keyup',   e => this.onKey(e, false));
    this.bindTouch();
    this.bindFireButton();

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.audio.unlock();
        if (this.state === 'playing' && this.audio.ctx && !this.audio._musicActive) {
          this.audio.startMusic('level');
        }
      }
    });

    this.resize();
    this.loadLevel(levelIndex);
    console.log(`[oktonavty] Загружено уровней: ${LEVELS.length}`);
    this.updateHud();
    this.updateMuteButton();
    this.updateMusicButton();
    this.updateZoomButton();
    this.updateIsoButton();

    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  /* -------- Аудио -------- */

  _restoreMutedFromStorage() {
    try {
      if (localStorage.getItem('oktonavty-muted') === '1') this.audio.setMuted(true);
    } catch (_) {}
  }

  _restoreMusicMutedFromStorage() {
    try {
      if (localStorage.getItem('oktonavty-music-muted') === '1') this.audio.musicMuted = true;
    } catch (_) {}
  }

  _restoreMusicVolumeFromStorage() {
    try {
      const v = localStorage.getItem('oktonavty-music-vol');
      if (v !== null) {
        const vol = parseFloat(v);
        if (!isNaN(vol)) this.audio.setMusicVolume(vol);
      }
    } catch (_) {}
  }

  _restoreZoomFromStorage() {
    try {
      const v = localStorage.getItem('oktonavty-zoom');
      if (v !== null) {
        const n = parseInt(v, 10);
        if (!isNaN(n) && n >= 0 && n < CONFIG.ZOOM_PRESETS.length) this.zoomIdx = n;
      }
    } catch (_) {}
  }

  _restoreIsoFromStorage() {
    try {
      if (localStorage.getItem('oktonavty-iso') === '1') this.isoMode = true;
    } catch (_) {}
  }

  _bindIsoButton() {
    const btn = document.getElementById('btn-iso');
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      this.audio.unlock();
      this.toggleIso();
    });
  }

  toggleIso() {
    this.isoMode = !this.isoMode;
    try { localStorage.setItem('oktonavty-iso', this.isoMode ? '1' : '0'); } catch (_) {}
    this.audio.uiClick();
    this.updateIsoButton();
  }

  updateIsoButton() {
    const btn = document.getElementById('btn-iso');
    if (!btn) return;
    btn.textContent = '📐';
    btn.classList.toggle('muted', !this.isoMode);
    btn.title = this.isoMode ? 'Изометрия: вкл' : 'Изометрия: выкл';
    btn.setAttribute('aria-label', this.isoMode ? 'Изометрия вкл' : 'Изометрия выкл');
  }

  _bindAudioUnlock() {
    const unlock = () => {
      this.audio.unlock();
      if (this.state === 'playing') this.audio.startMusic('level');
    };
    window.addEventListener('keydown',     unlock, { once: true });
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('touchstart',  unlock, { once: true, passive: true });
  }

  _bindMuteButton() {
    const btn = document.getElementById('btn-mute');
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      this.audio.unlock();
      this.toggleMute();
    });
  }

  _bindMusicButton() {
    const btn = document.getElementById('btn-music');
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      this.audio.unlock();
      this.toggleMusicMute();
    });
  }

  _bindMusicVolumeSlider() {
    const el = document.getElementById('music-volume');
    if (!el) return;
    el.value = Math.round(this.audio.musicVolume * 100);
    el.addEventListener('input', () => {
      const v = parseInt(el.value, 10) / 100;
      this.audio.setMusicVolume(v);
      try { localStorage.setItem('oktonavty-music-vol', String(v)); } catch (_) {}
    });
  }

  _bindZoomButton() {
    const btn = document.getElementById('btn-zoom');
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      this.audio.unlock();
      this.cycleZoom();
    });
  }

  cycleZoom() {
    this.zoomIdx = (this.zoomIdx + 1) % CONFIG.ZOOM_PRESETS.length;
    this.zoomMode = CONFIG.ZOOM_PRESETS[this.zoomIdx].mode;
    try { localStorage.setItem('oktonavty-zoom', String(this.zoomIdx)); } catch (_) {}
    this.audio.uiClick();
    this.resize();
    this._snapCamera();
    this.updateZoomButton();
    this.updateHud();
  }

  updateZoomButton() {
    const btn = document.getElementById('btn-zoom');
    if (!btn) return;
    const preset = CONFIG.ZOOM_PRESETS[this.zoomIdx];
    if (!preset) return;
    btn.textContent = preset.icon;
    btn.title = preset.label;
    btn.setAttribute('aria-label', `Вид: ${preset.label}`);
  }

  toggleMusicMute() {
    const muted = this.audio.toggleMusicMute();
    try { localStorage.setItem('oktonavty-music-muted', muted ? '1' : '0'); } catch (_) {}
    this.updateMusicButton();
    if (!muted) this.audio.uiClick();
  }

  updateMusicButton() {
    const btn = document.getElementById('btn-music');
    if (!btn) return;
    btn.textContent = this.audio.musicMuted ? '🔕' : '🎵';
    btn.classList.toggle('muted', this.audio.musicMuted);
  }

  toggleMute() {
    const muted = this.audio.toggleMute();
    try { localStorage.setItem('oktonavty-muted', muted ? '1' : '0'); } catch (_) {}
    this.updateMuteButton();
    if (!muted) this.audio.uiClick();
  }

  updateMuteButton() {
    const btn = document.getElementById('btn-mute');
    if (!btn) return;
    btn.textContent = this.audio.muted ? '🔇' : '🔊';
    btn.classList.toggle('muted', this.audio.muted);
  }

  /* -------- Уровни и спавн врагов -------- */

  loadLevel(index, spawnX = null, spawnY = null) {
    const level = LEVELS[index];
    if (!level) throw new Error(`Уровень ${index} не найден`);

    this.map = new GameMap(level.map);

    // 1) Ищем стартовую клетку
    let sx, sy;
    if (spawnX !== null && spawnY !== null) {
      sx = wrapInt(Math.floor(spawnX), this.map.width);
      sy = wrapInt(Math.floor(spawnY), this.map.height);
    } else if (level.start) {
      sx = level.start.x;
      sy = level.start.y;
    } else {
      sx = Math.floor(this.map.width / 2);
      sy = Math.floor(this.map.height * 0.85);
    }
    // Безопасный спавн: не стена, не портал и не соседняя с порталом клетка.
    // Предотвращает каскадные переходы между уровнями.
    const safe = findSafeSpawn(this.map, sx, sy, 12) || findFreeCell(this.map, sx, sy, 12);
    if (safe) { sx = safe.x; sy = safe.y; }
    this.player.spawn(sx, sy);

    // 2) Собираем точки спавна врагов:
    //    сначала — все 'E' из карты, затем (если их нет) — автогенерация
    const manualSpawns = this._collectEnemySpawnsFromMap();
    const spawns = manualSpawns.length > 0
      ? manualSpawns
      : this._generateEnemySpawns(sx, sy);

    this.enemies = spawns.map(p => new Enemy(p.x, p.y));

    // 2b) Спавн бонусов: из карты (если есть '*'), иначе автоспавн
    const powerupSpawns = this._collectPowerupSpawnsFromMap();
    this.powerups = powerupSpawns.map(p => new PowerUp(p.x, p.y, this._randomPowerupType()));
    this._powerupAutoSpawnEnabled = powerupSpawns.length === 0;
    this._powerupSpawnTimer = 0;
    // Если автоспавн — сразу кидаем один бонус «на старте», чтобы не скучно
    if (this._powerupAutoSpawnEnabled) {
      this._spawnPowerupIfNeeded();
    }

    // 3) Ресайз под новую карту + камера
    this.resize();
    this._snapCamera();

    // 4) Сброс состояния
    this.dirStack     = [];
    this.moveCooldown = 0;
    this.tickTimer    = 0;
    this.firing       = false;
    this.fireCooldown = 0;
    this.projectiles.length = 0;

    this.elapsedLevel = 0;
    this._lastTimerSec = null;
    this.player.hp = CONFIG.PLAYER_MAX_HP;
    this.player.invulnTimer = 0;

    this.activeEffects = { triple: 0, speed: 0, shield: 0 };

    this.log.push('level.load', `idx=${index} name="${LEVELS[index]?.name || ''}" map=${this.map.width}x${this.map.height} spawn=(${sx},${sy}) enemies=${this.enemies.length} powerups=${this.powerups.length} autoSpawnPU=${this._powerupAutoSpawnEnabled}`);
    this.updateHud();
  }

  /** Читает все 'E' из карты, заменяет их на воду, возвращает координаты. */
  _collectEnemySpawnsFromMap() {
    const out = [];
    const grid = this.map.grid;
    for (let y = 0; y < this.map.height; y++) {
      for (let x = 0; x < this.map.width; x++) {
        if (grid[y][x] === CONFIG.SYMBOLS.ENEMY) {
          out.push({ x, y });
          grid[y][x] = CONFIG.SYMBOLS.WATER;
        }
      }
    }
    return out;
  }

  /** Читает все '*' из карты, заменяет на воду, возвращает координаты. */
  _collectPowerupSpawnsFromMap() {
    const out = [];
    const grid = this.map.grid;
    for (let y = 0; y < this.map.height; y++) {
      for (let x = 0; x < this.map.width; x++) {
        if (grid[y][x] === CONFIG.SYMBOLS.POWERUP) {
          out.push({ x, y });
          grid[y][x] = CONFIG.SYMBOLS.WATER;
        }
      }
    }
    return out;
  }

  _randomPowerupType() {
    const types = CONFIG.POWERUPS.TYPES;
    return types[(Math.random() * types.length) | 0];
  }

  /** Добавляет бонус в случайную свободную клетку, если есть место. */
  _spawnPowerupIfNeeded() {
    let alive = 0;
    for (const pw of this.powerups) if (pw.alive) alive++;
    if (alive >= CONFIG.POWERUPS.MAX_ON_MAP) return;

    const W = this.map.width;
    const H = this.map.height;
    const px = Math.floor(this.player.px);
    const py = Math.floor(this.player.py);
    const safe2 = CONFIG.POWERUPS.SPAWN_SAFE_DIST * CONFIG.POWERUPS.SPAWN_SAFE_DIST;

    const candidates = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (this.map.grid[y][x] !== CONFIG.SYMBOLS.WATER) continue;
        const dx = wrapDelta(px, x, W);
        const dy = wrapDelta(py, y, H);
        if (dx * dx + dy * dy < safe2) continue;
        candidates.push({ x, y });
      }
    }
    if (!candidates.length) return;

    const pick = candidates[(Math.random() * candidates.length) | 0];
    this.powerups.push(new PowerUp(pick.x, pick.y, this._randomPowerupType()));
  }

  /** Случайные точки на воде — не рядом со стартом, в любом месте карты. */
  _generateEnemySpawns(startX, startY) {
    const W = this.map.width;
    const H = this.map.height;
    const candidates = [];

    const safe2 = CONFIG.ENEMY_SAFE_DIST * CONFIG.ENEMY_SAFE_DIST;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (this.map.grid[y][x] !== CONFIG.SYMBOLS.WATER) continue;
        const dx = wrapDelta(startX, x, W);
        const dy = wrapDelta(startY, y, H);
        if (dx * dx + dy * dy < safe2) continue;
        candidates.push({ x, y });
      }
    }

    shuffleInPlace(candidates);

    const count = Math.min(
      candidates.length,
      Math.max(5, Math.min(CONFIG.ENEMY_MAX_COUNT, Math.floor(W * H / CONFIG.ENEMY_DENSITY)))
    );
    return candidates.slice(0, count);
  }

  restart() {
    if (this.overlayTimer) {
      clearTimeout(this.overlayTimer);
      this.overlayTimer = null;
    }
    this.hideOverlay();
    this.particles.clear();
    this.shake.time = 0;
    this.state      = 'playing';
    this.autopilot  = false;
    this.score      = 0;
    this.loadLevel(this.levelIndex);
    this.audio.startMusic('level');
    this.updateHud();
  }

  /* -------- Ресайз -------- */

  resize() {
    const dpr   = Math.min(window.devicePixelRatio || 1, 2);
    const stage = document.getElementById('stage');
    if (!stage) return;

    const availW = stage.clientWidth  - CONFIG.STAGE_MARGIN;
    const availH = stage.clientHeight - CONFIG.STAGE_MARGIN;

    const preset = CONFIG.ZOOM_PRESETS[this.zoomIdx] || CONFIG.ZOOM_PRESETS[0];
    this.zoomMode = preset.mode;

    let tile, viewTilesW, viewTilesH;

    // --- Overview: растягиваем всю карту на весь экран ---
    // Внутреннее разрешение фиксировано (BASE_TILE на тайл), а CSS-размер
    // равен доступной области. Браузер растянет битмап по обеим осям —
    // пропорции исказятся, зато карта займёт весь экран.
    if (preset.mode === 'overview' && this.map) {
      const BASE_TILE = 4;
      const intW = this.map.width  * BASE_TILE;
      const intH = this.map.height * BASE_TILE;

      this.tile       = BASE_TILE;
      this.viewTilesW = this.map.width;
      this.viewTilesH = this.map.height;

      this.canvas.width  = Math.round(intW * dpr);
      this.canvas.height = Math.round(intH * dpr);
      this.canvas.style.width  = Math.max(1, availW) + 'px';
      this.canvas.style.height = Math.max(1, availH) + 'px';

      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      this.viewW = intW;
      this.viewH = intH;

      this.camera.__viewW = intW;
      this.camera.__viewH = intH;
      return;
    }

    // --- Близко / Средне: обычный режим ---
    const targetH = preset.tilesH || CONFIG.TARGET_TILES_H || 20;
    tile = Math.round(availH / targetH);
    tile = Math.max(CONFIG.MIN_TILE, Math.min(CONFIG.MAX_TILE, tile));

    viewTilesW = Math.max(6, Math.floor(availW / tile));
    viewTilesH = Math.max(8, Math.floor(availH / tile));

    const maxW = preset.maxTilesW || CONFIG.MAX_TILES_W;
    if (viewTilesW > maxW) {
      viewTilesW = maxW;
      tile = Math.floor(availW / viewTilesW);
      viewTilesH = Math.max(8, Math.floor(availH / tile));
    }

    this.tile       = tile;
    this.viewTilesW = viewTilesW;
    this.viewTilesH = viewTilesH;

    const cssW = viewTilesW * tile;
    const cssH = viewTilesH * tile;

    this.canvas.style.width  = cssW + 'px';
    this.canvas.style.height = cssH + 'px';
    this.canvas.width  = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);

    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.viewW = cssW;
    this.viewH = cssH;

    this.camera.__viewW = cssW;
    this.camera.__viewH = cssH;
  }

  /**
   * Мгновенно ставит камеру в «правильную» позицию для текущего вида.
   * В overview — камера зафиксирована в (0,0), чтобы вся карта была видна.
   */
  _snapCamera() {
    if (this.zoomMode === 'overview') {
      this.camera.x = 0;
      this.camera.y = 0;
      return;
    }
    if (!this.player) return;
    this.camera.x = this.player.px - this.viewTilesW / 2;
    this.camera.y = this.player.py - this.viewTilesH + CONFIG.BOTTOM_MARGIN;
  }

  /* -------- Ввод -------- */

  onKey(e, down) {
    const key = e.key.toLowerCase();
    if (key === ' ' || key.startsWith('arrow')) e.preventDefault();

    if (down && key === 'r') { if (!e.repeat) this.restart(); return; }
    if (down && key === ' ' && !e.repeat) { this.toggleAutopilot(); return; }
    if (down && key === 'm' && !e.repeat) { this.cycleZoom(); return; }
    if (down && key === 'n' && !e.repeat) { this.toggleMute(); return; }
    if (down && key === 'l' && !e.repeat) { this.log.download(); return; }
    if (down && key === 'i' && !e.repeat) { this.toggleIso(); return; }

    if (key === 'f' || key === 'enter' || key === 'j') {
      e.preventDefault();
      this.firing = down;
      return;
    }

    const dir = this.keyToDir(key);
    if (!dir) return;

    if (down) {
      this.dirStack = this.dirStack.filter(d => d !== dir);
      this.dirStack.push(dir);

      if (!e.repeat && !this.player.isMoving() && this.moveCooldown === 0) {
        if (this.attemptMove(dir)) {
          const mult = this.activeEffects.speed > 0 ? CONFIG.POWERUPS.SPEED_MOVE_MULT : 1;
          this.moveCooldown = CONFIG.INPUT_REPEAT * mult;
          this.tickTimer    = 0;
        }
      }
    } else {
      this.dirStack = this.dirStack.filter(d => d !== dir);
    }
  }

  keyToDir(key) {
    switch (key) {
      case 'arrowup':    case 'w': return 'up';
      case 'arrowdown':  case 's': return 'down';
      case 'arrowleft':  case 'a': return 'left';
      case 'arrowright': case 'd': return 'right';
      default: return null;
    }
  }

  heldDirection() {
    return this.dirStack[this.dirStack.length - 1] || null;
  }

  bindTouch() {
    let tx = 0, ty = 0, tt = 0;
    const THRESHOLD = 24;

    this.canvas.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      tx = t.clientX; ty = t.clientY; tt = performance.now();
    }, { passive: true });

    this.canvas.addEventListener('touchend', (e) => {
      if (e.changedTouches.length !== 1) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - tx;
      const dy = t.clientY - ty;
      const dt = performance.now() - tt;
      const dist = Math.hypot(dx, dy);

      if (dist < THRESHOLD && dt < 300) { this.toggleAutopilot(); return; }
      if (this.state !== 'playing') return;
      if (this.player.isMoving()) return;

      if (Math.abs(dx) > Math.abs(dy)) {
        this.attemptMove(dx > 0 ? 'right' : 'left');
      } else {
        this.attemptMove(dy > 0 ? 'down' : 'up');
      }
    }, { passive: true });
  }

  bindFireButton() {
    const btn = document.getElementById('btn-fire');
    if (!btn) return;

    const start = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.unlock();
      this.firing = true;
      btn.classList.add('firing');
    };
    const stop = (e) => {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      this.firing = false;
      btn.classList.remove('firing');
    };

    btn.addEventListener('pointerdown',   start);
    btn.addEventListener('pointerup',     stop);
    btn.addEventListener('pointercancel', stop);
    btn.addEventListener('pointerleave',  stop);
    btn.addEventListener('contextmenu', e => e.preventDefault());
  }

  toggleAutopilot() {
    if (this.state !== 'playing') return;
    this.autopilot = !this.autopilot;
    this.tickTimer = 0;
    this.audio.uiClick();
    this.updateHud();
  }

  /* -------- Движение игрока -------- */

  attemptMove(dir) {
    if (this.state !== 'playing') return false;
    if (this.player.isMoving()) return false;

    const [dx, dy] = DIR_VECTORS[dir];
    const targetPx = this.player.px + dx;
    const targetPy = this.player.py + dy;

    const tile = this.map.getTileWorld(targetPx, targetPy);
    if (tile === CONFIG.SYMBOLS.WALL) {
      this.log.push('wall.hit', `(${this.player.px.toFixed(2)},${this.player.py.toFixed(2)})→(${targetPx.toFixed(2)},${targetPy.toFixed(2)}) dir=${dir}`);
      this.onCollision(targetPx, targetPy);
      return true;
    }

    // Враг в целевой клетке? — проверяем ВИЗУАЛЬНУЮ позицию (px/py),
    // а не gx/gy: gx/gy у движущегося врага ещё указывает на старую клетку,
    // что давало «ложные» смерти при шаге в покинутую клетку и пропуски
    // реального контакта, когда враг уже «визуально» впереди.
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const edx = wrapDelta(enemy.px, targetPx, this.map.width);
      const edy = wrapDelta(enemy.py, targetPy, this.map.height);
      if (Math.abs(edx) < 0.6 && Math.abs(edy) < 0.6) {
        const dist = Math.hypot(edx, edy);
        this.log.push('coll.move', `target=(${targetPx.toFixed(2)},${targetPy.toFixed(2)}) enemy=(${enemy.px.toFixed(2)},${enemy.py.toFixed(2)}) gx=${enemy.gx},gy=${enemy.gy} dx=${edx.toFixed(2)} dy=${edy.toFixed(2)} dist=${dist.toFixed(2)} moveT=${enemy.moveT.toFixed(2)} invuln=${this.player.invulnTimer.toFixed(0)}ms`);
        this.onCaughtByEnemy(enemy);
        return true;
      }
    }

    const moveMult = this.activeEffects.speed > 0 ? CONFIG.POWERUPS.SPEED_MOVE_MULT : 1;
    this.log.push('move', `(${this.player.px.toFixed(2)},${this.player.py.toFixed(2)})→(${targetPx.toFixed(2)},${targetPy.toFixed(2)}) dir=${dir}`);
    this.player.startMove(dx, dy, CONFIG.MOVE_DURATION * moveMult);
    return true;
  }

  onPlayerArrive(px, py) {
    if (this.map.getTileWorld(px, py) === CONFIG.SYMBOLS.PORTAL) {
      this.onPortalReached(
        wrapInt(Math.floor(px), this.map.width),
        wrapInt(Math.floor(py), this.map.height)
      );
    }
  }

  /* -------- Стрельба -------- */

  fire() {
    if (this.state !== 'playing') return;
    if (this.fireCooldown > 0) return;

    const p = this.player;
    const vy = -CONFIG.PROJECTILE_SPEED;

    if (this.activeEffects.triple > 0) {
      const off = CONFIG.POWERUPS.TRIPLE_OFFSET;
      for (const dx of [-off, 0, off]) {
        this.projectiles.push(new Projectile(
          p.px + dx,
          p.py - 0.4,
          0,
          vy,
          CONFIG.PROJECTILE_MAX_TRAVEL
        ));
      }
    } else {
      this.projectiles.push(new Projectile(
        p.px,
        p.py - 0.4,
        0,
        vy,
        CONFIG.PROJECTILE_MAX_TRAVEL
      ));
    }

    const fireMult = this.activeEffects.speed > 0 ? CONFIG.POWERUPS.SPEED_FIRE_MULT : 1;
    this.fireCooldown = CONFIG.FIRE_COOLDOWN * fireMult;
    this.log.push('fire', `p=(${p.px.toFixed(2)},${p.py.toFixed(2)}) triple=${this.activeEffects.triple > 0 ? 'Y' : 'N'}`);
    this.audio.fire();

    for (let i = 0; i < 4; i++) {
      const a  = -Math.PI / 2 + (Math.random() - 0.5) * 0.8;
      const sp = 2 + Math.random() * 3;
      this.particles.items.push({
        x: p.px, y: p.py - 0.5,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0.15, maxLife: 0.15,
        color: CONFIG.COLORS.bullet,
        size: 0.07 + Math.random() * 0.05,
      });
    }
  }

  updateProjectiles(dt) {
    if (!this.projectiles.length) return;

    const s = dt / 1000;
    const MAX_STEPS = 8;

    for (const p of this.projectiles) {
      if (!p.alive) continue;

      const speed = Math.hypot(p.vx, p.vy);
      const dist  = speed * s;
      const steps = Math.min(MAX_STEPS, Math.max(1, Math.ceil(dist / 0.4)));
      const stepS = s / steps;

      for (let i = 0; i < steps && p.alive; i++) {
        p.x += p.vx * stepS;
        p.y += p.vy * stepS;
        p.traveled += speed * stepS;
        this.checkProjectileCollision(p);
        if (p.traveled > p.maxTravel) p.alive = false;
      }
    }

    this.projectiles = this.projectiles.filter(p => p.alive);
  }

  checkProjectileCollision(p) {
    // Враги — проверяем до стен, т.к. враг «важнее»
    const enemies = this.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;

      // Отсев на wrap-расстоянии (иначе враг на «другом конце» карты
      // визуально рядом, а пуля его не задевает)
      const dx = wrapDelta(e.px, p.x, this.map.width);
      const dy = wrapDelta(e.py, p.y, this.map.height);
      if (Math.abs(dx) >= 2 || Math.abs(dy) >= 2) continue;

      if (Math.abs(dx) < 0.55 && Math.abs(dy) < 0.55) {
        this.log.push('bullet.enemy', `p=(${p.x.toFixed(2)},${p.y.toFixed(2)}) e=(${e.px.toFixed(2)},${e.py.toFixed(2)}) dx=${dx.toFixed(2)} dy=${dy.toFixed(2)}`);
        this.killEnemy(e);
        p.alive = false;
        return;
      }
    }

    // Стены
    const t = this.map.getTileWorld(p.x, p.y);
    if (t === CONFIG.SYMBOLS.WALL) {
      this.log.push('bullet.wall', `p=(${p.x.toFixed(2)},${p.y.toFixed(2)})`);
      this.map.setTileWorld(p.x, p.y, CONFIG.SYMBOLS.WATER);
      this.particles.burst(p.x, p.y, 12, ['#00ffc8', '#eafff6']);
      this.audio.wallHit();
      p.alive = false;
    }
  }

  killEnemy(enemy) {
    if (!enemy.alive) return;
    enemy.alive = false;
    this.score += CONFIG.ENEMY_KILL_SCORE;

    this.log.push('enemy.killed', `pos=(${enemy.px.toFixed(2)},${enemy.py.toFixed(2)}) gx=${enemy.gx},gy=${enemy.gy} score=${this.score}`);

    this.particles.burst(enemy.px, enemy.py, 16, ['#ff3b5c', '#ffb020', '#ffe0e6']);
    this.audio.enemyKilled();

    this.updateHud();
  }

  renderProjectiles(ctx, tile, cam, mode = 'full', mapW = 0, mapH = 0) {
    if (!this.projectiles.length) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const p of this.projectiles) {
      let px = p.x, py = p.y;
      if (mode === 'overview' && mapW > 0 && mapH > 0) {
        px = wrapInt(px, mapW);
        py = wrapInt(py, mapH);
      }
      const sx = (px - cam.x) * tile;
      const sy = (py - cam.y) * tile;

      if (mode === 'overview') {
        // На «далеко» — маленький вертикальный штрих
        const w = Math.max(1, tile * 0.4);
        const h = Math.max(1.5, tile * 0.9);
        ctx.fillStyle = CONFIG.COLORS.bulletCore;
        ctx.fillRect(sx - w / 2, sy - h / 2, w, h);
        continue;
      }

      const trailLen = tile * 0.6;
      const grad = ctx.createLinearGradient(sx, sy, sx, sy + trailLen);
      grad.addColorStop(0, 'rgba(0, 229, 255, 0.85)');
      grad.addColorStop(1, 'rgba(0, 229, 255, 0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth   = Math.max(2, tile * 0.10);
      ctx.lineCap     = 'round';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx, sy + trailLen);
      ctx.stroke();

      ctx.shadowBlur  = tile * 0.6;
      ctx.shadowColor = CONFIG.COLORS.bullet;
      ctx.fillStyle   = CONFIG.COLORS.bulletCore;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(2, tile * 0.08), 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    ctx.restore();
  }

  /* -------- Враги -------- */

  updateEnemies(dt) {
    const mapW = this.map.width;
    const mapH = this.map.height;
    const player = this.player;

    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;

      // Анимация
      enemy.update(dt, mapW, mapH);
      if (enemy.isMoving()) continue;

      // Тик движения
      enemy.stepTimer += dt;
      if (enemy.stepTimer < CONFIG.ENEMY_STEP_INTERVAL) continue;
      enemy.stepTimer = 0;

      const dir = this.chooseEnemyDirection(enemy, player);
      if (!dir) continue;

      // Логируем только «близких» врагов: иначе буфер забьётся за минуту
      const edxLog = wrapDelta(enemy.px, player.px, mapW);
      const edyLog = wrapDelta(enemy.py, player.py, mapH);
      if (Math.abs(edxLog) < 6 && Math.abs(edyLog) < 6) {
        this.log.push('enemy.step', `gx=${enemy.gx},gy=${enemy.gy} pos=(${enemy.px.toFixed(2)},${enemy.py.toFixed(2)}) dir=${dir} dist_to_p=(${edxLog.toFixed(1)},${edyLog.toFixed(1)})`);
      }

      const [dx, dy] = DIR_VECTORS[dir];
      enemy.startMove(dx, dy, mapW, mapH);
    }
  }

  /**
   * Выбор направления: приоритет — по большей дельте (манхэттен + wrap).
   * Если приоритетная ось упирается в стену — пробуем вторую.
   */
  chooseEnemyDirection(enemy, player) {
    const mapW = this.map.width;
    const mapH = this.map.height;

    const dx = wrapDelta(enemy.gx, Math.floor(player.px), mapW);
    const dy = wrapDelta(enemy.gy, Math.floor(player.py), mapH);

    const candidates = [];
    if (Math.abs(dx) >= Math.abs(dy)) {
      if (dx !== 0) candidates.push(dx > 0 ? 'right' : 'left');
      if (dy !== 0) candidates.push(dy > 0 ? 'down' : 'up');
    } else {
      if (dy !== 0) candidates.push(dy > 0 ? 'down' : 'up');
      if (dx !== 0) candidates.push(dx > 0 ? 'right' : 'left');
    }

    for (const dir of candidates) {
      const [ddx, ddy] = DIR_VECTORS[dir];
      const nx = enemy.gx + ddx;
      const ny = enemy.gy + ddy;
      if (this.map.getTileWorld(nx + 0.5, ny + 0.5) === CONFIG.SYMBOLS.WALL) continue;
      return dir;
    }
    return null;
  }

  checkPlayerEnemyCollision() {
    if (this.state !== 'playing') return;
    const px = this.player.px;
    const py = this.player.py;

    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;

      // Wrap-расстояние: игрок и враг визуально рядом через шов карты
      // должны реально сталкиваться
      const dx = wrapDelta(enemy.px, px, this.map.width);
      const dy = wrapDelta(enemy.py, py, this.map.height);
      if (Math.abs(dx) >= 2 || Math.abs(dy) >= 2) continue;

      if (Math.abs(dx) < 0.7 && Math.abs(dy) < 0.7) {
        const dist = Math.hypot(dx, dy);
        this.log.push('coll.walk', `player=(${px.toFixed(2)},${py.toFixed(2)}) enemy=(${enemy.px.toFixed(2)},${enemy.py.toFixed(2)}) dx=${dx.toFixed(2)} dy=${dy.toFixed(2)} dist=${dist.toFixed(2)} moveT=${enemy.moveT.toFixed(2)} hp=${this.player.hp} invuln=${this.player.invulnTimer.toFixed(0)}ms`);
        this.onCaughtByEnemy(enemy);
        return;
      }
    }
  }

  renderEnemies(ctx, tile, cam, time, mode = 'full') {
    if (!this.enemies.length) return;
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      enemy.render(ctx, tile, cam, time, this.map.width, this.map.height, mode);
    }
  }

  _renderEnemiesFiltered(ctx, tile, cam, time, list, mode) {
    for (const enemy of list) {
      if (!enemy.alive) continue;
      enemy.render(ctx, tile, cam, time, this.map.width, this.map.height, mode);
    }
  }

  /* -------- Бонусы -------- */

  checkPlayerPowerupCollision() {
    if (this.state !== 'playing') return;
    const px = this.player.px;
    const py = this.player.py;

    for (const pw of this.powerups) {
      if (!pw.alive) continue;
      // Wrap-расстояние: подбор через шов карты должен срабатывать
      const dx = wrapDelta(pw.px, px, this.map.width);
      const dy = wrapDelta(pw.py, py, this.map.height);
      if (Math.abs(dx) >= 2 || Math.abs(dy) >= 2) continue;
      if (Math.abs(dx) < 0.7 && Math.abs(dy) < 0.7) {
        this.log.push('pu.pickup', `type=${pw.type} pw=(${pw.px.toFixed(2)},${pw.py.toFixed(2)}) player=(${px.toFixed(2)},${py.toFixed(2)}) dx=${dx.toFixed(2)} dy=${dy.toFixed(2)}`);
        this.applyPowerUp(pw);
      }
    }
  }

  applyPowerUp(powerup) {
    if (!powerup.alive) return;
    powerup.alive = false;

    const type = powerup.type;
    this.audio.pickup();

    if (type === 'hp') {
      if (this.player.hp < CONFIG.PLAYER_MAX_HP) {
        this.player.hp++;
        this.particles.burst(powerup.px, powerup.py, 20, ['#ff3b5c', '#ffe0e6']);
      } else {
        this.score += CONFIG.POWERUPS.HP_OVERFLOW_SCORE;
        this.audio.bonusScore();
        this.particles.burst(powerup.px, powerup.py, 16, ['#ffb020', '#ffe0c9']);
      }
    } else if (type === 'triple') {
      this.activeEffects.triple = CONFIG.POWERUPS.DURATION.triple;
      this.particles.burst(powerup.px, powerup.py, 20, ['#00e5ff', '#eaffff']);
    } else if (type === 'speed') {
      this.activeEffects.speed = CONFIG.POWERUPS.DURATION.speed;
      this.particles.burst(powerup.px, powerup.py, 20, ['#00ff88', '#eafff3']);
    } else if (type === 'shield') {
      this.activeEffects.shield = CONFIG.POWERUPS.DURATION.shield;
      this.particles.burst(powerup.px, powerup.py, 20, ['#c060ff', '#ffe0ff']);
    }

    this.updateHud();
  }

  renderPowerups(ctx, tile, cam, time, mode = 'full') {
    if (!this.powerups.length) return;
    for (const pw of this.powerups) {
      if (!pw.alive) continue;
      pw.render(ctx, tile, cam, time, this.map.width, this.map.height, mode);
    }
  }

  /* -------- Смерть / портал / оверлей -------- */

  die(px, py, message) {
    if (this.state !== 'playing') return;
    this.log.push('death', `msg=${message} at=(${px.toFixed(2)},${py.toFixed(2)}) hp=${this.player.hp}`);
    this.state     = 'dead';
    this.autopilot = false;
    this.firing    = false;
    this.projectiles.length = 0;
    this.audio.stopMusic(300);

    const bx = (this.player.px + px) * 0.5;
    const by = (this.player.py + py) * 0.5;
    this.particles.burst(bx, by, 32);

    this.shake.time   = CONFIG.SHAKE_TIME;
    this.shake.total  = CONFIG.SHAKE_TIME;
    this.shake.amount = CONFIG.SHAKE_AMOUNT;

    this.audio.explosion();
    if (navigator.vibrate) navigator.vibrate([40, 30, 80]);

    this.overlayTimer = setTimeout(() => {
      this.showOverlay(message, 'R или тап — рестарт уровня', () => this.restart());
    }, CONFIG.SHAKE_TIME * 0.8);

    this.updateHud();
  }

  onCollision(wallPx, wallPy) {
    this.die(wallPx, wallPy, 'СТОЛКНОВЕНИЕ');
  }

  onCaughtByEnemy(enemy) {
    if (!enemy || !enemy.alive) return false;
    // Сначала наносим урон. Враг умирает ТОЛЬКО если урон прошёл
    // (не было инвульна и не сработал щит). Иначе он проходит сквозь,
    // и через INVULN_TIME инвульна сможет ударить снова — но «фантомных»
    // взрывов и «врагов, исчезающих в никуда» больше не будет.
    const damaged = this.takeDamage(enemy.px, enemy.py);
    if (damaged) {
      enemy.alive = false;
      this.particles.burst(enemy.px, enemy.py, 12, ['#ff3b5c', '#ffb020']);
    }
    return damaged;
  }

  takeDamage(sourceX, sourceY) {
    if (this.state !== 'playing') return false;
    if (this.player.invulnTimer > 0) return false;

    // Щит поглощает удар без потери HP
    if (this.activeEffects.shield > 0) {
      this.player.invulnTimer = 300;
      this.audio.wallHit();
      this.particles.burst(this.player.px, this.player.py, 12, ['#c060ff', '#ffe0ff']);
      this.shake.time   = 150;
      this.shake.total  = 150;
      this.shake.amount = 4;
      return false;
    }

    this.player.hp = Math.max(0, this.player.hp - 1);
    this.player.invulnTimer = CONFIG.INVULN_TIME;

    this.audio.hpLost();
    if (navigator.vibrate) navigator.vibrate(60);

    this.particles.burst(this.player.px, this.player.py, 16, ['#ff3b5c', '#ffb020', '#ffe0e6']);

    this.shake.time   = 250;
    this.shake.total  = 250;
    this.shake.amount = 6;

    // Отбрасывание на 1 клетку от источника удара
    if (!this.player.isMoving()) {
      const dx = this.player.px - sourceX;
      const dy = this.player.py - sourceY;
      let kdx = 0, kdy = 0;
      if (Math.abs(dx) > Math.abs(dy)) {
        if (dx !== 0) kdx = Math.sign(dx);
      } else if (dy !== 0) {
        kdy = Math.sign(dy);
      }
      if (kdx || kdy) {
        const nx = this.player.px + kdx;
        const ny = this.player.py + kdy;
        if (this.map.getTileWorld(nx, ny) !== CONFIG.SYMBOLS.WALL) {
          this.player.startMove(kdx, kdy, CONFIG.MOVE_DURATION);
        }
      }
    }

    this.log.push('hp', `hp=${this.player.hp}/${CONFIG.PLAYER_MAX_HP} src=(${sourceX.toFixed(2)},${sourceY.toFixed(2)})`);

    if (this.player.hp <= 0) {
      this.die(this.player.px, this.player.py, 'ПЕРЕХВАЧЕН');
      return true;
    }

    this.updateHud();
    return true;
  }

  onPortalReached(portalX, portalY) {
    if (this.state !== 'playing') return;

    // Бонус за скорость: +N × оставшиеся секунды
    const remain = Math.max(0, CONFIG.LEVEL_TIME_LIMIT - this.elapsedLevel);
    const speedBonus = Math.floor(remain) * CONFIG.SPEED_BONUS_PER_SEC;
    if (speedBonus > 0) {
      this.score += speedBonus;
      this.audio.bonusScore();
    }

    this.particles.burst(this.player.px, this.player.py, 40, ['#00ffa8', '#eafff6']);
    this.shake.time   = 220;
    this.shake.total  = 220;
    this.shake.amount = 8;
    this.projectiles.length = 0;
    this.firing = false;
    this.autopilot = false;  // сброс на каждом переходе: предотвращает
                              // каскадные переходы, если игрок окажется
                              // рядом со следующим порталом

    this.audio.portal();
    if (navigator.vibrate) navigator.vibrate(20);

    const next = this.levelIndex + 1;
    console.log(`[portal] Уровень ${this.levelIndex + 1}/${LEVELS.length} пройден → ${next < LEVELS.length ? `уровень ${next + 1}` : 'ФИНАЛ'}`);
    this.log.push('portal', `from=${this.levelIndex + 1}/${LEVELS.length} portal=(${portalX},${portalY}) remain=${remain.toFixed(1)}s speedBonus=${speedBonus} score=${this.score}`);

    if (next >= LEVELS.length) {
      const hpBonus = this.player.hp * CONFIG.HP_BONUS_PER;
      if (hpBonus > 0) this.score += hpBonus;
      this.state = 'won';
      this.autopilot = false;
      this.audio.stopMusic(400);
      this.audio.victory();
      this.showOverlay(
        'ВСЕ УРОВНИ ПРОЙДЕНЫ',
        `Счёт: ${this.score}${hpBonus > 0 ? ` (включая +${hpBonus} за HP)` : ''} · R или тап — заново`,
        () => { this.levelIndex = 0; this.score = 0; this.restart(); }
      );
      this.updateHud();
      return;
    }

    this.state = 'transition';

    setTimeout(() => {
      this.levelIndex = next;
      this.loadLevel(next, portalX, portalY);
      this.state = 'playing';
      this.updateHud();
    }, 300);
  }

  /* -------- HUD -------- */

  updateHud() {
    const scoreEl = document.getElementById('hud-score');
    if (scoreEl) scoreEl.textContent = String(this.score);

    const livesEl = document.getElementById('hud-lives');
    if (livesEl) {
      const hp = Math.max(0, this.player.hp);
      const total = CONFIG.PLAYER_MAX_HP;
      let s = '';
      for (let i = 0; i < total; i++) s += i < hp ? '❤' : '🖤';
      livesEl.textContent = s;
      livesEl.classList.toggle('low', hp === 1);
    }

    this._updateEffectsHud();
    this._updateTimerHud();

    const statusEl = document.getElementById('hud-status');
    if (!statusEl) return;

    let mode;
    if (this.state === 'dead')            mode = 'авария';
    else if (this.state === 'won')        mode = 'победа';
    else if (this.state === 'transition') mode = 'переход';
    else if (this.autopilot)              mode = 'авто';
    else                                  mode = 'ручное';

    const name = LEVELS[this.levelIndex]?.name || '';
    const zoomLabel = CONFIG.ZOOM_PRESETS[this.zoomIdx]?.label || '';
    statusEl.textContent = `${name} · ${mode} · ${zoomLabel}`;
  }

  _updateTimerHud() {
    const el = document.getElementById('hud-timer');
    if (!el) return;
    const remain = Math.max(0, CONFIG.LEVEL_TIME_LIMIT - this.elapsedLevel);
    const mm = Math.floor(remain / 60);
    const ss = Math.floor(remain - mm * 60);
    el.textContent = `${mm}:${ss < 10 ? '0' : ''}${ss}`;
    el.classList.toggle('warning', remain <= 10 && this.state === 'playing');
  }

  _updateEffectsHud() {
    const el = document.getElementById('hud-effects');
    if (!el) return;

    const defs = [
      { key: 'triple', cls: 'triple', glyph: '⚡', dur: CONFIG.POWERUPS.DURATION.triple },
      { key: 'speed',  cls: 'speed',  glyph: '»', dur: CONFIG.POWERUPS.DURATION.speed },
      { key: 'shield', cls: 'shield', glyph: '◈', dur: CONFIG.POWERUPS.DURATION.shield },
    ];

    for (const d of defs) {
      const t = this.activeEffects[d.key];
      const exist = el.querySelector(`[data-key="${d.cls}"]`);
      if (t > 0) {
        if (!exist) {
          const span = document.createElement('span');
          span.className = `powerup-effect ${d.cls}`;
          span.dataset.key = d.cls;
          span.innerHTML = `${d.glyph}<i style="width:100%"></i>`;
          el.appendChild(span);
        }
        const bar = el.querySelector(`[data-key="${d.cls}"] i`);
        if (bar) bar.style.width = ((t / d.dur) * 100).toFixed(1) + '%';
      } else if (exist) {
        exist.remove();
      }
    }
  }

  showOverlay(title, subtitle, onClick) {
    const ov = document.getElementById('overlay');
    if (!ov) return;
    ov.innerHTML = `<h2>${title}</h2><p>${subtitle}</p>`;
    ov.classList.remove('hidden');
    ov.onclick = onClick;
  }

  hideOverlay() {
    const ov = document.getElementById('overlay');
    if (!ov) return;
    ov.classList.add('hidden');
    ov.onclick = null;
  }

  /* -------- Камера -------- */

  updateCamera(dt) {
    // Overview: камера прибита к (0,0), видна вся карта целиком
    if (this.zoomMode === 'overview') {
      this.camera.x = 0;
      this.camera.y = 0;
      return;
    }

    const vW = this.viewTilesW;
    const vH = this.viewTilesH;

    this.camera.y = this.player.py - vH + CONFIG.BOTTOM_MARGIN;

    const dzL = vW * CONFIG.H_DEADZONE;
    const dzR = vW - dzL;
    const screenX = this.player.px - this.camera.x;

    let targetX = this.camera.x;
    if (screenX < dzL)      targetX = this.player.px - dzL;
    else if (screenX > dzR) targetX = this.player.px - dzR;

    const lerp = 1 - Math.pow(0.001, dt / 1000);
    this.camera.x += (targetX - this.camera.x) * lerp;
  }

  /* -------- Цикл -------- */

  loop(now) {
    requestAnimationFrame(this.loop);

    const dt = this.lastTime ? Math.min(now - this.lastTime, 100) : 16;
    this.lastTime = now;
    this._lastDt = dt;
    this.elapsed += dt;

    try {
      this.update(dt);
      this.render(this.elapsed);
    } catch (err) {
      console.error('[game loop]', err);
      try { this.log.push('error', String(err && err.message || err)); } catch (_) {}
    }
  }

  update(dt) {
    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);

    this.particles.update(dt);
    if (this.shake.time > 0) this.shake.time = Math.max(0, this.shake.time - dt);

    if (this.state !== 'playing') return;

    // --- Таймер уровня ---
    this.elapsedLevel += dt / 1000;
    if (this.elapsedLevel >= CONFIG.LEVEL_TIME_LIMIT) {
      this.elapsedLevel = CONFIG.LEVEL_TIME_LIMIT;
      this._updateTimerHud();
      this.die(this.player.px, this.player.py, 'ВРЕМЯ ВЫШЛО');
      return;
    }
    const secInt = Math.ceil(CONFIG.LEVEL_TIME_LIMIT - this.elapsedLevel);
    if (secInt !== this._lastTimerSec) {
      this._lastTimerSec = secInt;
      this._updateTimerHud();
      if (secInt > 0 && secInt <= 10) this.audio.timeWarning();
    }

    if (this.firing || (this.autopilot && CONFIG.AUTOFIRE_WITH_AUTOPILOT)) {
      this.fire();
    }

    this.player.update(dt);
    if (this.state !== 'playing') return;

    // --- Тикаем активные эффекты ---
    let effectsChanged = false;
    for (const key of ['triple', 'speed', 'shield']) {
      if (this.activeEffects[key] > 0) {
        this.activeEffects[key] = Math.max(0, this.activeEffects[key] - dt);
        if (this.activeEffects[key] === 0) this.audio.powerupExpired();
        effectsChanged = true;
      }
    }
    if (effectsChanged) this._updateEffectsHud();

    // --- Спавн бонусов по таймеру (если в карте не было '*') ---
    if (this._powerupAutoSpawnEnabled) {
      this._powerupSpawnTimer += dt;
      if (this._powerupSpawnTimer >= CONFIG.POWERUPS.SPAWN_INTERVAL) {
        this._powerupSpawnTimer = 0;
        this._spawnPowerupIfNeeded();
      }
    }

    // Враги обновляются ДО снарядов — попадания проверяются
    // по актуальному положению
    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.checkPlayerEnemyCollision();
    this.checkPlayerPowerupCollision();

    // Чистим мёртвые бонусы
    if (this.powerups.some(pw => !pw.alive)) {
      this.powerups = this.powerups.filter(pw => pw.alive);
    }

    this.moveCooldown = Math.max(0, this.moveCooldown - dt);

    if (!this.player.isMoving()) {
      const dir = this.heldDirection();
      if (dir && this.moveCooldown === 0) {
        if (this.attemptMove(dir)) {
          const mult = this.activeEffects.speed > 0 ? CONFIG.POWERUPS.SPEED_MOVE_MULT : 1;
          this.moveCooldown = CONFIG.INPUT_REPEAT * mult;
          this.tickTimer    = 0;
        }
      } else if (this.autopilot) {
        this.tickTimer += dt;
        if (this.tickTimer >= CONFIG.TICK_INTERVAL) {
          this.tickTimer = 0;
          this.attemptMove('up');
        }
      }
    }

    this._heartbeat(dt);
    this.updateCamera(dt);
  }

  _heartbeat(dt) {
    this._hbAccum += dt;
    if (this._hbAccum < 2000) return;
    this._hbAccum = 0;

    const px = this.player.px;
    const py = this.player.py;
    const W = this.map.width;
    const H = this.map.height;

    let nearest = 'none';
    let bestD2 = Infinity;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      const dx = wrapDelta(e.px, px, W);
      const dy = wrapDelta(e.py, py, H);
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        nearest = `gx${e.gx},gy${e.gy} dx=${dx.toFixed(1)} dy=${dy.toFixed(1)}`;
      }
    }

    const fps = this._lastDt > 0 ? Math.round(1000 / this._lastDt) : 0;
    this.log.push('hb', `p=(${px.toFixed(2)},${py.toFixed(2)}) hp=${this.player.hp} enemies=${this.enemies.length} bullets=${this.projectiles.length} powerups=${this.powerups.length} nearest=${nearest} fps≈${fps}`);
  }

  render(time) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.viewW, this.viewH);

    ctx.save();

    if (this.shake.time > 0) {
      const k = this.shake.time / this.shake.total;
      const amt = this.shake.amount * k * k;
      ctx.translate(
        (Math.random() - 0.5) * amt,
        (Math.random() - 0.5) * amt
      );
    }

    if (this.isoMode && this.zoomMode !== 'overview') {
      this._renderIso(ctx, time);
    } else {
      this._renderFlat(ctx, time);
    }

    ctx.restore();
  }

  _renderFlat(ctx, time) {
    const W = this.map.width;
    const H = this.map.height;
    const cam = this.camera;
    const mode = this.zoomMode;
    const tile = this.tile;

    this.map.render(ctx, tile, time, cam, this.viewTilesW, this.viewTilesH, mode);
    this.renderPowerups(ctx, tile, cam, time, mode);

    if (mode === 'overview') {
      this.renderEnemies(ctx, tile, cam, time, mode);
      if (this.state !== 'dead') {
        this.player.render(ctx, tile, cam, time, mode, W, H);
      }
    } else {
      // Разделяем врагов: близкие (< 1.5 тайла) рисуются ПОВЕРХ лодки,
      // чтобы «невидимый» удар был визуально виден.
      const closeEnemies = [];
      const farEnemies = [];
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const dx = wrapDelta(this.player.px, e.px, W);
        const dy = wrapDelta(this.player.py, e.py, H);
        if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5) closeEnemies.push(e);
        else farEnemies.push(e);
      }

      this._renderEnemiesFiltered(ctx, tile, cam, time, farEnemies, mode);

      if (this.state !== 'dead') {
        this.player.render(ctx, tile, cam, time, mode, W, H);
      }

      if (closeEnemies.length) {
        ctx.save();
        ctx.globalAlpha = 0.9;
        this._renderEnemiesFiltered(ctx, tile, cam, time, closeEnemies, mode);
        ctx.restore();
      }
    }

    this.renderProjectiles(ctx, tile, cam, mode, W, H);

    if (mode !== 'overview') {
      this.particles.render(ctx, tile, cam);
    }
  }

  _drawUnitShadow(ctx, cx, cy, tile) {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + tile * 0.15, tile * 0.35, tile * 0.14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Изометрический рендер (oblique top-down).
   * Построчный обход сверху вниз: стены строки → юниты строки (сортировка по x)
   * → портал. Пули и частицы — поверх всего.
   */
  _renderIso(ctx, time) {
    const tile = this.tile;
    const cam = this.camera;
    const W = this.map.width;
    const H = this.map.height;
    const mode = this.zoomMode;
    const H_WALL = tile * 0.75;
    const H_UNIT = tile * 0.15;

    const camX = Math.floor(cam.x);
    const camY = Math.floor(cam.y);
    const fracX = cam.x - camX;
    const fracY = cam.y - camY;
    const xLimit = Math.min(this.viewTilesW + 1, W);
    const yLimit = Math.min(this.viewTilesH + 1, H);

    // --- Фон и сетка (пол) ---
    ctx.fillStyle = CONFIG.COLORS.water;
    ctx.fillRect(0, 0, xLimit * tile, (yLimit + 1) * tile);

    ctx.strokeStyle = CONFIG.COLORS.waterGrid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= xLimit; i++) {
      const px = (i - fracX) * tile;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, (yLimit + 1) * tile);
    }
    for (let i = 0; i <= yLimit + 1; i++) {
      const py = (i - fracY) * tile;
      ctx.moveTo(0, py);
      ctx.lineTo(xLimit * tile, py);
    }
    ctx.stroke();

    // --- Построчный обход ---
    // Строки: от -1 (для стен, чьи «головы» заходят сверху) до yLimit+1.
    // ВАЖНО: wy = camY + sy может быть отрицательным или > H. Строка юнита
    // сравнивается через wrapInt с тем же wrapInt(wy, H) — иначе после
    // перехода игрока через шов карты юниты перестают рисоваться (это был
    // баг «лодка исчезает»).
    for (let sy = -1; sy <= yLimit + 1; sy++) {
      const wy = camY + sy;
      const wyW = wrapInt(wy, H);
      const screenY = (sy - fracY) * tile;

      // 1) Стены на этой строке
      for (let sx = 0; sx < xLimit; sx++) {
        const wx = camX + sx;
        const ch = this.map.grid[wyW][wrapInt(wx, W)];
        if (ch !== CONFIG.SYMBOLS.WALL) continue;
        const screenX = (sx - fracX) * tile;
        this.map._drawWallIso(ctx, screenX, screenY, tile, H_WALL, mode);
      }

      // 2) Портал и юниты — только для видимых строк
      if (sy < 0 || sy > yLimit) continue;

      // Портал — на полу
      for (let sx = 0; sx < xLimit; sx++) {
        const wx = camX + sx;
        const ch = this.map.grid[wyW][wrapInt(wx, W)];
        if (ch === CONFIG.SYMBOLS.PORTAL) {
          const screenX = (sx - fracX) * tile;
          this.map._drawPortal(ctx, screenX, screenY, tile, time, mode);
        }
      }

      // Юниты этой строки (сортировка по x — правые позже)
      const rowEntities = [];

      if (this.state !== 'dead') {
        const pRow = wrapInt(Math.floor(this.player.py), H);
        if (pRow === wyW) {
          rowEntities.push({ kind: 'player', x: this.player.px });
        }
      }
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (wrapInt(Math.floor(e.py), H) !== wyW) continue;
        rowEntities.push({ kind: 'enemy', obj: e, x: e.px });
      }
      for (const pw of this.powerups) {
        if (!pw.alive) continue;
        if (wrapInt(Math.floor(pw.py), H) !== wyW) continue;
        rowEntities.push({ kind: 'pu', obj: pw, x: pw.px });
      }
      if (!rowEntities.length) continue;

      rowEntities.sort((a, b) => a.x - b.x);

      for (const ent of rowEntities) {
        if (ent.kind === 'player') {
          const wx = cam.x + wrapDelta(cam.x, this.player.px, W);
          const wyS = cam.y + wrapDelta(cam.y, this.player.py, H);
          const cx = (wx - cam.x) * tile;
          const cy = (wyS - cam.y) * tile;
          this._drawUnitShadow(ctx, cx, cy, tile);
          ctx.save();
          ctx.translate(0, -H_UNIT);
          this.player.render(ctx, tile, cam, time, mode, W, H);
          ctx.restore();
        } else if (ent.kind === 'enemy') {
          const e = ent.obj;
          const wx = cam.x + wrapDelta(cam.x, e.px, W);
          const wyS = cam.y + wrapDelta(cam.y, e.py, H);
          const cx = (wx - cam.x) * tile;
          const cy = (wyS - cam.y) * tile;
          this._drawUnitShadow(ctx, cx, cy, tile);
          ctx.save();
          ctx.translate(0, -H_UNIT);
          e.render(ctx, tile, cam, time, W, H, mode);
          ctx.restore();
        } else if (ent.kind === 'pu') {
          const pw = ent.obj;
          const wx = cam.x + wrapDelta(cam.x, pw.px, W);
          const wyS = cam.y + wrapDelta(cam.y, pw.py, H);
          const cx = (wx - cam.x) * tile;
          const cy = (wyS - cam.y) * tile;
          this._drawUnitShadow(ctx, cx, cy, tile);
          ctx.save();
          ctx.translate(0, -H_UNIT);
          pw.render(ctx, tile, cam, time, W, H, mode);
          ctx.restore();
        }
      }
    }

    // Пули и частицы — поверх всего
    this.renderProjectiles(ctx, tile, cam, mode, W, H);
    this.particles.render(ctx, tile, cam);
  }
}


/* ------------------------------------------------------------
   8. ТОЧКА ВХОДА
   ------------------------------------------------------------ */
window.addEventListener('DOMContentLoaded', () => {
  const canvas = document.getElementById('game');
  const game   = new Game(canvas, 0);
  window.__game = game;

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('sw.js')
        .catch(err => console.warn('[PWA] SW не зарегистрирован:', err));
    });
  }
});