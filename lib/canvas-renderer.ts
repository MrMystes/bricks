// Canvas Renderer — TypeScript ES module
// Adapted from packages/bricks-js/canvas-renderer.js
// This module is CLIENT-ONLY (uses Canvas 2D API).

export const COLORS = [
  '#FFB3BA', '#FFF5BA', '#E8D1FF', '#FFD4BA',
  '#FFB3C6', '#FFDAB9', '#FFB3B3', '#FFFFBA',
  '#BAFFC6', '#BAFFB3', '#FFF1BA', '#FFE5B3'
];

export const EASING = {
  linear:       (t: number) => t,
  easeOutCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  easeInOutCubic: (t: number) => t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3)/2,
  easeOutBack:  (t: number) => { const c1=1.70158, c3=c1+1; return 1 + c3*Math.pow(t-1,3) + c1*Math.pow(t-1,2); },
  spring: (t: number) => 1 - Math.exp(-6*t) * Math.cos(10*t),
};

export interface AnimConfig {
  type: string;
  cells?: { row: number; col: number }[];
  duration?: number;
  easing?: (t: number) => number;
  persistent?: boolean;
  data?: Record<string, unknown>;
  onComplete?: () => void;
}

class Animation {
  static _nextId = 0;
  id: number;
  type: string;
  cells: { row: number; col: number }[];
  startTime: number;
  duration: number;
  easing: (t: number) => number;
  persistent: boolean;
  data: Record<string, unknown>;
  onComplete: (() => void) | null;
  private _cellSet: Set<string> | null = null;

  constructor(config: AnimConfig) {
    this.id = Animation._nextId++;
    this.type = config.type;
    this.cells = config.cells || [];
    this.startTime = 0;
    this.duration = config.duration || 350;
    this.easing = config.easing || EASING.easeOutCubic;
    this.persistent = !!config.persistent;
    this.data = config.data || {};
    this.onComplete = config.onComplete || null;
  }

  get progress() {
    if (this.duration <= 0) return 1;
    const raw = (performance.now() - this.startTime) / this.duration;
    return this.persistent ? (raw % 1) : Math.min(1, Math.max(0, raw));
  }

  get value() {
    return this.easing(this.progress);
  }

  isComplete() {
    return !this.persistent && this.progress >= 1;
  }

  getEliminateScale() {
    const t = this.progress;
    if (t < 0.4) return 1 + 0.35 * (t / 0.4);
    return Math.max(0, 1.35 - 1.35 * ((t - 0.4) / 0.6));
  }

  getEliminateAlpha() {
    const t = this.progress;
    if (t < 0.5) return 1;
    return Math.max(0, 1 - (t - 0.5) / 0.5);
  }
}

interface CellCacheEntry {
  x: number; y: number; cx: number; cy: number; size: number; br: number;
}

export interface Brick {
  type: number;
  id: number;
}

export class CanvasRenderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  fruits: string[];
  gap = 2;
  wallThickness = 8;

  board: (Brick | null)[][] | null = null;
  rows = 0;
  cols = 0;
  cellSize = 0;
  logicalWidth = 0;
  logicalHeight = 0;
  gridWidth = 0;
  gridHeight = 0;

  private _cellCache: CellCacheEntry[][] = [];
  private _fontSize = 12;
  private _brickFont = '12px sans-serif';
  private _boardAreaEl: HTMLElement | null = null;

  selected: { row: number; col: number } | null = null;
  hintCells: { row: number; col: number }[] = [];
  hintTimer = 0;

  dragging = false;
  dragAxis: 'col' | 'row' | null = null;
  dragIndex: number | null = null;
  dragPixelOffset = 0;
  dragDirection = 0;
  _dragMovedKeys: Set<string> | null = null;

  animations: Animation[] = [];
  private _hasActiveAnims = false;
  private _hasEliminateAnims = false;
  private _hasReboundAnims = false;
  private _hasComboTextAnims = false;
  private _animFlagsDirty = true;

  private _rafId: number | null = null;
  private _dpr = 1;
  private _dirty = true;

  constructor(canvasEl: HTMLCanvasElement, fruits: string[]) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d')!;
    this.fruits = fruits;
  }

  setBoardArea(areaEl: HTMLElement) { this._boardAreaEl = areaEl; }

  setBoard(board: (Brick | null)[][], rows: number, cols: number) {
    this.board = board;
    this.rows = rows;
    this.cols = cols;
    this._dirty = true;
  }

  setSelected(cell: { row: number; col: number } | null) {
    this.selected = cell;
    this._dirty = true;
  }

  showHint(cells: { row: number; col: number }[]) {
    this.hintCells = cells;
    this.hintTimer = 0;
    this._dirty = true;
  }

  clearHint() { this.hintCells = []; }

  setDragging(active: boolean) {
    this.dragging = active;
    this._dirty = true;
  }

  setDragVisual(axis: 'col' | 'row', index: number, pixelOffset: number, direction: number) {
    this.dragAxis = axis;
    this.dragIndex = index;
    this.dragPixelOffset = pixelOffset;
    this.dragDirection = direction;
  }

  setDragMovedCells(movedKeys: Set<string> | null) { this._dragMovedKeys = movedKeys; }

  clearDragState() {
    this.dragging = false;
    this.dragAxis = null;
    this.dragIndex = null;
    this.dragPixelOffset = 0;
    this.dragDirection = 0;
    this._dragMovedKeys = null;
    this._dirty = true;
  }

  getCellFromPoint(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left - this.wallThickness;
    const y = clientY - rect.top - this.wallThickness;
    if (x < 0 || y < 0) return null;
    const col = Math.floor(x / this.cellSize);
    const row = Math.floor(y / this.cellSize);
    if (row < 0 || row >= this.rows || col < 0 || col >= this.cols) return null;
    return { row, col };
  }

  calcCellSize() {
    if (!this._boardAreaEl || this.rows <= 0 || this.cols <= 0) return;
    const areaRect = this._boardAreaEl.getBoundingClientRect();
    const wall = this.wallThickness * 2;
    const availW = areaRect.width - 16 - wall;
    const availH = areaRect.height - 16 - wall;
    this.cellSize = Math.floor(Math.min(availW / this.cols, availH / this.rows));
    this.cellSize = Math.max(26, Math.min(60, this.cellSize));
    this.gridWidth = this.cellSize * this.cols;
    this.gridHeight = this.cellSize * this.rows;
    this.logicalWidth = this.gridWidth + wall;
    this.logicalHeight = this.gridHeight + wall;
    this._fontSize = Math.max(10, this.cellSize * 0.55);
    this._brickFont = `${this._fontSize}px -apple-system, "PingFang SC", "Microsoft YaHei", "Helvetica Neue", sans-serif`;
    this._buildCellCache();
  }

  private _buildCellCache() {
    const size = this.getBrickSize();
    const br = size * 0.2;
    this._cellCache = new Array(this.rows);
    for (let r = 0; r < this.rows; r++) {
      this._cellCache[r] = new Array(this.cols);
      for (let c = 0; c < this.cols; c++) {
        const x = this.wallThickness + c * this.cellSize + this.gap / 2;
        const y = this.wallThickness + r * this.cellSize + this.gap / 2;
        this._cellCache[r][c] = { x, y, cx: x + size / 2, cy: y + size / 2, size, br };
      }
    }
  }

  resize() {
    this._dpr = window.devicePixelRatio || 1;
    this.calcCellSize();
    this.canvas.width = this.logicalWidth * this._dpr;
    this.canvas.height = this.logicalHeight * this._dpr;
    this.canvas.style.width = this.logicalWidth + 'px';
    this.canvas.style.height = this.logicalHeight + 'px';
    this.ctx.setTransform(this._dpr, 0, 0, this._dpr, 0, 0);
    this._dirty = true;
  }

  getBrickSize() { return this.cellSize - this.gap; }

  // ---- Game Loop ----
  start() {
    if (this._rafId) return;
    let lastHintPhase = 0;
    let lastSelPhase = 0;
    const loop = (now: number) => {
      this._updateAnimFlags();
      this.updateAnimations(now);
      let needsRender = this._dirty;
      if (!needsRender && this._hasActiveAnims) needsRender = true;
      if (!needsRender && this.dragging && this.dragPixelOffset !== 0) needsRender = true;
      if (!needsRender && this.hintCells.length > 0) {
        const hintPhase = Math.round(((now % 400) / 400) * 20) / 20;
        if (hintPhase !== lastHintPhase) { needsRender = true; lastHintPhase = hintPhase; }
      }
      if (!needsRender && this.selected) {
        const selPhase = Math.round(((now % 800) / 800) * 20) / 20;
        if (selPhase !== lastSelPhase) { needsRender = true; lastSelPhase = selPhase; }
      }
      if (needsRender) { this.render(); this._dirty = false; }
      this._rafId = requestAnimationFrame(loop);
    };
    this._rafId = requestAnimationFrame(loop);
  }

  stop() {
    if (this._rafId) { cancelAnimationFrame(this._rafId); this._rafId = null; }
  }

  // ---- Animations ----
  addAnimation(config: AnimConfig) {
    const anim = new Animation(config);
    anim.startTime = performance.now();
    this.animations.push(anim);
    this._animFlagsDirty = true;
    this._dirty = true;
    return anim.id;
  }

  clearAnimations(type?: string) {
    if (type) {
      const len = this.animations.length;
      this.animations = this.animations.filter(a => a.type !== type);
      if (this.animations.length !== len) this._animFlagsDirty = true;
    } else {
      this.animations = [];
      this._animFlagsDirty = true;
    }
    this._dirty = true;
  }

  isAnimating() { return this.animations.length > 0; }

  private _updateAnimFlags() {
    if (!this._animFlagsDirty) return;
    this._hasActiveAnims = this.animations.length > 0;
    this._hasEliminateAnims = false;
    this._hasReboundAnims = false;
    this._hasComboTextAnims = false;
    for (const a of this.animations) {
      if (a.type === 'eliminate') this._hasEliminateAnims = true;
      else if (a.type === 'rebound') this._hasReboundAnims = true;
      else if (a.type === 'comboText') this._hasComboTextAnims = true;
    }
    this._animFlagsDirty = false;
  }

  updateAnimations(_now: number) {
    if (!this._hasActiveAnims) return;
    let completed: Animation[] | null = null;
    for (const anim of this.animations) {
      if (anim.isComplete()) {
        if (!completed) completed = [];
        completed.push(anim);
      }
    }
    if (completed) {
      for (const anim of completed) {
        const idx = this.animations.indexOf(anim);
        if (idx >= 0) this.animations.splice(idx, 1);
        if (anim.onComplete) anim.onComplete();
      }
      this._animFlagsDirty = true;
      this._dirty = true;
    }
  }

  // ---- Main Render ----
  render() {
    const w = this.logicalWidth, h = this.logicalHeight;
    if (w <= 0 || h <= 0 || this.rows <= 0 || this.cols <= 0) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);
    this._drawWalls();
    if (!this.board) return;

    let animatedCells: Set<string> | null = null;
    if (this._hasEliminateAnims || this._hasReboundAnims) {
      animatedCells = new Set();
      for (const anim of this.animations) {
        if (anim.type === 'eliminate' || anim.type === 'rebound') {
          for (const c of anim.cells) animatedCells.add(c.row + ',' + c.col);
        }
      }
    }

    const dragOffsetX = (this.dragging && this.dragAxis === 'col') ? this.dragPixelOffset : 0;
    const dragOffsetY = (this.dragging && this.dragAxis === 'row') ? this.dragPixelOffset : 0;
    const movedKeys = this._dragMovedKeys;

    ctx.font = this._brickFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const brick = this.board[r][c];
        if (!brick) continue;
        if (animatedCells && animatedCells.has(r + ',' + c)) continue;
        this._drawBrickFast(r, c, brick, dragOffsetX, dragOffsetY, movedKeys);
      }
    }

    if (this._hasEliminateAnims) {
      for (const anim of this.animations) {
        if (anim.type !== 'eliminate') continue;
        for (const cell of anim.cells) {
          const brick = this.board[cell.row]?.[cell.col];
          if (brick) this._drawEliminatingBrick(cell.row, cell.col, brick, anim, dragOffsetX, dragOffsetY, movedKeys);
        }
      }
    }

    if (this.selected) this._drawSelection(this.selected.row, this.selected.col);
    if (this.hintCells.length > 0) this._drawHintOverlay();

    for (const anim of this.animations) {
      if (anim.type === 'comboText') {
        this._drawComboText(anim);
      } else if (anim.type === 'rebound') {
        for (const cell of anim.cells) {
          const brick = this.board[cell.row]?.[cell.col];
          if (brick) this._drawReboundBrick(cell.row, cell.col, brick, anim);
        }
      }
    }
  }

  // ---- Drawing helpers ----
  private _roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    if ((ctx as any).roundRect) {
      ctx.beginPath();
      (ctx as any).roundRect(x, y, w, h, r);
    } else {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.arcTo(x + w, y, x + w, y + r, r);
      ctx.lineTo(x + w, y + h - r);
      ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
      ctx.lineTo(x + r, y + h);
      ctx.arcTo(x, y + h, x, y + h - r, r);
      ctx.lineTo(x, y + r);
      ctx.arcTo(x, y, x + r, y, r);
      ctx.closePath();
    }
  }

  private _drawBrickFast(r: number, c: number, brick: Brick, dragOffX: number, dragOffY: number, movedKeys: Set<string> | null) {
    const ctx = this.ctx;
    const cell = this._cellCache[r][c];
    let ox = 0, oy = 0;
    if (movedKeys && movedKeys.has(r + ',' + c)) { ox = dragOffX; oy = dragOffY; }
    const x = cell.x + ox, y = cell.y + oy;
    this._roundRect(ctx, x, y, cell.size, cell.size, cell.br);
    ctx.fillStyle = COLORS[brick.type % COLORS.length];
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.15)';
    ctx.beginPath();
    ctx.moveTo(x + cell.br, y + cell.size);
    ctx.lineTo(x + cell.size - cell.br, y + cell.size);
    ctx.stroke();
    ctx.fillStyle = '#333';
    ctx.fillText(this.fruits[brick.type], cell.cx + ox, cell.cy + oy);
  }

  private _drawAnimatedBrick(r: number, c: number, brick: Brick, scale: number, alpha: number, offX: number, offY: number) {
    const ctx = this.ctx;
    const cell = this._cellCache[r][c];
    const drawX = cell.x + offX, drawY = cell.y + offY;
    const cx = drawX + cell.size / 2, cy = drawY + cell.size / 2;
    ctx.save();
    if (alpha < 1) ctx.globalAlpha = alpha;
    if (scale !== 1) { ctx.translate(cx, cy); ctx.scale(scale, scale); ctx.translate(-cx, -cy); }
    this._roundRect(ctx, drawX, drawY, cell.size, cell.size, cell.br);
    ctx.fillStyle = COLORS[brick.type % COLORS.length];
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.15)';
    ctx.beginPath();
    ctx.moveTo(drawX + cell.br, drawY + cell.size);
    ctx.lineTo(drawX + cell.size - cell.br, drawY + cell.size);
    ctx.stroke();
    ctx.fillStyle = '#333';
    ctx.font = this._brickFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.fruits[brick.type], cx, cy);
    ctx.restore();
  }

  private _drawEliminatingBrick(r: number, c: number, brick: Brick, anim: Animation, dragOffX: number, dragOffY: number, movedKeys: Set<string> | null) {
    let ox = 0, oy = 0;
    if (movedKeys && movedKeys.has(r + ',' + c)) { ox = dragOffX; oy = dragOffY; }
    this._drawAnimatedBrick(r, c, brick, anim.getEliminateScale(), anim.getEliminateAlpha(), ox, oy);
  }

  private _drawReboundBrick(r: number, c: number, brick: Brick, anim: Animation) {
    const t = anim.value;
    const offsetData = anim.data.offsets as Record<string, { dx: number; dy: number }> | undefined;
    const key = r + ',' + c;
    const off = offsetData?.[key] || { dx: 0, dy: 0 };
    this._drawAnimatedBrick(r, c, brick, 1, 1, off.dx * (1 - t), off.dy * (1 - t));
  }

  private _drawSelection(r: number, c: number) {
    const ctx = this.ctx;
    const cell = this._cellCache[r][c];
    const t = (performance.now() % 800) / 800;
    const pulse = 3 + 3 * Math.sin(t * Math.PI * 2);
    const glowAlpha = 0.4 + 0.3 * Math.sin(t * Math.PI);
    ctx.save();
    this._roundRect(ctx, cell.x - 2, cell.y - 2, cell.size + 4, cell.size + 4, cell.br + 2);
    ctx.strokeStyle = `rgba(255, 210, 0, ${glowAlpha + 0.3})`;
    ctx.lineWidth = pulse;
    ctx.shadowColor = `rgba(255, 210, 0, ${glowAlpha})`;
    ctx.shadowBlur = pulse * 4;
    ctx.stroke();
    ctx.restore();
  }

  private _drawHintOverlay() {
    const ctx = this.ctx;
    const now = performance.now();
    const t = (now % 400) / 400;
    for (const hc of this.hintCells) {
      const c = this._cellCache[hc.row][hc.col];
      const shakeX = Math.sin(now * 0.03 + hc.row + hc.col) * 3;
      const glowAlpha = 0.25 + 0.25 * Math.sin(t * Math.PI);
      ctx.save();
      this._roundRect(ctx, c.x + shakeX - 2, c.y - 2, c.size + 4, c.size + 4, c.br + 2);
      ctx.fillStyle = `rgba(255, 87, 34, ${glowAlpha})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 152, 0, ${glowAlpha + 0.3})`;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }
  }

  private _drawComboText(anim: Animation) {
    const ctx = this.ctx;
    const t = anim.progress;
    const data = anim.data as { text: string; row: number; col: number };
    const baseX = this.wallThickness + (data.col + 0.5) * this.cellSize;
    const baseY = this.wallThickness + (data.row + 0.5) * this.cellSize;
    const riseY = baseY - t * 60;
    let scale: number;
    if (t < 0.2) scale = 0.4 + 0.9 * (t / 0.2);
    else if (t < 0.35) scale = 1.3 - 0.3 * ((t - 0.2) / 0.15);
    else scale = 1.0;
    const alpha = t < 0.2 ? t / 0.2 : t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(baseX, riseY);
    ctx.scale(scale, scale);
    ctx.font = 'bold 18px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd200';
    ctx.shadowColor = 'rgba(255,210,0,0.8)';
    ctx.shadowBlur = 10;
    ctx.fillText(data.text || '', 0, 0);
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 4;
    ctx.fillText(data.text || '', 0, 0);
    ctx.restore();
  }

  // ---- Rebound animation ----
  createReboundAnimation(movedBricks: { row: number; col: number; origRow: number; origCol: number }[]) {
    const offsets: Record<string, { dx: number; dy: number }> = {};
    for (const b of movedBricks) {
      offsets[b.origRow + ',' + b.origCol] = {
        dx: (b.col - b.origCol) * this.cellSize,
        dy: (b.row - b.origRow) * this.cellSize,
      };
    }
    this.addAnimation({
      type: 'rebound',
      cells: movedBricks.map(b => ({ row: b.origRow, col: b.origCol })),
      duration: 380,
      easing: EASING.spring,
      data: { offsets },
    });
  }

  // ---- Walls ----
  private _drawWalls() {
    const ctx = this.ctx;
    const wall = this.wallThickness;
    const totalW = this.logicalWidth, totalH = this.logicalHeight;
    const gridW = this.gridWidth, gridH = this.gridHeight;
    this._roundRect(ctx, 0, 0, totalW, totalH, 10);
    ctx.fillStyle = '#3d2b1f';
    ctx.fill();
    this._roundRect(ctx, wall - 2, wall - 2, gridW + 4, gridH + 4, 6);
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(wall, wall); ctx.lineTo(wall + gridW, wall); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(wall, wall); ctx.lineTo(wall, wall + gridH); ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.moveTo(wall + gridW, wall); ctx.lineTo(wall + gridW, wall + gridH); ctx.lineTo(wall, wall + gridH);
    ctx.stroke();
  }
}
