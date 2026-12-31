'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const constants = require('../src/constants');
const maps = require('../src/maps');
const ai = require('../src/ai');
const { GameEngine } = require('../src/engine');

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
  GAME_STATE,
  TANK_TYPE,
  TANK_STATS,
  POWERUP_TYPE,
  POWERUP_CONFIG,
  STAGE_CLEAR_DELAY,
} = constants;

const { STAGES, SPAWN_POINTS, BASE_SHIELD_TILES, cloneStageGrid, validateStage } = maps;
const { decideEnemyAction } = ai;

function createSeededRng(seed = 123456789) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function createEmptyGridWithBase() {
  const grid = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(TILE.EMPTY));
  grid[SPAWN_POINTS.base.row][SPAWN_POINTS.base.col] = TILE.BASE;
  return grid;
}

function tilePos(row, col, size = TANK_SIZE) {
  const offset = (TILE_SIZE - size) / 2;
  return { x: col * TILE_SIZE + offset, y: row * TILE_SIZE + offset };
}

function createTestEngine(options = {}) {
  const events = [];
  const engine = new GameEngine({
    rng: options.rng || createSeededRng(42),
    onEvent: (name, payload) => events.push({ name, payload }),
  });
  return { engine, events };
}

function setupCleanPlayingEngine(options = {}) {
  const { engine, events } = createTestEngine(options);
  engine.startNewGame();
  engine.grid = createEmptyGridWithBase();
  // Keep a dormant queued enemy so unit tests stay in PLAYING unless testing STAGE_CLEAR
  engine.spawnQueue = [TANK_TYPE.BASIC];
  engine.spawnTimer = 9999;
  engine.enemies = [];
  engine.bullets = [];
  engine.powerups = [];
  engine.explosions = [];
  engine.player.shieldTimer = 0;
  engine.player.rapidFireTimer = 0;
  engine.player.fireCooldown = 0;
  const center = tilePos(6, 6);
  engine.player.x = center.x;
  engine.player.y = center.y;
  engine.player.dir = DIR.UP;
  events.length = 0;
  return { engine, events };
}

function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

// ============================================================================
// 1. Stage Maps Topology Validation & Deep-Copy Isolation
// ============================================================================

test('Maps: all 3 stages pass 13x13 topology validation with valid base & spawns', () => {
  assert.equal(STAGES.length, 3);
  for (let i = 0; i < STAGES.length; i++) {
    const stage = STAGES[i];
    const result = validateStage(stage);
    assert.equal(result.valid, true, `Stage ${i + 1} invalid: ${result.errors.join('; ')}`);
    assert.equal(result.errors.length, 0);
    assert.equal(stage.grid.length, GRID_ROWS);
    for (const row of stage.grid) {
      assert.equal(row.length, GRID_COLS);
    }
    assert.equal(stage.grid[SPAWN_POINTS.base.row][SPAWN_POINTS.base.col], TILE.BASE);
    assert.equal(stage.grid[SPAWN_POINTS.player.row][SPAWN_POINTS.player.col], TILE.EMPTY);
    for (const pt of SPAWN_POINTS.enemies) {
      assert.equal(stage.grid[pt.row][pt.col], TILE.EMPTY);
    }
    for (const pt of BASE_SHIELD_TILES) {
      assert.equal(stage.grid[pt.row][pt.col], TILE.BRICK);
    }
  }
});

test('Maps: cloneStageGrid returns deep copy isolated from STAGES & validates range', () => {
  const copyA = cloneStageGrid(0);
  const copyB = cloneStageGrid(0);
  const originalTile = STAGES[0].grid[0][1];
  copyA[0][1] = TILE.STEEL;

  assert.equal(STAGES[0].grid[0][1], originalTile);
  assert.equal(copyB[0][1], originalTile);
  assert.throws(() => cloneStageGrid(-1), RangeError);
  assert.throws(() => cloneStageGrid(STAGES.length), RangeError);
});

test('Maps: validateStage rejects corrupted topology', () => {
  const brokenGrid = cloneStageGrid(0);
  brokenGrid[SPAWN_POINTS.player.row][SPAWN_POINTS.player.col] = TILE.STEEL;
  brokenGrid[SPAWN_POINTS.base.row][SPAWN_POINTS.base.col] = TILE.EMPTY;
  const res = validateStage({
    ...STAGES[0],
    grid: brokenGrid,
  });
  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 2);
});

// ============================================================================
// 2. Initial MENU State, Pause & Snapshot Integrity
// ============================================================================

test('Engine: initial MENU state exposes stage 1 enemy count and does not simulate', () => {
  const { engine } = createTestEngine();
  const snap = engine.getSnapshot();

  assert.equal(snap.state, GAME_STATE.MENU);
  assert.equal(snap.stageIndex, 0);
  assert.equal(snap.stageNumber, 1);
  assert.equal(snap.lives, TANK_STATS[TANK_TYPE.PLAYER].lives);
  assert.equal(snap.baseAlive, true);
  assert.equal(snap.remainingEnemies, STAGES[0].waves.length);
  assert.equal(snap.activeEnemies, 0);
  assert.equal(snap.totalEnemiesLeft, STAGES[0].waves.length);

  engine.setInput({ moveDir: DIR.UP, fire: true });
  const startY = snap.player.y;
  engine.step(1.0);

  const after = engine.getSnapshot();
  assert.equal(after.state, GAME_STATE.MENU);
  assert.equal(after.player.y, startY);
  assert.equal(after.bullets.length, 0);
  assert.equal(after.totalEnemiesLeft, STAGES[0].waves.length);
});

test('Engine: togglePause freezes and resumes simulation cleanly', () => {
  const { engine } = setupCleanPlayingEngine();
  const startY = engine.player.y;

  engine.togglePause();
  assert.equal(engine.state, GAME_STATE.PAUSED);

  engine.setInput({ moveDir: DIR.UP, fire: true });
  engine.step(0.5);
  assert.equal(engine.player.y, startY);
  assert.equal(engine.bullets.length, 0);

  engine.togglePause();
  assert.equal(engine.state, GAME_STATE.PLAYING);
  engine.step(0.1);
  assert.ok(engine.player.y < startY);
});

// ============================================================================
// 3. Player Movement, Bounds, Terrain Blocking & Corner Assist
// ============================================================================

test('Movement: player moves in all 4 directions and respects arena bounds', () => {
  const { engine } = setupCleanPlayingEngine();

  // UP
  const y0 = engine.player.y;
  engine.setInput({ moveDir: DIR.UP, fire: false });
  engine.step(0.1);
  assert.equal(engine.player.dir, DIR.UP);
  assert.ok(engine.player.y < y0);

  // DOWN
  const y1 = engine.player.y;
  engine.setInput({ moveDir: DIR.DOWN, fire: false });
  engine.step(0.1);
  assert.equal(engine.player.dir, DIR.DOWN);
  assert.ok(engine.player.y > y1);

  // LEFT
  const x0 = engine.player.x;
  engine.setInput({ moveDir: DIR.LEFT, fire: false });
  engine.step(0.1);
  assert.equal(engine.player.dir, DIR.LEFT);
  assert.ok(engine.player.x < x0);

  // RIGHT
  const x1 = engine.player.x;
  engine.setInput({ moveDir: DIR.RIGHT, fire: false });
  engine.step(0.1);
  assert.equal(engine.player.dir, DIR.RIGHT);
  assert.ok(engine.player.x > x1);

  // Push against all 4 arena edges
  engine.setInput({ moveDir: DIR.LEFT, fire: false });
  engine.step(5.0);
  assert.ok(engine.player.x >= 0 && engine.player.x < 1);

  engine.setInput({ moveDir: DIR.UP, fire: false });
  engine.step(5.0);
  assert.ok(engine.player.y >= 0 && engine.player.y < 1);

  engine.setInput({ moveDir: DIR.RIGHT, fire: false });
  engine.step(5.0);
  assert.ok(engine.player.x + TANK_SIZE <= CANVAS_SIZE);
  assert.ok(CANVAS_SIZE - (engine.player.x + TANK_SIZE) < 1);

  engine.setInput({ moveDir: DIR.DOWN, fire: false });
  engine.step(5.0);
  assert.ok(engine.player.y + TANK_SIZE <= CANVAS_SIZE);
  assert.ok(CANVAS_SIZE - (engine.player.y + TANK_SIZE) < 1);
});

test('Movement: BRICK, STEEL, WATER, BASE block player while BUSH is passable', () => {
  for (const tileType of [TILE.BRICK, TILE.STEEL, TILE.WATER, TILE.BASE]) {
    const { engine } = setupCleanPlayingEngine();
    engine.grid[5][6] = tileType;
    const pos = tilePos(6, 6);
    engine.player.x = pos.x;
    engine.player.y = pos.y;

    engine.setInput({ moveDir: DIR.UP, fire: false });
    engine.step(0.6);

    // Must stop at or below the bottom edge of row 5 (y >= 6 * TILE_SIZE)
    assert.ok(
      engine.player.y >= 6 * TILE_SIZE - 0.01,
      `Tile ${tileType} failed to block tank (y=${engine.player.y})`
    );
  }

  // BUSH must be passable
  const { engine } = setupCleanPlayingEngine();
  engine.grid[5][6] = TILE.BUSH;
  const pos = tilePos(6, 6);
  engine.player.x = pos.x;
  engine.player.y = pos.y;

  engine.setInput({ moveDir: DIR.UP, fire: false });
  engine.step(0.5);
  assert.ok(engine.player.y < 5 * TILE_SIZE, 'Tank should pass freely through BUSH');
});

test('Movement: corner assist aligns player into 1-tile vertical and horizontal corridors', () => {
  // Vertical corridor at col=6, row=5 flanked by BRICK at (5,5) and (5,7)
  {
    const { engine } = setupCleanPlayingEngine();
    engine.grid[5][5] = TILE.BRICK;
    engine.grid[5][7] = TILE.BRICK;

    const aligned = tilePos(6, 6);
    // Offset horizontally by 9px (<= CORNER_SNAP_THRESHOLD=12) so tank clips (5,7)
    const startX = aligned.x + 9;
    engine.player.x = startX;
    engine.player.y = 6 * TILE_SIZE;

    engine.setInput({ moveDir: DIR.UP, fire: false });
    engine.step(0.5);

    assert.ok(
      engine.player.x < startX,
      `Expected corner assist to pull x from ${startX} toward ${aligned.x}, got ${engine.player.x}`
    );
    assert.ok(
      engine.player.y < 5 * TILE_SIZE,
      `Expected tank to enter vertical corridor, y=${engine.player.y}`
    );
  }

  // Horizontal corridor at row=6, col=7 flanked by STEEL at (5,7) and (7,7)
  {
    const { engine } = setupCleanPlayingEngine();
    engine.grid[5][7] = TILE.STEEL;
    engine.grid[7][7] = TILE.STEEL;

    const aligned = tilePos(6, 6);
    // Offset vertically by -10px (within CORNER_SNAP_THRESHOLD)
    const startY = aligned.y - Math.min(10, CORNER_SNAP_THRESHOLD);
    engine.player.x = 7 * TILE_SIZE - TANK_SIZE;
    engine.player.y = startY;

    engine.setInput({ moveDir: DIR.RIGHT, fire: false });
    engine.step(0.5);

    assert.ok(
      engine.player.y > startY,
      `Expected corner assist to pull y from ${startY} toward ${aligned.y}, got ${engine.player.y}`
    );
    assert.ok(
      engine.player.x > 7 * TILE_SIZE,
      `Expected tank to enter horizontal corridor, x=${engine.player.x}`
    );
  }
});

// ============================================================================
// 4. Bullet Rules (Brick, Steel, Water, Bush, Bullet-vs-Bullet, Base Protection)
// ============================================================================

test('Bullets: destroys BRICK, stops at STEEL, flies across WATER and BUSH', () => {
  // BRICK destroyed
  {
    const { engine, events } = setupCleanPlayingEngine();
    engine.grid[4][6] = TILE.BRICK;
    engine.player.dir = DIR.UP;
    engine.setInput({ moveDir: null, fire: true });
    engine.step(FIXED_DT);
    engine.setInput({ moveDir: null, fire: false });
    engine.step(0.5);

    assert.equal(engine.grid[4][6], TILE.EMPTY);
    assert.equal(engine.bullets.length, 0);
    assert.ok(events.some((e) => e.name === 'hit_brick'));
  }

  // STEEL blocks bullet and stays intact
  {
    const { engine, events } = setupCleanPlayingEngine();
    engine.grid[4][6] = TILE.STEEL;
    engine.player.dir = DIR.UP;
    engine.setInput({ moveDir: null, fire: true });
    engine.step(FIXED_DT);
    engine.setInput({ moveDir: null, fire: false });
    engine.step(0.5);

    assert.equal(engine.grid[4][6], TILE.STEEL);
    assert.equal(engine.bullets.length, 0);
    assert.ok(events.some((e) => e.name === 'hit_steel'));
  }

  // WATER & BUSH allow bullets to fly over and destroy BRICK behind them
  {
    const { engine } = setupCleanPlayingEngine();
    engine.grid[5][6] = TILE.WATER;
    engine.grid[4][6] = TILE.BUSH;
    engine.grid[3][6] = TILE.BRICK;
    engine.player.dir = DIR.UP;
    engine.setInput({ moveDir: null, fire: true });
    engine.step(FIXED_DT);
    engine.setInput({ moveDir: null, fire: false });
    engine.step(0.6);

    assert.equal(engine.grid[5][6], TILE.WATER);
    assert.equal(engine.grid[4][6], TILE.BUSH);
    assert.equal(engine.grid[3][6], TILE.EMPTY);
  }
});

test('Bullets: opposing player and enemy bullets cancel each other on collision', () => {
  const { engine } = setupCleanPlayingEngine();
  const cx = 6 * TILE_SIZE + TILE_SIZE / 2 - BULLET_SIZE / 2;

  engine.bullets.push(
    {
      id: 9001,
      owner: 'player',
      ownerId: engine.player.id,
      dir: DIR.UP,
      speed: 370,
      x: cx,
      y: 7 * TILE_SIZE,
      width: BULLET_SIZE,
      height: BULLET_SIZE,
      destroyed: false,
    },
    {
      id: 9002,
      owner: 'enemy',
      ownerId: 999,
      dir: DIR.DOWN,
      speed: 280,
      x: cx,
      y: 4 * TILE_SIZE,
      width: BULLET_SIZE,
      height: BULLET_SIZE,
      destroyed: false,
    }
  );

  // Move player away so bullets only meet each other
  const safePos = tilePos(10, 1);
  engine.player.x = safePos.x;
  engine.player.y = safePos.y;

  engine.step(0.5);
  assert.equal(engine.bullets.length, 0, 'Opposing bullets must cancel each other out');
  assert.equal(engine.baseAlive, true);
  assert.equal(engine.lives, 3);
});

test('Bullets: enemy bullet destroys BASE -> GAME_OVER, player bullet does NOT harm BASE', () => {
  // Player fires directly into own base -> base remains alive
  {
    const { engine, events } = setupCleanPlayingEngine();
    const pos = tilePos(10, 6);
    engine.player.x = pos.x;
    engine.player.y = pos.y;
    engine.player.dir = DIR.DOWN;

    engine.setInput({ moveDir: null, fire: true });
    engine.step(0.5);

    assert.equal(engine.baseAlive, true);
    assert.equal(engine.state, GAME_STATE.PLAYING);
    assert.equal(engine.bullets.length, 0);
    assert.ok(events.some((e) => e.name === 'hit_steel'));
  }

  // Enemy bullet hits base -> base destroyed & GAME_OVER
  {
    const { engine, events } = setupCleanPlayingEngine();
    const baseCx = SPAWN_POINTS.base.col * TILE_SIZE + TILE_SIZE / 2;
    engine.bullets.push({
      id: 9100,
      owner: 'enemy',
      ownerId: 888,
      dir: DIR.DOWN,
      speed: 280,
      x: baseCx - BULLET_SIZE / 2,
      y: 11 * TILE_SIZE,
      width: BULLET_SIZE,
      height: BULLET_SIZE,
      destroyed: false,
    });

    engine.step(0.5);

    assert.equal(engine.baseAlive, false);
    assert.equal(engine.state, GAME_STATE.GAME_OVER);
    assert.ok(events.some((e) => e.name === 'game_over'));
  }
});

// ============================================================================
// 5. Combat, Enemy Types (BASIC/FAST/HEAVY), Powerups & Player Lives
// ============================================================================

test('Combat: BASIC (100), FAST (200), HEAVY (3 HP, 400) damage & scoring work accurately', () => {
  // Deterministic rng returning 0.99 disables random powerup drop during this test
  const { engine, events } = setupCleanPlayingEngine({ rng: () => 0.99 });

  const playerPos = tilePos(9, 6);
  engine.player.x = playerPos.x;
  engine.player.y = playerPos.y;
  engine.player.dir = DIR.UP;

  // Keep a dummy reserve enemy so killing test targets doesn't prematurely clear stage
  engine.spawnQueue = [TANK_TYPE.BASIC];
  engine.spawnTimer = 999;

  // Place BASIC enemy directly above player
  const targetPos = tilePos(6, 6);
  const basic = engine._createEnemyTank(TANK_TYPE.BASIC, 6, 6);
  basic.x = targetPos.x;
  basic.y = targetPos.y;
  basic.speed = 0;
  basic.fireCooldown = 999;
  engine.enemies.push(basic);

  engine.setInput({ moveDir: null, fire: true });
  engine.step(FIXED_DT);
  engine.setInput({ moveDir: null, fire: false });
  engine.step(0.5);

  assert.equal(engine.enemies.length, 0);
  assert.equal(engine.score, 100);

  // Place FAST enemy
  const fast = engine._createEnemyTank(TANK_TYPE.FAST, 6, 6);
  fast.speed = 0;
  fast.fireCooldown = 999;
  engine.enemies.push(fast);
  engine.player.fireCooldown = 0;

  engine.setInput({ moveDir: null, fire: true });
  engine.step(FIXED_DT);
  engine.setInput({ moveDir: null, fire: false });
  engine.step(0.5);

  assert.equal(engine.enemies.length, 0);
  assert.equal(engine.score, 300);

  // Place HEAVY enemy (3 HP, 400 pts)
  const heavy = engine._createEnemyTank(TANK_TYPE.HEAVY, 6, 6);
  heavy.speed = 0;
  heavy.fireCooldown = 999;
  engine.enemies.push(heavy);
  assert.equal(heavy.hp, 3);

  // Shot 1: HP 3 -> 2, score unchanged
  engine.player.fireCooldown = 0;
  engine.setInput({ moveDir: null, fire: true });
  engine.step(FIXED_DT);
  engine.setInput({ moveDir: null, fire: false });
  engine.step(0.5);
  assert.equal(engine.enemies.length, 1);
  assert.equal(engine.enemies[0].hp, 2);
  assert.equal(engine.score, 300);

  // Shot 2: HP 2 -> 1, score unchanged
  engine.player.fireCooldown = 0;
  engine.setInput({ moveDir: null, fire: true });
  engine.step(FIXED_DT);
  engine.setInput({ moveDir: null, fire: false });
  engine.step(0.5);
  assert.equal(engine.enemies.length, 1);
  assert.equal(engine.enemies[0].hp, 1);
  assert.equal(engine.score, 300);

  // Shot 3: HP 1 -> 0, destroyed, +400 score
  engine.player.fireCooldown = 0;
  engine.setInput({ moveDir: null, fire: true });
  engine.step(FIXED_DT);
  engine.setInput({ moveDir: null, fire: false });
  engine.step(0.5);
  assert.equal(engine.enemies.length, 0);
  assert.equal(engine.score, 700);
  assert.ok(events.some((e) => e.name === 'tank_explode' && e.payload?.type === TANK_TYPE.HEAVY));
});

test('Powerups: SHIELD grants bullet immunity; without shield losing all lives -> GAME_OVER', () => {
  const { engine, events } = setupCleanPlayingEngine();
  engine.spawnQueue = [TANK_TYPE.BASIC];
  engine.spawnTimer = 999;

  // Pick up SHIELD powerup placed right on player
  engine.powerups.push({
    id: 5001,
    type: POWERUP_TYPE.SHIELD,
    x: engine.player.x,
    y: engine.player.y,
    width: POWERUP_CONFIG.SIZE,
    height: POWERUP_CONFIG.SIZE,
    timer: POWERUP_CONFIG.LIFETIME,
  });

  engine.step(FIXED_DT);
  assert.equal(engine.powerups.length, 0);
  assert.ok(engine.player.shieldTimer >= POWERUP_CONFIG.SHIELD_DURATION - 0.1);
  assert.ok(events.some((e) => e.name === 'powerup' && e.payload?.type === POWERUP_TYPE.SHIELD));

  // Fire enemy bullet into shielded player -> no damage
  let nextEnemyBulletId = 10000;
  const fireEnemyBulletAtPlayer = () => {
    engine.bullets.push({
      id: nextEnemyBulletId++,
      owner: 'enemy',
      ownerId: 777,
      dir: DIR.DOWN,
      speed: 280,
      x: engine.player.x + TANK_SIZE / 2 - BULLET_SIZE / 2,
      y: engine.player.y - 20,
      width: BULLET_SIZE,
      height: BULLET_SIZE,
      destroyed: false,
    });
  };

  fireEnemyBulletAtPlayer();
  engine.step(0.2);
  assert.equal(engine.lives, 3);
  assert.equal(engine.state, GAME_STATE.PLAYING);

  // Strip shield and take 3 hits -> GAME_OVER
  for (let expectedLives = 2; expectedLives >= 0; expectedLives--) {
    engine.player.shieldTimer = 0;
    fireEnemyBulletAtPlayer();
    engine.step(0.2);
    assert.equal(engine.lives, expectedLives);
    if (expectedLives > 0) {
      assert.equal(engine.state, GAME_STATE.PLAYING);
      assert.ok(engine.player.shieldTimer > 0, 'Respawn must grant invulnerability shield');
    }
  }

  assert.equal(engine.lives, 0);
  assert.equal(engine.player.alive, false);
  assert.equal(engine.state, GAME_STATE.GAME_OVER);
  assert.ok(events.some((e) => e.name === 'game_over'));
});

test('Powerups: RAPID_FIRE raises active bullet cap from 1 to 2 and shortens cooldown', () => {
  const { engine } = setupCleanPlayingEngine();
  engine.spawnQueue = [TANK_TYPE.BASIC];
  engine.spawnTimer = 999;

  // Position near bottom so bullets travel far across empty map
  const startPos = tilePos(11, 2);
  engine.player.x = startPos.x;
  engine.player.y = startPos.y;
  engine.player.dir = DIR.UP;

  // Default cap = 1 bullet
  engine.setInput({ moveDir: null, fire: true });
  engine.step(0.45); // Longer than default fireCooldown (0.3s), bullet still in flight
  assert.equal(engine.bullets.length, 1, 'Without RAPID_FIRE player maxBullets must be 1');

  // Clear bullets & pick up RAPID_FIRE first
  engine.bullets = [];
  engine.player.fireCooldown = 0;
  engine.setInput({ moveDir: null, fire: false });
  engine.powerups.push({
    id: 5002,
    type: POWERUP_TYPE.RAPID_FIRE,
    x: engine.player.x,
    y: engine.player.y,
    width: POWERUP_CONFIG.SIZE,
    height: POWERUP_CONFIG.SIZE,
    timer: POWERUP_CONFIG.LIFETIME,
  });

  engine.step(FIXED_DT); // Pickup RAPID_FIRE
  assert.ok(engine.player.rapidFireTimer >= POWERUP_CONFIG.RAPID_FIRE_DURATION - 0.1);

  // Now fire under RAPID_FIRE: bullet #1 fires immediately with 0.14s cooldown
  engine.setInput({ moveDir: null, fire: true });
  engine.step(FIXED_DT);
  assert.equal(engine.bullets.length, 1);

  // Advance by 0.16s (> rapidFireCooldown 0.14s, < default fireCooldown 0.30s) -> bullet #2 fires
  engine.step(0.16);
  assert.equal(engine.bullets.length, 2, 'With RAPID_FIRE player should have 2 active bullets');
});

test('Powerups: BOMB destroys all active enemies on field and awards full score', () => {
  const { engine, events } = setupCleanPlayingEngine();
  engine.spawnQueue = [TANK_TYPE.BASIC];
  engine.spawnTimer = 999;

  const e1 = engine._createEnemyTank(TANK_TYPE.BASIC, 0, 0);
  const e2 = engine._createEnemyTank(TANK_TYPE.FAST, 0, 6);
  const e3 = engine._createEnemyTank(TANK_TYPE.HEAVY, 0, 12);
  e1.speed = 0;
  e2.speed = 0;
  e3.speed = 0;
  engine.enemies.push(e1, e2, e3);

  engine.powerups.push({
    id: 5003,
    type: POWERUP_TYPE.BOMB,
    x: engine.player.x,
    y: engine.player.y,
    width: POWERUP_CONFIG.SIZE,
    height: POWERUP_CONFIG.SIZE,
    timer: POWERUP_CONFIG.LIFETIME,
  });

  engine.step(FIXED_DT);
  assert.equal(engine.enemies.length, 0);
  assert.equal(engine.score, 100 + 200 + 400);
  assert.ok(engine.explosions.length >= 3);
  assert.ok(events.some((e) => e.name === 'powerup' && e.payload?.type === POWERUP_TYPE.BOMB));
  assert.ok(events.some((e) => e.name === 'tank_explode' && e.payload?.source === 'bomb'));
});

test('Powerups: enemy kill drops powerup deterministically and uncollected powerups expire', () => {
  // Always return 0.1 (< DROP_CHANCE 0.32)
  const { engine } = setupCleanPlayingEngine({ rng: () => 0.1 });
  engine.spawnQueue = [TANK_TYPE.BASIC];
  engine.spawnTimer = 999;

  const enemy = engine._createEnemyTank(TANK_TYPE.BASIC, 4, 6);
  enemy.speed = 0;
  enemy.fireCooldown = 999;
  engine.enemies.push(enemy);

  engine.player.dir = DIR.UP;
  engine.setInput({ moveDir: null, fire: true });
  engine.step(FIXED_DT);
  engine.setInput({ moveDir: null, fire: false });
  engine.step(0.5);

  assert.equal(engine.enemies.length, 0);
  assert.equal(engine.powerups.length, 1, 'Deterministic rng < DROP_CHANCE must drop a powerup');

  // Step past powerup lifetime without collecting
  engine.step(POWERUP_CONFIG.LIFETIME + 0.5);
  assert.equal(engine.powerups.length, 0, 'Uncollected powerup must expire after LIFETIME');
});

// ============================================================================
// 6. Stage Progression, Victory & Clean Restart (Zero State Leakage)
// ============================================================================

test('Progression: clearing stage 1 triggers STAGE_CLEAR -> stage 2; clearing stage 3 -> VICTORY', () => {
  const { engine, events } = setupCleanPlayingEngine();
  engine.spawnQueue = [];
  engine.enemies = [];
  engine.score = 500;
  engine.lives = 2;

  // Empty spawnQueue & enemies -> STAGE_CLEAR on stage 0
  engine.step(FIXED_DT);
  assert.equal(engine.state, GAME_STATE.STAGE_CLEAR);
  assert.ok(events.some((e) => e.name === 'stage_clear' && e.payload?.stageNumber === 1));

  // Auto-advance after STAGE_CLEAR_DELAY
  engine.step(STAGE_CLEAR_DELAY + 0.1);
  assert.equal(engine.state, GAME_STATE.PLAYING);
  assert.equal(engine.stageIndex, 1);
  assert.equal(engine.score, 500, 'Score must carry over across stages');
  assert.equal(engine.lives, 2, 'Lives must carry over across stages');
  assert.equal(engine.spawnQueue.length, STAGES[1].waves.length);

  // Advance to final stage (index 2) and clear all enemies -> VICTORY
  engine.loadStage(STAGES.length - 1);
  engine.spawnQueue = [];
  engine.enemies = [];
  engine.step(FIXED_DT);

  assert.equal(engine.state, GAME_STATE.VICTORY);
  assert.ok(events.some((e) => e.name === 'victory'));
});

test('Lifecycle: startNewGame resets all state cleanly with zero leakage across restarts', () => {
  const { engine } = createTestEngine();
  engine.startNewGame();

  // Mutate map, score, lives, entities, timers, stage
  engine.loadStage(2);
  engine.score = 2400;
  engine.lives = 1;
  engine.baseAlive = false;
  engine.grid[1][1] = TILE.EMPTY;
  engine.enemies.push(engine._createEnemyTank(TANK_TYPE.HEAVY, 0, 0));
  engine.bullets.push({
    id: 999,
    owner: 'player',
    ownerId: engine.player.id,
    dir: DIR.UP,
    speed: 370,
    x: 100,
    y: 100,
    width: BULLET_SIZE,
    height: BULLET_SIZE,
    destroyed: false,
  });
  engine.powerups.push({
    id: 998,
    type: POWERUP_TYPE.BOMB,
    x: 200,
    y: 200,
    width: POWERUP_CONFIG.SIZE,
    height: POWERUP_CONFIG.SIZE,
    timer: 5,
  });
  engine.state = GAME_STATE.GAME_OVER;

  // Restart fresh
  engine.startNewGame();
  const snap = engine.getSnapshot();

  assert.equal(snap.state, GAME_STATE.PLAYING);
  assert.equal(snap.stageIndex, 0);
  assert.equal(snap.score, 0);
  assert.equal(snap.lives, TANK_STATS[TANK_TYPE.PLAYER].lives);
  assert.equal(snap.baseAlive, true);
  assert.equal(snap.enemies.length, 0);
  assert.equal(snap.bullets.length, 0);
  assert.equal(snap.powerups.length, 0);
  assert.equal(snap.explosions.length, 0);
  assert.equal(snap.remainingEnemies, STAGES[0].waves.length);
  assert.deepEqual(snap.grid, STAGES[0].grid.map((r) => r.slice()));
});

// ============================================================================
// 7. Pre-Mortem Regression Defenses: Large-dt Anti-Tunneling & Spawn Occupancy
// ============================================================================

test('Defense: huge step(2.0) does not tunnel tank or bullet through STEEL walls', () => {
  const { engine } = setupCleanPlayingEngine();
  engine.spawnQueue = [TANK_TYPE.BASIC];
  engine.spawnTimer = 999;

  // Build an unbroken STEEL barrier across row 4
  for (let c = 0; c < GRID_COLS; c++) {
    engine.grid[4][c] = TILE.STEEL;
  }

  // Place a target enemy behind the STEEL barrier at (2, 6)
  const behindWallEnemy = engine._createEnemyTank(TANK_TYPE.BASIC, 2, 6);
  behindWallEnemy.speed = 0;
  behindWallEnemy.fireCooldown = 999;
  engine.enemies.push(behindWallEnemy);

  // Place player below the STEEL barrier at (6, 6), moving UP and firing UP
  const pos = tilePos(6, 6);
  engine.player.x = pos.x;
  engine.player.y = pos.y;
  engine.player.dir = DIR.UP;
  engine.setInput({ moveDir: DIR.UP, fire: true });

  // Inject huge dt spike (2.0s) in a single step() call
  engine.step(2.0);

  // Player must never pass row 4's bottom edge (5 * TILE_SIZE = 240)
  assert.ok(
    engine.player.y >= 5 * TILE_SIZE - 0.01,
    `Tank tunneled through steel wall! y=${engine.player.y}, wall bottom=${5 * TILE_SIZE}`
  );
  // Enemy behind the steel barrier must survive untouched
  assert.equal(engine.enemies.length, 1, 'Bullet must not tunnel through steel wall to hit enemy');
  assert.equal(engine.grid[4][6], TILE.STEEL, 'Steel wall must remain intact');
});

test('Defense: enemy spawner defers when all 3 spawn points are occupied and never overlaps', () => {
  const { engine } = setupCleanPlayingEngine();
  engine.spawnQueue = [TANK_TYPE.BASIC, TANK_TYPE.FAST];
  engine.spawnTimer = 0.01;

  // Occupy all 3 enemy spawn points (0,0), (0,6), (0,12) with stationary tanks
  // Keep enemy count < stage maxActive (3) by putting player on spawn 0 and 2 enemies on spawns 1 & 2
  const p0 = tilePos(SPAWN_POINTS.enemies[0].row, SPAWN_POINTS.enemies[0].col);
  engine.player.x = p0.x;
  engine.player.y = p0.y;

  const blocker1 = engine._createEnemyTank(
    TANK_TYPE.HEAVY,
    SPAWN_POINTS.enemies[1].row,
    SPAWN_POINTS.enemies[1].col
  );
  const blocker2 = engine._createEnemyTank(
    TANK_TYPE.HEAVY,
    SPAWN_POINTS.enemies[2].row,
    SPAWN_POINTS.enemies[2].col
  );
  blocker1.speed = 0;
  blocker1.fireCooldown = 999;
  blocker2.speed = 0;
  blocker2.fireCooldown = 999;
  engine.enemies.push(blocker1, blocker2);

  // Step forward: maxActive is 3, currently 2 enemies, so spawner wants to spawn 3rd enemy,
  // but ALL 3 spawn points are occupied -> must defer without spawning or overlapping!
  engine.step(0.6);
  assert.equal(engine.enemies.length, 2, 'Must not spawn when all 3 spawn points are occupied');
  assert.equal(engine.spawnQueue.length, 2, 'Spawn queue must remain intact while deferred');

  // Move player away from spawn point 0 -> now spawn point 0 is free
  const safePos = tilePos(8, 2);
  engine.player.x = safePos.x;
  engine.player.y = safePos.y;

  engine.step(0.6);
  assert.equal(engine.enemies.length, 3, 'Should spawn once a spawn point becomes unoccupied');
  assert.equal(engine.spawnQueue.length, 1);

  // Verify zero AABB overlap among all tanks
  const allTanks = [engine.player, ...engine.enemies];
  for (let i = 0; i < allTanks.length; i++) {
    for (let j = i + 1; j < allTanks.length; j++) {
      assert.equal(
        rectsOverlap(allTanks[i], allTanks[j]),
        false,
        `Detected overlapping tanks after spawn (${allTanks[i].id} & ${allTanks[j].id})`
      );
    }
  }
});

test('AI: decideEnemyAction redirects away from blocked direction deterministically', () => {
  const grid = createEmptyGridWithBase();
  grid[1][6] = TILE.STEEL; // Block DOWN from (0, 6)

  const pos = tilePos(0, 6);
  const enemy = {
    x: pos.x,
    y: pos.y,
    width: TANK_SIZE,
    height: TANK_SIZE,
    dir: DIR.DOWN,
    type: TANK_TYPE.BASIC,
    blocked: true,
    aiTimer: 1.0,
    fireCooldown: 0.5,
  };

  const decision = decideEnemyAction(enemy, { grid }, FIXED_DT, createSeededRng(7));
  assert.notEqual(decision.dir, DIR.DOWN, 'Blocked enemy must switch to a passable direction');
  assert.notEqual(decision.dir, DIR.UP, 'Top arena edge is impassable from row 0');
  assert.ok(decision.dir === DIR.LEFT || decision.dir === DIR.RIGHT);
  assert.equal(decision.shouldFire, false, 'Must respect fireCooldown > 0');
});
