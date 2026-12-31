'use strict';

(function () {
  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('./constants')
      : globalThis.TankBattle;

  const { GRID_COLS, GRID_ROWS, TILE, TANK_TYPE } = constants;

  const SPAWN_POINTS = Object.freeze({
    enemies: Object.freeze([
      Object.freeze({ row: 0, col: 0 }),
      Object.freeze({ row: 0, col: 6 }),
      Object.freeze({ row: 0, col: 12 }),
    ]),
    player: Object.freeze({ row: 12, col: 4 }),
    base: Object.freeze({ row: 12, col: 6 }),
  });

  const BASE_SHIELD_TILES = Object.freeze([
    Object.freeze({ row: 11, col: 5 }),
    Object.freeze({ row: 11, col: 6 }),
    Object.freeze({ row: 11, col: 7 }),
    Object.freeze({ row: 12, col: 5 }),
    Object.freeze({ row: 12, col: 7 }),
  ]);

  const _ = TILE.EMPTY;
  const B = TILE.BRICK;
  const S = TILE.STEEL;
  const W = TILE.WATER;
  const G = TILE.BUSH;
  const E = TILE.BASE;

  const STAGES = Object.freeze([
    Object.freeze({
      id: 1,
      name: '钢铁前哨',
      maxActive: 3,
      spawnInterval: 2.5,
      waves: Object.freeze([
        TANK_TYPE.BASIC,
        TANK_TYPE.BASIC,
        TANK_TYPE.BASIC,
        TANK_TYPE.FAST,
        TANK_TYPE.BASIC,
        TANK_TYPE.BASIC,
        TANK_TYPE.FAST,
        TANK_TYPE.BASIC,
        TANK_TYPE.HEAVY,
        TANK_TYPE.BASIC,
      ]),
      grid: Object.freeze([
        Object.freeze([_, B, _, _, B, _, _, _, B, _, _, B, _]),
        Object.freeze([_, B, _, B, B, _, B, _, B, B, _, B, _]),
        Object.freeze([_, B, _, B, _, _, B, _, _, B, _, B, _]),
        Object.freeze([_, B, _, B, _, S, S, S, _, B, _, B, _]),
        Object.freeze([_, _, _, _, _, _, _, _, _, _, _, _, _]),
        Object.freeze([B, _, B, B, _, G, G, G, _, B, B, _, B]),
        Object.freeze([S, _, _, _, _, G, _, G, _, _, _, _, S]),
        Object.freeze([_, _, B, _, B, B, _, B, B, _, B, _, _]),
        Object.freeze([_, B, B, _, B, _, _, _, B, _, B, B, _]),
        Object.freeze([_, B, _, _, B, _, B, _, B, _, _, B, _]),
        Object.freeze([_, B, _, _, _, _, _, _, _, _, _, B, _]),
        Object.freeze([_, _, _, _, _, B, B, B, _, _, _, _, _]),
        Object.freeze([_, _, _, _, _, B, E, B, _, _, _, _, _]),
      ]),
    }),
    Object.freeze({
      id: 2,
      name: '河谷防线',
      maxActive: 4,
      spawnInterval: 2.2,
      waves: Object.freeze([
        TANK_TYPE.BASIC,
        TANK_TYPE.FAST,
        TANK_TYPE.BASIC,
        TANK_TYPE.HEAVY,
        TANK_TYPE.FAST,
        TANK_TYPE.BASIC,
        TANK_TYPE.FAST,
        TANK_TYPE.HEAVY,
        TANK_TYPE.BASIC,
        TANK_TYPE.FAST,
        TANK_TYPE.HEAVY,
        TANK_TYPE.BASIC,
        TANK_TYPE.FAST,
        TANK_TYPE.HEAVY,
      ]),
      grid: Object.freeze([
        Object.freeze([_, _, B, _, _, S, _, S, _, _, B, _, _]),
        Object.freeze([_, B, B, _, B, _, _, _, B, _, B, B, _]),
        Object.freeze([_, B, _, _, B, G, G, G, B, _, _, B, _]),
        Object.freeze([_, _, _, W, W, _, _, _, W, W, _, _, _]),
        Object.freeze([G, G, _, W, W, _, S, _, W, W, _, G, G]),
        Object.freeze([_, _, _, _, _, _, B, _, _, _, _, _, _]),
        Object.freeze([S, B, _, B, B, _, B, _, B, B, _, B, S]),
        Object.freeze([_, B, _, B, _, _, _, _, _, B, _, B, _]),
        Object.freeze([_, _, _, B, _, S, _, S, _, B, _, _, _]),
        Object.freeze([_, B, B, _, _, B, B, B, _, _, B, B, _]),
        Object.freeze([_, B, _, _, _, _, _, _, _, _, _, B, _]),
        Object.freeze([_, _, _, G, _, B, B, B, _, G, _, _, _]),
        Object.freeze([_, _, _, _, _, B, E, B, _, _, _, _, _]),
      ]),
    }),
    Object.freeze({
      id: 3,
      name: '铁幕决战',
      maxActive: 4,
      spawnInterval: 1.9,
      waves: Object.freeze([
        TANK_TYPE.FAST,
        TANK_TYPE.HEAVY,
        TANK_TYPE.BASIC,
        TANK_TYPE.FAST,
        TANK_TYPE.HEAVY,
        TANK_TYPE.FAST,
        TANK_TYPE.HEAVY,
        TANK_TYPE.BASIC,
        TANK_TYPE.FAST,
        TANK_TYPE.HEAVY,
        TANK_TYPE.FAST,
        TANK_TYPE.HEAVY,
        TANK_TYPE.BASIC,
        TANK_TYPE.FAST,
        TANK_TYPE.HEAVY,
        TANK_TYPE.HEAVY,
      ]),
      grid: Object.freeze([
        Object.freeze([_, _, S, _, _, _, _, _, _, _, S, _, _]),
        Object.freeze([_, B, B, _, S, B, _, B, S, _, B, B, _]),
        Object.freeze([_, B, G, _, _, B, _, B, _, _, G, B, _]),
        Object.freeze([_, _, G, W, _, _, S, _, _, W, G, _, _]),
        Object.freeze([B, B, _, W, B, _, _, _, B, W, _, B, B]),
        Object.freeze([_, _, _, _, B, G, G, G, B, _, _, _, _]),
        Object.freeze([S, _, S, _, _, G, B, G, _, _, S, _, S]),
        Object.freeze([_, _, B, B, _, _, _, _, _, B, B, _, _]),
        Object.freeze([_, B, B, _, S, B, _, B, S, _, B, B, _]),
        Object.freeze([_, B, _, _, B, _, _, _, B, _, _, B, _]),
        Object.freeze([_, _, _, B, _, _, B, _, _, B, _, _, _]),
        Object.freeze([_, G, _, _, _, B, B, B, _, _, _, G, _]),
        Object.freeze([_, _, _, _, _, B, E, B, _, _, _, _, _]),
      ]),
    }),
  ]);

  const VALID_TILE_VALUES = new Set(Object.values(TILE));

  function cloneStageGrid(stageIndex) {
    if (!Number.isInteger(stageIndex) || stageIndex < 0 || stageIndex >= STAGES.length) {
      throw new RangeError(`Invalid stageIndex: ${stageIndex}`);
    }
    return STAGES[stageIndex].grid.map((row) => row.slice());
  }

  function validateStage(stage) {
    const errors = [];
    if (!stage || typeof stage !== 'object') {
      return { valid: false, errors: ['Stage must be an object'] };
    }
    const { grid, waves, maxActive, spawnInterval } = stage;

    if (!Array.isArray(grid) || grid.length !== GRID_ROWS) {
      errors.push(`Grid must have exactly ${GRID_ROWS} rows`);
      return { valid: false, errors };
    }

    let baseCount = 0;
    for (let r = 0; r < GRID_ROWS; r++) {
      const row = grid[r];
      if (!Array.isArray(row) || row.length !== GRID_COLS) {
        errors.push(`Row ${r} must have exactly ${GRID_COLS} columns`);
        continue;
      }
      for (let c = 0; c < GRID_COLS; c++) {
        const val = row[c];
        if (!VALID_TILE_VALUES.has(val)) {
          errors.push(`Invalid tile value ${val} at (${r}, ${c})`);
        }
        if (val === TILE.BASE) {
          baseCount++;
        }
      }
    }

    const basePt = SPAWN_POINTS.base;
    if (grid[basePt.row]?.[basePt.col] !== TILE.BASE) {
      errors.push(`Base must be located at (${basePt.row}, ${basePt.col})`);
    }
    if (baseCount !== 1) {
      errors.push(`Stage must contain exactly 1 base tile, found ${baseCount}`);
    }

    for (const pt of BASE_SHIELD_TILES) {
      if (grid[pt.row]?.[pt.col] !== TILE.BRICK) {
        errors.push(`Base fortress tile at (${pt.row}, ${pt.col}) must be BRICK`);
      }
    }

    const playerPt = SPAWN_POINTS.player;
    if (grid[playerPt.row]?.[playerPt.col] !== TILE.EMPTY) {
      errors.push(`Player spawn at (${playerPt.row}, ${playerPt.col}) must be EMPTY`);
    }

    for (const pt of SPAWN_POINTS.enemies) {
      if (grid[pt.row]?.[pt.col] !== TILE.EMPTY) {
        errors.push(`Enemy spawn at (${pt.row}, ${pt.col}) must be EMPTY`);
      }
    }

    if (!Array.isArray(waves) || waves.length === 0) {
      errors.push('Stage waves must be a non-empty array');
    }
    if (typeof maxActive !== 'number' || maxActive < 1) {
      errors.push('Stage maxActive must be >= 1');
    }
    if (typeof spawnInterval !== 'number' || spawnInterval <= 0) {
      errors.push('Stage spawnInterval must be > 0');
    }

    return { valid: errors.length === 0, errors };
  }

  const exported = {
    SPAWN_POINTS,
    BASE_SHIELD_TILES,
    STAGES,
    cloneStageGrid,
    validateStage,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    globalThis.TankBattle = Object.assign(globalThis.TankBattle || {}, exported);
  }
})();
