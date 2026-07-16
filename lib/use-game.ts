'use client';

// Game Logic Hook — adapted from packages/bricks-js/script.js
// This module MUST run client-side only.

import { useCallback, useRef, useState } from 'react';
import { CanvasRenderer, type Brick } from './canvas-renderer';

// ---- Constants ----
export const FRUITS = ['🍎','🍌','🍇','🍊','🍓','🍑','🍒','🍋','🥝','🍉','🍍','🥭'];

export const DIFFICULTY = {
  easy: { cols: 5,  rows: 5,  guaranteedPairs: 4,  emptyCells: 1 },
  hard: { cols: 10, rows: 14, guaranteedPairs: 15, emptyCells: 2 },
} as const;

export type DifficultyKey = keyof typeof DIFFICULTY;

const SAVE_KEY = 'bricks-saved-game';

// ---- Save / Load / Clear (localStorage) ----

export interface SavedGame {
  difficulty: DifficultyKey;
  board: (Brick | null)[][];
  rows: number;
  cols: number;
  score: number;
  maxCombo: number;
  brickCount: number;
  nextId: number;
  timestamp: number;
}

export function loadSavedGame(): SavedGame | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as SavedGame;
    // Basic validation
    if (!data.board || !data.difficulty || !DIFFICULTY[data.difficulty]) return null;
    return data;
  } catch { return null; }
}

export function clearSavedGame() {
  if (typeof window === 'undefined') return;
  try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
}

function persistGame(
  difficulty: DifficultyKey,
  board: (Brick | null)[][],
  rows: number,
  cols: number,
  score: number,
  maxCombo: number,
  brickCount: number,
  nextId: number,
) {
  if (typeof window === 'undefined') return;
  try {
    const data: SavedGame = {
      difficulty, board, rows, cols, score, maxCombo, brickCount, nextId,
      timestamp: Date.now(),
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch { /* quota exceeded — silently skip */ }
}

const HINT_DURATION = 2000;
const LONG_PRESS_MS = 500;
const MOVE_THRESHOLD = 3;
const MAX_CASCADE = 30;

// ---- Hook ----
export function useGame(renderer: CanvasRenderer | null, difficulty: DifficultyKey) {
  // Reactive state for UI
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [maxCombo, setMaxCombo] = useState(0);
  const [brickCount, setBrickCount] = useState(0);
  const [gameOver, setGameOver] = useState(false);
  const [isAnimating, setIsAnimating] = useState(false);

  // Mutable refs (avoid re-render overhead for game-internal state)
  const boardRef = useRef<(Brick | null)[][]>([]);
  const rowsRef = useRef(0);
  const colsRef = useRef(0);
  const selectedRef = useRef<{ row: number; col: number } | null>(null);
  const scoreRef = useRef(0);
  const comboRef = useRef(0);
  const maxComboRef = useRef(0);
  const brickCountRef = useRef(0);
  const nextIdRef = useRef(0);
  const isAnimatingRef = useRef(false);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hintActiveRef = useRef(false);
  const longPressFiredRef = useRef(false);

  // Drag state refs
  const dragModeRef = useRef(false);
  const dragDirectionRef = useRef<'horizontal' | 'vertical' | null>(null);
  const dragStartDirRef = useRef<'left' | 'right' | 'up' | 'down' | null>(null);
  const dragOriginalBoardRef = useRef<(Brick | null)[][] | null>(null);
  const dragAppliedShiftRef = useRef(0);
  const dragAppliedFracRef = useRef(0);
  const dragMaxForwardRef = useRef(0);
  const dragMaxBackwardRef = useRef(0);
  const dragMovableOrigKeysRef = useRef<{ row: number; col: number }[] | null>(null);
  const dragBlockStartRef = useRef(-1);
  const dragBlockEndRef = useRef(-1);
  const cachedMovedKeysRef = useRef<Set<string> | null>(null);

  // ---- Helpers ----
  const randInt = (max: number) => Math.floor(Math.random() * max);

  const syncUI = useCallback(() => {
    setScore(scoreRef.current);
    setCombo(comboRef.current > 1 ? comboRef.current : 0);
    setBrickCount(brickCountRef.current);
  }, []);

  // Persist current game state to localStorage (called after each elimination)
  const saveGame = useCallback(() => {
    persistGame(
      difficulty,
      boardRef.current,
      rowsRef.current,
      colsRef.current,
      scoreRef.current,
      maxComboRef.current,
      brickCountRef.current,
      nextIdRef.current,
    );
  }, [difficulty]);

  const deepCopyBoard = useCallback(() => {
    const board = boardRef.current;
    const rows = rowsRef.current;
    const cols = colsRef.current;
    if (typeof structuredClone !== 'undefined') return structuredClone(board) as (Brick | null)[][];
    const copy: (Brick | null)[][] = new Array(rows);
    for (let r = 0; r < rows; r++) {
      const dstRow: (Brick | null)[] = new Array(cols);
      for (let c = 0; c < cols; c++) {
        const cell = board[r][c];
        dstRow[c] = cell ? { type: cell.type, id: cell.id } : null;
      }
      copy[r] = dstRow;
    }
    return copy;
  }, []);

  const restoreBoard = useCallback((saved: (Brick | null)[][]) => {
    const board = boardRef.current;
    const rows = rowsRef.current;
    const cols = colsRef.current;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        board[r][c] = saved[r][c];
  }, []);

  const oppositeDir = (dir: string) => {
    const map: Record<string, string> = { left: 'right', right: 'left', up: 'down', down: 'up' };
    return map[dir];
  };

  // ---- Board Generation ----
  const generateBoard = useCallback(() => {
    const cfg = DIFFICULTY[difficulty];
    const rows = cfg.rows, cols = cfg.cols;
    rowsRef.current = rows;
    colsRef.current = cols;
    const board: (Brick | null)[][] = Array.from({ length: rows }, () => Array(cols).fill(null));
    boardRef.current = board;
    nextIdRef.current = 0;

    const createBrick = (type: number) => ({ type, id: nextIdRef.current++ });

    // Phase 1: guaranteed pairs
    let placed = 0, attempts = 0;
    while (placed < cfg.guaranteedPairs && attempts < cfg.guaranteedPairs * 200) {
      attempts++;
      const r = randInt(rows), c = randInt(cols);
      const dir = randInt(2);
      const r2 = dir === 1 ? r + 1 : r;
      const c2 = dir === 0 ? c + 1 : c;
      if (r2 >= rows || c2 >= cols) continue;
      if (board[r][c] !== null || board[r2][c2] !== null) continue;
      const type = randInt(FRUITS.length);
      board[r][c] = createBrick(type);
      board[r2][c2] = createBrick(type);
      placed++;
    }

    // Phase 2: fill remaining
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        if (board[r][c] === null) board[r][c] = createBrick(randInt(FRUITS.length));

    // Phase 3: punch empty cells
    let punched = 0; attempts = 0;
    while (punched < cfg.emptyCells && attempts < 200) {
      attempts++;
      const r = randInt(rows), c = randInt(cols);
      if (board[r][c] === null) continue;
      board[r][c] = null;
      punched++;
    }

    // Phase 4 & 5: ensure even counts
    const ensureEven = () => {
      const counts = new Array(FRUITS.length).fill(0);
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++)
          if (board[r][c]) counts[board[r][c]!.type]++;
      const oddTypes: number[] = [];
      counts.forEach((cnt, i) => { if (cnt % 2 !== 0) oddTypes.push(i); });
      for (let i = 0; i < oddTypes.length - 1; i += 2) {
        for (let r = 0; r < rows; r++) {
          let found = false;
          for (let c = 0; c < cols; c++) {
            if (board[r][c] && board[r][c]!.type === oddTypes[i]) {
              board[r][c]!.type = oddTypes[i + 1];
              found = true;
              break;
            }
          }
          if (found) break;
        }
      }
      if (oddTypes.length === 1) {
        let maxEvenType = 0, maxEvenCount = 0;
        counts.forEach((cnt, i) => {
          if (i !== oddTypes[0] && cnt % 2 === 0 && cnt > maxEvenCount) { maxEvenCount = cnt; maxEvenType = i; }
        });
        for (let r = 0; r < rows; r++) {
          let found = false;
          for (let c = 0; c < cols; c++) {
            if (board[r][c] && board[r][c]!.type === oddTypes[0]) {
              board[r][c]!.type = maxEvenType;
              found = true;
              break;
            }
          }
          if (found) break;
        }
      }
    };
    ensureEven();
    ensureEven(); // Phase 5: second pass for lone odd

    // Count
    let count = 0;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        if (board[r][c]) count++;
    brickCountRef.current = count;
  }, [difficulty]);

  // ---- Match Detection ----
  const canFormMatch = useCallback((r1: number, c1: number, r2: number, c2: number): boolean => {
    const board = boardRef.current;
    const b1 = board[r1]?.[c1];
    const b2 = board[r2]?.[c2];
    if (!b1 || !b2 || b1.type !== b2.type) return false;
    if (r1 === r2 && c1 === c2) return false;
    if (r1 === r2) {
      const minC = Math.min(c1, c2), maxC = Math.max(c1, c2);
      for (let c = minC + 1; c < maxC; c++) if (board[r1][c] !== null) return false;
      return true;
    }
    if (c1 === c2) {
      const minR = Math.min(r1, r2), maxR = Math.max(r1, r2);
      for (let r = minR + 1; r < maxR; r++) if (board[r][c1] !== null) return false;
      return true;
    }
    return false;
  }, []);

  const findAllMatches = useCallback((): { row: number; col: number }[] => {
    const board = boardRef.current;
    const rows = rowsRef.current, cols = colsRef.current;
    const marks = new Set<string>();
    // Scan rows
    for (let r = 0; r < rows; r++) {
      const cells: { row: number; col: number; type: number }[] = [];
      for (let c = 0; c < cols; c++) {
        if (board[r][c] !== null) cells.push({ row: r, col: c, type: board[r][c]!.type });
      }
      let i = 0;
      while (i < cells.length - 1) {
        if (cells[i].type === cells[i + 1].type) {
          marks.add(`${cells[i].row},${cells[i].col}`);
          marks.add(`${cells[i + 1].row},${cells[i + 1].col}`);
          i += 2;
        } else { i += 1; }
      }
    }
    // Scan cols
    for (let c = 0; c < cols; c++) {
      const cells: { row: number; col: number; type: number }[] = [];
      for (let r = 0; r < rows; r++) {
        if (board[r][c] !== null) cells.push({ row: r, col: c, type: board[r][c]!.type });
      }
      let i = 0;
      while (i < cells.length - 1) {
        const key1 = `${cells[i].row},${cells[i].col}`;
        const key2 = `${cells[i + 1].row},${cells[i + 1].col}`;
        if (cells[i].type === cells[i + 1].type && !marks.has(key1) && !marks.has(key2)) {
          marks.add(key1); marks.add(key2);
          i += 2;
        } else { i += 1; }
      }
    }
    return [...marks].map(key => {
      const [r, c] = key.split(',').map(Number);
      return { row: r, col: c };
    });
  }, []);

  // ---- Elimination ----
  const eliminateBricks = useCallback((marks: { row: number; col: number }[], callback?: () => void) => {
    if (!renderer) return;
    const deduped: { row: number; col: number }[] = [];
    const seen = new Set<string>();
    for (const m of marks) {
      const key = `${m.row},${m.col}`;
      if (!seen.has(key)) { seen.add(key); deduped.push(m); }
    }
    if (deduped.length === 0) { callback?.(); return; }
    renderer.addAnimation({
      type: 'eliminate',
      cells: deduped,
      duration: 350,
      onComplete: () => {
        const board = boardRef.current;
        deduped.forEach(({ row, col }) => { board[row][col] = null; });
        brickCountRef.current -= deduped.length;
        syncUI();
        callback?.();
      },
    });
  }, [renderer, syncUI]);

  const autoEliminate = useCallback(async () => {
    let cascadeStep = 0;
    while (cascadeStep < MAX_CASCADE) {
      const marks = findAllMatches();
      if (marks.length === 0) break;
      cascadeStep++;
      scoreRef.current += marks.length * 10 * cascadeStep;
      comboRef.current = cascadeStep;
      if (comboRef.current > maxComboRef.current) maxComboRef.current = comboRef.current;
      syncUI();
      if (cascadeStep >= 2 && renderer) {
        const midRow = Math.round(marks.reduce((s, m) => s + m.row, 0) / marks.length);
        const midCol = Math.round(marks.reduce((s, m) => s + m.col, 0) / marks.length);
        renderer.addAnimation({
          type: 'comboText',
          duration: 1000,
          data: { text: `${cascadeStep}连击!`, row: midRow, col: midCol },
        });
      }
      await new Promise<void>(resolve => eliminateBricks(marks, resolve));
      await new Promise(r => setTimeout(r, 180));
    }
    comboRef.current = 0;
    syncUI();
    setIsAnimating(false);
    isAnimatingRef.current = false;
    // Clear stale selection
    if (selectedRef.current) {
      const sel = selectedRef.current;
      if (!boardRef.current[sel.row]?.[sel.col]) {
        selectedRef.current = null;
        renderer?.setSelected(null);
      }
    }
    if (brickCountRef.current === 0) {
      setMaxCombo(maxComboRef.current);
      setTimeout(() => setGameOver(true), 400);
    }
  }, [findAllMatches, eliminateBricks, syncUI, renderer]);

  // ---- Row / Column Shift (Drag) ----
  const tryShiftOne = useCallback((brd: (Brick | null)[][], anchorRow: number, anchorCol: number, dir: string): boolean => {
    const blockStart = dragBlockStartRef.current;
    const blockEnd = dragBlockEndRef.current;
    if (blockStart < 0 || blockEnd < 0) return false;
    const isH = dir === 'left' || dir === 'right';
    const size = blockEnd - blockStart + 1;
    const rows = rowsRef.current, cols = colsRef.current;

    if (isH) {
      const row = anchorRow;
      if (dir === 'right') {
        let curStart = -1;
        for (let c = anchorCol; c < cols; c++) { if (brd[row][c] !== null) { curStart = c; break; } }
        if (curStart < 0) return false;
        const afterBlock = curStart + size;
        if (afterBlock >= cols || brd[row][afterBlock] !== null) return false;
        for (let c = afterBlock; c > curStart; c--) brd[row][c] = brd[row][c - 1];
        brd[row][curStart] = null;
        return true;
      } else {
        let curEnd = -1;
        for (let c = anchorCol; c >= 0; c--) { if (brd[row][c] !== null) { curEnd = c; break; } }
        if (curEnd < 0) return false;
        const beforeBlock = curEnd - size;
        if (beforeBlock < 0 || brd[row][beforeBlock] !== null) return false;
        for (let c = beforeBlock; c < curEnd; c++) brd[row][c] = brd[row][c + 1];
        brd[row][curEnd] = null;
        return true;
      }
    } else {
      const col = anchorCol;
      if (dir === 'down') {
        let curStart = -1;
        for (let r = anchorRow; r < rows; r++) { if (brd[r][col] !== null) { curStart = r; break; } }
        if (curStart < 0) return false;
        const afterBlock = curStart + size;
        if (afterBlock >= rows || brd[afterBlock][col] !== null) return false;
        for (let r = afterBlock; r > curStart; r--) brd[r][col] = brd[r - 1][col];
        brd[curStart][col] = null;
        return true;
      } else {
        let curEnd = -1;
        for (let r = anchorRow; r >= 0; r--) { if (brd[r][col] !== null) { curEnd = r; break; } }
        if (curEnd < 0) return false;
        const beforeBlock = curEnd - size;
        if (beforeBlock < 0 || brd[beforeBlock][col] !== null) return false;
        for (let r = beforeBlock; r < curEnd; r++) brd[r][col] = brd[r + 1][col];
        brd[curEnd][col] = null;
        return true;
      }
    }
  }, []);

  const countMaxShifts = useCallback((row: number, col: number, dir: string): number => {
    const board = dragOriginalBoardRef.current!;
    const rows = rowsRef.current, cols = colsRef.current;
    const blockStart = dragBlockStartRef.current;
    const blockEnd = dragBlockEndRef.current;
    const isH = dir === 'left' || dir === 'right';
    if (isH) {
      if (dir === 'right') { let cnt = 0; for (let c = blockEnd + 1; c < cols && board[row][c] === null; c++) cnt++; return cnt; }
      else { let cnt = 0; for (let c = blockStart - 1; c >= 0 && board[row][c] === null; c--) cnt++; return cnt; }
    } else {
      if (dir === 'down') { let cnt = 0; for (let r = blockEnd + 1; r < rows && board[r][col] === null; r++) cnt++; return cnt; }
      else { let cnt = 0; for (let r = blockStart - 1; r >= 0 && board[r][col] === null; r--) cnt++; return cnt; }
    }
  }, []);

  const computeBlockBounds = useCallback((anchorRow: number, anchorCol: number, dir: string) => {
    const board = dragOriginalBoardRef.current!;
    const rows = rowsRef.current, cols = colsRef.current;
    const isH = dir === 'left' || dir === 'right';
    if (isH) {
      const row = anchorRow;
      if (dir === 'right') {
        let first = -1;
        for (let c = anchorCol; c < cols; c++) { if (board[row][c] !== null) { first = c; break; } }
        if (first < 0) return;
        dragBlockStartRef.current = first;
        let last = first;
        for (let c = first + 1; c < cols && board[row][c] !== null; c++) last = c;
        dragBlockEndRef.current = last;
      } else {
        let first = -1;
        for (let c = anchorCol; c >= 0; c--) { if (board[row][c] !== null) { first = c; break; } }
        if (first < 0) return;
        dragBlockEndRef.current = first;
        let start = first;
        for (let c = first - 1; c >= 0 && board[row][c] !== null; c--) start = c;
        dragBlockStartRef.current = start;
      }
    } else {
      const col = anchorCol;
      if (dir === 'down') {
        let first = -1;
        for (let r = anchorRow; r < rows; r++) { if (board[r][col] !== null) { first = r; break; } }
        if (first < 0) return;
        dragBlockStartRef.current = first;
        let last = first;
        for (let r = first + 1; r < rows && board[r][col] !== null; r++) last = r;
        dragBlockEndRef.current = last;
      } else {
        let first = -1;
        for (let r = anchorRow; r >= 0; r--) { if (board[r][col] !== null) { first = r; break; } }
        if (first < 0) return;
        dragBlockEndRef.current = first;
        let start = first;
        for (let r = first - 1; r >= 0 && board[r][col] !== null; r--) start = r;
        dragBlockStartRef.current = start;
      }
    }
  }, []);

  const computeDragMovableSet = useCallback((anchorRow: number, anchorCol: number, dir: string) => {
    const cells: { row: number; col: number }[] = [];
    const blockStart = dragBlockStartRef.current;
    const blockEnd = dragBlockEndRef.current;
    if (blockStart < 0) return cells;
    const board = dragOriginalBoardRef.current!;
    const isH = dir === 'left' || dir === 'right';
    if (isH) {
      for (let c = blockStart; c <= blockEnd; c++) if (board[anchorRow][c]) cells.push({ row: anchorRow, col: c });
    } else {
      for (let r = blockStart; r <= blockEnd; r++) if (board[r][anchorCol]) cells.push({ row: r, col: anchorCol });
    }
    return cells;
  }, []);

  const startDrag = useCallback((row: number, col: number, dir: string) => {
    if (!renderer) return;
    dragOriginalBoardRef.current = deepCopyBoard();
    dragAppliedShiftRef.current = 0;
    dragAppliedFracRef.current = 0;
    cachedMovedKeysRef.current = null;
    dragBlockStartRef.current = -1;
    dragBlockEndRef.current = -1;
    computeBlockBounds(row, col, dir);
    if (dragBlockStartRef.current >= 0) {
      dragMaxForwardRef.current = countMaxShifts(row, col, dir);
      dragMaxBackwardRef.current = countMaxShifts(row, col, oppositeDir(dir));
    } else {
      dragMaxForwardRef.current = 0;
      dragMaxBackwardRef.current = 0;
    }
    dragMovableOrigKeysRef.current = computeDragMovableSet(row, col, dir);
    renderer.setDragging(true);
    const isH = dir === 'left' || dir === 'right';
    renderer.setDragVisual(
      isH ? 'col' : 'row',
      isH ? row : col,
      0,
      dir === 'right' || dir === 'down' ? 1 : -1
    );
  }, [renderer, deepCopyBoard, computeBlockBounds, countMaxShifts, computeDragMovableSet]);

  const applyDragShifts = useCallback((anchorRow: number, anchorCol: number, dir: string, desiredShift: number) => {
    if (!renderer) return;
    const intShift = Math.floor(desiredShift);
    const frac = desiredShift - intShift;
    if (intShift === dragAppliedShiftRef.current && frac === dragAppliedFracRef.current) return;

    const isH = dir === 'left' || dir === 'right';
    const dirSign = (dir === 'right' || dir === 'down') ? 1 : -1;

    if (intShift !== dragAppliedShiftRef.current) {
      restoreBoard(dragOriginalBoardRef.current!);
      if (intShift >= 0) {
        const steps = Math.min(intShift, dragMaxForwardRef.current);
        for (let i = 0; i < steps; i++) tryShiftOne(boardRef.current, anchorRow, anchorCol, dir);
      } else {
        const revDir = oppositeDir(dir);
        const steps = Math.min(-intShift, dragMaxBackwardRef.current);
        for (let i = 0; i < steps; i++) tryShiftOne(boardRef.current, anchorRow, anchorCol, revDir);
      }
      cachedMovedKeysRef.current = new Set();
      const origKeys = dragMovableOrigKeysRef.current;
      if (origKeys) {
        let dCol = 0, dRow = 0;
        if (isH) dCol = (dir === 'right') ? intShift : -intShift;
        else dRow = (dir === 'down') ? intShift : -intShift;
        for (const cell of origKeys) {
          const cr = cell.row + dRow, cc = cell.col + dCol;
          if (boardRef.current[cr]?.[cc]) cachedMovedKeysRef.current!.add(cr + ',' + cc);
        }
      }
      syncUI();
    }

    if (!cachedMovedKeysRef.current && dragMovableOrigKeysRef.current) {
      cachedMovedKeysRef.current = new Set();
      for (const cell of dragMovableOrigKeysRef.current) {
        if (boardRef.current[cell.row]?.[cell.col]) cachedMovedKeysRef.current.add(cell.row + ',' + cell.col);
      }
    }

    renderer.setDragVisual(isH ? 'col' : 'row', isH ? anchorRow : anchorCol, frac * renderer.cellSize * dirSign, dirSign);
    renderer.setDragMovedCells(cachedMovedKeysRef.current);
    dragAppliedShiftRef.current = intShift;
    dragAppliedFracRef.current = frac;
  }, [renderer, restoreBoard, tryShiftOne, syncUI]);

  const endDrag = useCallback((row: number, col: number, dir: string): boolean => {
    if (!renderer) return false;
    renderer.clearDragState();
    if (dragAppliedShiftRef.current === 0) {
      dragOriginalBoardRef.current = null;
      dragAppliedFracRef.current = 0;
      return false;
    }
    selectedRef.current = null;
    renderer.setSelected(null);

    const origBoard = dragOriginalBoardRef.current!;
    const board = boardRef.current;
    const isH = dir === 'left' || dir === 'right';
    const movedBricks: { row: number; col: number; id: number }[] = [];
    if (isH) {
      for (let c = 0; c < colsRef.current; c++) {
        const cur = board[row][c];
        const orig = origBoard[row][c];
        if (cur && (!orig || cur.id !== orig.id)) movedBricks.push({ row, col: c, id: cur.id });
      }
    } else {
      for (let r = 0; r < rowsRef.current; r++) {
        const cur = board[r][col];
        const orig = origBoard[r][col];
        if (cur && (!orig || cur.id !== orig.id)) movedBricks.push({ row: r, col, id: cur.id });
      }
    }

    // Check for matches
    let matchFound = false;
    for (const { row: mr, col: mc } of movedBricks) {
      const b = board[mr]?.[mc];
      if (!b) continue;
      for (let c = 0; c < colsRef.current; c++) {
        if (c === mc) continue;
        if (canFormMatch(mr, mc, mr, c)) {
          isAnimatingRef.current = true;
          setIsAnimating(true);
          scoreRef.current += 20;
          syncUI();
          eliminateBricks([{ row: mr, col: mc }, { row: mr, col: c }], () => {
            isAnimatingRef.current = false;
            setIsAnimating(false);
            syncUI();
            saveGame();
            if (brickCountRef.current === 0) { setMaxCombo(maxComboRef.current); setTimeout(() => { setGameOver(true); clearSavedGame(); }, 400); }
          });
          matchFound = true;
          break;
        }
      }
      if (matchFound) break;
      for (let r = 0; r < rowsRef.current; r++) {
        if (r === mr) continue;
        if (canFormMatch(mr, mc, r, mc)) {
          isAnimatingRef.current = true;
          setIsAnimating(true);
          scoreRef.current += 20;
          syncUI();
          eliminateBricks([{ row: mr, col: mc }, { row: r, col: mc }], () => {
            isAnimatingRef.current = false;
            setIsAnimating(false);
            syncUI();
            saveGame();
            if (brickCountRef.current === 0) { setMaxCombo(maxComboRef.current); setTimeout(() => { setGameOver(true); clearSavedGame(); }, 400); }
          });
          matchFound = true;
          break;
        }
      }
      if (matchFound) break;
    }

    if (!matchFound) {
      restoreBoard(origBoard);
      syncUI();
    }
    dragOriginalBoardRef.current = null;
    dragAppliedShiftRef.current = 0;
    dragAppliedFracRef.current = 0;
    return true;
  }, [renderer, canFormMatch, eliminateBricks, restoreBoard, syncUI]);

  // ---- Input Handlers ----
  interface TouchState {
    startPos: { x: number; y: number } | null;
    startTime: number;
    targetCell: { row: number; col: number } | null;
  }
  const touchRef = useRef<TouchState>({ startPos: null, startTime: 0, targetCell: null });

  const getCellFromPoint = useCallback((x: number, y: number) => {
    return renderer?.getCellFromPoint(x, y) ?? null;
  }, [renderer]);

  const handleTap = useCallback((row: number, col: number) => {
    if (isAnimatingRef.current || !renderer) return;
    if (hintActiveRef.current) { hintActiveRef.current = false; renderer.clearHint(); }
    const targetBrick = boardRef.current[row]?.[col];
    if (!targetBrick) { selectedRef.current = null; renderer.setSelected(null); return; }
    if (!selectedRef.current) { selectedRef.current = { row, col }; renderer.setSelected({ row, col }); return; }
    if (selectedRef.current.row === row && selectedRef.current.col === col) {
      selectedRef.current = null; renderer.setSelected(null); return;
    }
    if (canFormMatch(selectedRef.current.row, selectedRef.current.col, row, col)) {
      const sr = selectedRef.current.row, sc = selectedRef.current.col;
      selectedRef.current = null; renderer.setSelected(null);
      isAnimatingRef.current = true; setIsAnimating(true);
      scoreRef.current += 20; syncUI();
      eliminateBricks([{ row: sr, col: sc }, { row, col }], () => {
        isAnimatingRef.current = false; setIsAnimating(false);
        syncUI();
        saveGame();
        if (brickCountRef.current === 0) { setMaxCombo(maxComboRef.current); setTimeout(() => { setGameOver(true); clearSavedGame(); }, 400); }
      });
      return;
    }
    selectedRef.current = { row, col }; renderer.setSelected({ row, col });
  }, [renderer, canFormMatch, eliminateBricks, syncUI]);

  const handleTouchStart = useCallback((clientX: number, clientY: number) => {
    if (isAnimatingRef.current || dragModeRef.current) return;
    touchRef.current = { startPos: { x: clientX, y: clientY }, startTime: Date.now(), targetCell: null };
    longPressFiredRef.current = false;
    dragModeRef.current = false;
    dragDirectionRef.current = null;
    const cell = getCellFromPoint(clientX, clientY);
    touchRef.current.targetCell = cell;
    if (cell && boardRef.current[cell.row]?.[cell.col]) {
      const brickType = boardRef.current[cell.row]![cell.col]!.type;
      hintTimerRef.current = setTimeout(() => {
        longPressFiredRef.current = true;
        if (hintActiveRef.current) { hintActiveRef.current = false; renderer?.clearHint(); }
        hintActiveRef.current = true;
        const cells: { row: number; col: number }[] = [];
        const board = boardRef.current;
        for (let r = 0; r < rowsRef.current; r++)
          for (let c = 0; c < colsRef.current; c++)
            if (board[r][c] && board[r][c]!.type === brickType) cells.push({ row: r, col: c });
        renderer?.showHint(cells);
        setTimeout(() => { hintActiveRef.current = false; renderer?.clearHint(); }, HINT_DURATION);
      }, LONG_PRESS_MS);
    }
  }, [getCellFromPoint, renderer]);

  const handleTouchMove = useCallback((clientX: number, clientY: number) => {
    const ts = touchRef.current;
    if (!ts.startPos || !renderer) return;
    const dx = clientX - ts.startPos.x;
    const dy = clientY - ts.startPos.y;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (dist > 2 && hintTimerRef.current) { clearTimeout(hintTimerRef.current); hintTimerRef.current = null; }

    if (!dragModeRef.current && !longPressFiredRef.current && dist > MOVE_THRESHOLD && ts.targetCell
        && boardRef.current[ts.targetCell.row]?.[ts.targetCell.col]) {
      dragModeRef.current = true;
      if (selectedRef.current) { selectedRef.current = null; renderer.setSelected(null); }
      dragDirectionRef.current = Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical';
      if (dragDirectionRef.current === 'horizontal') dragStartDirRef.current = dx > 0 ? 'right' : 'left';
      else dragStartDirRef.current = dy > 0 ? 'down' : 'up';
      startDrag(ts.targetCell.row, ts.targetCell.col, dragStartDirRef.current!);
      if (dragMaxForwardRef.current <= 0) {
        dragModeRef.current = false; dragDirectionRef.current = null; dragStartDirRef.current = null;
        renderer.clearDragState();
      }
    }

    if (dragModeRef.current && dragMaxForwardRef.current > 0) {
      const cellSize = renderer.cellSize;
      if (cellSize <= 0) return;
      const rect = renderer.canvas.getBoundingClientRect();
      const wall = renderer.wallThickness;
      const tc = ts.targetCell!;
      let primaryOffset: number;
      if (dragDirectionRef.current === 'horizontal') {
        const fingerX = clientX - rect.left - wall;
        const brickOriginX = wall + tc.col * cellSize + cellSize / 2;
        primaryOffset = dragStartDirRef.current === 'right' ? fingerX - brickOriginX : brickOriginX - fingerX;
      } else {
        const fingerY = clientY - rect.top - wall;
        const brickOriginY = wall + tc.row * cellSize + cellSize / 2;
        primaryOffset = dragStartDirRef.current === 'down' ? fingerY - brickOriginY : brickOriginY - fingerY;
      }
      const rawCells = primaryOffset / cellSize;
      const clampedCells = Math.max(-dragMaxBackwardRef.current, Math.min(rawCells, dragMaxForwardRef.current));
      applyDragShifts(tc.row, tc.col, dragStartDirRef.current!, clampedCells);
    }
  }, [renderer, startDrag, applyDragShifts]);

  const handleTouchEnd = useCallback((clientX: number, clientY: number) => {
    if (hintTimerRef.current) { clearTimeout(hintTimerRef.current); hintTimerRef.current = null; }
    if (longPressFiredRef.current) { longPressFiredRef.current = false; touchRef.current.startPos = null; dragModeRef.current = false; return; }
    const ts = touchRef.current;
    const elapsed = Date.now() - ts.startTime;
    const tc = ts.targetCell;
    ts.startPos = null;

    if (dragModeRef.current) {
      const hadShift = endDrag(tc!.row, tc!.col, dragStartDirRef.current!);
      dragModeRef.current = false; dragDirectionRef.current = null; dragStartDirRef.current = null;
      if (!hadShift && elapsed < LONG_PRESS_MS && tc) handleTap(tc.row, tc.col);
      return;
    }
    if (elapsed < LONG_PRESS_MS && tc) handleTap(tc.row, tc.col);
  }, [endDrag, handleTap]);

  // ---- Shuffle ----
  const shuffleBoard = useCallback(() => {
    if (isAnimatingRef.current || !renderer) return;
    if (hintActiveRef.current) { hintActiveRef.current = false; renderer.clearHint(); }
    selectedRef.current = null; renderer.setSelected(null);
    const board = boardRef.current;
    const rows = rowsRef.current, cols = colsRef.current;
    const bricks: Brick[] = [];
    const positions: { r: number; c: number }[] = [];
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        if (board[r][c] !== null) { bricks.push(board[r][c]!); positions.push({ r, c }); }

    // Fisher-Yates shuffle
    for (let i = bricks.length - 1; i > 0; i--) {
      const j = randInt(i + 1);
      [bricks[i], bricks[j]] = [bricks[j], bricks[i]];
    }

    // Ensure even counts
    const counts = new Array(FRUITS.length).fill(0);
    bricks.forEach(b => counts[b.type]++);
    const oddTypes: number[] = [];
    counts.forEach((cnt, i) => { if (cnt % 2 !== 0) oddTypes.push(i); });
    for (let i = 0; i < oddTypes.length - 1; i += 2) {
      const idx = bricks.findIndex(b => b.type === oddTypes[i]);
      if (idx >= 0) bricks[idx].type = oddTypes[i + 1];
    }

    for (let i = 0; i < positions.length; i++) board[positions[i].r][positions[i].c] = bricks[i];
    renderer.setBoard(board, rows, cols);
    renderer.resize();
    renderer.render();
    syncUI();
  }, [renderer, syncUI]);

  // ---- Init / Reset ----
  const initGame = useCallback(() => {
    if (!renderer) return;
    scoreRef.current = 0;
    comboRef.current = 0;
    maxComboRef.current = 0;
    selectedRef.current = null;
    isAnimatingRef.current = false;
    hintActiveRef.current = false;
    longPressFiredRef.current = false;
    if (hintTimerRef.current) { clearTimeout(hintTimerRef.current); hintTimerRef.current = null; }
    generateBoard();
    renderer.setSelected(null);
    renderer.clearHint();
    renderer.clearAnimations();
    renderer.setBoard(boardRef.current, rowsRef.current, colsRef.current);
    setGameOver(false);
    setIsAnimating(false);
    setScore(0);
    setCombo(0);
    setMaxCombo(0);
    renderer.resize();
    renderer.render();
    syncUI();
    renderer.start();
  }, [renderer, generateBoard, syncUI]);

  // Restore a previously saved game state
  const restoreGame = useCallback((saved: SavedGame) => {
    if (!renderer) return;
    boardRef.current = saved.board;
    rowsRef.current = saved.rows;
    colsRef.current = saved.cols;
    scoreRef.current = saved.score;
    maxComboRef.current = saved.maxCombo;
    brickCountRef.current = saved.brickCount;
    nextIdRef.current = saved.nextId;
    comboRef.current = 0;
    selectedRef.current = null;
    isAnimatingRef.current = false;
    hintActiveRef.current = false;
    longPressFiredRef.current = false;
    if (hintTimerRef.current) { clearTimeout(hintTimerRef.current); hintTimerRef.current = null; }
    renderer.setSelected(null);
    renderer.clearHint();
    renderer.clearAnimations();
    renderer.setBoard(boardRef.current, rowsRef.current, colsRef.current);
    setGameOver(false);
    setIsAnimating(false);
    setScore(scoreRef.current);
    setCombo(0);
    setMaxCombo(maxComboRef.current);
    renderer.resize();
    renderer.render();
    syncUI();
    renderer.start();
  }, [renderer, syncUI]);

  const cleanup = useCallback(() => {
    if (renderer) {
      renderer.stop();
      renderer.clearAnimations();
    }
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
  }, [renderer]);

  // Also save after shuffle
  const shuffleBoardAndSave = useCallback(() => {
    shuffleBoard();
    saveGame();
  }, [shuffleBoard, saveGame]);

  return {
    // State (reactive for React components)
    score,
    combo,
    maxCombo,
    brickCount,
    gameOver,
    isAnimating,
    difficulty,
    // Handlers
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    initGame,
    restoreGame,
    cleanup,
    shuffleBoard: shuffleBoardAndSave,
    // Exposed for GameCanvas component
    renderer,
    rows: rowsRef.current,
    cols: colsRef.current,
  };
}
