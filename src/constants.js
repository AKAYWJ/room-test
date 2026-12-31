'use strict';

(function () {
  const GRID_COLS = 13;
  const GRID_ROWS = 13;
  const TILE_SIZE = 48;
  const CANVAS_SIZE = GRID_COLS * TILE_SIZE; // 624

  const TANK_SIZE = 38;
  const BULLET_SIZE = 8;
  const CORNER_SNAP_THRESHOLD = 12;

  const FIXED_DT = 1 / 60;
  const MAX_FRAME_DT = 0.05;
  const MAX_SUBSTEPS = 5;

  const TILE = Object.freeze({
    EMPTY: 0,
    BRICK: 1,
    STEEL: 2,
    WATER: 3,
    BUSH: 4,
    BASE: 5,
  });

  const DIR = Object.freeze({
    UP: 'UP',
    DOWN: 'DOWN',
    LEFT: 'LEFT',
    RIGHT: 'RIGHT',
  });

  const DIR_LIST = Object.freeze([DIR.UP, DIR.DOWN, DIR.LEFT, DIR.RIGHT]);

  const DIR_VECTOR = Object.freeze({
    [DIR.UP]: Object.freeze({ x: 0, y: -1 }),
    [DIR.DOWN]: Object.freeze({ x: 0, y: 1 }),
    [DIR.LEFT]: Object.freeze({ x: -1, y: 0 }),
    [DIR.RIGHT]: Object.freeze({ x: 1, y: 0 }),
  });

  const GAME_STATE = Object.freeze({
    MENU: 'MENU',
    PLAYING: 'PLAYING',
    PAUSED: 'PAUSED',
    STAGE_CLEAR: 'STAGE_CLEAR',
    GAME_OVER: 'GAME_OVER',
    VICTORY: 'VICTORY',
  });

  const TANK_TYPE = Object.freeze({
    PLAYER: 'PLAYER',
    BASIC: 'BASIC',
    FAST: 'FAST',
    HEAVY: 'HEAVY',
  });

  const TANK_STATS = Object.freeze({
    [TANK_TYPE.PLAYER]: Object.freeze({
      hp: 1,
      speed: 156,
      bulletSpeed: 370,
      fireCooldown: 0.3,
      rapidFireCooldown: 0.14,
      maxBullets: 1,
      rapidMaxBullets: 2,
      score: 0,
      lives: 3,
      respawnShield: 2.5,
    }),
    [TANK_TYPE.BASIC]: Object.freeze({
      hp: 1,
      speed: 96,
      bulletSpeed: 280,
      fireCooldown: 1.15,
      maxBullets: 1,
      score: 100,
    }),
    [TANK_TYPE.FAST]: Object.freeze({
      hp: 1,
      speed: 146,
      bulletSpeed: 340,
      fireCooldown: 0.85,
      maxBullets: 1,
      score: 200,
    }),
    [TANK_TYPE.HEAVY]: Object.freeze({
      hp: 3,
      speed: 72,
      bulletSpeed: 265,
      fireCooldown: 1.35,
      maxBullets: 1,
      score: 400,
    }),
  });

  const POWERUP_TYPE = Object.freeze({
    SHIELD: 'SHIELD',
    RAPID_FIRE: 'RAPID_FIRE',
    BOMB: 'BOMB',
  });

  const POWERUP_LIST = Object.freeze([
    POWERUP_TYPE.SHIELD,
    POWERUP_TYPE.RAPID_FIRE,
    POWERUP_TYPE.BOMB,
  ]);

  const POWERUP_CONFIG = Object.freeze({
    SHIELD_DURATION: 6.0,
    RAPID_FIRE_DURATION: 8.0,
    LIFETIME: 12.0,
    DROP_CHANCE: 0.32,
    SIZE: 32,
  });

  const STAGE_CLEAR_DELAY = 2.6;
  const HIGH_SCORE_STORAGE_KEY = 'tank_battle_high_score_v1';

  const exported = {
    GRID_COLS,
    GRID_ROWS,
    TILE_SIZE,
    CANVAS_SIZE,
    TANK_SIZE,
    BULLET_SIZE,
    CORNER_SNAP_THRESHOLD,
    FIXED_DT,
    MAX_FRAME_DT,
    MAX_SUBSTEPS,
    TILE,
    DIR,
    DIR_LIST,
    DIR_VECTOR,
    GAME_STATE,
    TANK_TYPE,
    TANK_STATS,
    POWERUP_TYPE,
    POWERUP_LIST,
    POWERUP_CONFIG,
    STAGE_CLEAR_DELAY,
    HIGH_SCORE_STORAGE_KEY,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    globalThis.TankBattle = Object.assign(globalThis.TankBattle || {}, exported);
  }
})();
