'use strict';

/* ============================================================
   ОКТОНАВТЫ — изометрический рендерер (F3.2).
   Настоящая 2:1 изометрия: ромб TILE_W × TILE_H (TILE_W = 2 × TILE_H).
   Мир (wx, wy) → экран:
     sx = (wx − wy) × TILE_W / 2 − camX
     sy = (wx + wy) × TILE_H / 2 − camY
   Камера центрирует игрока в (viewW/2, viewH × 0.6).
   Порядок отрисовки: сортировка по глубине (wx + wy).
   ============================================================ */

class IsoRenderer {
  constructor(game) {
    this.game = game;
  }

  render(ctx, time) {
    const game = this.game;
    const player = game.player;
    const W = game.map.width;
    const H = game.map.height;
    const viewW = game.viewW;
    const viewH = game.viewH;

    // Адаптивные размеры клетки под ширину экрана
    const TILE_W = Math.max(32, Math.min(80, Math.round(viewW / 18)));
    const TILE_H = Math.round(TILE_W / 2);
    const H_WALL = Math.round(TILE_W * 0.55);
    const SPRITE_TILE = Math.round(TILE_W * 0.55);

    // Камера центрирует игрока
    const playerSX = (player.px - player.py) * TILE_W / 2;
    const playerSY = (player.px + player.py) * TILE_H / 2;
    const camX = playerSX - viewW / 2;
    const camY = playerSY - viewH * 0.6;

    const project = (wx, wy) => ({
      sx: (wx - wy) * TILE_W / 2 - camX,
      sy: (wx + wy) * TILE_H / 2 - camY,
    });

    // Фон
    ctx.fillStyle = '#040a12';
    ctx.fillRect(0, 0, viewW, viewH);

    // Сбор объектов в «render-list»
    const cx = Math.floor(player.px);
    const cy = Math.floor(player.py);
    const R = 22;
    const items = [];

    // Стены / порталы вокруг игрока
    for (let wy = cy - R; wy <= cy + R; wy++) {
      for (let wx = cx - R; wx <= cx + R; wx++) {
        const t = game.map.getTileWorld(wx + 0.5, wy + 0.5);
        if (t === CONFIG.SYMBOLS.WALL) {
          const { sx, sy } = project(wx + 0.5, wy + 0.5);
          if (sx < -TILE_W || sx > viewW + TILE_W) continue;
          if (sy < -TILE_H * 2 - H_WALL || sy > viewH + TILE_H * 2) continue;
          items.push({ kind: 'wall', sx, sy, depth: wx + wy });
        } else if (t === CONFIG.SYMBOLS.PORTAL) {
          const { sx, sy } = project(wx + 0.5, wy + 0.5);
          if (sx < -TILE_W || sx > viewW + TILE_W) continue;
          if (sy < -TILE_H * 2 || sy > viewH + TILE_H * 2) continue;
          items.push({ kind: 'portal', sx, sy, depth: wx + wy });
        }
      }
    }

    // Игрок (с учётом инвульн-мерцания)
    if (game.state !== 'dead') {
      const { sx, sy } = project(player.px, player.py);
      items.push({ kind: 'player', sx, sy, depth: player.px + player.py });
    }

    // Враги — через wrap ближе к игроку
    for (const e of game.enemies) {
      if (!e.alive) continue;
      const wpx = player.px + wrapDelta(player.px, e.px, W);
      const wpy = player.py + wrapDelta(player.py, e.py, H);
      const { sx, sy } = project(wpx, wpy);
      if (sx < -TILE_W * 2 || sx > viewW + TILE_W * 2) continue;
      if (sy < -TILE_H * 4 - H_WALL || sy > viewH + TILE_H * 2) continue;
      items.push({ kind: 'enemy', obj: e, sx, sy, depth: wpx + wpy });
    }

    // Бонусы — аналогично
    for (const pw of game.powerups) {
      if (!pw.alive) continue;
      const wpx = player.px + wrapDelta(player.px, pw.px, W);
      const wpy = player.py + wrapDelta(player.py, pw.py, H);
      const { sx, sy } = project(wpx, wpy);
      if (sx < -TILE_W * 2 || sx > viewW + TILE_W * 2) continue;
      if (sy < -TILE_H * 4 - H_WALL || sy > viewH + TILE_H * 2) continue;
      items.push({ kind: 'powerup', obj: pw, sx, sy, depth: wpx + wpy });
    }

    // Сортировка по глубине: дальние (малый depth) первыми
    items.sort((a, b) => a.depth - b.depth);

    // Рендер
    for (const item of items) {
      if (item.kind === 'wall') {
        this._drawIsoWall(ctx, item.sx, item.sy, TILE_W, TILE_H, H_WALL);
      } else if (item.kind === 'portal') {
        this._drawIsoPortal(ctx, item.sx, item.sy, TILE_W, TILE_H, time);
      } else if (item.kind === 'player') {
        const p = player;
        const blink = p.invulnTimer > 0 && Math.floor(time / 80) % 2 === 0;
        this._drawIsoSprite(ctx, item.sx, item.sy, SPRITE_TILE, TILE_H, () => {
          if (blink) return;
          // Скос лодки на 45 градусов, чтобы нос смотрел по диагонали сетки (вправо-вверх)
          ctx.rotate(-Math.PI / 4);
          p.render(ctx, SPRITE_TILE, { x: p.px, y: p.py, __viewW: 9999, __viewH: 9999 }, time, 'full', 0, 0);
        });
      } else if (item.kind === 'enemy') {
        const e = item.obj;
        this._drawIsoSprite(ctx, item.sx, item.sy, SPRITE_TILE, TILE_H, () => {
          e.render(ctx, SPRITE_TILE, { x: e.px, y: e.py, __viewW: 9999, __viewH: 9999 }, time, 0, 0, 'full');
        });
      } else if (item.kind === 'powerup') {
        const pw = item.obj;
        this._drawIsoSprite(ctx, item.sx, item.sy, SPRITE_TILE, TILE_H, () => {
          pw.render(ctx, SPRITE_TILE, { x: pw.px, y: pw.py, __viewW: 9999, __viewH: 9999 }, time, 0, 0, 'full');
        });
      }
    }

    // Пули и частицы — поверх всего
    this._renderIsoProjectiles(ctx, TILE_W, TILE_H, camX, camY);
    this._renderIsoParticles(ctx, TILE_W, TILE_H, camX, camY);
  }

  _drawIsoWall(ctx, sx, sy, TILE_W, TILE_H, H_WALL) {
    const w = TILE_W / 2;
    const h = TILE_H / 2;

    // Тень на полу
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.beginPath();
    ctx.ellipse(sx, sy + h * 0.6, w * 0.55, h * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();

    // Левая грань (тёмная)
    ctx.fillStyle = '#0a1822';
    ctx.beginPath();
    ctx.moveTo(sx - w, sy);
    ctx.lineTo(sx, sy + h);
    ctx.lineTo(sx, sy + h + H_WALL);
    ctx.lineTo(sx - w, sy + H_WALL);
    ctx.closePath();
    ctx.fill();

    // Правая грань (светлее)
    ctx.fillStyle = '#122c40';
    ctx.beginPath();
    ctx.moveTo(sx + w, sy);
    ctx.lineTo(sx, sy + h);
    ctx.lineTo(sx, sy + h + H_WALL);
    ctx.lineTo(sx + w, sy + H_WALL);
    ctx.closePath();
    ctx.fill();

    // Верхняя грань (светлая)
    ctx.fillStyle = '#255273';
    ctx.beginPath();
    ctx.moveTo(sx, sy - h);
    ctx.lineTo(sx + w, sy);
    ctx.lineTo(sx, sy + h);
    ctx.lineTo(sx - w, sy);
    ctx.closePath();
    ctx.fill();

    // Блик (треугольник на «освещённой» стороне крышки)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.beginPath();
    ctx.moveTo(sx, sy - h);
    ctx.lineTo(sx + w, sy);
    ctx.lineTo(sx, sy);
    ctx.closePath();
    ctx.fill();

    // Неоновая обводка верхней грани
    ctx.strokeStyle = CONFIG.COLORS.wallStroke;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sx, sy - h);
    ctx.lineTo(sx + w, sy);
    ctx.lineTo(sx, sy + h);
    ctx.lineTo(sx - w, sy);
    ctx.closePath();
    ctx.stroke();
  }

  _drawIsoPortal(ctx, sx, sy, TILE_W, TILE_H, time) {
    const pulse = 0.5 + 0.5 * Math.sin(time * 0.004);

    ctx.save();
    ctx.translate(sx, sy);

    // Свечение на полу
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, TILE_W * 0.6);
    grad.addColorStop(0, 'rgba(0, 255, 168, 0.5)');
    grad.addColorStop(1, 'rgba(0, 255, 168, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(0, 0, TILE_W * 0.55, TILE_H * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();

    // Ромб-основание
    ctx.strokeStyle = CONFIG.COLORS.portal;
    ctx.lineWidth = Math.max(1.5, TILE_W * 0.03);
    ctx.beginPath();
    ctx.moveTo(0, -TILE_H / 2);
    ctx.lineTo(TILE_W / 2, 0);
    ctx.lineTo(0, TILE_H / 2);
    ctx.lineTo(-TILE_W / 2, 0);
    ctx.closePath();
    ctx.stroke();

    // Вертикальное кольцо
    ctx.strokeStyle = CONFIG.COLORS.portal;
    ctx.lineWidth = Math.max(1.5, TILE_W * 0.04);
    ctx.beginPath();
    const r = TILE_W * 0.22 * (0.9 + 0.1 * pulse);
    ctx.ellipse(0, -TILE_H * 0.4, r, r * 1.3, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Ядро
    ctx.fillStyle = CONFIG.COLORS.portalCore;
    ctx.beginPath();
    ctx.arc(0, -TILE_H * 0.4, TILE_W * 0.06 * (0.8 + 0.4 * pulse), 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  _drawIsoSprite(ctx, sx, sy, spriteTile, TILE_H, drawFn) {
    // Тень под спрайтом
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(sx, sy + TILE_H * 0.2, spriteTile * 0.4, spriteTile * 0.15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Спрайт «стоит» на клетке
    ctx.save();
    ctx.translate(sx, sy - TILE_H * 0.2);
    drawFn();
    ctx.restore();
  }

  _renderIsoProjectiles(ctx, TILE_W, TILE_H, camX, camY) {
    const game = this.game;
    if (!game.projectiles.length) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const p of game.projectiles) {
      const sx = (p.x - p.y) * TILE_W / 2 - camX;
      const sy = (p.x + p.y) * TILE_H / 2 - camY;
      if (sx < -TILE_W || sx > game.viewW + TILE_W) continue;
      if (sy < -TILE_H * 4 || sy > game.viewH + TILE_H) continue;

      ctx.shadowBlur = 10;
      ctx.shadowColor = CONFIG.COLORS.bullet;
      ctx.fillStyle = CONFIG.COLORS.bulletCore;
      ctx.beginPath();
      ctx.arc(sx, sy - TILE_H * 0.6, Math.max(2, TILE_W * 0.06), 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    ctx.restore();
  }

  _renderIsoParticles(ctx, TILE_W, TILE_H, camX, camY) {
    const game = this.game;
    if (!game.particles.items.length) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const p of game.particles.items) {
      const sx = (p.x - p.y) * TILE_W / 2 - camX;
      const sy = (p.x + p.y) * TILE_H / 2 - camY;
      if (sx < -TILE_W || sx > game.viewW + TILE_W) continue;
      if (sy < -TILE_H * 4 || sy > game.viewH + TILE_H * 2) continue;

      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(sx, sy - TILE_H * 0.6, Math.max(1.5, p.size * TILE_W * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
