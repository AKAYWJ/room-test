'use strict';

(function () {
  const isNode = typeof module !== 'undefined' && module.exports;
  const constants = isNode ? require('./constants') : globalThis.TankBattle;

  const {
    GRID_COLS,
    GRID_ROWS,
    TILE_SIZE,
    CANVAS_SIZE,
    TILE,
    DIR,
    TANK_TYPE,
    POWERUP_TYPE,
  } = constants;

  class TankRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this._dpr = 1;
      this._configureHiDPI();
    }

    _configureHiDPI() {
      const dpr =
        typeof window !== 'undefined' && window.devicePixelRatio
          ? Math.min(window.devicePixelRatio, 2)
          : 1;
      this._dpr = dpr;
      this.canvas.width = CANVAS_SIZE * dpr;
      this.canvas.height = CANVAS_SIZE * dpr;
      if (this.ctx && typeof this.ctx.setTransform === 'function') {
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }

    render(snapshot, nowMs) {
      const ctx = this.ctx;
      if (!ctx || !snapshot) return;

      const t = (typeof nowMs === 'number' ? nowMs : Date.now()) * 0.001;
      ctx.save();
      ctx.setTransform(this._dpr, 0, 0, this._dpr, 0, 0);

      // Layer 1: Ground & lower terrain (EMPTY, WATER, BRICK, STEEL, BASE)
      this._drawBackground(ctx);
      this._drawTerrainLayer(ctx, snapshot.grid, snapshot.baseAlive, t);

      // Layer 2: Tanks & shields
      if (snapshot.player && snapshot.player.alive) {
        this._drawTank(ctx, snapshot.player, true, t);
      }
      for (let i = 0; i < snapshot.enemies.length; i++) {
        this._drawTank(ctx, snapshot.enemies[i], false, t);
      }

      // Layer 3: Bullets & powerups
      for (let i = 0; i < snapshot.powerups.length; i++) {
        this._drawPowerup(ctx, snapshot.powerups[i], t);
      }
      for (let i = 0; i < snapshot.bullets.length; i++) {
        this._drawBullet(ctx, snapshot.bullets[i]);
      }

      // Layer 4: Bush canopy overlay (renders above tanks & bullets for ambush cover)
      this._drawBushOverlay(ctx, snapshot.grid);

      // Layer 5: Explosions & hit sparks
      for (let i = 0; i < snapshot.explosions.length; i++) {
        this._drawExplosion(ctx, snapshot.explosions[i]);
      }

      ctx.restore();
    }

    _drawBackground(ctx) {
      ctx.fillStyle = '#0f1419';
      ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

      // Subtle tactical grid lines
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < GRID_COLS; i++) {
        const pos = i * TILE_SIZE + 0.5;
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, CANVAS_SIZE);
        ctx.moveTo(0, pos);
        ctx.lineTo(CANVAS_SIZE, pos);
      }
      ctx.stroke();
    }

    _drawTerrainLayer(ctx, grid, baseAlive, t) {
      for (let r = 0; r < GRID_ROWS; r++) {
        for (let c = 0; c < GRID_COLS; c++) {
          const tile = grid[r][c];
          if (tile === TILE.EMPTY || tile === TILE.BUSH) continue;
          const x = c * TILE_SIZE;
          const y = r * TILE_SIZE;

          if (tile === TILE.BRICK) {
            this._drawBrickTile(ctx, x, y);
          } else if (tile === TILE.STEEL) {
            this._drawSteelTile(ctx, x, y);
          } else if (tile === TILE.WATER) {
            this._drawWaterTile(ctx, x, y, t);
          } else if (tile === TILE.BASE) {
            this._drawBaseTile(ctx, x, y, baseAlive, t);
          }
        }
      }
    }

    _drawBrickTile(ctx, x, y) {
      const s = TILE_SIZE;
      ctx.fillStyle = '#7c2d12';
      ctx.fillRect(x, y, s, s);

      const rows = 4;
      const rowH = s / rows;
      for (let row = 0; row < rows; row++) {
        const by = y + row * rowH;
        const offset = row % 2 === 0 ? 0 : s / 4;
        const cols = 2;
        const colW = s / cols;

        for (let col = -1; col <= cols; col++) {
          const bx = x + col * colW + offset;
          const left = Math.max(x + 1, bx + 1);
          const right = Math.min(x + s - 1, bx + colW - 1);
          if (right <= left) continue;

          ctx.fillStyle = (row + col) % 2 === 0 ? '#b45309' : '#9a3412';
          ctx.fillRect(left, by + 1, right - left, rowH - 2);

          // Top highlight
          ctx.fillStyle = 'rgba(255, 215, 160, 0.16)';
          ctx.fillRect(left, by + 1, right - left, 2);
        }
      }
    }

    _drawSteelTile(ctx, x, y) {
      const s = TILE_SIZE;
      ctx.fillStyle = '#475569';
      ctx.fillRect(x, y, s, s);

      // Outer bevel
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(x + 1, y + 1, s - 2, 4);
      ctx.fillRect(x + 1, y + 1, 4, s - 2);

      ctx.fillStyle = '#1e293b';
      ctx.fillRect(x + 1, y + s - 5, s - 2, 4);
      ctx.fillRect(x + s - 5, y + 1, 4, s - 2);

      // Inner armored plate
      ctx.fillStyle = '#64748b';
      ctx.fillRect(x + 6, y + 6, s - 12, s - 12);

      // Cross seam + corner rivets
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 6.5, y + 6.5, s - 13, s - 13);

      ctx.fillStyle = '#cbd5e1';
      const rivets = [
        [x + 10, y + 10],
        [x + s - 10, y + 10],
        [x + 10, y + s - 10],
        [x + s - 10, y + s - 10],
      ];
      for (let i = 0; i < rivets.length; i++) {
        ctx.beginPath();
        ctx.arc(rivets[i][0], rivets[i][1], 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawWaterTile(ctx, x, y, t) {
      const s = TILE_SIZE;
      ctx.fillStyle = '#0c4a6e';
      ctx.fillRect(x, y, s, s);

      const waveShift = Math.sin(t * 2.8 + (x + y) * 0.04) * 4;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.55;

      for (let row = 0; row < 3; row++) {
        const wy = y + 10 + row * 14;
        ctx.beginPath();
        ctx.moveTo(x + 5, wy);
        ctx.quadraticCurveTo(x + s * 0.25, wy - 3 + waveShift * 0.4, x + s * 0.5, wy);
        ctx.quadraticCurveTo(x + s * 0.75, wy + 3 - waveShift * 0.4, x + s - 5, wy);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    _drawBaseTile(ctx, x, y, baseAlive, t) {
      const s = TILE_SIZE;
      const cx = x + s / 2;
      const cy = y + s / 2;

      ctx.fillStyle = '#1e293b';
      ctx.fillRect(x, y, s, s);
      ctx.strokeStyle = baseAlive ? '#eab308' : '#7f1d1d';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 2, y + 2, s - 4, s - 4);

      if (baseAlive) {
        const glow = 0.85 + Math.sin(t * 4) * 0.15;
        ctx.save();
        ctx.globalAlpha = glow;

        // Stylized golden eagle emblem
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.moveTo(cx, y + 7);
        ctx.lineTo(x + s - 7, y + 16);
        ctx.lineTo(x + s - 10, y + 28);
        ctx.lineTo(cx + 5, y + 25);
        ctx.lineTo(cx + 8, y + s - 8);
        ctx.lineTo(cx, y + s - 13);
        ctx.lineTo(cx - 8, y + s - 8);
        ctx.lineTo(cx - 5, y + 25);
        ctx.lineTo(x + 10, y + 28);
        ctx.lineTo(x + 7, y + 16);
        ctx.closePath();
        ctx.fill();

        // Inner crest core
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(cx, cy - 2, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        // Destroyed headquarters crater
        ctx.fillStyle = '#450a0a';
        ctx.beginPath();
        ctx.arc(cx, cy, 16, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x + 10, y + 10);
        ctx.lineTo(x + s - 10, y + s - 10);
        ctx.moveTo(x + s - 10, y + 10);
        ctx.lineTo(x + 10, y + s - 10);
        ctx.stroke();
      }
    }

    _getTankPalette(tank, isPlayer) {
      if (isPlayer) {
        return {
          body: '#eab308',
          accent: '#facc15',
          dark: '#854d0e',
          tread: '#334155',
          barrel: '#fef08a',
        };
      }
      if (tank.type === TANK_TYPE.FAST) {
        return {
          body: '#f97316',
          accent: '#fdba74',
          dark: '#9a3412',
          tread: '#27272a',
          barrel: '#fed7aa',
        };
      }
      if (tank.type === TANK_TYPE.HEAVY) {
        if (tank.hp >= 3) {
          return {
            body: '#10b981',
            accent: '#6ee7b7',
            dark: '#065f46',
            tread: '#1f2937',
            barrel: '#a7f3d0',
          };
        }
        if (tank.hp === 2) {
          return {
            body: '#f59e0b',
            accent: '#fcd34d',
            dark: '#92400e',
            tread: '#1f2937',
            barrel: '#fde68a',
          };
        }
        return {
          body: '#ef4444',
          accent: '#fca5a5',
          dark: '#991b1b',
          tread: '#1f2937',
          barrel: '#fecaca',
        };
      }
      // BASIC enemy
      return {
        body: '#94a3b8',
        accent: '#e2e8f0',
        dark: '#475569',
        tread: '#1e293b',
        barrel: '#f1f5f9',
      };
    }

    _drawTank(ctx, tank, isPlayer, t) {
      const cx = tank.x + tank.width / 2;
      const cy = tank.y + tank.height / 2;
      const halfW = tank.width / 2;
      const halfH = tank.height / 2;
      const palette = this._getTankPalette(tank, isPlayer);

      ctx.save();
      ctx.translate(cx, cy);

      let angle = 0;
      if (tank.dir === DIR.RIGHT) angle = Math.PI / 2;
      else if (tank.dir === DIR.DOWN) angle = Math.PI;
      else if (tank.dir === DIR.LEFT) angle = -Math.PI / 2;
      ctx.rotate(angle);

      // Left & right treads
      const treadW = 8;
      ctx.fillStyle = palette.tread;
      ctx.fillRect(-halfW, -halfH, treadW, tank.height);
      ctx.fillRect(halfW - treadW, -halfH, treadW, tank.height);

      // Tread notches
      ctx.fillStyle = '#0f172a';
      for (let ty = -halfH + 3; ty < halfH - 2; ty += 6) {
        ctx.fillRect(-halfW + 1, ty, treadW - 2, 2);
        ctx.fillRect(halfW - treadW + 1, ty, treadW - 2, 2);
      }

      // Main hull
      const hullW = tank.width - treadW * 2 + 2;
      const hullH = tank.height - 6;
      ctx.fillStyle = palette.body;
      ctx.fillRect(-hullW / 2, -hullH / 2, hullW, hullH);

      ctx.strokeStyle = palette.dark;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-hullW / 2 + 0.5, -hullH / 2 + 0.5, hullW - 1, hullH - 1);

      // Rear engine vent detail
      ctx.fillStyle = palette.dark;
      ctx.fillRect(-hullW / 2 + 4, hullH / 2 - 6, hullW - 8, 3);

      // Turret
      ctx.fillStyle = palette.accent;
      ctx.fillRect(-7, -7, 14, 14);
      ctx.strokeStyle = palette.dark;
      ctx.strokeRect(-7, -7, 14, 14);

      // Cannon barrel
      const barrelColor =
        isPlayer && tank.rapidFireTimer > 0 ? '#38bdf8' : palette.barrel;
      ctx.fillStyle = barrelColor;
      ctx.fillRect(-2.5, -halfH - 3, 5, halfH - 1);

      // Muzzle cap
      ctx.fillStyle = palette.dark;
      ctx.fillRect(-3.5, -halfH - 3, 7, 3);

      ctx.restore();

      // Heavy tank armor pips indicator (world-aligned above/below hull)
      if (!isPlayer && tank.maxHp > 1) {
        const pipW = 7;
        const gap = 2;
        const totalW = tank.maxHp * pipW + (tank.maxHp - 1) * gap;
        const startX = cx - totalW / 2;
        const pipY = tank.y - 6;
        for (let p = 0; p < tank.maxHp; p++) {
          ctx.fillStyle = p < tank.hp ? '#4ade80' : 'rgba(15, 23, 42, 0.8)';
          ctx.fillRect(startX + p * (pipW + gap), pipY, pipW, 3);
        }
      }

      // Shield ring aura
      if (isPlayer && tank.shieldTimer > 0) {
        const flicker = tank.shieldTimer < 1.2 ? Math.sin(t * 28) > 0 : true;
        if (flicker) {
          ctx.save();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2.5;
          ctx.setLineDash([6, 4]);
          ctx.lineDashOffset = -t * 40;
          ctx.beginPath();
          ctx.arc(cx, cy, halfW + 5, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = 'rgba(186, 230, 253, 0.45)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.arc(cx, cy, halfW + 2, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    _drawBullet(ctx, bullet) {
      const cx = bullet.x + bullet.width / 2;
      const cy = bullet.y + bullet.height / 2;
      const isPlayer = bullet.owner === 'player';

      ctx.save();
      ctx.fillStyle = isPlayer ? '#fef08a' : '#fb923c';
      ctx.shadowColor = isPlayer ? '#facc15' : '#ef4444';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(cx, cy, bullet.width / 2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx, cy, bullet.width / 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _drawPowerup(ctx, pu, t) {
      // Blink rapidly when about to expire
      if (pu.timer < 3 && Math.floor(t * 10) % 2 === 0) {
        return;
      }

      const cx = pu.x + pu.width / 2;
      const cy = pu.y + pu.height / 2;
      const pulse = 1 + Math.sin(t * 6) * 0.06;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(pulse, pulse);

      let bg = '#0284c7';
      let border = '#7dd3fc';
      let label = 'S';

      if (pu.type === POWERUP_TYPE.RAPID_FIRE) {
        bg = '#d97706';
        border = '#fde047';
        label = 'R';
      } else if (pu.type === POWERUP_TYPE.BOMB) {
        bg = '#dc2626';
        border = '#fca5a5';
        label = 'B';
      }

      const hw = pu.width / 2;
      const hh = pu.height / 2;

      ctx.fillStyle = bg;
      ctx.fillRect(-hw, -hh, pu.width, pu.height);
      ctx.strokeStyle = border;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(-hw + 1, -hh + 1, pu.width - 2, pu.height - 2);

      // Emblem graphic
      ctx.fillStyle = '#ffffff';
      if (pu.type === POWERUP_TYPE.SHIELD) {
        ctx.beginPath();
        ctx.moveTo(0, -9);
        ctx.lineTo(8, -5);
        ctx.lineTo(7, 4);
        ctx.lineTo(0, 10);
        ctx.lineTo(-7, 4);
        ctx.lineTo(-8, -5);
        ctx.closePath();
        ctx.fill();
      } else if (pu.type === POWERUP_TYPE.RAPID_FIRE) {
        ctx.beginPath();
        ctx.moveTo(2, -10);
        ctx.lineTo(-6, 1);
        ctx.lineTo(0, 1);
        ctx.lineTo(-2, 10);
        ctx.lineTo(6, -1);
        ctx.lineTo(0, -1);
        ctx.closePath();
        ctx.fill();
      } else if (pu.type === POWERUP_TYPE.BOMB) {
        ctx.beginPath();
        ctx.arc(0, 2, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, -5);
        ctx.lineTo(4, -10);
        ctx.stroke();
      } else {
        ctx.font = 'bold 16px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, 0, 1);
      }

      ctx.restore();
    }

    _drawBushOverlay(ctx, grid) {
      for (let r = 0; r < GRID_ROWS; r++) {
        for (let c = 0; c < GRID_COLS; c++) {
          if (grid[r][c] !== TILE.BUSH) continue;
          const x = c * TILE_SIZE;
          const y = r * TILE_SIZE;
          this._drawBushTile(ctx, x, y);
        }
      }
    }

    _drawBushTile(ctx, x, y) {
      ctx.save();
      ctx.globalAlpha = 0.86;
      const leaves = [
        [10, 10, 11, '#15803d'],
        [26, 9, 10, '#166534'],
        [38, 13, 10, '#15803d'],
        [12, 26, 11, '#166534'],
        [25, 24, 12, '#22c55e'],
        [37, 29, 10, '#15803d'],
        [11, 38, 10, '#15803d'],
        [26, 38, 11, '#166534'],
        [38, 39, 9, '#22c55e'],
      ];
      for (let i = 0; i < leaves.length; i++) {
        const [ox, oy, rad, color] = leaves[i];
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x + ox, y + oy, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    _drawExplosion(ctx, exp) {
      const progress = 1 - Math.max(0, exp.timer / exp.maxTimer);
      const alpha = Math.max(0, 1 - progress * 0.9);
      const curRadius = exp.radius * (0.35 + progress * 0.85);

      ctx.save();
      ctx.globalAlpha = alpha;

      // Outer blast ring
      ctx.fillStyle = exp.kind === 'spark' ? '#fde047' : '#ef4444';
      ctx.beginPath();
      ctx.arc(exp.x, exp.y, curRadius, 0, Math.PI * 2);
      ctx.fill();

      // Mid flame
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(exp.x, exp.y, curRadius * 0.68, 0, Math.PI * 2);
      ctx.fill();

      // Bright core
      ctx.fillStyle = '#fef9c3';
      ctx.beginPath();
      ctx.arc(exp.x, exp.y, curRadius * 0.34, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  const exported = {
    TankRenderer,
  };

  if (isNode) {
    module.exports = exported;
  } else {
    globalThis.TankBattle = Object.assign(globalThis.TankBattle || {}, exported);
  }
})();
