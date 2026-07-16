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
  const MOVE_THRESHOLD = 3;
  const MAX_CASCADE = 30;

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
  let nextId = 0;
  let touchStartPos = null;
  let touchStartTime = 0;
  let touchTargetCell = null;
  // Drag state
  let dragMode = false;
  let dragDirection = null;     // 'horizontal' | 'vertical'
  let dragStartDir = null;      // Locked: 'left'|'right'|'up'|'down'
  let dragOriginalBoard = null; // Deep copy of board at drag start
  let dragAppliedShift = 0;     // Integer shifts applied from original
  let dragAppliedFrac = 0;      // Fractional part of last shift (for smoothness)
  let dragMaxForward = 0;       // Max shifts possible in drag direction
  let dragMaxBackward = 0;      // Max shifts possible in opposite direction
  let dragMovableOrigKeys = null; // Array of {row,col} for bricks in the drag block

  // ===== DOM REFS =====
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  let canvasEl, boardAreaEl, scoreEl, remainEl, comboEl, diffLabelEl;
  let winModal, finalScoreEl, finalComboEl;
  let renderer; // CanvasRenderer instance

  function cacheDom() {
    canvasEl     = $('#game-canvas');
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

  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = randInt(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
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
      let maxEvenType = 0;
      let maxEvenCount = 0;
      counts.forEach((cnt, i) => {
        if (i !== oddType && cnt % 2 === 0 && cnt > maxEvenCount) {
          maxEvenCount = cnt;
          maxEvenType = i;
        }
      });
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
      board[r][c] = null;
      punched++;
    }
  }

  // ===== RENDERING (Canvas) =====
  function renderBoard() {
    renderer.setBoard(board, rows, cols);
    renderer.resize();
    renderer.render();
    updateUI();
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

    // Scan rows first (horizontal priority)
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

    // Scan columns — skip bricks already matched horizontally (L-shape priority)
    for (let c = 0; c < cols; c++) {
      const cells = [];
      for (let r = 0; r < rows; r++) {
        if (board[r][c] !== null) cells.push({ row: r, col: c, type: board[r][c].type });
      }
      let i = 0;
      while (i < cells.length - 1) {
        const key1 = `${cells[i].row},${cells[i].col}`;
        const key2 = `${cells[i + 1].row},${cells[i + 1].col}`;
        // Only match if neither brick is already marked (no 3-way elimination)
        if (cells[i].type === cells[i + 1].type && !marks.has(key1) && !marks.has(key2)) {
          marks.add(key1);
          marks.add(key2);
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

  // ===== ELIMINATION (Canvas animations) =====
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

    if (deduped.length === 0) {
      if (callback) callback();
      return;
    }

    // Keep bricks in board data during animation — renderer handles the visuals.
    // Remove them only after the animation completes.
    renderer.addAnimation({
      type: 'eliminate',
      cells: deduped,
      duration: 350,
      onComplete: () => {
        // Remove bricks from board data after animation finishes
        deduped.forEach(({ row, col }) => {
          board[row][col] = null;
        });
        brickCount -= deduped.length;
        updateUI();
        if (callback) callback();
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
        renderer.setSelected(null);
      }
    }

    checkWin();
  }

  // ===== ROW / COLUMN SHIFT (Drag) =====

  // Pre-computed block bounds (locked at drag start, never expand)
  let dragBlockStart = -1;  // first brick column/row in the block
  let dragBlockEnd = -1;    // last brick column/row in the block (inclusive)

  // Shift the pre-computed block by one cell in the drag direction.
  // The block is LOCKED at drag start — new bricks encountered after
  // shifting are treated as walls and stop the block.
  function tryShiftOne(brd, anchorRow, anchorCol, dir) {
    if (dragBlockStart < 0 || dragBlockEnd < 0) return false;
    const isHorizontal = dir === 'left' || dir === 'right';
    const size = dragBlockEnd - dragBlockStart + 1;

    if (isHorizontal) {
      const row = anchorRow;
      if (dir === 'right') {
        // Find current position of the block (first brick)
        let curStart = -1;
        for (let c = anchorCol; c < cols; c++) {
          if (brd[row][c] !== null) { curStart = c; break; }
        }
        if (curStart < 0) return false;
        // Check if the cell immediately after the block is empty
        const afterBlock = curStart + size;
        if (afterBlock >= cols || brd[row][afterBlock] !== null) return false;
        // Shift the entire block right by one
        for (let c = afterBlock; c > curStart; c--) {
          brd[row][c] = brd[row][c - 1];
        }
        brd[row][curStart] = null;
        return true;
      } else { // left
        let curEnd = -1;
        for (let c = anchorCol; c >= 0; c--) {
          if (brd[row][c] !== null) { curEnd = c; break; }
        }
        if (curEnd < 0) return false;
        const beforeBlock = curEnd - size;
        if (beforeBlock < 0 || brd[row][beforeBlock] !== null) return false;
        for (let c = beforeBlock; c < curEnd; c++) {
          brd[row][c] = brd[row][c + 1];
        }
        brd[row][curEnd] = null;
        return true;
      }
    } else {
      const col = anchorCol;
      if (dir === 'down') {
        let curStart = -1;
        for (let r = anchorRow; r < rows; r++) {
          if (brd[r][col] !== null) { curStart = r; break; }
        }
        if (curStart < 0) return false;
        const afterBlock = curStart + size;
        if (afterBlock >= rows || brd[afterBlock][col] !== null) return false;
        for (let r = afterBlock; r > curStart; r--) {
          brd[r][col] = brd[r - 1][col];
        }
        brd[curStart][col] = null;
        return true;
      } else { // up
        let curEnd = -1;
        for (let r = anchorRow; r >= 0; r--) {
          if (brd[r][col] !== null) { curEnd = r; break; }
        }
        if (curEnd < 0) return false;
        const beforeBlock = curEnd - size;
        if (beforeBlock < 0 || brd[beforeBlock][col] !== null) return false;
        for (let r = beforeBlock; r < curEnd; r++) {
          brd[r][col] = brd[r + 1][col];
        }
        brd[curEnd][col] = null;
        return true;
      }
    }
  }

  // Count contiguous empty cells after the original block.
  // The block stops when it hits the next brick or the wall.
  function countMaxShifts(row, col, dir) {
    const isHorizontal = dir === 'left' || dir === 'right';
    if (isHorizontal) {
      if (dir === 'right') {
        let cnt = 0;
        for (let c = dragBlockEnd + 1; c < cols; c++) {
          if (dragOriginalBoard[row][c] === null) cnt++;
          else break;
        }
        return cnt;
      } else {
        let cnt = 0;
        for (let c = dragBlockStart - 1; c >= 0; c--) {
          if (dragOriginalBoard[row][c] === null) cnt++;
          else break;
        }
        return cnt;
      }
    } else {
      if (dir === 'down') {
        let cnt = 0;
        for (let r = dragBlockEnd + 1; r < rows; r++) {
          if (dragOriginalBoard[r][col] === null) cnt++;
          else break;
        }
        return cnt;
      } else {
        let cnt = 0;
        for (let r = dragBlockStart - 1; r >= 0; r--) {
          if (dragOriginalBoard[r][col] === null) cnt++;
          else break;
        }
        return cnt;
      }
    }
  }


  function oppositeDir(dir) {
    const map = { left: 'right', right: 'left', up: 'down', down: 'up' };
    return map[dir];
  }

  function deepCopyBoard() {
    // structuredClone is ~3x faster than map-of-map for nested arrays
    if (typeof structuredClone !== 'undefined') {
      return structuredClone(board);
    }
    // Fallback for ancient browsers
    const copy = new Array(rows);
    for (let r = 0; r < rows; r++) {
      const srcRow = board[r];
      const dstRow = new Array(cols);
      for (let c = 0; c < cols; c++) {
        const cell = srcRow[c];
        dstRow[c] = cell ? { type: cell.type, id: cell.id } : null;
      }
      copy[r] = dstRow;
    }
    return copy;
  }

  function restoreBoard(saved) {
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        board[r][c] = saved[r][c];
  }

  // Bricks in the locked block (computed once at drag start).
  // Returns array of {row, col} objects for fast iteration.
  function computeDragMovableSet(anchorRow, anchorCol, dir) {
    const cells = [];
    if (dragBlockStart < 0) return cells;
    const isHorizontal = dir === 'left' || dir === 'right';
    if (isHorizontal) {
      for (let c = dragBlockStart; c <= dragBlockEnd; c++) {
        if (dragOriginalBoard[anchorRow][c]) cells.push({ row: anchorRow, col: c });
      }
    } else {
      for (let r = dragBlockStart; r <= dragBlockEnd; r++) {
        if (dragOriginalBoard[r][anchorCol]) cells.push({ row: r, col: anchorCol });
      }
    }
    return cells;
  }

  // Compute the locked block bounds from the original board.
  // This block never expands — new bricks encountered after shifting are walls.
  function computeBlockBounds(anchorRow, anchorCol, dir) {
    const isHorizontal = dir === 'left' || dir === 'right';
    if (isHorizontal) {
      const row = anchorRow;
      // Find first brick in drag direction from anchor
      let firstBrick = -1;
      if (dir === 'right') {
        for (let c = anchorCol; c < cols; c++) {
          if (dragOriginalBoard[row][c] !== null) { firstBrick = c; break; }
        }
        if (firstBrick < 0) return;
        dragBlockStart = firstBrick;
        // Find contiguous bricks (until gap or wall)
        let last = firstBrick;
        for (let c = firstBrick + 1; c < cols; c++) {
          if (dragOriginalBoard[row][c] !== null) last = c;
          else break;
        }
        dragBlockEnd = last;
      } else {
        for (let c = anchorCol; c >= 0; c--) {
          if (dragOriginalBoard[row][c] !== null) { firstBrick = c; break; }
        }
        if (firstBrick < 0) return;
        dragBlockEnd = firstBrick;
        let first = firstBrick;
        for (let c = firstBrick - 1; c >= 0; c--) {
          if (dragOriginalBoard[row][c] !== null) first = c;
          else break;
        }
        dragBlockStart = first;
      }
    } else {
      const col = anchorCol;
      if (dir === 'down') {
        let firstBrick = -1;
        for (let r = anchorRow; r < rows; r++) {
          if (dragOriginalBoard[r][col] !== null) { firstBrick = r; break; }
        }
        if (firstBrick < 0) return;
        dragBlockStart = firstBrick;
        let last = firstBrick;
        for (let r = firstBrick + 1; r < rows; r++) {
          if (dragOriginalBoard[r][col] !== null) last = r;
          else break;
        }
        dragBlockEnd = last;
      } else {
        let firstBrick = -1;
        for (let r = anchorRow; r >= 0; r--) {
          if (dragOriginalBoard[r][col] !== null) { firstBrick = r; break; }
        }
        if (firstBrick < 0) return;
        dragBlockEnd = firstBrick;
        let first = firstBrick;
        for (let r = firstBrick - 1; r >= 0; r--) {
          if (dragOriginalBoard[r][col] !== null) first = r;
          else break;
        }
        dragBlockStart = first;
      }
    }
  }

  function startDrag(row, col, dir) {
    dragOriginalBoard = deepCopyBoard();
    dragAppliedShift = 0;
    dragAppliedFrac = 0;
    _cachedMovedKeys = null;
    dragBlockStart = -1;
    dragBlockEnd = -1;

    // Compute locked block bounds from original board
    computeBlockBounds(row, col, dir);
    // Count empty cells on both sides of the block
    if (dragBlockStart >= 0) {
      dragMaxForward = countMaxShifts(row, col, dir);
      dragMaxBackward = countMaxShifts(row, col, oppositeDir(dir));
    } else {
      dragMaxForward = 0;
      dragMaxBackward = 0;
    }

    // Pre-compute which bricks participate in this drag (constant set)
    dragMovableOrigKeys = computeDragMovableSet(row, col, dir);

    // Set renderer drag state
    renderer.setDragging(true);
    const isHorizontal = dir === 'left' || dir === 'right';
    renderer.setDragVisual(
      isHorizontal ? 'col' : 'row',
      isHorizontal ? row : col,
      0,
      dir === 'right' || dir === 'down' ? 1 : -1
    );
  }

  // Cache for performance: only recompute when intShift changes
  let _cachedMovedKeys = null;

  // Apply N net shifts from the original board state.
  // desiredShift can be fractional (e.g. 2.7) for smooth sub-cell pixel offset.
  function applyDragShifts(anchorRow, anchorCol, dir, desiredShift) {
    const intShift = Math.floor(desiredShift);
    const frac = desiredShift - intShift;

    // Skip if nothing changed
    if (intShift === dragAppliedShift && frac === dragAppliedFrac) return;

    const isHorizontal = dir === 'left' || dir === 'right';
    const dirSign = (dir === 'right' || dir === 'down') ? 1 : -1;

    // Expensive: only rebuild board data when integer shift changes
    if (intShift !== dragAppliedShift) {
      restoreBoard(dragOriginalBoard);

      if (intShift >= 0) {
        // Shift forward in the drag direction
        const steps = Math.min(intShift, dragMaxForward);
        for (let i = 0; i < steps; i++) {
          tryShiftOne(board, anchorRow, anchorCol, dir);
        }
      } else {
        // Shift backward (opposite direction)
        const revDir = oppositeDir(dir);
        const steps = Math.min(-intShift, dragMaxBackward);
        for (let i = 0; i < steps; i++) {
          tryShiftOne(board, anchorRow, anchorCol, revDir);
        }
      }

      // Recompute movedKeys for all bricks in the block
      _cachedMovedKeys = new Set();
      if (dragMovableOrigKeys) {
        let dCol = 0, dRow = 0;
        if (isHorizontal) dCol = (dir === 'right') ? intShift : -intShift;
        else              dRow = (dir === 'down')  ? intShift : -intShift;
        for (const cell of dragMovableOrigKeys) {
          const cr = cell.row + dRow, cc = cell.col + dCol;
          if (board[cr]?.[cc]) _cachedMovedKeys.add(cr + ',' + cc);
        }
      }

      // DOM update only on integer shift change
      updateUI();
    }

    // Ensure movedKeys is always set — even on the first frame before any
    // integer shift has occurred. Without this, bricks won't visually move
    // until the finger has dragged more than a full cell width.
    if (!_cachedMovedKeys && dragMovableOrigKeys) {
      _cachedMovedKeys = new Set();
      for (const cell of dragMovableOrigKeys) {
        if (board[cell.row]?.[cell.col]) {
          _cachedMovedKeys.add(cell.row + ',' + cell.col);
        }
      }
    }

    // Cheap: only update pixel offset and moved cells reference every event
    const cellSize = renderer.cellSize;
    renderer.setDragVisual(
      isHorizontal ? 'col' : 'row',
      isHorizontal ? anchorRow : anchorCol,
      frac * cellSize * dirSign,
      dirSign
    );
    renderer.setDragMovedCells(_cachedMovedKeys);

    dragAppliedShift = intShift;
    dragAppliedFrac = frac;
  }

  // Check if any moved brick can form a match. Only returns ONE pair
  // (two bricks max). Horizontal priority over vertical.
  function checkMovedBricksForMatches(movedBricks) {
    for (const { row, col } of movedBricks) {
      const b = board[row]?.[col];
      if (!b) continue;
      // Horizontal first
      for (let c = 0; c < cols; c++) {
        if (c === col) continue;
        if (canFormMatch(row, col, row, c)) {
          return [{ row, col }, { row, col: c }];
        }
      }
      // Then vertical
      for (let r = 0; r < rows; r++) {
        if (r === row) continue;
        if (canFormMatch(row, col, r, col)) {
          return [{ row, col }, { row: r, col }];
        }
      }
    }
    return [];
  }

  // End drag: check matches → eliminate or snap back instantly
  function endDrag(row, col, dir) {
    renderer.clearDragState();

    if (dragAppliedShift === 0) {
      dragOriginalBoard = null;
      dragAppliedFrac = 0;
      return false;
    }

    selected = null;
    renderer.setSelected(null);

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
      isAnimating = true;
      score += matches.length * 10;
      updateUI();
      eliminateBricks(matches, () => {
        isAnimating = false;
        updateUI();
        checkWin();
      });
    } else {
      // No matches — instant snap back, no animation
      restoreBoard(dragOriginalBoard);
      updateUI();
    }

    dragOriginalBoard = null;
    dragAppliedShift = 0;
    dragAppliedFrac = 0;
    return true;
  }

  // ===== HINT =====
  function showHint(brickType) {
    if (hintActive) clearHint();
    hintActive = true;

    // Collect all cells with matching brick type
    const cells = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (board[r][c] && board[r][c].type === brickType) {
          cells.push({ row: r, col: c });
        }
      }
    }
    renderer.showHint(cells);

    setTimeout(() => {
      clearHint();
    }, HINT_DURATION);
  }

  function clearHint() {
    hintActive = false;
    renderer.clearHint();
  }

  // ===== SHUFFLE =====
  function shuffleBoard() {
    if (isAnimating) return;
    clearHint();
    selected = null;
    renderer.setSelected(null);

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
    const shuffledBricks = shuffle(bricks);

    // Ensure even counts after shuffle
    const counts = new Array(FRUITS.length).fill(0);
    shuffledBricks.forEach(b => counts[b.type]++);
    const oddTypes = [];
    counts.forEach((cnt, i) => { if (cnt % 2 !== 0) oddTypes.push(i); });
    for (let i = 0; i < oddTypes.length - 1; i += 2) {
      const idx = shuffledBricks.findIndex(b => b.type === oddTypes[i]);
      if (idx >= 0) shuffledBricks[idx].type = oddTypes[i + 1];
    }

    // Redistribute
    for (let i = 0; i < positions.length; i++) {
      board[positions[i].r][positions[i].c] = shuffledBricks[i];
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
    renderer.addAnimation({
      type: 'comboText',
      duration: 1000,
      data: { text: `${comboNum}连击!`, row, col }
    });
  }

  // ===== EVENT HANDLERS =====
  function getCellFromPoint(x, y) {
    return renderer.getCellFromPoint(x, y);
  }

  function handleTouchStart(e) {
    if (isAnimating) return;
    // If already dragging (multi-touch), ignore new finger down
    if (dragMode) return;
    // Prevent default on the canvas to avoid scrolling
    e.preventDefault();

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

    // Cancel long-press immediately on any movement
    if (dist > 2 && hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }

    // Enter drag mode — lock direction once (only if there's a gap to move into)
    if (!dragMode && !longPressFired && dist > MOVE_THRESHOLD && touchTargetCell
        && board[touchTargetCell.row]?.[touchTargetCell.col]) {
      dragMode = true;
      // Clear any selection — drag takes over interaction
      if (selected) {
        selected = null;
        renderer.setSelected(null);
      }
      dragDirection = Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical';
      // Lock the drag direction
      if (dragDirection === 'horizontal') {
        dragStartDir = dx > 0 ? 'right' : 'left';
      } else {
        dragStartDir = dy > 0 ? 'down' : 'up';
      }
      startDrag(touchTargetCell.row, touchTargetCell.col, dragStartDir);
      // If no empty cell in drag direction, cancel drag immediately
      if (dragMaxForward <= 0) {
        dragMode = false;
        dragDirection = null;
        dragStartDir = null;
        renderer.clearDragState();
      }
    }

    // In drag mode, continuously follow finger (relative to locked direction)
    if (dragMode && dragMaxForward > 0) {
      const cellSize = renderer.cellSize;
      if (cellSize <= 0) return;

      // Use the finger's absolute position on the drag axis, relative to the
      // touched brick's center. This eliminates deviation caused by the finger
      // not being perfectly centered on the brick at touch-down.
      const rect = renderer.canvas.getBoundingClientRect();
      const wall = renderer.wallThickness;

      let primaryOffset;
      if (dragDirection === 'horizontal') {
        const fingerX = touch.clientX - rect.left - wall;
        const brickOriginX = wall + touchTargetCell.col * cellSize + cellSize / 2;
        primaryOffset = (dragStartDir === 'right')
          ? fingerX - brickOriginX
          : brickOriginX - fingerX;
      } else {
        const fingerY = touch.clientY - rect.top - wall;
        const brickOriginY = wall + touchTargetCell.row * cellSize + cellSize / 2;
        primaryOffset = (dragStartDir === 'down')
          ? fingerY - brickOriginY
          : brickOriginY - fingerY;
      }

      // Float grid position, clamped to [-dragMaxBackward, dragMaxForward]
      const rawCells = primaryOffset / cellSize;
      const clampedCells = Math.max(-dragMaxBackward, Math.min(rawCells, dragMaxForward));

      // Always update (fractional changes drive smooth pixel offset)
      applyDragShifts(touchTargetCell.row, touchTargetCell.col, dragStartDir, clampedCells);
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
      const hadShift = endDrag(touchTargetCell.row, touchTargetCell.col, dragStartDir);
      dragMode = false;
      dragDirection = null;
      dragStartDir = null;
      // If no actual shift occurred (finger barely moved), treat as tap
      if (!hadShift && elapsed < LONG_PRESS_MS && touchTargetCell) {
        handleTap(touchTargetCell.row, touchTargetCell.col);
      }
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

    if (dist > 2 && hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }

    if (!dragMode && !longPressFired && dist > MOVE_THRESHOLD && touchTargetCell
        && board[touchTargetCell.row]?.[touchTargetCell.col]) {
      dragMode = true;
      // Clear any selection — drag takes over interaction
      if (selected) {
        selected = null;
        renderer.setSelected(null);
      }
      dragDirection = Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical';
      if (dragDirection === 'horizontal') {
        dragStartDir = dx > 0 ? 'right' : 'left';
      } else {
        dragStartDir = dy > 0 ? 'down' : 'up';
      }
      startDrag(touchTargetCell.row, touchTargetCell.col, dragStartDir);
      // If no empty cell in drag direction, cancel drag immediately
      if (dragMaxForward <= 0) {
        dragMode = false;
        dragDirection = null;
        dragStartDir = null;
        renderer.clearDragState();
      }
    }

    if (dragMode && dragMaxForward > 0) {
      const cellSize = renderer.cellSize;
      if (cellSize <= 0) return;

      // Use absolute finger position on the drag axis, relative to the
      // touched brick's center — eliminates touch-point deviation.
      const rect = renderer.canvas.getBoundingClientRect();
      const wall = renderer.wallThickness;

      let primaryOffset;
      if (dragDirection === 'horizontal') {
        const fingerX = e.clientX - rect.left - wall;
        const brickOriginX = wall + touchTargetCell.col * cellSize + cellSize / 2;
        primaryOffset = (dragStartDir === 'right')
          ? fingerX - brickOriginX
          : brickOriginX - fingerX;
      } else {
        const fingerY = e.clientY - rect.top - wall;
        const brickOriginY = wall + touchTargetCell.row * cellSize + cellSize / 2;
        primaryOffset = (dragStartDir === 'down')
          ? fingerY - brickOriginY
          : brickOriginY - fingerY;
      }

      // Float grid position, clamped to [-dragMaxBackward, dragMaxForward]
      const rawCells = primaryOffset / cellSize;
      const clampedCells = Math.max(-dragMaxBackward, Math.min(rawCells, dragMaxForward));

      // Always update (fractional changes drive smooth pixel offset)
      applyDragShifts(touchTargetCell.row, touchTargetCell.col, dragStartDir, clampedCells);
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
      const hadShift = endDrag(touchTargetCell.row, touchTargetCell.col, dragStartDir);
      dragMode = false;
      dragDirection = null;
      dragStartDir = null;
      // If no actual shift occurred (finger barely moved), treat as tap
      if (!hadShift && elapsed < LONG_PRESS_MS && touchTargetCell) {
        handleTap(touchTargetCell.row, touchTargetCell.col);
      }
      return;
    }

    if (elapsed < LONG_PRESS_MS && touchTargetCell) {
      handleTap(touchTargetCell.row, touchTargetCell.col);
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
      renderer.setSelected(null);
      return;
    }

    // === Case 2: No current selection ===
    if (!selected) {
      selected = { row, col };
      renderer.setSelected(selected);
      return;
    }

    // === Case 3: Tapped same brick → deselect ===
    if (selected.row === row && selected.col === col) {
      selected = null;
      renderer.setSelected(null);
      return;
    }

    // === Case 4: Try to match ===
    if (canFormMatch(selected.row, selected.col, row, col)) {
      const selRow = selected.row, selCol = selected.col;
      selected = null;
      renderer.setSelected(null);
      performMatch(selRow, selCol, row, col);
      return;
    }

    // === Case 5: Can't match → switch selection to new brick ===
    selected = { row, col };
    renderer.setSelected(selected);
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
    renderer.setSelected(null);
    renderer.clearHint();
    renderer.clearAnimations();
    renderer.setBoard(board, rows, cols);
    winModal.classList.remove('active');
    showScreen('game-screen');
    // Render AFTER screen is visible so canvas has proper dimensions
    renderer.resize();
    renderer.render();
    updateUI();

    // Start render loop
    renderer.start();
  }

  // ===== INIT =====
  function init() {
    cacheDom();

    // Create Canvas renderer
    renderer = new CanvasRenderer(canvasEl, FRUITS);
    renderer.setBoardArea(boardAreaEl);

    // Difficulty buttons
    $$('.diff-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const diff = btn.dataset.diff;
        if (diff) startGame(diff);
      });
    });

    // Back button
    $('#back-btn').addEventListener('click', () => {
      renderer.stop();
      renderer.clearAnimations();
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

    // Canvas touch events
    canvasEl.addEventListener('touchstart', handleTouchStart, { passive: false });
    canvasEl.addEventListener('touchmove', handleTouchMove, { passive: false });
    canvasEl.addEventListener('touchend', handleTouchEnd);
    canvasEl.addEventListener('touchcancel', () => {
      if (hintTimer) { clearTimeout(hintTimer); hintTimer = null; }
      longPressFired = false;
    });

    // Canvas mouse events (desktop)
    canvasEl.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    // Handle orientation change
    window.addEventListener('orientationchange', () => {
      setTimeout(() => {
        if (document.getElementById('game-screen').classList.contains('active')) {
          renderer.resize();
          renderer.render();
        }
      }, 400);
    });

    // Also handle resize (debounced)
    let resizeTimeout;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        if (document.getElementById('game-screen').classList.contains('active')) {
          renderer.resize();
          renderer.render();
        }
      }, 300);
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
