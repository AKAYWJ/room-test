'use strict';

(function () {
  const isNode = typeof module !== 'undefined' && module.exports;
  const constants = isNode ? require('./constants') : globalThis.TankBattle;
  const maps = isNode ? require('./maps') : globalThis.TankBattle;
  const ai = isNode ? require('./ai') : globalThis.TankBattle;

  const {
    GRID_COLS,
    GRID_ROWS,
    TILE_SIZE,
    CANVAS_SIZE,
    TANK_SIZE,
    BULLET_SIZE,
    CORNER_SNAP_THRESHOLD,
    FIXED_DT,
    TILE,
    DIR,
    DIR_VECTOR,
    GAME_STATE,
    TANK_TYPE,
    TANK_STATS,
    POWERUP_TYPE,
    POWERUP_LIST,
    POWERUP_CONFIG,
    STAGE_CLEAR_DELAY,
  } = constants;

  const { STAGES, SPAWN_POINTS, cloneStageGrid } = maps;
  const { decideEnemyAction } = ai;

  const TANK_BLOCKING_TILES = new Set([TILE.BRICK, TILE.STEEL, TILE.WATER, TILE.BASE]);
  const VALID_DIRS = new Set(Object.values(DIR));
  const MAX_STEP_DT_CLAMP = 30;

  function rectsOverlap(a, b) {
    return (
      a.x < b.x + b.width &&
      a.x + a.width > b.x &&
      a.y < b.y + b.height &&
      a.y + a.height > b.y
    );
  }

  function centerDistanceSq(a, b) {
    const ax = a.x + a.width / 2;
    const ay = a.y + a.height / 2;
    const bx = b.x + b.width / 2;
    const by = b.y + b.height / 2;
    const dx = ax - bx;
    const dy = ay - by;
    return dx * dx + dy * dy;
  }

  function tileToCenteredPos(row, col, size) {
    const offset = (TILE_SIZE - size) / 2;
    return {
      x: col * TILE_SIZE + offset,
      y: row * TILE_SIZE + offset,
    };
  }

  class GameEngine {
    constructor(options) {
      const opts = options || {};
      this.rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
      this.onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : () => {};

      this._nextId = 1;
      this.state = GAME_STATE.MENU;
      this.stageIndex = 0;
      this.score = 0;
      this.lives = TANK_STATS[TANK_TYPE.PLAYER].lives;
      this.baseAlive = true;
      this.grid = cloneStageGrid(0);
      this.spawnQueue = STAGES[0].waves.slice();
      this.enemies = [];
      this.bullets = [];
      this.powerups = [];
      this.explosions = [];
      this.spawnTimer = 0;
      this.spawnPointIndex = 0;
      this.stageClearTimer = 0;
      this.input = { moveDir: null, fire: false };
      this.player = this._createPlayerTank();
    }

    _allocId() {
      const id = this._nextId;
      this._nextId += 1;
      return id;
    }

    _emit(event, payload) {
      try {
        this.onEvent(event, payload);
      } catch (_err) {
        // Keep simulation resilient against listener errors
      }
    }

    _createPlayerTank() {
      const pos = tileToCenteredPos(
        SPAWN_POINTS.player.row,
        SPAWN_POINTS.player.col,
        TANK_SIZE
      );
      const stats = TANK_STATS[TANK_TYPE.PLAYER];
      return {
        id: this._allocId(),
        owner: 'player',
        type: TANK_TYPE.PLAYER,
        x: pos.x,
        y: pos.y,
        width: TANK_SIZE,
        height: TANK_SIZE,
        dir: DIR.UP,
        speed: stats.speed,
        bulletSpeed: stats.bulletSpeed,
        alive: true,
        shieldTimer: stats.respawnShield,
        rapidFireTimer: 0,
        fireCooldown: 0,
      };
    }

    _createEnemyTank(type, row, col) {
      const pos = tileToCenteredPos(row, col, TANK_SIZE);
      const stats = TANK_STATS[type] || TANK_STATS[TANK_TYPE.BASIC];
      return {
        id: this._allocId(),
        owner: 'enemy',
        type,
        x: pos.x,
        y: pos.y,
        width: TANK_SIZE,
        height: TANK_SIZE,
        dir: DIR.DOWN,
        speed: stats.speed,
        bulletSpeed: stats.bulletSpeed,
        hp: stats.hp,
        maxHp: stats.hp,
        score: stats.score,
        fireCooldown: 0.45 + this.rng() * 0.4,
        aiTimer: 0.9 + this.rng() * 1.1,
        blocked: false,
      };
    }

    startNewGame() {
      this._nextId = 1;
      this.score = 0;
      this.lives = TANK_STATS[TANK_TYPE.PLAYER].lives;
      this.input = { moveDir: null, fire: false };
      this.loadStage(0);
    }

    loadStage(stageIndex) {
      const idx = Math.max(0, Math.min(STAGES.length - 1, stageIndex | 0));
      const stage = STAGES[idx];

      this.stageIndex = idx;
      this.grid = cloneStageGrid(idx);
      this.baseAlive = true;
      this.spawnQueue = stage.waves.slice();
      this.enemies = [];
      this.bullets = [];
      this.powerups = [];
      this.explosions = [];
      this.spawnTimer = 0.5;
      this.spawnPointIndex = 0;
      this.stageClearTimer = 0;
      this.player = this._createPlayerTank();
      this.state = GAME_STATE.PLAYING;
    }

    advanceStage() {
      if (this.state !== GAME_STATE.STAGE_CLEAR) {
        return;
      }
      if (this.stageIndex + 1 < STAGES.length) {
        this.loadStage(this.stageIndex + 1);
      } else {
        this.state = GAME_STATE.VICTORY;
        this._emit('victory', { score: this.score });
      }
    }

    togglePause() {
      if (this.state === GAME_STATE.PLAYING) {
        this.state = GAME_STATE.PAUSED;
      } else if (this.state === GAME_STATE.PAUSED) {
        this.state = GAME_STATE.PLAYING;
      }
    }

    setPaused(paused) {
      if (paused && this.state === GAME_STATE.PLAYING) {
        this.state = GAME_STATE.PAUSED;
      } else if (!paused && this.state === GAME_STATE.PAUSED) {
        this.state = GAME_STATE.PLAYING;
      }
    }

    setInput(input) {
      const next = input || {};
      const moveDir = VALID_DIRS.has(next.moveDir) ? next.moveDir : null;
      this.input = {
        moveDir,
        fire: Boolean(next.fire),
      };
    }

    step(dt) {
      if (typeof dt !== 'number' || !Number.isFinite(dt) || dt <= 0) {
        return;
      }
      let remaining = Math.min(dt, MAX_STEP_DT_CLAMP);
      while (remaining > 1e-9) {
        const sub = remaining > FIXED_DT ? FIXED_DT : remaining;
        this._stepFixed(sub);
        remaining -= sub;
      }
    }

    _stepFixed(dt) {
      if (this.state === GAME_STATE.STAGE_CLEAR) {
        this._updateExplosions(dt);
        this.stageClearTimer -= dt;
        if (this.stageClearTimer <= 0) {
          this.advanceStage();
        }
        return;
      }

      if (this.state !== GAME_STATE.PLAYING) {
        return;
      }

      this._updatePlayer(dt);
      this._updateSpawning(dt);
      this._updateEnemies(dt);
      this._updateBullets(dt);
      this._updatePowerups(dt);
      this._updateExplosions(dt);
      this._evaluateOutcome();
    }

    _updatePlayer(dt) {
      const p = this.player;
      if (!p || !p.alive) return;

      if (p.shieldTimer > 0) {
        p.shieldTimer = Math.max(0, p.shieldTimer - dt);
      }
      if (p.rapidFireTimer > 0) {
        p.rapidFireTimer = Math.max(0, p.rapidFireTimer - dt);
      }
      if (p.fireCooldown > 0) {
        p.fireCooldown = Math.max(0, p.fireCooldown - dt);
      }

      if (this.input.moveDir) {
        this._moveTank(p, this.input.moveDir, dt);
      }

      if (this.input.fire) {
        this._tryFire(p);
      }
    }

    _updateSpawning(dt) {
      const stage = STAGES[this.stageIndex];
      if (this.spawnQueue.length === 0 || this.enemies.length >= stage.maxActive) {
        return;
      }

      this.spawnTimer -= dt;
      if (this.spawnTimer > 0) {
        return;
      }

      const points = SPAWN_POINTS.enemies;
      for (let i = 0; i < points.length; i++) {
        const idx = (this.spawnPointIndex + i) % points.length;
        const pt = points[idx];
        const pos = tileToCenteredPos(pt.row, pt.col, TANK_SIZE);
        const probe = { x: pos.x, y: pos.y, width: TANK_SIZE, height: TANK_SIZE };

        if (!this._isSpawnOccupied(probe)) {
          const nextType = this.spawnQueue.shift();
          const enemy = this._createEnemyTank(nextType, pt.row, pt.col);
          this.enemies.push(enemy);
          this.spawnPointIndex = (idx + 1) % points.length;
          this.spawnTimer = stage.spawnInterval;
          return;
        }
      }

      // All spawn points currently occupied: defer without overlapping
      this.spawnTimer = 0.4;
    }

    _isSpawnOccupied(rect) {
      if (this.player && this.player.alive && rectsOverlap(rect, this.player)) {
        return true;
      }
      for (let i = 0; i < this.enemies.length; i++) {
        if (rectsOverlap(rect, this.enemies[i])) {
          return true;
        }
      }
      return false;
    }

    _updateEnemies(dt) {
      const basePos = {
        x: SPAWN_POINTS.base.col * TILE_SIZE + TILE_SIZE / 2,
        y: SPAWN_POINTS.base.row * TILE_SIZE + TILE_SIZE / 2,
      };

      const aiContext = {
        grid: this.grid,
        player: this.player,
        basePos,
        canMoveInDir: (enemy, dir) => this._canTankProbeDir(enemy, dir),
      };

      for (let i = 0; i < this.enemies.length; i++) {
        const enemy = this.enemies[i];
        if (enemy.fireCooldown > 0) {
          enemy.fireCooldown = Math.max(0, enemy.fireCooldown - dt);
        }
        if (enemy.aiTimer > 0) {
          enemy.aiTimer = Math.max(0, enemy.aiTimer - dt);
        }

        const decision = decideEnemyAction(enemy, aiContext, dt, this.rng);
        enemy.dir = decision.dir;
        enemy.aiTimer = decision.nextAiTimer;

        if (decision.shouldMove) {
          const moved = this._moveTank(enemy, enemy.dir, dt);
          enemy.blocked = !moved;
        } else {
          enemy.blocked = false;
        }

        if (decision.shouldFire) {
          this._tryFire(enemy);
        }
      }
    }

    _canTankProbeDir(tank, dir) {
      const vec = DIR_VECTOR[dir];
      const probeDist = 3;
      const cand = {
        x: tank.x + vec.x * probeDist,
        y: tank.y + vec.y * probeDist,
        width: tank.width,
        height: tank.height,
      };
      return !this._collidesTerrainOrBounds(cand) && !this._collidesOtherTanks(tank, cand);
    }

    _collidesTerrainOrBounds(rect) {
      if (
        rect.x < 0 ||
        rect.y < 0 ||
        rect.x + rect.width > CANVAS_SIZE ||
        rect.y + rect.height > CANVAS_SIZE
      ) {
        return true;
      }

      const minCol = Math.floor(rect.x / TILE_SIZE);
      const maxCol = Math.floor((rect.x + rect.width - 0.001) / TILE_SIZE);
      const minRow = Math.floor(rect.y / TILE_SIZE);
      const maxRow = Math.floor((rect.y + rect.height - 0.001) / TILE_SIZE);

      for (let r = minRow; r <= maxRow; r++) {
        if (r < 0 || r >= GRID_ROWS) return true;
        const row = this.grid[r];
        for (let c = minCol; c <= maxCol; c++) {
          if (c < 0 || c >= GRID_COLS) return true;
          if (TANK_BLOCKING_TILES.has(row[c])) {
            return true;
          }
        }
      }
      return false;
    }

    _collidesOtherTanks(tank, candidate) {
      const others = [];
      if (this.player && this.player.alive && this.player.id !== tank.id) {
        others.push(this.player);
      }
      for (let i = 0; i < this.enemies.length; i++) {
        if (this.enemies[i].id !== tank.id) {
          others.push(this.enemies[i]);
        }
      }

      for (let i = 0; i < others.length; i++) {
        const other = others[i];
        if (!rectsOverlap(candidate, other)) {
          continue;
        }
        // Anti-deadlock: if already overlapping, allow moves that separate the tanks
        if (rectsOverlap(tank, other)) {
          const distBefore = centerDistanceSq(tank, other);
          const distAfter = centerDistanceSq(candidate, other);
          if (distAfter > distBefore + 1e-6) {
            continue;
          }
        }
        return true;
      }
      return false;
    }

    _moveTank(tank, dir, dt) {
      tank.dir = dir;
      const vec = DIR_VECTOR[dir];
      const dist = tank.speed * dt;
      const startX = tank.x;
      const startY = tank.y;

      const direct = {
        x: tank.x + vec.x * dist,
        y: tank.y + vec.y * dist,
        width: tank.width,
        height: tank.height,
      };

      if (!this._collidesTerrainOrBounds(direct) && !this._collidesOtherTanks(tank, direct)) {
        tank.x = direct.x;
        tank.y = direct.y;
        return true;
      }

      // Corner assist: gently align perpendicular axis into 1-tile corridor when within threshold
      const tileOffset = (TILE_SIZE - tank.width) / 2;
      const horizontal = vec.x !== 0;

      if (horizontal) {
        const nearestRow = Math.round((tank.y - tileOffset) / TILE_SIZE);
        const clampedRow = Math.max(0, Math.min(GRID_ROWS - 1, nearestRow));
        const alignedY = clampedRow * TILE_SIZE + tileOffset;
        const deltaY = alignedY - tank.y;

        if (Math.abs(deltaY) > 0.001 && Math.abs(deltaY) <= CORNER_SNAP_THRESHOLD) {
          const alignedProbe = {
            x: tank.x + vec.x * Math.min(dist, 4),
            y: alignedY,
            width: tank.width,
            height: tank.height,
          };
          if (
            !this._collidesTerrainOrBounds(alignedProbe) &&
            !this._collidesOtherTanks(tank, alignedProbe)
          ) {
            const snapDist = Math.min(Math.abs(deltaY), dist * 1.5);
            const snapY = tank.y + Math.sign(deltaY) * snapDist;
            const snapCand = {
              x: tank.x,
              y: snapY,
              width: tank.width,
              height: tank.height,
            };
            if (
              !this._collidesTerrainOrBounds(snapCand) &&
              !this._collidesOtherTanks(tank, snapCand)
            ) {
              tank.y = snapY;
              const remForward = Math.max(0, dist - snapDist);
              if (Math.abs(alignedY - tank.y) < 0.001 && remForward > 0) {
                const fwd = {
                  x: tank.x + vec.x * remForward,
                  y: alignedY,
                  width: tank.width,
                  height: tank.height,
                };
                if (!this._collidesTerrainOrBounds(fwd) && !this._collidesOtherTanks(tank, fwd)) {
                  tank.x = fwd.x;
                }
              }
              return Math.abs(tank.x - startX) > 1e-6 || Math.abs(tank.y - startY) > 1e-6;
            }
          }
        }
      } else {
        const nearestCol = Math.round((tank.x - tileOffset) / TILE_SIZE);
        const clampedCol = Math.max(0, Math.min(GRID_COLS - 1, nearestCol));
        const alignedX = clampedCol * TILE_SIZE + tileOffset;
        const deltaX = alignedX - tank.x;

        if (Math.abs(deltaX) > 0.001 && Math.abs(deltaX) <= CORNER_SNAP_THRESHOLD) {
          const alignedProbe = {
            x: alignedX,
            y: tank.y + vec.y * Math.min(dist, 4),
            width: tank.width,
            height: tank.height,
          };
          if (
            !this._collidesTerrainOrBounds(alignedProbe) &&
            !this._collidesOtherTanks(tank, alignedProbe)
          ) {
            const snapDist = Math.min(Math.abs(deltaX), dist * 1.5);
            const snapX = tank.x + Math.sign(deltaX) * snapDist;
            const snapCand = {
              x: snapX,
              y: tank.y,
              width: tank.width,
              height: tank.height,
            };
            if (
              !this._collidesTerrainOrBounds(snapCand) &&
              !this._collidesOtherTanks(tank, snapCand)
            ) {
              tank.x = snapX;
              const remForward = Math.max(0, dist - snapDist);
              if (Math.abs(alignedX - tank.x) < 0.001 && remForward > 0) {
                const fwd = {
                  x: alignedX,
                  y: tank.y + vec.y * remForward,
                  width: tank.width,
                  height: tank.height,
                };
                if (!this._collidesTerrainOrBounds(fwd) && !this._collidesOtherTanks(tank, fwd)) {
                  tank.y = fwd.y;
                }
              }
              return Math.abs(tank.x - startX) > 1e-6 || Math.abs(tank.y - startY) > 1e-6;
            }
          }
        }
      }

      // Slide flush up to the obstacle edge using binary search along the movement segment
      let lo = 0;
      let hi = dist;
      for (let iter = 0; iter < 6; iter++) {
        const mid = (lo + hi) / 2;
        const cand = {
          x: tank.x + vec.x * mid,
          y: tank.y + vec.y * mid,
          width: tank.width,
          height: tank.height,
        };
        if (!this._collidesTerrainOrBounds(cand) && !this._collidesOtherTanks(tank, cand)) {
          lo = mid;
        } else {
          hi = mid;
        }
      }

      if (lo > 1e-4) {
        tank.x += vec.x * lo;
        tank.y += vec.y * lo;
        return true;
      }

      return false;
    }

    _tryFire(tank) {
      if (tank.fireCooldown > 0) {
        return false;
      }

      const isPlayer = tank.owner === 'player';
      const stats = TANK_STATS[tank.type];
      const maxBullets =
        isPlayer && tank.rapidFireTimer > 0 ? stats.rapidMaxBullets : stats.maxBullets;

      let activeCount = 0;
      for (let i = 0; i < this.bullets.length; i++) {
        if (this.bullets[i].ownerId === tank.id) {
          activeCount++;
        }
      }
      if (activeCount >= maxBullets) {
        return false;
      }

      const vec = DIR_VECTOR[tank.dir];
      const cx = tank.x + tank.width / 2;
      const cy = tank.y + tank.height / 2;
      const muzzleDist = tank.width / 2 + 1;

      const bullet = {
        id: this._allocId(),
        owner: tank.owner,
        ownerId: tank.id,
        dir: tank.dir,
        speed: tank.bulletSpeed,
        x: cx + vec.x * muzzleDist - BULLET_SIZE / 2,
        y: cy + vec.y * muzzleDist - BULLET_SIZE / 2,
        width: BULLET_SIZE,
        height: BULLET_SIZE,
        destroyed: false,
      };

      this.bullets.push(bullet);
      tank.fireCooldown =
        isPlayer && tank.rapidFireTimer > 0 ? stats.rapidFireCooldown : stats.fireCooldown;
      this._emit('fire', { owner: tank.owner, tankId: tank.id });
      return true;
    }

    _updateBullets(dt) {
      // 1. Advance bullets and check arena boundaries
      for (let i = 0; i < this.bullets.length; i++) {
        const b = this.bullets[i];
        const vec = DIR_VECTOR[b.dir];
        b.x += vec.x * b.speed * dt;
        b.y += vec.y * b.speed * dt;

        if (
          b.x < 0 ||
          b.y < 0 ||
          b.x + b.width > CANVAS_SIZE ||
          b.y + b.height > CANVAS_SIZE
        ) {
          b.destroyed = true;
          this._addExplosion(b.x + b.width / 2, b.y + b.height / 2, 12, 0.16, 'spark');
        }
      }

      // 2. Opposing bullet-vs-bullet cancellation
      for (let i = 0; i < this.bullets.length; i++) {
        const a = this.bullets[i];
        if (a.destroyed) continue;
        for (let j = i + 1; j < this.bullets.length; j++) {
          const b = this.bullets[j];
          if (b.destroyed || a.owner === b.owner) continue;
          if (rectsOverlap(a, b)) {
            a.destroyed = true;
            b.destroyed = true;
            this._addExplosion(
              (a.x + b.x + BULLET_SIZE) / 2,
              (a.y + b.y + BULLET_SIZE) / 2,
              14,
              0.18,
              'spark'
            );
            break;
          }
        }
      }

      // 3. Bullet-vs-terrain collisions
      for (let i = 0; i < this.bullets.length; i++) {
        const b = this.bullets[i];
        if (b.destroyed) continue;
        this._resolveBulletTerrain(b);
      }

      // 4. Bullet-vs-tank collisions
      for (let i = 0; i < this.bullets.length; i++) {
        const b = this.bullets[i];
        if (b.destroyed) continue;
        this._resolveBulletTanks(b);
      }

      this.bullets = this.bullets.filter((b) => !b.destroyed);
    }

    _resolveBulletTerrain(bullet) {
      const minCol = Math.max(0, Math.floor(bullet.x / TILE_SIZE));
      const maxCol = Math.min(GRID_COLS - 1, Math.floor((bullet.x + bullet.width - 0.001) / TILE_SIZE));
      const minRow = Math.max(0, Math.floor(bullet.y / TILE_SIZE));
      const maxRow = Math.min(GRID_ROWS - 1, Math.floor((bullet.y + bullet.height - 0.001) / TILE_SIZE));

      let hitBrick = false;
      let hitSteel = false;
      let hitBaseEnemy = false;
      let hitBasePlayer = false;

      for (let r = minRow; r <= maxRow; r++) {
        for (let c = minCol; c <= maxCol; c++) {
          const tile = this.grid[r][c];
          if (tile === TILE.BRICK) {
            this.grid[r][c] = TILE.EMPTY;
            hitBrick = true;
          } else if (tile === TILE.STEEL) {
            hitSteel = true;
          } else if (tile === TILE.BASE) {
            if (bullet.owner === 'enemy') {
              hitBaseEnemy = true;
            } else {
              hitBasePlayer = true;
            }
          }
        }
      }

      if (hitBrick || hitSteel || hitBaseEnemy || hitBasePlayer) {
        bullet.destroyed = true;
        const bx = bullet.x + bullet.width / 2;
        const by = bullet.y + bullet.height / 2;

        if (hitBaseEnemy && this.baseAlive) {
          this.baseAlive = false;
          const baseCx = SPAWN_POINTS.base.col * TILE_SIZE + TILE_SIZE / 2;
          const baseCy = SPAWN_POINTS.base.row * TILE_SIZE + TILE_SIZE / 2;
          this._addExplosion(baseCx, baseCy, 42, 0.55, 'big');
          this._emit('tank_explode', { target: 'base' });
        } else if (hitBasePlayer) {
          this._addExplosion(bx, by, 12, 0.16, 'spark');
          this._emit('hit_steel', { target: 'base_guard' });
        } else if (hitBrick) {
          this._addExplosion(bx, by, 16, 0.2, 'small');
          this._emit('hit_brick');
        } else if (hitSteel) {
          this._addExplosion(bx, by, 14, 0.18, 'spark');
          this._emit('hit_steel');
        }
      }
    }

    _resolveBulletTanks(bullet) {
      if (bullet.owner === 'player') {
        for (let i = 0; i < this.enemies.length; i++) {
          const enemy = this.enemies[i];
          if (!rectsOverlap(bullet, enemy)) continue;

          bullet.destroyed = true;
          enemy.hp -= 1;

          const ex = enemy.x + enemy.width / 2;
          const ey = enemy.y + enemy.height / 2;

          if (enemy.hp <= 0) {
            this.enemies.splice(i, 1);
            this.score += enemy.score;
            this._addExplosion(ex, ey, 32, 0.42, 'big');
            this._emit('tank_explode', { type: enemy.type, score: enemy.score });
            this._maybeDropPowerup(ex, ey);
          } else {
            this._addExplosion(bullet.x + bullet.width / 2, bullet.y + bullet.height / 2, 14, 0.18, 'spark');
            this._emit('hit_steel', { target: 'heavy_armor' });
          }
          return;
        }
      } else if (bullet.owner === 'enemy' && this.player && this.player.alive) {
        if (rectsOverlap(bullet, this.player)) {
          bullet.destroyed = true;
          if (this.player.shieldTimer > 0) {
            this._addExplosion(
              bullet.x + bullet.width / 2,
              bullet.y + bullet.height / 2,
              14,
              0.18,
              'spark'
            );
            this._emit('hit_steel', { target: 'shield' });
            return;
          }

          const px = this.player.x + this.player.width / 2;
          const py = this.player.y + this.player.height / 2;
          this._addExplosion(px, py, 34, 0.45, 'big');
          this.lives -= 1;
          this._emit('player_hit', { lives: this.lives });

          if (this.lives > 0) {
            this.player = this._createPlayerTank();
          } else {
            this.player.alive = false;
          }
        }
      }
    }

    _maybeDropPowerup(centerX, centerY) {
      if (this.rng() >= POWERUP_CONFIG.DROP_CHANCE) {
        return;
      }
      const idx = Math.floor(this.rng() * POWERUP_LIST.length) % POWERUP_LIST.length;
      const type = POWERUP_LIST[idx];
      const size = POWERUP_CONFIG.SIZE;
      const x = Math.max(8, Math.min(CANVAS_SIZE - size - 8, centerX - size / 2));
      const y = Math.max(8, Math.min(CANVAS_SIZE - size - 8, centerY - size / 2));

      this.powerups.push({
        id: this._allocId(),
        type,
        x,
        y,
        width: size,
        height: size,
        timer: POWERUP_CONFIG.LIFETIME,
      });
    }

    _updatePowerups(dt) {
      for (let i = this.powerups.length - 1; i >= 0; i--) {
        const pu = this.powerups[i];
        pu.timer -= dt;

        if (this.player && this.player.alive && rectsOverlap(this.player, pu)) {
          this._applyPowerup(pu);
          this.powerups.splice(i, 1);
          continue;
        }

        if (pu.timer <= 0) {
          this.powerups.splice(i, 1);
        }
      }
    }

    _applyPowerup(powerup) {
      if (powerup.type === POWERUP_TYPE.SHIELD) {
        this.player.shieldTimer = Math.max(
          this.player.shieldTimer,
          POWERUP_CONFIG.SHIELD_DURATION
        );
      } else if (powerup.type === POWERUP_TYPE.RAPID_FIRE) {
        this.player.rapidFireTimer = Math.max(
          this.player.rapidFireTimer,
          POWERUP_CONFIG.RAPID_FIRE_DURATION
        );
        this.player.fireCooldown = Math.min(
          this.player.fireCooldown,
          TANK_STATS[TANK_TYPE.PLAYER].rapidFireCooldown
        );
      } else if (powerup.type === POWERUP_TYPE.BOMB) {
        const destroyed = this.enemies.slice();
        this.enemies = [];
        for (let i = 0; i < destroyed.length; i++) {
          const e = destroyed[i];
          this.score += e.score;
          this._addExplosion(e.x + e.width / 2, e.y + e.height / 2, 34, 0.45, 'big');
        }
        if (destroyed.length > 0) {
          this._emit('tank_explode', { count: destroyed.length, source: 'bomb' });
        }
      }
      this._emit('powerup', { type: powerup.type });
    }

    _addExplosion(x, y, radius, duration, kind) {
      this.explosions.push({
        id: this._allocId(),
        x,
        y,
        radius,
        timer: duration,
        maxTimer: duration,
        kind: kind || 'small',
      });
    }

    _updateExplosions(dt) {
      for (let i = this.explosions.length - 1; i >= 0; i--) {
        this.explosions[i].timer -= dt;
        if (this.explosions[i].timer <= 0) {
          this.explosions.splice(i, 1);
        }
      }
    }

    _evaluateOutcome() {
      if (this.state !== GAME_STATE.PLAYING) {
        return;
      }

      if (!this.baseAlive || this.lives <= 0) {
        this.state = GAME_STATE.GAME_OVER;
        this._emit('game_over', { score: this.score, baseAlive: this.baseAlive });
        return;
      }

      if (this.spawnQueue.length === 0 && this.enemies.length === 0) {
        if (this.stageIndex >= STAGES.length - 1) {
          this.state = GAME_STATE.VICTORY;
          this._emit('victory', { score: this.score });
        } else {
          this.state = GAME_STATE.STAGE_CLEAR;
          this.stageClearTimer = STAGE_CLEAR_DELAY;
          this._emit('stage_clear', {
            stageIndex: this.stageIndex,
            stageNumber: this.stageIndex + 1,
            score: this.score,
          });
        }
      }
    }

    getSnapshot() {
      const stage = STAGES[this.stageIndex];
      return {
        state: this.state,
        stageIndex: this.stageIndex,
        stageNumber: this.stageIndex + 1,
        stageName: stage.name,
        totalStages: STAGES.length,
        score: this.score,
        lives: this.lives,
        baseAlive: this.baseAlive,
        remainingEnemies: this.spawnQueue.length,
        activeEnemies: this.enemies.length,
        totalEnemiesLeft: this.spawnQueue.length + this.enemies.length,
        stageClearTimer: this.stageClearTimer,
        grid: this.grid.map((row) => row.slice()),
        player: {
          id: this.player.id,
          x: this.player.x,
          y: this.player.y,
          width: this.player.width,
          height: this.player.height,
          dir: this.player.dir,
          alive: this.player.alive,
          shieldTimer: this.player.shieldTimer,
          rapidFireTimer: this.player.rapidFireTimer,
          fireCooldown: this.player.fireCooldown,
        },
        enemies: this.enemies.map((e) => ({
          id: e.id,
          type: e.type,
          x: e.x,
          y: e.y,
          width: e.width,
          height: e.height,
          dir: e.dir,
          hp: e.hp,
          maxHp: e.maxHp,
          score: e.score,
        })),
        bullets: this.bullets.map((b) => ({
          id: b.id,
          owner: b.owner,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
          dir: b.dir,
        })),
        powerups: this.powerups.map((p) => ({
          id: p.id,
          type: p.type,
          x: p.x,
          y: p.y,
          width: p.width,
          height: p.height,
          timer: p.timer,
        })),
        explosions: this.explosions.map((exp) => ({
          id: exp.id,
          x: exp.x,
          y: exp.y,
          radius: exp.radius,
          timer: exp.timer,
          maxTimer: exp.maxTimer,
          kind: exp.kind,
        })),
      };
    }
  }

  const exported = {
    GameEngine,
  };

  if (isNode) {
    module.exports = exported;
  } else {
    globalThis.TankBattle = Object.assign(globalThis.TankBattle || {}, exported);
  }
})();
