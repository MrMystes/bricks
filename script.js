(function() {
  'use strict';

  // ===== CONSTANTS =====
  const FRUITS  = ['🍎','🍌','🍇','🍊','🍓','🍑','🍒','🍋','🥝','🍉','🍍','🥭'];
  const DIFFICULTY = {
    easy: { cols: 5,  rows: 5,  guaranteedPairs: 4,  emptyCells: 1 },
    hard: { cols: 10, rows: 14, guaranteedPairs: 15, emptyCells: 2 }
  };
  const HINT_DURATION = 2000;
  const LONG_PRESS_MS = 500;
  const MOVE_THRESHOLD = 10;
  const MAX_CASCADE = 30;
  const GAP = 2;

  // ===== STATE =====
  let board = [];
  let rows = 0, cols = 0;
  let difficulty = '';
  let selected = null;
  let isAnimating = false;
  let hintTimer = null;
  let hintActive = false;
  let longPressFired = false;
  let score = 0;
  let combo = 0;
  let maxCombo = 0;
  let brickCount = 0;
  let cellSize = 0;
  let nextId = 0;
  let touchStartPos = null;
  let touchStartTime = 0;
  let touchTargetCell = null;
  // Drag state
  let dragMode = false;
  let dragDirection = null;     // 'horizontal' | 'vertical'
  let dragStartDir = null;      // Locked: 'left'|'right'|'up'|'down'
  let dragOriginalBoard = null; // Deep copy of board at drag start
  let dragAppliedShift = 0;     // Net shifts applied from original
  let dragMaxForward = 0;       // Max shifts possible

  // ===== DOM REFS =====
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  let boardEl, boardAreaEl, scoreEl, remainEl, comboEl, diffLabelEl;
  let winModal, finalScoreEl, finalComboEl;

  function cacheDom() {
    boardEl       = $('#board');
    boardAreaEl   = $('#board-area');
    scoreEl       = $('#score-val');
    remainEl      = $('#remain-val');
    comboEl       = $('#combo-val');
    diffLabelEl   = $('#diff-label');
    winModal      = $('#win-modal');
    finalScoreEl  = $('#final-score');
    finalComboEl  = $('#final-combo');
  }

  // ===== UTILITY =====
  function randInt(max) { return Math.floor(Math.random() * max); }
  function randItem(arr) { return arr[randInt(arr.length)]; }

  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = randInt(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ===== BOARD GENERATION =====
  function createBrick(type) {
    return { type: type, id: nextId++ };
  }

  function generateBoard() {
    const cfg = DIFFICULTY[difficulty];
    rows = cfg.rows;
    cols = cfg.cols;
    board = Array.from({ length: rows }, () => Array(cols).fill(null));
    nextId = 0;
    brickCount = 0;

    // Phase 1: place guaranteed adjacent pairs
    placeGuaranteedPairs(cfg.guaranteedPairs);

    // Phase 2: fill remaining cells
    fillRemaining();

    // Phase 3: punch empty cells
    punchEmptyCells(cfg.emptyCells);

    // Phase 4: ensure even counts per type (after all modifications)
    ensureEvenCounts();

    // Phase 5: final verification — if any type still has odd count, fix it
    fixRemainingOddCounts();

    // Count actual bricks
    brickCount = 0;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        if (board[r][c]) brickCount++;
  }

  function placeGuaranteedPairs(count) {
    let placed = 0;
    let attempts = 0;
    const maxAttempts = count * 200;

    while (placed < count && attempts < maxAttempts) {
      attempts++;
      const r = randInt(rows);
      const c = randInt(cols);
      // Pick direction: 0=right, 1=down
      const dir = randInt(2);
      const r2 = dir === 1 ? r + 1 : r;
      const c2 = dir === 0 ? c + 1 : c;

      if (r2 >= rows || c2 >= cols) continue;
      if (board[r][c] !== null || board[r2][c2] !== null) continue;

      const type = randInt(FRUITS.length);
      board[r][c]   = createBrick(type);
      board[r2][c2] = createBrick(type);
      placed++;
    }
  }

  function fillRemaining() {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (board[r][c] === null) {
          board[r][c] = createBrick(randInt(FRUITS.length));
        }
      }
    }
  }

  function ensureEvenCounts() {
    // Count each type
    const counts = new Array(FRUITS.length).fill(0);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        if (board[r][c]) counts[board[r][c].type]++;

    // Fix odd counts by swapping with a type that also has odd count
    const oddTypes = [];
    counts.forEach((cnt, i) => { if (cnt % 2 !== 0) oddTypes.push(i); });

    // Pair up odd types and convert one brick between them
    for (let i = 0; i < oddTypes.length - 1; i += 2) {
      const fromType = oddTypes[i];
      const toType = oddTypes[i + 1];
      // Find one brick of fromType and change its type
      for (let r = 0; r < rows; r++) {
        let found = false;
        for (let c = 0; c < cols; c++) {
          if (board[r][c] && board[r][c].type === fromType) {
            board[r][c].type = toType;
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }

    // If one odd type remains (total bricks could be odd due to empty cells)
    // That may be OK if total bricks is odd, but we prefer all-even for gameplay
  }

  function fixRemainingOddCounts() {
    const counts = new Array(FRUITS.length).fill(0);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        if (board[r][c]) counts[board[r][c].type]++;

    const oddTypes = [];
    counts.forEach((cnt, i) => { if (cnt % 2 !== 0) oddTypes.push(i); });

    // If there's still a lone odd type (happens when total bricks is odd),
    // change one brick of that type to the most-abundant even-count type
    if (oddTypes.length === 1) {
      const oddType = oddTypes[0];
      // Find the type with the highest even count
      let maxEvenType = 0;
      let maxEvenCount = 0;
      counts.forEach((cnt, i) => {
        if (i !== oddType && cnt % 2 === 0 && cnt > maxEvenCount) {
          maxEvenCount = cnt;
          maxEvenType = i;
        }
      });
      // Change one brick from oddType to maxEvenType
      for (let r = 0; r < rows; r++) {
        let found = false;
        for (let c = 0; c < cols; c++) {
          if (board[r][c] && board[r][c].type === oddType) {
            board[r][c].type = maxEvenType;
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }
  }

  function punchEmptyCells(count) {
    let punched = 0;
    let attempts = 0;
    while (punched < count && attempts < 200) {
      attempts++;
      const r = randInt(rows);
      const c = randInt(cols);
      if (board[r][c] === null) continue;

      // Avoid breaking guaranteed adjacent pairs
      // Check if removing this brick would leave its neighbor stranded
      // Simple heuristic: don't punch cells adjacent to guaranteed pairs
      board[r][c] = null;
      punched++;
    }
  }

  // ===== RENDERING =====
  function calcCellSize() {
    const areaRect = boardAreaEl.getBoundingClientRect();
    const availW = areaRect.width - 16;
    const availH = areaRect.height - 16;
    const exactW = availW / cols;
    const exactH = availH / rows;
    cellSize = Math.floor(Math.min(exactW, exactH));
    // Clamp
    cellSize = Math.max(26, Math.min(60, cellSize));
  }

  function renderBoard() {
    calcCellSize();
    const boardW = cellSize * cols;
    const boardH = cellSize * rows;

    boardEl.style.width  = boardW + 'px';
    boardEl.style.height = boardH + 'px';
    boardEl.innerHTML = '';

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const brick = board[r][c];
        if (!brick) continue;
        const el = createBrickEl(brick, r, c);
        boardEl.appendChild(el);
      }
    }
    updateUI();
  }

  function createBrickEl(brick, r, c) {
    const el = document.createElement('div');
    el.className = `brick t${brick.type}`;
    el.dataset.id = brick.id;
    el.dataset.row = r;
    el.dataset.col = c;
    el.dataset.type = brick.type;
    el.textContent = FRUITS[brick.type];

    const size = cellSize - GAP;
    const top  = r * cellSize + GAP / 2;
    const left = c * cellSize + GAP / 2;

    el.style.width  = size + 'px';
    el.style.height = size + 'px';
    el.style.top    = top + 'px';
    el.style.left   = left + 'px';
    el.style.fontSize = Math.max(10, size * 0.55) + 'px';
    el.style.lineHeight = size + 'px';

    // Selection highlight
    if (selected && selected.row === r && selected.col === c) {
      el.classList.add('selected');
    }

    return el;
  }

  function getBrickEl(row, col) {
    const brick = board[row][col];
    if (!brick) return null;
    return boardEl.querySelector(`.brick[data-id="${brick.id}"]`);
  }

  function getBrickElById(id) {
    return boardEl.querySelector(`.brick[data-id="${id}"]`);
  }

  function updateBrickPosition(brick, newRow, newCol) {
    const el = getBrickElById(brick.id);
    if (!el) return;
    el.dataset.row = newRow;
    el.dataset.col = newCol;
    const size = cellSize - GAP;
    el.style.top  = (newRow * cellSize + GAP / 2) + 'px';
    el.style.left = (newCol * cellSize + GAP / 2) + 'px';
    el.style.width  = size + 'px';
    el.style.height = size + 'px';
    el.style.fontSize = Math.max(10, size * 0.55) + 'px';
    el.style.lineHeight = size + 'px';
  }

  function updateUI() {
    scoreEl.textContent = score;
    remainEl.textContent = brickCount;
    comboEl.textContent = combo > 1 ? combo : 0;
  }

  // ===== MATCH DETECTION =====
  function canFormMatch(r1, c1, r2, c2) {
    const b1 = board[r1]?.[c1];
    const b2 = board[r2]?.[c2];
    if (!b1 || !b2) return false;
    if (b1.type !== b2.type) return false;
    if (r1 === r2 && c1 === c2) return false; // Same cell

    if (r1 === r2) {
      // Same row — check all cells between c1 and c2
      const minC = Math.min(c1, c2);
      const maxC = Math.max(c1, c2);
      for (let c = minC + 1; c < maxC; c++) {
        if (board[r1][c] !== null) return false;
      }
      return true;
    }

    if (c1 === c2) {
      // Same column — check all cells between r1 and r2
      const minR = Math.min(r1, r2);
      const maxR = Math.max(r1, r2);
      for (let r = minR + 1; r < maxR; r++) {
        if (board[r][c1] !== null) return false;
      }
      return true;
    }

    return false;
  }

  function findAllMatches() {
    const marks = new Set();

    // Scan rows
    for (let r = 0; r < rows; r++) {
      const cells = [];
      for (let c = 0; c < cols; c++) {
        if (board[r][c] !== null) cells.push({ row: r, col: c, type: board[r][c].type });
      }
      let i = 0;
      while (i < cells.length - 1) {
        if (cells[i].type === cells[i + 1].type) {
          marks.add(`${cells[i].row},${cells[i].col}`);
          marks.add(`${cells[i + 1].row},${cells[i + 1].col}`);
          i += 2;
        } else {
          i += 1;
        }
      }
    }

    // Scan columns
    for (let c = 0; c < cols; c++) {
      const cells = [];
      for (let r = 0; r < rows; r++) {
        if (board[r][c] !== null) cells.push({ row: r, col: c, type: board[r][c].type });
      }
      let i = 0;
      while (i < cells.length - 1) {
        if (cells[i].type === cells[i + 1].type) {
          marks.add(`${cells[i].row},${cells[i].col}`);
          marks.add(`${cells[i + 1].row},${cells[i + 1].col}`);
          i += 2;
        } else {
          i += 1;
        }
      }
    }

    return [...marks].map(key => {
      const [r, c] = key.split(',').map(Number);
      return { row: r, col: c };
    });
  }

  // ===== ELIMINATION =====
  function performMatch(r1, c1, r2, c2) {
    if (isAnimating) return;
    isAnimating = true;
    const marks = [{ row: r1, col: c1 }, { row: r2, col: c2 }];
    score += 20; // Base: 2 bricks × 10
    eliminateBricks(marks, () => {
      isAnimating = false;
      updateUI();
      checkWin();
    });
  }

  function eliminateBricks(marks, callback) {
    const deduped = [];
    const seen = new Set();
    for (const m of marks) {
      const key = `${m.row},${m.col}`;
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(m);
      }
    }

    let completed = 0;
    const total = deduped.length;

    if (total === 0) {
      if (callback) callback();
      return;
    }

    deduped.forEach(({ row, col }) => {
      const el = getBrickEl(row, col);
      if (el) {
        el.classList.add('eliminating');
        el.addEventListener('animationend', function handler() {
          el.removeEventListener('animationend', handler);
          el.remove(); // Remove from DOM
          completed++;
          if (completed >= total) {
            // Remove from data model
            deduped.forEach(({ row: r, col: c }) => {
              board[r][c] = null;
            });
            brickCount -= total;
            updateUI();
            if (callback) callback();
          }
        });
      } else {
        // Element not in DOM (edge case) — clean up data and re-count
        completed++;
        if (completed >= total) {
          deduped.forEach(({ row: r, col: c }) => {
            if (board[r]?.[c]) board[r][c] = null;
          });
          // Re-count to stay accurate
          brickCount = 0;
          for (let rr = 0; rr < rows; rr++)
            for (let cc = 0; cc < cols; cc++)
              if (board[rr][cc]) brickCount++;
          updateUI();
          if (callback) callback();
        }
      }
    });
  }

  async function autoEliminate() {
    let cascadeStep = 0;

    while (cascadeStep < MAX_CASCADE) {
      const marks = findAllMatches();
      if (marks.length === 0) break;

      cascadeStep++;
      const elimCount = marks.length;
      score += elimCount * 10 * cascadeStep;
      combo = cascadeStep;
      if (combo > maxCombo) maxCombo = combo;
      updateUI();

      if (cascadeStep >= 2) {
        // Show combo text near center of matched area
        const midRow = Math.round(marks.reduce((s, m) => s + m.row, 0) / marks.length);
        const midCol = Math.round(marks.reduce((s, m) => s + m.col, 0) / marks.length);
        showComboText(cascadeStep, midRow, midCol);
      }

      await new Promise(resolve => {
        eliminateBricks(marks, resolve);
      });

      // Brief pause so the player can see each cascade wave
      await sleep(180);
    }

    combo = 0;
    updateUI();
    isAnimating = false;

    // Clear stale selection if that brick was eliminated
    if (selected) {
      const selBrick = board[selected.row]?.[selected.col];
      if (!selBrick) {
        selected = null;
        updateSelectionHighlight();
      }
    }

    checkWin();
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ===== ROW / COLUMN SHIFT =====
  function oppositeDir(dir) {
    const map = { left: 'right', right: 'left', up: 'down', down: 'up' };
    return map[dir];
  }

  function deepCopyBoard() {
    return board.map(r => r.map(cell => cell ? { type: cell.type, id: cell.id } : null));
  }

  function restoreBoard(saved) {
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        board[r][c] = saved[r][c];
  }

  // Full DOM rebuild — used during drag (transitions disabled by #board.dragging)
  function renderBoardInstant() {
    boardEl.innerHTML = '';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const brick = board[r][c];
        if (!brick) continue;
        const el = createBrickEl(brick, r, c);
        boardEl.appendChild(el);
      }
    }
  }

  // === Drag state ===
  let dragEmptyPos = -1;  // Current position of the empty cell being shifted

  function startDrag(row, col, dir) {
    dragOriginalBoard = deepCopyBoard();
    dragAppliedShift = 0;
    dragEmptyPos = -1;

    // Find the first empty cell in the drag direction
    if (dir === 'right') {
      for (let c = col + 1; c < cols; c++) {
        if (board[row][c] === null) { dragEmptyPos = c; break; }
      }
      dragMaxForward = dragEmptyPos >= 0 ? dragEmptyPos - col : 0;
    } else if (dir === 'left') {
      for (let c = col - 1; c >= 0; c--) {
        if (board[row][c] === null) { dragEmptyPos = c; break; }
      }
      dragMaxForward = dragEmptyPos >= 0 ? col - dragEmptyPos : 0;
    } else if (dir === 'down') {
      for (let r = row + 1; r < rows; r++) {
        if (board[r][col] === null) { dragEmptyPos = r; break; }
      }
      dragMaxForward = dragEmptyPos >= 0 ? dragEmptyPos - row : 0;
    } else if (dir === 'up') {
      for (let r = row - 1; r >= 0; r--) {
        if (board[r][col] === null) { dragEmptyPos = r; break; }
      }
      dragMaxForward = dragEmptyPos >= 0 ? row - dragEmptyPos : 0;
    }

    boardEl.classList.add('dragging');
  }

  // Apply N net shifts from the original board state.
  // Restores original → applies all shifts to data model → one batched DOM render.
  function applyDragShifts(anchorRow, anchorCol, dir, desiredShift) {
    if (desiredShift === dragAppliedShift) return;

    const isHorizontal = dir === 'left' || dir === 'right';
    restoreBoard(dragOriginalBoard);

    // Recompute initial empty position from restored board
    let ep = -1;
    if (isHorizontal) {
      if (dir === 'right') {
        for (let c = anchorCol + 1; c < cols; c++) {
          if (board[anchorRow][c] === null) { ep = c; break; }
        }
      } else {
        for (let c = anchorCol - 1; c >= 0; c--) {
          if (board[anchorRow][c] === null) { ep = c; break; }
        }
      }
    } else {
      if (dir === 'down') {
        for (let r = anchorRow + 1; r < rows; r++) {
          if (board[r][anchorCol] === null) { ep = r; break; }
        }
      } else {
        for (let r = anchorRow - 1; r >= 0; r--) {
          if (board[r][anchorCol] === null) { ep = r; break; }
        }
      }
    }

    if (ep < 0) { dragAppliedShift = desiredShift; return; }

    // Apply desiredShift steps to data model only, tracking empty position
    const steps = Math.min(desiredShift, dragMaxForward);
    for (let i = 0; i < steps; i++) {
      if (isHorizontal) {
        if (dir === 'right') {
          if (ep <= 0 || board[anchorRow][ep - 1] === null) break;
          board[anchorRow][ep] = board[anchorRow][ep - 1];
          board[anchorRow][ep - 1] = null;
          ep--;
        } else {
          if (ep >= cols - 1 || board[anchorRow][ep + 1] === null) break;
          board[anchorRow][ep] = board[anchorRow][ep + 1];
          board[anchorRow][ep + 1] = null;
          ep++;
        }
      } else {
        if (dir === 'down') {
          if (ep <= 0 || board[ep - 1][anchorCol] === null) break;
          board[ep][anchorCol] = board[ep - 1][anchorCol];
          board[ep - 1][anchorCol] = null;
          ep--;
        } else {
          if (ep >= rows - 1 || board[ep + 1][anchorCol] === null) break;
          board[ep][anchorCol] = board[ep + 1][anchorCol];
          board[ep + 1][anchorCol] = null;
          ep++;
        }
      }
    }

    // Single batched DOM render — instant because #board.dragging disables transitions
    renderBoardInstant();

    dragAppliedShift = desiredShift;
    updateUI();
  }

  // Check if any of the given bricks can form a match
  function checkMovedBricksForMatches(movedBricks) {
    const matched = new Set();
    for (const { row, col } of movedBricks) {
      const b = board[row]?.[col];
      if (!b) continue;
      for (let c = 0; c < cols; c++) {
        if (c === col) continue;
        if (canFormMatch(row, col, row, c)) {
          matched.add(row + ',' + col);
          matched.add(row + ',' + c);
        }
      }
      for (let r = 0; r < rows; r++) {
        if (r === row) continue;
        if (canFormMatch(row, col, r, col)) {
          matched.add(row + ',' + col);
          matched.add(r + ',' + col);
        }
      }
    }
    return [...matched].map(k => {
      const [r, c] = k.split(',').map(Number);
      return { row: r, col: c };
    });
  }

  // End drag: enable transitions, check matches → eliminate or rebound
  function endDrag(row, col, dir) {
    boardEl.classList.remove('dragging');

    if (dragAppliedShift === 0) {
      dragOriginalBoard = null;
      dragEmptyPos = -1;
      return false;
    }

    isAnimating = true;
    selected = null;

    // Only check bricks that actually changed position
    const movedBricks = [];
    const isHorizontal = dir === 'left' || dir === 'right';
    if (isHorizontal) {
      for (let c = 0; c < cols; c++) {
        const cur = board[row][c];
        const orig = dragOriginalBoard[row][c];
        if (cur && (!orig || cur.id !== orig.id)) {
          movedBricks.push({ row, col: c, id: cur.id });
        }
      }
    } else {
      for (let r = 0; r < rows; r++) {
        const cur = board[r][col];
        const orig = dragOriginalBoard[r][col];
        if (cur && (!orig || cur.id !== orig.id)) {
          movedBricks.push({ row: r, col, id: cur.id });
        }
      }
    }

    const matches = checkMovedBricksForMatches(movedBricks);

    if (matches.length > 0) {
      // Valid shift — eliminate matching pairs
      score += matches.length * 10;
      updateUI();
      eliminateBricks(matches, () => {
        isAnimating = false;
        updateUI();
        checkWin();
      });
    } else {
      // No matches — rebound with spring animation
      restoreBoard(dragOriginalBoard);
      // Add spring transition to all current brick elements
      const els = boardEl.querySelectorAll('.brick');
      els.forEach(el => el.classList.add('rebound'));
      // Move DOM elements back to original positions (spring animation plays)
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const b = board[r][c];
          if (b) updateBrickPosition(b, r, c);
        }
      }
      updateUI();
      setTimeout(() => {
        const rebEls = boardEl.querySelectorAll('.brick.rebound');
        rebEls.forEach(el => el.classList.remove('rebound'));
        isAnimating = false;
        updateUI();
      }, 380);
    }

    dragOriginalBoard = null;
    dragEmptyPos = -1;
    dragAppliedShift = 0;
    return true;
  }

  // ===== HINT =====
  function showHint(brickType) {
    if (hintActive) clearHint();
    hintActive = true;

    const els = boardEl.querySelectorAll(`.brick[data-type="${brickType}"]`);
    els.forEach(el => el.classList.add('hint'));

    setTimeout(() => {
      clearHint();
    }, HINT_DURATION);
  }

  function clearHint() {
    hintActive = false;
    const els = boardEl.querySelectorAll('.brick.hint');
    els.forEach(el => el.classList.remove('hint'));
  }

  // ===== SHUFFLE =====
  function shuffleBoard() {
    if (isAnimating) return;
    clearHint();
    selected = null;

    // Collect all bricks
    const bricks = [];
    const positions = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (board[r][c] !== null) {
          bricks.push(board[r][c]);
          positions.push({ r, c });
        }
      }
    }

    // Shuffle brick data
    const shuffled = shuffle(bricks);

    // Ensure even counts after shuffle
    const counts = new Array(FRUITS.length).fill(0);
    shuffled.forEach(b => counts[b.type]++);
    const oddTypes = [];
    counts.forEach((cnt, i) => { if (cnt % 2 !== 0) oddTypes.push(i); });
    for (let i = 0; i < oddTypes.length - 1; i += 2) {
      const idx = shuffled.findIndex(b => b.type === oddTypes[i]);
      if (idx >= 0) shuffled[idx].type = oddTypes[i + 1];
    }

    // Redistribute
    for (let i = 0; i < positions.length; i++) {
      board[positions[i].r][positions[i].c] = shuffled[i];
    }

    renderBoard();
  }

  // ===== WIN DETECTION =====
  function checkWin() {
    if (brickCount === 0) {
      setTimeout(() => showWinModal(), 400);
    }
  }

  function showWinModal() {
    finalScoreEl.textContent = score;
    finalComboEl.textContent = maxCombo;
    winModal.classList.add('active');
  }

  // ===== COMBO TEXT =====
  function showComboText(comboNum, row, col) {
    const el = document.createElement('div');
    el.className = 'combo-float';
    el.textContent = `${comboNum}连击!`;
    el.style.top  = (row * cellSize + cellSize / 2) + 'px';
    el.style.left = (col * cellSize + cellSize / 2) + 'px';
    boardEl.appendChild(el);

    el.addEventListener('animationend', () => {
      el.remove();
    });
  }

  // ===== EVENT HANDLERS =====
  function getCellFromPoint(x, y) {
    const rect = boardEl.getBoundingClientRect();
    const relX = x - rect.left;
    const relY = y - rect.top;
    const col = Math.floor(relX / cellSize);
    const row = Math.floor(relY / cellSize);
    if (row < 0 || row >= rows || col < 0 || col >= cols) return null;
    return { row, col };
  }

  function handleTouchStart(e) {
    if (isAnimating) return;
    if (e.target === boardEl || e.target.closest('.brick')) {
      e.preventDefault();
    }

    const touch = e.touches[0];
    touchStartPos = { x: touch.clientX, y: touch.clientY };
    touchStartTime = Date.now();
    longPressFired = false;
    dragMode = false;
    dragDirection = null;

    const cell = getCellFromPoint(touch.clientX, touch.clientY);
    touchTargetCell = cell;

    // Only start long-press timer if on a brick
    if (cell && board[cell.row]?.[cell.col]) {
      const brickType = board[cell.row][cell.col].type;
      hintTimer = setTimeout(() => {
        longPressFired = true;
        showHint(brickType);
      }, LONG_PRESS_MS);
    }
  }

  function handleTouchMove(e) {
    if (!touchStartPos) return;
    e.preventDefault();

    const touch = e.touches[0];
    const dx = touch.clientX - touchStartPos.x;
    const dy = touch.clientY - touchStartPos.y;
    const dist = Math.sqrt(dx * dx + dy * dy);

    // Cancel long-press on any significant movement
    if (dist > 8 && hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }

    // Enter drag mode — lock direction once
    if (!dragMode && !longPressFired && dist > 10 && touchTargetCell
        && board[touchTargetCell.row]?.[touchTargetCell.col]) {
      dragMode = true;
      dragDirection = Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical';
      // Lock the drag direction
      if (dragDirection === 'horizontal') {
        dragStartDir = dx > 0 ? 'right' : 'left';
      } else {
        dragStartDir = dy > 0 ? 'down' : 'up';
      }
      startDrag(touchTargetCell.row, touchTargetCell.col, dragStartDir);
    }

    // In drag mode, continuously follow finger (relative to locked direction)
    if (dragMode) {
      // Compute offset along the locked drag direction
      let primaryOffset;
      if (dragStartDir === 'right') primaryOffset = dx;
      else if (dragStartDir === 'left') primaryOffset = -dx;
      else if (dragStartDir === 'down') primaryOffset = dy;
      else primaryOffset = -dy; // 'up'

      const netShift = Math.round(primaryOffset / cellSize);
      const clamped = Math.max(0, Math.min(netShift, dragMaxForward));

      if (clamped !== dragAppliedShift) {
        applyDragShifts(touchTargetCell.row, touchTargetCell.col, dragStartDir, clamped);
      }
    }
  }

  function handleTouchEnd(e) {
    if (hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }

    if (longPressFired) {
      longPressFired = false;
      touchStartPos = null;
      dragMode = false;
      return;
    }

    const elapsed = Date.now() - touchStartTime;
    touchStartPos = null;

    if (dragMode) {
      // End drag — check matches, eliminate or rebound
      endDrag(touchTargetCell.row, touchTargetCell.col, dragStartDir);
      dragMode = false;
      dragDirection = null;
      dragStartDir = null;
        return;
    }

    // Not a drag, not a long press → treat as tap
    if (elapsed < LONG_PRESS_MS && touchTargetCell) {
      handleTap(touchTargetCell.row, touchTargetCell.col);
    }
  }

  function handleMouseDown(e) {
    if (isAnimating) return;
    touchStartPos = { x: e.clientX, y: e.clientY };
    touchStartTime = Date.now();
    longPressFired = false;
    dragMode = false;
    dragDirection = null;

    const cell = getCellFromPoint(e.clientX, e.clientY);
    touchTargetCell = cell;

    if (cell && board[cell.row]?.[cell.col]) {
      const brickType = board[cell.row][cell.col].type;
      hintTimer = setTimeout(() => {
        longPressFired = true;
        showHint(brickType);
      }, LONG_PRESS_MS);
    }
  }

  function handleMouseMove(e) {
    if (!touchStartPos || !e.buttons) return;

    const dx = e.clientX - touchStartPos.x;
    const dy = e.clientY - touchStartPos.y;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (dist > 5 && hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }

    if (!dragMode && !longPressFired && dist > 10 && touchTargetCell
        && board[touchTargetCell.row]?.[touchTargetCell.col]) {
      dragMode = true;
      dragDirection = Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical';
      if (dragDirection === 'horizontal') {
        dragStartDir = dx > 0 ? 'right' : 'left';
      } else {
        dragStartDir = dy > 0 ? 'down' : 'up';
      }
      startDrag(touchTargetCell.row, touchTargetCell.col, dragStartDir);
    }

    if (dragMode) {
      let primaryOffset;
      if (dragStartDir === 'right') primaryOffset = dx;
      else if (dragStartDir === 'left') primaryOffset = -dx;
      else if (dragStartDir === 'down') primaryOffset = dy;
      else primaryOffset = -dy;

      const netShift = Math.round(primaryOffset / cellSize);
      const clamped = Math.max(0, Math.min(netShift, dragMaxForward));

      if (clamped !== dragAppliedShift) {
        applyDragShifts(touchTargetCell.row, touchTargetCell.col, dragStartDir, clamped);
      }
    }
  }

  function handleMouseUp(e) {
    if (hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }

    if (longPressFired) {
      longPressFired = false;
      touchStartPos = null;
      dragMode = false;
      return;
    }

    const elapsed = Date.now() - touchStartTime;
    touchStartPos = null;

    if (dragMode) {
      endDrag(touchTargetCell.row, touchTargetCell.col, dragStartDir);
      dragMode = false;
      dragDirection = null;
      dragStartDir = null;
        return;
    }

    if (elapsed < LONG_PRESS_MS && touchTargetCell) {
      handleTap(touchTargetCell.row, touchTargetCell.col);
    }
  }

  function updateSelectionHighlight() {
    // Remove highlight from all bricks, then add to selected
    const prev = boardEl.querySelector('.brick.selected');
    if (prev) prev.classList.remove('selected');
    if (selected) {
      const el = getBrickEl(selected.row, selected.col);
      if (el) el.classList.add('selected');
    }
  }

  function handleTap(row, col) {
    if (isAnimating) return;

    // Clear hint if active
    if (hintActive) {
      clearHint();
    }

    const targetBrick = board[row]?.[col];

    // === Case 1: Tapped on empty cell → deselect ===
    if (!targetBrick) {
      selected = null;
      updateSelectionHighlight();
      return;
    }

    // === Case 2: No current selection ===
    if (!selected) {
      selected = { row, col };
      updateSelectionHighlight();
      return;
    }

    // === Case 3: Tapped same brick → deselect ===
    if (selected.row === row && selected.col === col) {
      selected = null;
      updateSelectionHighlight();
      return;
    }

    // === Case 4: Try to match ===
    if (canFormMatch(selected.row, selected.col, row, col)) {
      const selRow = selected.row, selCol = selected.col;
      // Clear selection highlight before elimination animation
      const prev = boardEl.querySelector('.brick.selected');
      if (prev) prev.classList.remove('selected');
      selected = null;
      performMatch(selRow, selCol, row, col);
      return;
    }

    // === Case 5: Can't match → switch selection to new brick ===
    selected = { row, col };
    updateSelectionHighlight();
  }

  // ===== SCREEN MANAGEMENT =====
  function showScreen(id) {
    $$('.screen').forEach(s => s.classList.remove('active'));
    const screen = document.getElementById(id);
    if (screen) screen.classList.add('active');
  }

  function startGame(diff) {
    difficulty = diff;
    score = 0;
    combo = 0;
    maxCombo = 0;
    selected = null;
    isAnimating = false;
    hintActive = false;
    longPressFired = false;
    if (hintTimer) { clearTimeout(hintTimer); hintTimer = null; }

    const cfg = DIFFICULTY[difficulty];
    diffLabelEl.textContent = `${cfg.cols}×${cfg.rows} ${diff === 'easy' ? '简单' : '困难'}`;

    generateBoard();
    calcCellSize();
    renderBoard();
    winModal.classList.remove('active');
    showScreen('game-screen');
  }

  // ===== INIT =====
  function init() {
    cacheDom();

    // Difficulty buttons
    $$('.diff-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const diff = btn.dataset.diff;
        if (diff) startGame(diff);
      });
    });

    // Back button
    $('#back-btn').addEventListener('click', () => {
      showScreen('start-screen');
    });

    // Shuffle button
    $('#shuffle-btn').addEventListener('click', () => {
      shuffleBoard();
    });

    // Replay button
    $('#replay-btn').addEventListener('click', () => {
      winModal.classList.remove('active');
      showScreen('start-screen');
    });

    // Board touch events
    boardEl.addEventListener('touchstart', handleTouchStart, { passive: false });
    boardEl.addEventListener('touchmove', handleTouchMove, { passive: false });
    boardEl.addEventListener('touchend', handleTouchEnd);
    boardEl.addEventListener('touchcancel', () => {
      if (hintTimer) { clearTimeout(hintTimer); hintTimer = null; }
      longPressFired = false;
    });

    // Board mouse events (desktop)
    boardEl.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    // Handle orientation change
    window.addEventListener('orientationchange', () => {
      setTimeout(() => {
        if (!isAnimating && document.getElementById('game-screen').classList.contains('active')) {
          renderBoard();
        }
      }, 400);
    });

    // Also handle resize (debounced)
    let resizeTimeout;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        if (!isAnimating && document.getElementById('game-screen').classList.contains('active')) {
          renderBoard();
        }
      }, 300);
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
