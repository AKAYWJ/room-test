'use strict';

(function () {
  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('./constants')
      : globalThis.TankBattle;

  const { DIR, DIR_LIST, DIR_VECTOR, TANK_TYPE, TILE_SIZE, CANVAS_SIZE, TILE } = constants;

  const BLOCKING_TILES = new Set([TILE.BRICK, TILE.STEEL, TILE.WATER, TILE.BASE]);

  function defaultCanMoveInDir(enemy, dir, context) {
    if (context && typeof context.canMoveInDir === 'function') {
      return context.canMoveInDir(enemy, dir);
    }
    const vec = DIR_VECTOR[dir];
    const probeDist = 4;
    const nx = enemy.x + vec.x * probeDist;
    const ny = enemy.y + vec.y * probeDist;
    const w = enemy.width || 38;
    const h = enemy.height || 38;

    if (nx < 0 || ny < 0 || nx + w > CANVAS_SIZE || ny + h > CANVAS_SIZE) {
      return false;
    }

    if (!context || !Array.isArray(context.grid)) {
      return true;
    }

    const minCol = Math.floor(nx / TILE_SIZE);
    const maxCol = Math.floor((nx + w - 0.001) / TILE_SIZE);
    const minRow = Math.floor(ny / TILE_SIZE);
    const maxRow = Math.floor((ny + h - 0.001) / TILE_SIZE);

    for (let r = minRow; r <= maxRow; r++) {
      const row = context.grid[r];
      if (!row) return false;
      for (let c = minCol; c <= maxCol; c++) {
        if (BLOCKING_TILES.has(row[c])) {
          return false;
        }
      }
    }
    return true;
  }

  function pickTargetDirection(enemy, target, candidates, rng) {
    if (!target || candidates.length === 0) return null;

    const ex = enemy.x + (enemy.width || 38) / 2;
    const ey = enemy.y + (enemy.height || 38) / 2;
    const dx = target.x - ex;
    const dy = target.y - ey;

    const preferred = [];
    if (Math.abs(dy) >= Math.abs(dx)) {
      preferred.push(dy >= 0 ? DIR.DOWN : DIR.UP);
      preferred.push(dx >= 0 ? DIR.RIGHT : DIR.LEFT);
    } else {
      preferred.push(dx >= 0 ? DIR.RIGHT : DIR.LEFT);
      preferred.push(dy >= 0 ? DIR.DOWN : DIR.UP);
    }

    const matching = preferred.filter((d) => candidates.includes(d));
    if (matching.length === 0) return null;
    if (matching.length === 1) return matching[0];
    return rng() < 0.72 ? matching[0] : matching[1];
  }

  function isFacingTarget(enemy, target, tolerance) {
    if (!target) return false;
    const ex = enemy.x + (enemy.width || 38) / 2;
    const ey = enemy.y + (enemy.height || 38) / 2;
    const dx = target.x - ex;
    const dy = target.y - ey;

    if (enemy.dir === DIR.UP) return Math.abs(dx) <= tolerance && dy < 0;
    if (enemy.dir === DIR.DOWN) return Math.abs(dx) <= tolerance && dy > 0;
    if (enemy.dir === DIR.LEFT) return Math.abs(dy) <= tolerance && dx < 0;
    if (enemy.dir === DIR.RIGHT) return Math.abs(dy) <= tolerance && dx > 0;
    return false;
  }

  function decideEnemyAction(enemy, context, dt, rng) {
    const rand = typeof rng === 'function' ? rng : Math.random;
    const safeDt = typeof dt === 'number' && dt > 0 ? dt : 1 / 60;
    const baseTarget = context?.basePos || {
      x: 6 * TILE_SIZE + TILE_SIZE / 2,
      y: 12 * TILE_SIZE + TILE_SIZE / 2,
    };
    const playerTarget =
      context?.player && context.player.alive
        ? {
            x: context.player.x + context.player.width / 2,
            y: context.player.y + context.player.height / 2,
          }
        : null;

    let dir = enemy.dir || DIR.DOWN;
    let nextAiTimer = typeof enemy.aiTimer === 'number' ? enemy.aiTimer : 1.0;

    const currentClear = !enemy.blocked && defaultCanMoveInDir(enemy, dir, context);
    const shouldRethink = !currentClear || nextAiTimer <= 0;

    if (shouldRethink) {
      const passable = DIR_LIST.filter((d) => defaultCanMoveInDir(enemy, d, context));
      const alternatives = passable.filter((d) => d !== dir);
      const pool = !currentClear
        ? alternatives.length > 0
          ? alternatives
          : passable.length > 0
            ? passable
            : DIR_LIST
        : passable.length > 0
          ? passable
          : DIR_LIST;

      const biasRoll = rand();
      let chosen = null;

      if (biasRoll < 0.42) {
        chosen = pickTargetDirection(enemy, baseTarget, pool, rand);
      } else if (biasRoll < 0.72 && playerTarget) {
        chosen = pickTargetDirection(enemy, playerTarget, pool, rand);
      }

      if (!chosen) {
        const idx = Math.floor(rand() * pool.length) % pool.length;
        chosen = pool[idx];
      }

      dir = chosen;
      nextAiTimer = 1.1 + rand() * 1.5;
    }

    let shouldFire = false;
    if ((enemy.fireCooldown || 0) <= 0) {
      const alignedWithBase = isFacingTarget(enemy, baseTarget, TILE_SIZE * 0.65);
      const alignedWithPlayer = isFacingTarget(enemy, playerTarget, TILE_SIZE * 0.65);

      if (alignedWithBase || alignedWithPlayer) {
        shouldFire = true;
      } else {
        const fireRate =
          enemy.type === TANK_TYPE.FAST
            ? 1.9
            : enemy.type === TANK_TYPE.HEAVY
              ? 1.25
              : 1.4;
        const prob = 1 - Math.exp(-fireRate * safeDt);
        shouldFire = rand() < prob;
      }
    }

    return {
      dir,
      shouldMove: true,
      shouldFire,
      nextAiTimer,
    };
  }

  const exported = {
    decideEnemyAction,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    globalThis.TankBattle = Object.assign(globalThis.TankBattle || {}, exported);
  }
})();
