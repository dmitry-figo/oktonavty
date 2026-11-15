/* ============================================================
   ОКТОНАВТЫ — Three.js рендерер (Этап 2: Перспектива + Спрайты).
   Настоящая 3D-сцена: PerspectiveCamera позади игрока (вид
   вертикального скроллера), InstancedMesh для стен,
   CanvasTexture-спрайты для юнитов (сохраняют 2D-стиль).
   ============================================================ */

import * as THREE from 'three';

const COLORS = {
  bg:         0x06121c,
  fog:        0x06121c,
  floor:      0x0a1a26,
  grid:       0x00e5ff,
  wallTop:    0x255273,
  wallSide:   0x0a1822,
  wallEmissive: 0x00ffc8,
  boat:       0xffb020,
  boatJet:    0x00e5ff,
  enemy:      0xa01030,
  enemyEmissive: 0xff3b5c,
  bullet:     0x00e5ff,
  portal:     0x00ffa8,
  puHp:       0xff3b5c,
  puTriple:   0x00e5ff,
  puSpeed:    0x00ff88,
  puShield:   0xc060ff,
};

const MAX_ENEMIES  = 64;
const MAX_POWERUPS = 16;
const MAX_BULLETS  = 64;

class ThreeRenderer {
  constructor(game, canvas) {
    this.game = game;
    this.canvas = canvas;

    // --- Renderer ---
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(COLORS.bg, 1);

    // --- Scene ---
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(COLORS.bg);
    // Туман подальше, чтобы стены не сливались в кашу
    this.scene.fog = new THREE.Fog(COLORS.fog, 20, 60);

    // --- Camera (Перспектива вертикального скроллера) ---
    this.VIEW_TILES = 18;     // условно тайлов по вертикали экрана
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 200);
    // Камера будет позиционироваться в _updateCamera()

    // --- Lights ---
    // Более яркое окружение, чтобы вытащить из темноты
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.2));
    
    // Направленный свет (солнце) сверху-слева
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(15, 25, 10);
    this.scene.add(sun);

    // Цветной контровой свет сзади для неона
    const rim = new THREE.DirectionalLight(0x00ffc8, 0.8);
    rim.position.set(-10, 10, -20);
    this.scene.add(rim);

    // --- Floor ---
    // Плоскость размером с весь мир; для 3D-режима мир «бесконечный»,
    // но плоскость пере-позиционируется под игрока каждый кадр, чтобы
    // не уходить за края. Сетка — GridHelper (одна линия на клетку).
    const floorGeo = new THREE.PlaneGeometry(200, 200);
    const floorMat = new THREE.MeshBasicMaterial({ color: COLORS.floor });
    this.floor = new THREE.Mesh(floorGeo, floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.01;
    this.scene.add(this.floor);

    this.grid = new THREE.GridHelper(200, 200, COLORS.grid, COLORS.grid);
    this.grid.material.opacity = 0.12;
    this.grid.material.transparent = true;
    this.grid.position.y = 0;
    this.scene.add(this.grid);

    // --- Walls: InstancedMesh ---
    // Делаем стены выше (высота 1.5), чтобы они выглядели как блоки/каньон
    const wallGeo = new THREE.BoxGeometry(1, 1.5, 1);
    const wallMat = new THREE.MeshStandardMaterial({
      color: COLORS.wallTop,
      emissive: COLORS.wallEmissive,
      emissiveIntensity: 0.3,
      roughness: 0.7,
      metalness: 0.2,
    });
    this.wallsMesh = new THREE.InstancedMesh(wallGeo, wallMat, 4096);
    this.wallsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wallsMesh.count = 0;
    this.scene.add(this.wallsMesh);

    this._wallIndex = new Map();  // "wx,wy" → instanceIdx

    // --- Sprite generation helpers ---
    // Заменяем примитивы на Canvas-спрайты, чтобы сохранить стиль 2D-игры.
    const _makeSprite = (tex, size) => {
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(size, size, 1);
      return sprite;
    };

    const _genTexture = (drawFn) => {
      const c = document.createElement('canvas');
      c.width = 64; c.height = 64;
      const ctx = c.getContext('2d');
      // Отрисовка 2D-спрайта через родные методы
      drawFn(ctx, 64);
      const tex = new THREE.CanvasTexture(c);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      return tex;
    };

    const playerTex = _genTexture((ctx, tile) => {
      const p = game.player;
      p.render(ctx, tile, { x: p.px, y: p.py, __viewW: 999, __viewH: 999 }, 0, 'full', 0, 0);
    });
    this.playerSprite = _makeSprite(playerTex, 1.2);
    this.scene.add(this.playerSprite);

    // --- Enemy pool ---
    const enemyTex = _genTexture((ctx, tile) => {
      const e = { px: 0, py: 0, gx: 0, moveT: 1, isMoving: () => false };
      // Используем родной Enemy.render (он есть в window или глобальной области)
      // Но он ожидает контекст игры. Проще нарисовать ромб вручную или вызвать через фиктивный объект.
      // Для простоты используем родной Enemy из main.js через window.__game
      const realEnemy = window.__game.enemies[0];
      if (realEnemy) {
        realEnemy.render(ctx, tile, { x: 0, y: 0, __viewW: 999, __viewH: 999 }, 0, 0, 0, 'full');
      } else {
        // Fallback, если врагов нет
        ctx.fillStyle = COLORS.enemy;
        ctx.beginPath();
        ctx.moveTo(32, 8); ctx.lineTo(56, 32); ctx.lineTo(32, 56); ctx.lineTo(8, 32);
        ctx.fill();
      }
    });
    this.enemyPool = [];
    for (let i = 0; i < MAX_ENEMIES; i++) {
      const m = _makeSprite(enemyTex, 1.0);
      m.visible = false;
      this.scene.add(m);
      this.enemyPool.push(m);
    }

    // --- PowerUp pool ---
    // Генерируем 4 текстуры под каждый тип бонуса
    this.puTextures = {};
    const puColors = { hp: '#ff3b5c', triple: '#00e5ff', speed: '#00ff88', shield: '#c060ff' };
    for (const [type, col] of Object.entries(puColors)) {
      this.puTextures[type] = _genTexture((ctx, tile) => {
        const pw = { px: 0, py: 0, type: type, bobT: 0, alive: true };
        // Рисуем как в main.js -> PowerUp.render
        const realPw = window.__game.powerups.find(p => p.type === type);
        if (realPw) {
          realPw.render(ctx, tile, { x: 0, y: 0, __viewW: 999, __viewH: 999 }, 0, 0, 0, 'full');
        } else {
          // Fallback — просто светящийся шестиугольник
          const grad = ctx.createRadialGradient(32,32,0,32,32,24);
          grad.addColorStop(0, col + '99'); grad.addColorStop(1, col + '00');
          ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(32,32,24,0,Math.PI*2); ctx.fill();
          ctx.fillStyle = col; ctx.beginPath(); ctx.arc(32,32,10,0,Math.PI*2); ctx.fill();
        }
      });
    }

    this.puPool = [];
    for (let i = 0; i < MAX_POWERUPS; i++) {
      const m = _makeSprite(this.puTextures.hp, 0.8);
      m.visible = false;
      this.scene.add(m);
      this.puPool.push(m);
    }

    // --- Bullet pool (маленькие светящиеся сферы) ---
    const bulletGeo = new THREE.SphereGeometry(0.15, 8, 6);
    const bulletMat = new THREE.MeshBasicMaterial({ color: COLORS.bullet });
    this.bulletPool = [];
    for (let i = 0; i < MAX_BULLETS; i++) {
      const m = new THREE.Mesh(bulletGeo, bulletMat);
      m.visible = false;
      this.scene.add(m);
      this.bulletPool.push(m);
    }

    // --- Initial sizing ---
    this.resize();

    // Первая сборка стен и синхронизация с текущим уровнем.
    this._rebuildWalls();
  }

  /* -------- Sizing -------- */

  resize() {
    const stage = document.getElementById('stage');
    if (!stage) return;
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (w <= 0 || h <= 0) return;

    this.renderer.setSize(w, h, false);
    this.viewW = w;
    this.viewH = h;

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /* -------- Walls -------- */

  _rebuildWalls() {
    const game = this.game;
    if (!game.map) return;
    const W = game.map.width;
    const H = game.map.height;
    const grid = game.map.grid;

    this._wallIndex.clear();
    const dummy = new THREE.Object3D();
    let n = 0;

    for (let wy = 0; wy < H; wy++) {
      for (let wx = 0; wx < W; wx++) {
        if (grid[wy][wx] !== '#') continue;
        if (n >= this.wallsMesh.instanceMatrix.count) break;

        dummy.position.set(wx + 0.5, 0.5, wy + 0.5);
        dummy.updateMatrix();
        this.wallsMesh.setMatrixAt(n, dummy.matrix);
        this._wallIndex.set(`${wx},${wy}`, n);
        n++;
      }
    }

    this.wallsMesh.count = n;
    this.wallsMesh.instanceMatrix.needsUpdate = true;
  }

  /** Вызывается из Game после разрушения стены (bullet.wall). */
  updateWall(wx, wy) {
    // Простое решение: полностью пересобрать walls mesh раз в выстрел —
    // это дёшево (сотни инстансов, ~1ms). Оптимизация: точечно спрятать
    // одну instance (scale 0) по индексу.
    const key = `${Math.floor(wx)},${Math.floor(wy)}`;
    const idx = this._wallIndex.get(key);
    if (idx !== undefined) {
      // «Спрятать» инстанс: масштаб в 0
      const dummy = new THREE.Object3D();
      dummy.position.set(0, -9999, 0);
      dummy.updateMatrix();
      this.wallsMesh.setMatrixAt(idx, dummy.matrix);
      this.wallsMesh.instanceMatrix.needsUpdate = true;
      this._wallIndex.delete(key);
    }
  }

  /* -------- Per-frame sync -------- */

  _updateCamera() {
    const p = this.game.player;
    const px = p.px;
    const py = p.py;

    // Перспективная камера: позади и сверху. Смотрит вперёд.
    // Игрок находится в центре нижней трети экрана.
    const camTargetX = px;
    const camTargetY = 12;
    const camTargetZ = py + 14;

    // Плавное следование (lerp), чтобы не было резких рывков при шагах
    this.camera.position.x += (camTargetX - this.camera.position.x) * 0.15;
    this.camera.position.y += (camTargetY - this.camera.position.y) * 0.15;
    this.camera.position.z += (camTargetZ - this.camera.position.z) * 0.15;

    // Смотрим чуть выше и вперёд игрока
    this.camera.lookAt(px, 0, py - 5);

    // Сетка/пол «следуют» за игроком
    this.floor.position.x = px;
    this.floor.position.z = py;
    this.grid.position.x  = Math.floor(px) + 0.5;
    this.grid.position.z  = Math.floor(py) + 0.5;
  }

  _updatePlayer(time) {
    const p = this.game.player;
    const blink = p.invulnTimer > 0 && Math.floor(time / 80) % 2 === 0;
    
    // Спрайт парит над полом на высоте 0.6
    this.playerSprite.position.set(p.px, 0.6, p.py);
    this.playerSprite.visible = !blink;
    // Спрайт всегда смотрит на камеру, поэтому его не нужно вращать по Y.
  }

  _updateEnemies() {
    const game = this.game;
    let i = 0;
    for (const e of game.enemies) {
      if (!e.alive) continue;
      if (i >= MAX_ENEMIES) break;
      const m = this.enemyPool[i];
      // Wrap относительно игрока: рисуем врага на «правильной» стороне шва.
      const wpx = game.player.px + wrapDelta(game.player.px, e.px, game.map.width);
      const wpy = game.player.py + wrapDelta(game.player.py, e.py, game.map.height);
      m.position.set(wpx, 0.6, wpy);
      m.visible = true;
      i++;
    }
    for (let j = i; j < MAX_ENEMIES; j++) {
      this.enemyPool[j].visible = false;
    }
  }

  _updatePowerups(time) {
    const game = this.game;
    let i = 0;
    for (const pw of game.powerups) {
      if (!pw.alive) continue;
      if (i >= MAX_POWERUPS) break;
      const m = this.puPool[i];
      const wpx = game.player.px + wrapDelta(game.player.px, pw.px, game.map.width);
      const wpy = game.player.py + wrapDelta(game.player.py, pw.py, game.map.height);
      const bob = Math.sin(time * 0.003 + i) * 0.15;
      m.position.set(wpx, 0.6 + bob, wpy);
      
      // Меняем текстуру на нужный бонус
      const tex = this.puTextures[pw.type] || this.puTextures.hp;
      if (m.material.map !== tex) {
        m.material.map = tex;
        m.material.needsUpdate = true;
      }
      m.visible = true;
      i++;
    }
    for (let j = i; j < MAX_POWERUPS; j++) {
      this.puPool[j].visible = false;
    }
  }

  _updateBullets() {
    const game = this.game;
    let i = 0;
    for (const p of game.projectiles) {
      if (!p.alive) continue;
      if (i >= MAX_BULLETS) break;
      const m = this.bulletPool[i];
      const wpx = game.player.px + wrapDelta(game.player.px, p.x, game.map.width);
      const wpy = game.player.py + wrapDelta(game.player.py, p.y, game.map.height);
      m.position.set(wpx, 0.6, wpy);
      m.visible = true;
      i++;
    }
    for (let j = i; j < MAX_BULLETS; j++) {
      this.bulletPool[j].visible = false;
    }
  }

  /* -------- Public render -------- */

  render(time) {
    this._updateCamera();
    this._updatePlayer(time);
    this._updateEnemies();
    this._updatePowerups(time);
    this._updateBullets();
    this.renderer.render(this.scene, this.camera);
  }
}

// Экспорт для доступа из обычного скрипта (main.js — не модуль).
window.ThreeRenderer = ThreeRenderer;

// Утилита (main.js её тоже использует, но на случай изоляции модуля).
function wrapDelta(from, to, size) {
  if (size <= 0) return 0;
  let d = (to - from) % size;
  if (d >  size / 2) d -= size;
  else if (d < -size / 2) d += size;
  return d;
}
