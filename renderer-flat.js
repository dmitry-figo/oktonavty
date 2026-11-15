'use strict';

/* ============================================================
   ОКТОНАВТЫ — плоский (top-down) рендерер.
   Отвечает за отрисовку карты, юнитов, пуль и частиц
   в режиме «близко / средне / карта».
   ============================================================ */

class FlatRenderer {
  constructor(game) {
    this.game = game;
  }

  render(ctx, time) {
    const game = this.game;
    const W = game.map.width;
    const H = game.map.height;
    const cam = game.camera;
    const mode = game.zoomMode;
    const tile = game.tile;

    this._drawMap(ctx, tile, time, cam, game.viewTilesW, game.viewTilesH, mode);
    this._renderPowerups(ctx, tile, cam, time, mode);

    if (mode === 'overview') {
      this._renderEnemies(ctx, tile, cam, time, mode);
      if (game.state !== 'dead') {
        game.player.render(ctx, tile, cam, time, mode, W, H);
      }
    } else {
      // Близкие враги (< 1.5 тайла) — поверх игрока, чтобы «невидимый» удар
      // был виден; дальние — под игроком.
      const closeEnemies = [];
      const farEnemies = [];
      for (const e of game.enemies) {
        if (!e.alive) continue;
        const dx = wrapDelta(game.player.px, e.px, W);
        const dy = wrapDelta(game.player.py, e.py, H);
        if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5) closeEnemies.push(e);
        else farEnemies.push(e);
      }

      this._renderEnemiesFiltered(ctx, tile, cam, time, farEnemies, mode);

      if (game.state !== 'dead') {
        game.player.render(ctx, tile, cam, time, mode, W, H);
      }

      if (closeEnemies.length) {
        ctx.save();
        ctx.globalAlpha = 0.9;
        this._renderEnemiesFiltered(ctx, tile, cam, time, closeEnemies, mode);
        ctx.restore();
      }
    }

    this._renderProjectiles(ctx, tile, cam, mode, W, H);

    if (mode !== 'overview') {
      game.particles.render(ctx, tile, cam);
    }
  }

  _drawMap(ctx, tile, time, cam, viewTilesW, viewTilesH, mode) {
    const map = this.game.map;
    const camX  = Math.floor(cam.x);
    const camY  = Math.floor(cam.y);
    const fracX = cam.x - camX;
    const fracY = cam.y - camY;

    const xLimit = Math.min(viewTilesW + 1, map.width);
    const yLimit = Math.min(viewTilesH + 1, map.height);
    const isOverview = (mode === 'overview');

    ctx.fillStyle = CONFIG.COLORS.water;
    ctx.fillRect(0, 0, xLimit * tile, yLimit * tile);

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
        const ch = map.grid[wrapInt(wy, map.height)][wrapInt(wx, map.width)];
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
      ctx.fillStyle = CONFIG.COLORS.wallFill;
      ctx.fillRect(px, py, tile, tile);
      return;
    }

    const inset = Math.max(1, tile * 0.06);
    const size = tile - inset * 2;

    ctx.fillStyle = CONFIG.COLORS.wallFill;
    ctx.fillRect(px + inset, py + inset, size, size);

    if (mode === 'simple') {
      ctx.strokeStyle = CONFIG.COLORS.wallStroke;
      ctx.lineWidth = 1;
      ctx.strokeRect(px + inset + 0.5, py + inset + 0.5, size - 1, size - 1);
      return;
    }

    ctx.save();
    ctx.strokeStyle = CONFIG.COLORS.wallStroke;
    ctx.lineWidth = Math.max(1, tile * 0.07);
    ctx.shadowBlur = tile * 0.35;
    ctx.shadowColor = CONFIG.COLORS.wallGlow;
    ctx.strokeRect(px + inset, py + inset, size, size);
    ctx.restore();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.fillRect(px + inset, py + inset, size, size * 0.18);
  }

  _drawPortal(ctx, px, py, tile, time, mode) {
    const cx = px + tile / 2;
    const cy = py + tile / 2;
    const pulse = 0.5 + 0.5 * Math.sin(time * 0.004);

    if (mode === 'overview') {
      ctx.fillStyle = CONFIG.COLORS.portal;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1.5, tile * 0.4 * (0.7 + 0.3 * pulse)), 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (mode === 'simple') {
      ctx.strokeStyle = CONFIG.COLORS.portal;
      ctx.lineWidth = Math.max(1, tile * 0.08);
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
    ctx.lineWidth = Math.max(1.5, tile * 0.075);
    ctx.shadowBlur = tile * 0.6;
    ctx.shadowColor = CONFIG.COLORS.portal;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, tile * (0.22 + i * 0.07), i * 2.1, i * 2.1 + 1.5);
      ctx.stroke();
    }
    ctx.restore();

    ctx.shadowBlur = tile * 0.4;
    ctx.shadowColor = CONFIG.COLORS.portalCore;
    ctx.beginPath();
    ctx.arc(0, 0, tile * (0.10 + 0.04 * pulse), 0, Math.PI * 2);
    ctx.fillStyle = CONFIG.COLORS.portalCore;
    ctx.fill();

    ctx.restore();
  }

  _renderProjectiles(ctx, tile, cam, mode, mapW, mapH) {
    const game = this.game;
    if (!game.projectiles.length) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const p of game.projectiles) {
      let px = p.x, py = p.y;
      if (mode === 'overview' && mapW > 0 && mapH > 0) {
        px = wrapInt(px, mapW);
        py = wrapInt(py, mapH);
      }
      const sx = (px - cam.x) * tile;
      const sy = (py - cam.y) * tile;

      if (mode === 'overview') {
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
      ctx.lineWidth = Math.max(2, tile * 0.10);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx, sy + trailLen);
      ctx.stroke();

      ctx.shadowBlur = tile * 0.6;
      ctx.shadowColor = CONFIG.COLORS.bullet;
      ctx.fillStyle = CONFIG.COLORS.bulletCore;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(2, tile * 0.08), 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    ctx.restore();
  }

  _renderEnemies(ctx, tile, cam, time, mode) {
    const game = this.game;
    if (!game.enemies.length) return;
    for (const enemy of game.enemies) {
      if (!enemy.alive) continue;
      enemy.render(ctx, tile, cam, time, game.map.width, game.map.height, mode);
    }
  }

  _renderEnemiesFiltered(ctx, tile, cam, time, list, mode) {
    const game = this.game;
    for (const enemy of list) {
      if (!enemy.alive) continue;
      enemy.render(ctx, tile, cam, time, game.map.width, game.map.height, mode);
    }
  }

  _renderPowerups(ctx, tile, cam, time, mode) {
    const game = this.game;
    if (!game.powerups.length) return;
    for (const pw of game.powerups) {
      if (!pw.alive) continue;
      pw.render(ctx, tile, cam, time, game.map.width, game.map.height, mode);
    }
  }
}
