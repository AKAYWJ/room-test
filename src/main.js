'use strict';

(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  const TB = globalThis.TankBattle;
  const {
    DIR,
    GAME_STATE,
    FIXED_DT,
    MAX_FRAME_DT,
    MAX_SUBSTEPS,
    HIGH_SCORE_STORAGE_KEY,
    GameEngine,
    TankRenderer,
    SoundEffects,
  } = TB;

  const KEY_TO_DIR = {
    ArrowUp: DIR.UP,
    KeyW: DIR.UP,
    ArrowDown: DIR.DOWN,
    KeyS: DIR.DOWN,
    ArrowLeft: DIR.LEFT,
    KeyA: DIR.LEFT,
    ArrowRight: DIR.RIGHT,
    KeyD: DIR.RIGHT,
  };

  const PREVENT_SCROLL_CODES = new Set([
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'Space',
  ]);

  function loadHighScore() {
    try {
      const raw = window.localStorage.getItem(HIGH_SCORE_STORAGE_KEY);
      const parsed = Number.parseInt(raw || '0', 10);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    } catch (_err) {
      return 0;
    }
  }

  function saveHighScore(score) {
    try {
      window.localStorage.setItem(HIGH_SCORE_STORAGE_KEY, String(score));
    } catch (_err) {
      // Ignore storage quota / privacy mode failures
    }
  }

  function initApp() {
    const canvas = document.getElementById('game-canvas');
    if (!canvas) return;

    const ui = {
      score: document.getElementById('hud-score'),
      highScore: document.getElementById('hud-high-score'),
      stage: document.getElementById('hud-stage'),
      stageName: document.getElementById('hud-stage-name'),
      enemiesCount: document.getElementById('hud-enemies-count'),
      enemiesGrid: document.getElementById('hud-enemies-grid'),
      lives: document.getElementById('hud-lives'),
      buffs: document.getElementById('hud-buffs'),
      btnPause: document.getElementById('btn-pause'),
      btnRestart: document.getElementById('btn-restart'),
      btnMute: document.getElementById('btn-mute'),
      overlay: document.getElementById('game-overlay'),
      overlayBadge: document.getElementById('overlay-badge'),
      overlayTitle: document.getElementById('overlay-title'),
      overlayDesc: document.getElementById('overlay-desc'),
      overlayStats: document.getElementById('overlay-stats'),
      overlayPrimaryBtn: document.getElementById('overlay-primary-btn'),
      overlaySecondaryBtn: document.getElementById('overlay-secondary-btn'),
    };

    const audio = new SoundEffects();
    const renderer = new TankRenderer(canvas);
    const engine = new GameEngine({
      onEvent: (eventName) => audio.play(eventName),
    });

    let highScore = loadHighScore();
    const dirStack = [];
    const fireCodes = new Set();

    let rafId = null;
    let lastTimestamp = 0;
    let accumulator = 0;
    let lastRenderedState = null;
    let lastEnemyPipCount = -1;

    function syncInput() {
      const moveDir = dirStack.length > 0 ? dirStack[dirStack.length - 1] : null;
      engine.setInput({
        moveDir,
        fire: fireCodes.size > 0,
      });
    }

    function clearAllInputs() {
      dirStack.length = 0;
      fireCodes.clear();
      syncInput();
    }

    function startFreshGame() {
      audio.unlock();
      clearAllInputs();
      accumulator = 0;
      engine.startNewGame();
      updateHUD(engine.getSnapshot(), true);
    }

    function handlePrimaryOverlayAction() {
      audio.unlock();
      const snap = engine.getSnapshot();
      if (snap.state === GAME_STATE.MENU) {
        startFreshGame();
      } else if (snap.state === GAME_STATE.PAUSED) {
        engine.togglePause();
        updateHUD(engine.getSnapshot(), true);
      } else if (snap.state === GAME_STATE.STAGE_CLEAR) {
        engine.advanceStage();
        updateHUD(engine.getSnapshot(), true);
      } else if (snap.state === GAME_STATE.GAME_OVER || snap.state === GAME_STATE.VICTORY) {
        startFreshGame();
      }
    }

    function updateMuteButton() {
      const muted = audio.isMuted();
      ui.btnMute.textContent = muted ? '音效：关 (M)' : '音效：开 (M)';
      ui.btnMute.classList.toggle('is-muted', muted);
    }

    function updateEnemyGrid(totalLeft) {
      if (totalLeft === lastEnemyPipCount) return;
      lastEnemyPipCount = totalLeft;
      const frag = document.createDocumentFragment();
      for (let i = 0; i < totalLeft; i++) {
        const pip = document.createElement('span');
        pip.className = 'enemy-pip';
        pip.setAttribute('aria-hidden', 'true');
        frag.appendChild(pip);
      }
      ui.enemiesGrid.replaceChildren(frag);
    }

    function updateBuffs(player) {
      const tags = [];
      if (player.shieldTimer > 0) {
        tags.push(
          `<span class="buff-pill buff-shield">护盾 ${player.shieldTimer.toFixed(1)}s</span>`
        );
      }
      if (player.rapidFireTimer > 0) {
        tags.push(
          `<span class="buff-pill buff-rapid">连发 ${player.rapidFireTimer.toFixed(1)}s</span>`
        );
      }
      ui.buffs.innerHTML =
        tags.length > 0 ? tags.join('') : '<span class="buff-empty">无激活增益</span>';
    }

    function updateOverlay(snap, force) {
      const stateChanged = force || snap.state !== lastRenderedState;
      lastRenderedState = snap.state;

      if (snap.state === GAME_STATE.PLAYING) {
        ui.overlay.classList.add('is-hidden');
        return;
      }

      ui.overlay.classList.remove('is-hidden');

      if (snap.state === GAME_STATE.STAGE_CLEAR) {
        ui.overlayBadge.textContent = `STAGE ${snap.stageNumber} CLEARED`;
        ui.overlayTitle.textContent = `第 ${snap.stageNumber} 关胜利`;
        ui.overlayDesc.textContent = `${Math.max(0, snap.stageClearTimer).toFixed(1)} 秒后自动进入下一关`;
        ui.overlayStats.textContent = `当前得分：${snap.score} ｜ 剩余生命：${snap.lives}`;
        ui.overlayPrimaryBtn.textContent = '立即进入下一关';
        ui.overlaySecondaryBtn.classList.add('is-hidden');
        return;
      }

      if (!stateChanged) return;

      if (snap.state === GAME_STATE.MENU) {
        ui.overlayBadge.textContent = 'ARCADE EDITION · 3 STAGES';
        ui.overlayTitle.textContent = '坦克大作战';
        ui.overlayDesc.textContent = '守护南方鹰标基地，摧毁全部来袭敌方装甲部队。';
        ui.overlayStats.textContent = `历史最高分：${highScore}`;
        ui.overlayPrimaryBtn.textContent = '开始战斗';
        ui.overlaySecondaryBtn.classList.add('is-hidden');
      } else if (snap.state === GAME_STATE.PAUSED) {
        ui.overlayBadge.textContent = 'SYSTEM PAUSED';
        ui.overlayTitle.textContent = '战斗已暂停';
        ui.overlayDesc.textContent = '按 P / Esc 或点击下方按钮继续作战。';
        ui.overlayStats.textContent = `第 ${snap.stageNumber} 关 · ${snap.stageName} ｜ 得分：${snap.score}`;
        ui.overlayPrimaryBtn.textContent = '继续游戏';
        ui.overlaySecondaryBtn.textContent = '重新开始';
        ui.overlaySecondaryBtn.classList.remove('is-hidden');
      } else if (snap.state === GAME_STATE.GAME_OVER) {
        const reason = !snap.baseAlive ? '基地已被敌军摧毁' : '己方坦克生命耗尽';
        ui.overlayBadge.textContent = 'MISSION FAILED';
        ui.overlayTitle.textContent = '游戏结束';
        ui.overlayDesc.textContent = `${reason}。重整装甲，再次出击！`;
        ui.overlayStats.textContent = `本局得分：${snap.score} ｜ 最高分：${highScore}`;
        ui.overlayPrimaryBtn.textContent = '再来一局';
        ui.overlaySecondaryBtn.classList.add('is-hidden');
      } else if (snap.state === GAME_STATE.VICTORY) {
        ui.overlayBadge.textContent = 'ALL STAGES CLEARED';
        ui.overlayTitle.textContent = '全关卡通关！';
        ui.overlayDesc.textContent = '全部 3 道防线成功守住，敌军装甲集群全灭！';
        ui.overlayStats.textContent = `最终得分：${snap.score} ｜ 最高分：${highScore}`;
        ui.overlayPrimaryBtn.textContent = '再次挑战';
        ui.overlaySecondaryBtn.classList.add('is-hidden');
      }
    }

    function updateHUD(snap, forceOverlay) {
      if (snap.score > highScore) {
        highScore = snap.score;
        saveHighScore(highScore);
      }

      ui.score.textContent = String(snap.score);
      ui.highScore.textContent = String(highScore);
      ui.stage.textContent = `${snap.stageNumber} / ${snap.totalStages}`;
      ui.stageName.textContent = snap.stageName;
      ui.enemiesCount.textContent = String(snap.totalEnemiesLeft);
      updateEnemyGrid(snap.totalEnemiesLeft);

      const safeLives = Math.max(0, snap.lives);
      ui.lives.textContent = `${'★'.repeat(safeLives)}${safeLives === 0 ? '0' : ` (${safeLives})`}`;
      updateBuffs(snap.player);

      ui.btnPause.textContent =
        snap.state === GAME_STATE.PAUSED ? '继续 (P)' : '暂停 (P)';
      ui.btnPause.disabled =
        snap.state !== GAME_STATE.PLAYING && snap.state !== GAME_STATE.PAUSED;

      updateOverlay(snap, forceOverlay);
    }

    // Keyboard bindings
    window.addEventListener('keydown', (event) => {
      if (PREVENT_SCROLL_CODES.has(event.code)) {
        event.preventDefault();
      }

      audio.unlock();

      if (event.code === 'KeyM' && !event.repeat) {
        audio.toggleMute();
        updateMuteButton();
        return;
      }

      if ((event.code === 'KeyP' || event.code === 'Escape') && !event.repeat) {
        const state = engine.state;
        if (state === GAME_STATE.PLAYING || state === GAME_STATE.PAUSED) {
          clearAllInputs();
          engine.togglePause();
          updateHUD(engine.getSnapshot(), true);
        }
        return;
      }

      if (event.code === 'Enter') {
        if (engine.state !== GAME_STATE.PLAYING) {
          event.preventDefault();
          if (!event.repeat) {
            handlePrimaryOverlayAction();
          }
        }
        return;
      }

      const dir = KEY_TO_DIR[event.code];
      if (dir) {
        if (!dirStack.includes(dir)) {
          dirStack.push(dir);
        }
        syncInput();
        return;
      }

      if (event.code === 'Space' || event.code === 'KeyJ') {
        fireCodes.add(event.code);
        syncInput();
      }
    });

    window.addEventListener('keyup', (event) => {
      const dir = KEY_TO_DIR[event.code];
      if (dir) {
        const idx = dirStack.indexOf(dir);
        if (idx !== -1) {
          dirStack.splice(idx, 1);
        }
        syncInput();
        return;
      }

      if (event.code === 'Space' || event.code === 'KeyJ') {
        fireCodes.delete(event.code);
        syncInput();
      }
    });

    // Auto-pause & release stuck keys when window loses focus
    function handleFocusLoss() {
      clearAllInputs();
      if (engine.state === GAME_STATE.PLAYING) {
        engine.setPaused(true);
        updateHUD(engine.getSnapshot(), true);
      }
    }

    window.addEventListener('blur', handleFocusLoss);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        handleFocusLoss();
      }
    });

    // Button listeners
    ui.overlayPrimaryBtn.addEventListener('click', (event) => {
      event.currentTarget.blur();
      handlePrimaryOverlayAction();
    });

    ui.overlaySecondaryBtn.addEventListener('click', (event) => {
      event.currentTarget.blur();
      startFreshGame();
    });

    ui.btnPause.addEventListener('click', (event) => {
      event.currentTarget.blur();
      audio.unlock();
      clearAllInputs();
      engine.togglePause();
      updateHUD(engine.getSnapshot(), true);
    });

    ui.btnRestart.addEventListener('click', (event) => {
      event.currentTarget.blur();
      startFreshGame();
    });

    ui.btnMute.addEventListener('click', (event) => {
      event.currentTarget.blur();
      audio.unlock();
      audio.toggleMute();
      updateMuteButton();
    });

    // Fixed-timestep single-RAF main loop
    function frame(timestamp) {
      if (!lastTimestamp) {
        lastTimestamp = timestamp;
      }
      const rawDt = Math.max(0, (timestamp - lastTimestamp) / 1000);
      lastTimestamp = timestamp;
      const clampedDt = Math.min(rawDt, MAX_FRAME_DT);

      if (engine.state === GAME_STATE.PLAYING || engine.state === GAME_STATE.STAGE_CLEAR) {
        accumulator += clampedDt;
        let steps = 0;
        while (accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
          engine.step(FIXED_DT);
          accumulator -= FIXED_DT;
          steps++;
        }
        if (steps >= MAX_SUBSTEPS) {
          accumulator = 0;
        }
      } else {
        accumulator = 0;
      }

      const snap = engine.getSnapshot();
      renderer.render(snap, timestamp);
      updateHUD(snap, false);

      rafId = window.requestAnimationFrame(frame);
    }

    updateMuteButton();
    updateHUD(engine.getSnapshot(), true);
    renderer.render(engine.getSnapshot(), performance.now());

    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
    }
    rafId = window.requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();
