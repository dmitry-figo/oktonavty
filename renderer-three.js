/* ============================================================
   ОКТОНАВТЫ — Three.js рендерер (Этап 1 + минимальные юниты).
   Настоящая 3D-сцена: изометрическая OrthographicCamera,
   InstancedMesh для стен, простые Mesh для юнитов.

   Подключается как ES-модуль через importmap. Экспортирует
   window.ThreeRenderer, чтобы обычный (не модульный) main.js
   мог лениво инициализировать его при первом включении
   3D-режима.

   Структура данных остаётся прежней: game.map.grid (символы),
   game.player.px/py (мировые координаты), game.enemies,
   game.powerups, game.projectiles. Рендерер только читает.
   ============================================================ */

import * as THREE from 'three';

const COLORS = {
  bg:         0x040a12,
  fog:        0x040a12,
  floor:      0x08141d,
  grid:       0x00ffc8,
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
    this.renderer.shadowMap.enabled = false; // Этап 1 — без теней (производительность)

    // --- Scene ---
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(COLORS.bg);
    this.scene.fog = new THREE.Fog(COLORS.fog, 18, 55);

    // --- Camera (изометрия ~35.26°) ---
    // Ortho: масштаб = 1 клетка ≈ 1 юнит мира.
    this.ISO_DIST = 25;
    this.VIEW_TILES = 22;     // тайлов по вертикали экрана
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
    this.camera.position.set(this.ISO_DIST, this.ISO_DIST, this.ISO_DIST);

    // --- Lights ---
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const sun = new THREE.DirectionalLight(0xffffff, 0.75);
    sun.position.set(8, 20, 6);
    this.scene.add(sun);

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
    this.grid.material.opacity = 0.08;
    this.grid.material.transparent = true;
    this.grid.position.y = 0;
    this.scene.add(this.grid);

    // --- Walls: InstancedMesh ---
    // Один BoxGeometry на все стены = один draw call.
    // Размер = 1×1×1, ставим центр на (wx+0.5, 0.5, wy+0.5).
    const wallGeo = new THREE.BoxGeometry(1, 1, 1);
    const wallMat = new THREE.MeshStandardMaterial({
      color: COLORS.wallTop,
      emissive: COLORS.wallEmissive,
      emissiveIntensity: 0.15,
      roughness: 0.85,
      metalness: 0.1,
    });
    this.wallsMesh = new THREE.InstancedMesh(wallGeo, wallMat, 4096);
    this.wallsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wallsMesh.count = 0;
    this.scene.add(this.wallsMesh);

    this._wallIndex = new Map();  // "wx,wy" → instanceIdx

    // --- Player ---
    const playerGeo = new THREE.ConeGeometry(0.4, 0.9, 6);
    const playerMat = new THREE.MeshStandardMaterial({
      color: COLORS.boat,
      emissive: COLORS.boatJet,
      emissiveIntensity: 0.25,
      roughness: 0.5,
    });
    this.playerMesh = new THREE.Mesh(playerGeo, playerMat);
    this.playerMesh.rotation.y = -Math.PI / 4;  // нос в мир-«вверх»
    this.scene.add(this.playerMesh);

    // --- Enemy pool ---
    const enemyGeo = new THREE.OctahedronGeometry(0.4, 0);
    const enemyMat = new THREE.MeshStandardMaterial({
      color: COLORS.enemy,
      emissive: COLORS.enemyEmissive,
      emissiveIntensity: 0.35,
      roughness: 0.6,
    });
    this.enemyPool = [];
    for (let i = 0; i < MAX_ENEMIES; i++) {
      const m = new THREE.Mesh(enemyGeo, enemyMat);
      m.visible = false;
      this.scene.add(m);
      this.enemyPool.push(m);
    }

    // --- PowerUp pool ---
    const puGeo = new THREE.IcosahedronGeometry(0.32, 0);
    this.puPool = [];
    const puColors = {
      hp: COLORS.puHp, triple: COLORS.puTriple,
      speed: COLORS.puSpeed, shield: COLORS.puShield,
    };
    for (let i = 0; i < MAX_POWERUPS; i++) {
      const m = new THREE.Mesh(
        puGeo,
        new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.6 })
      );
      m.visible = false;
      this.scene.add(m);
      this.puPool.push(m);
    }
    this._puColors = puColors;

    // --- Bullet pool ---
    const bulletGeo = new THREE.SphereGeometry(0.14, 8, 6);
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

    // Ortho-фрустум: хотим, чтобы по вертикали было ~VIEW_TILES клеток.
    // aspect учитываем, чтобы горизонталь не «схлопывалась».
    const aspect = w / h;
    const halfH = this.VIEW_TILES / 2;
    const halfW = halfH * aspect;
    this.camera.left   = -halfW;
    this.camera.right  =  halfW;
    this.camera.top    =  halfH;
    this.camera.bottom = -halfH;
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
    // Центр камеры — позиция игрока (wrap для читаемости).
    const px = p.px;
    const py = p.py;
    this.camera.position.set(px + this.ISO_DIST, this.ISO_DIST, py + this.ISO_DIST);
    this.camera.lookAt(px, 0, py);
    // Сетка/пол «следуют» за игроком, чтобы плоскость всегда была под ним.
    this.floor.position.x = px;
    this.floor.position.z = py;
    this.grid.position.x  = Math.floor(px) + 0.5;
    this.grid.position.z  = Math.floor(py) + 0.5;
  }

  _updatePlayer(time) {
    const p = this.game.player;
    const blink = p.invulnTimer > 0 && Math.floor(time / 80) % 2 === 0;
    this.playerMesh.position.set(p.px, 0.45, p.py);
    this.playerMesh.visible = !blink;
    // Плавный «поворот» носа к направлению движения (не критично, но живо)
    if (p.isMoving && p.isMoving()) {
      const dx = p.targetPx - p.px;
      const dy = p.targetPy - p.py;
      if (Math.abs(dx) + Math.abs(dy) > 0.01) {
        // Конус смотрит в +Z при rotation.y = 0; выравниваем по (dx, dy).
        this.playerMesh.rotation.y = Math.atan2(dx, dy);
      }
    }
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
      m.position.set(wpx, 0.45, wpy);
      m.rotation.y = (i * 0.7);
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
      const bob = Math.sin(time * 0.003 + i) * 0.12;
      m.position.set(wpx, 0.45 + bob, wpy);
      m.rotation.y = time * 0.002 + i;
      const col = this._puColors[pw.type] || 0xffffff;
      m.material.color.setHex(col);
      m.material.emissive.setHex(col);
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
      m.position.set(wpx, 0.5, wpy);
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
