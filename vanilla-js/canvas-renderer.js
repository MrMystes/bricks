(function() {
  'use strict';

  // ===== BRICK COLORS =====
  const COLORS = [
    '#FFB3BA', '#FFF5BA', '#E8D1FF', '#FFD4BA',
    '#FFB3C6', '#FFDAB9', '#FFB3B3', '#FFFFBA',
    '#BAFFC6', '#BAFFB3', '#FFF1BA', '#FFE5B3'
  ];

  // ===== EASING FUNCTIONS =====
  const EASING = {
    linear:       t => t,
    easeOutCubic: t => 1 - Math.pow(1 - t, 3),
    easeInOutCubic: t => t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3)/2,
    easeOutBack:  t => { const c1=1.70158, c3=c1+1; return 1 + c3*Math.pow(t-1,3) + c1*Math.pow(t-1,2); },
    spring: t => 1 - Math.exp(-6*t) * Math.cos(10*t),
  };

  // ===== ANIMATION CLASS =====
  class Animation {
    static _nextId = 0;

    constructor(config) {
      this.id = Animation._nextId++;
      this.type = config.type;
      this.cells = config.cells || [];
      this.startTime = 0;
      this.duration = config.duration || 350;
      this.easing = config.easing || EASING.easeOutCubic;
      this.persistent = !!config.persistent;
      this.data = config.data || {};
      this.onComplete = config.onComplete || null;
      this._cellSet = null; // cached Set for fast lookup
    }

    getCellSet() {
      if (!this._cellSet) {
        this._cellSet = new Set();
        for (const c of this.cells) this._cellSet.add(c.row + ',' + c.col);
      }
      return this._cellSet;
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

    // Eliminate: scale 1 → 1.35 → 0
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

  // ===== CANVAS RENDERER =====
  class CanvasRenderer {
    constructor(canvasEl, fruits) {
      this.canvas = canvasEl;
      this.ctx = canvasEl.getContext('2d');
      this.fruits = fruits;
      this.gap = 2;
      this.wallThickness = 8;

      // Board reference
      this.board = null;
      this.rows = 0;
      this.cols = 0;
      this.cellSize = 0;
      this.logicalWidth = 0;
      this.logicalHeight = 0;
      this.gridWidth = 0;
      this.gridHeight = 0;

      // Pre-computed cell positions: indexed by row,col
      // Each entry: { x, y, cx, cy, size, borderRadius }
      this._cellCache = [];
      this._fontSize = 12;
      this._brickFont = '12px -apple-system, "PingFang SC", "Microsoft YaHei", "Helvetica Neue", sans-serif';
      this._boardAreaEl = null;

      // Selection
      this.selected = null;

      // Hint cells
      this.hintCells = [];
      this.hintTimer = 0;

      // Drag state
      this.dragging = false;
      this.dragAxis = null;
      this.dragIndex = null;
      this.dragPixelOffset = 0;
      this.dragDirection = 0;
      this._dragMovedKeys = null;

      // Animations
      this.animations = [];
      this._hasActiveAnims = false;
      this._hasEliminateAnims = false;
      this._hasReboundAnims = false;
      this._hasComboTextAnims = false;
      this._animFlagsDirty = true;

      this._rafId = null;
      this._dpr = 1;

      // Dirty flag: skip render if nothing is animating/changing
      this._dirty = true;
      this._lastHintPulsePhase = 0;
      this._lastSelectionPulsePhase = 0;
    }

    // ===== SETUP =====
    setBoardArea(areaEl) {
      this._boardAreaEl = areaEl;
    }

    setBoard(board, rows, cols) {
      this.board = board;
      this.rows = rows;
      this.cols = cols;
      this._dirty = true;
    }

    setSelected(cell) {
      this.selected = cell;
      this._dirty = true;
    }

    showHint(cells) {
      this.hintCells = cells;
      this.hintTimer = 0;
      this._dirty = true;
    }

    clearHint() {
      this.hintCells = [];
    }

    setDragging(active) {
      this.dragging = active;
      this._dirty = true;
    }

    setDragVisual(axis, index, pixelOffset, direction) {
      this.dragAxis = axis;
      this.dragIndex = index;
      this.dragPixelOffset = pixelOffset;
      this.dragDirection = direction;
      // Don't set dirty here — touchMove fires at 60fps+ already,
      // the render loop will pick up changes naturally
    }

    setDragMovedCells(movedKeys) {
      this._dragMovedKeys = movedKeys;
    }

    clearDragState() {
      this.dragging = false;
      this.dragAxis = null;
      this.dragIndex = null;
      this.dragPixelOffset = 0;
      this.dragDirection = 0;
      this._dragMovedKeys = null;
      this._dirty = true;
    }

    // ===== HIT TESTING =====
    getCellFromPoint(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const x = clientX - rect.left - this.wallThickness;
      const y = clientY - rect.top - this.wallThickness;
      if (x < 0 || y < 0) return null;
      const col = Math.floor(x / this.cellSize);
      const row = Math.floor(y / this.cellSize);
      if (row < 0 || row >= this.rows || col < 0 || col >= this.cols) return null;
      return { row, col };
    }

    // ===== SIZING =====
    calcCellSize() {
      if (!this._boardAreaEl || this.rows <= 0 || this.cols <= 0) return;
      const areaRect = this._boardAreaEl.getBoundingClientRect();
      const wall = this.wallThickness * 2;
      const availW = areaRect.width - 16 - wall;
      const availH = areaRect.height - 16 - wall;
      const exactW = availW / this.cols;
      const exactH = availH / this.rows;
      this.cellSize = Math.floor(Math.min(exactW, exactH));
      this.cellSize = Math.max(26, Math.min(60, this.cellSize));

      this.gridWidth = this.cellSize * this.cols;
      this.gridHeight = this.cellSize * this.rows;
      this.logicalWidth = this.gridWidth + wall;
      this.logicalHeight = this.gridHeight + wall;

      // Pre-compute font
      this._fontSize = Math.max(10, this.cellSize * 0.55);
      this._brickFont = `${this._fontSize}px -apple-system, "PingFang SC", "Microsoft YaHei", "Helvetica Neue", sans-serif`;

      // Rebuild cell cache
      this._buildCellCache();
    }

    _buildCellCache() {
      const size = this.getBrickSize();
      const borderRadius = size * 0.2;
      this._cellCache = new Array(this.rows);

      for (let r = 0; r < this.rows; r++) {
        this._cellCache[r] = new Array(this.cols);
        for (let c = 0; c < this.cols; c++) {
          const x = this.wallThickness + c * this.cellSize + this.gap / 2;
          const y = this.wallThickness + r * this.cellSize + this.gap / 2;
          this._cellCache[r][c] = {
            x: x,
            y: y,
            cx: x + size / 2,
            cy: y + size / 2,
            size: size,
            br: borderRadius
          };
        }
      }
    }

    resize() {
      this._dpr = window.devicePixelRatio || 1;
      this.calcCellSize();

      const w = this.logicalWidth;
      const h = this.logicalHeight;

      this.canvas.width = w * this._dpr;
      this.canvas.height = h * this._dpr;
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';

      this.ctx.setTransform(this._dpr, 0, 0, this._dpr, 0, 0);
      this._dirty = true;
    }

    // ===== GAME LOOP =====
    start() {
      if (this._rafId) return;
      let lastHintPhase = 0;
      let lastSelPhase = 0;
      const PULSE_THRESHOLD = 0.05; // minimal phase change to consider "visually changed"

      const loop = (now) => {
        this._updateAnimFlags();
        this.updateAnimations(now);

        // Determine if we actually need to re-render
        let needsRender = this._dirty;

        if (!needsRender && this._hasActiveAnims) {
          needsRender = true;
        }

        if (!needsRender && this.dragging && this.dragPixelOffset !== 0) {
          needsRender = true;
        }

        // Hint pulse: only re-render if phase changed meaningfully
        if (!needsRender && this.hintCells.length > 0) {
          const hintPhase = Math.round(((now % 400) / 400) * 20) / 20; // quantize to 5%
          if (hintPhase !== lastHintPhase) {
            needsRender = true;
            lastHintPhase = hintPhase;
          }
        }

        // Selection pulse: only re-render if phase changed meaningfully
        if (!needsRender && this.selected) {
          const selPhase = Math.round(((now % 800) / 800) * 20) / 20;
          if (selPhase !== lastSelPhase) {
            needsRender = true;
            lastSelPhase = selPhase;
          }
        }

        if (needsRender) {
          this.render();
          this._dirty = false;
        }

        this._rafId = requestAnimationFrame(loop);
      };
      this._rafId = requestAnimationFrame(loop);
    }

    stop() {
      if (this._rafId) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
    }

    // ===== ANIMATION MANAGEMENT =====
    addAnimation(config) {
      const anim = new Animation(config);
      anim.startTime = performance.now();
      this.animations.push(anim);
      this._animFlagsDirty = true;
      this._dirty = true;
      return anim.id;
    }

    cancelAnimation(id) {
      const idx = this.animations.findIndex(a => a.id === id);
      if (idx >= 0) {
        this.animations.splice(idx, 1);
        this._animFlagsDirty = true;
        this._dirty = true;
      }
    }

    clearAnimations(type) {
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

    _updateAnimFlags() {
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

    updateAnimations(now) {
      // Early exit if no animations
      if (!this._hasActiveAnims) return;

      let completed = null;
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

    isAnimating() {
      return this.animations.length > 0;
    }

    // ===== MAIN RENDER =====
    render() {
      const w = this.logicalWidth;
      const h = this.logicalHeight;
      if (w <= 0 || h <= 0 || this.rows <= 0 || this.cols <= 0) return;

      const ctx = this.ctx;
      ctx.clearRect(0, 0, w, h);

      // Draw walls (outer frame)
      this._drawWalls();

      if (!this.board) return;

      // Build set of cells covered by eliminate/rebound animations (only if we have them)
      let animatedCells = null;
      if (this._hasEliminateAnims || this._hasReboundAnims) {
        animatedCells = new Set();
        for (const anim of this.animations) {
          if (anim.type === 'eliminate' || anim.type === 'rebound') {
            for (const c of anim.cells) animatedCells.add(c.row + ',' + c.col);
          }
        }
      }

      // Determine drag offset for static brick rendering (once, not per brick)
      const dragOffsetX = (this.dragging && this.dragAxis === 'col') ? this.dragPixelOffset : 0;
      const dragOffsetY = (this.dragging && this.dragAxis === 'row') ? this.dragPixelOffset : 0;
      const movedKeys = this._dragMovedKeys;

      // Draw static bricks (fast path: no save/restore, no shadows)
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

      // Draw eliminating bricks
      if (this._hasEliminateAnims) {
        for (const anim of this.animations) {
          if (anim.type === 'eliminate') {
            for (const cell of anim.cells) {
              const brick = this.board[cell.row]?.[cell.col];
              if (brick) {
                this._drawEliminatingBrick(cell.row, cell.col, brick, anim, dragOffsetX, dragOffsetY, movedKeys);
              }
            }
          }
        }
      }

      // Draw selection
      if (this.selected) {
        this._drawSelection(this.selected.row, this.selected.col);
      }

      // Draw hint overlay
      if (this.hintCells.length > 0) {
        this._drawHintOverlay();
      }

      // Draw combo texts + rebound bricks in one pass
      for (const anim of this.animations) {
        if (anim.type === 'comboText') {
          this._drawComboText(anim);
        } else if (anim.type === 'rebound') {
          for (const cell of anim.cells) {
            const brick = this.board[cell.row]?.[cell.col];
            if (brick) {
              this._drawReboundBrick(cell.row, cell.col, brick, anim);
            }
          }
        }
      }
    }

    // ===== DRAWING HELPERS =====
    getBrickSize() {
      return this.cellSize - this.gap;
    }

    _roundRect(ctx, x, y, w, h, r) {
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, r);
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

    // ===== FAST BRICK DRAWING (no save/restore, no shadows) =====
    _drawBrickFast(r, c, brick, dragOffX, dragOffY, movedKeys) {
      const ctx = this.ctx;
      const cell = this._cellCache[r][c];

      // Apply drag offset only to moved bricks
      let ox = 0, oy = 0;
      if (movedKeys && movedKeys.has(r + ',' + c)) {
        ox = dragOffX;
        oy = dragOffY;
      }

      const x = cell.x + ox;
      const y = cell.y + oy;
      const size = cell.size;
      const br = cell.br;

      // Fill — no save/restore needed for default scale/alpha
      this._roundRect(ctx, x, y, size, size, br);
      ctx.fillStyle = COLORS[brick.type % COLORS.length];
      ctx.fill();

      // Subtle inner highlight (no shadowBlur — use simple stroke)
      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Bottom shadow line (cheap alternative to shadowBlur)
      ctx.strokeStyle = 'rgba(0,0,0,0.15)';
      ctx.beginPath();
      ctx.moveTo(x + br, y + size);
      ctx.lineTo(x + size - br, y + size);
      ctx.stroke();

      // Emoji at offset center
      ctx.fillStyle = '#333';
      ctx.fillText(this.fruits[brick.type], cell.cx + ox, cell.cy + oy);
    }

    // ===== ANIMATED BRICK DRAWING (with save/restore for transforms) =====
    _drawAnimatedBrick(r, c, brick, scale, alpha, offsetX, offsetY) {
      const ctx = this.ctx;
      const cell = this._cellCache[r][c];
      const size = cell.size;
      const br = cell.br;

      const drawX = cell.x + offsetX;
      const drawY = cell.y + offsetY;
      const cx = drawX + size / 2;
      const cy = drawY + size / 2;

      ctx.save();

      if (alpha < 1) ctx.globalAlpha = alpha;
      if (scale !== 1) {
        ctx.translate(cx, cy);
        ctx.scale(scale, scale);
        ctx.translate(-cx, -cy);
      }

      this._roundRect(ctx, drawX, drawY, size, size, br);
      ctx.fillStyle = COLORS[brick.type % COLORS.length];
      ctx.fill();

      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(0,0,0,0.15)';
      ctx.beginPath();
      ctx.moveTo(drawX + br, drawY + size);
      ctx.lineTo(drawX + size - br, drawY + size);
      ctx.stroke();

      ctx.fillStyle = '#333';
      ctx.font = this._brickFont;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.fruits[brick.type], cx, cy);

      ctx.restore();
    }

    // ===== ELIMINATING BRICK =====
    _drawEliminatingBrick(r, c, brick, anim, dragOffX, dragOffY, movedKeys) {
      const scale = anim.getEliminateScale();
      const alpha = anim.getEliminateAlpha();
      let ox = 0, oy = 0;
      if (movedKeys && movedKeys.has(r + ',' + c)) {
        ox = dragOffX;
        oy = dragOffY;
      }
      this._drawAnimatedBrick(r, c, brick, scale, alpha, ox, oy);
    }

    // ===== REBOUND BRICK =====
    _drawReboundBrick(r, c, brick, anim) {
      const t = anim.value;
      const offsetData = anim.data.offsets;
      const key = r + ',' + c;
      const off = offsetData ? (offsetData[key] || { dx: 0, dy: 0 }) : { dx: 0, dy: 0 };
      const dx = off.dx * (1 - t);
      const dy = off.dy * (1 - t);
      this._drawAnimatedBrick(r, c, brick, 1, 1, dx, dy);
    }

    // ===== SELECTION =====
    _drawSelection(r, c) {
      const ctx = this.ctx;
      const cell = this._cellCache[r][c];
      const size = cell.size;
      const br = cell.br;
      const x = cell.x;
      const y = cell.y;

      const t = (performance.now() % 800) / 800;
      const pulse = 3 + 3 * Math.sin(t * Math.PI * 2);
      const glowAlpha = 0.4 + 0.3 * Math.sin(t * Math.PI);

      ctx.save();
      this._roundRect(ctx, x - 2, y - 2, size + 4, size + 4, br + 2);
      ctx.strokeStyle = `rgba(255, 210, 0, ${glowAlpha + 0.3})`;
      ctx.lineWidth = pulse;
      ctx.shadowColor = `rgba(255, 210, 0, ${glowAlpha})`;
      ctx.shadowBlur = pulse * 4;
      ctx.stroke();
      ctx.restore();
    }

    // ===== HINT =====
    _drawHintOverlay() {
      const ctx = this.ctx;
      const now = performance.now();
      const t = (now % 400) / 400;

      for (const cell of this.hintCells) {
        const c = this._cellCache[cell.row][cell.col];
        const x = c.x;
        const y = c.y;
        const size = c.size;
        const br = c.br;
        const shakeX = Math.sin(now * 0.03 + cell.row + cell.col) * 3;
        const glowAlpha = 0.25 + 0.25 * Math.sin(t * Math.PI);

        // Simplified hint: just fill + stroke, no shadowBlur
        ctx.save();
        this._roundRect(ctx, x + shakeX - 2, y - 2, size + 4, size + 4, br + 2);
        ctx.fillStyle = `rgba(255, 87, 34, ${glowAlpha})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(255, 152, 0, ${glowAlpha + 0.3})`;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }
    }

    // ===== COMBO TEXT =====
    _drawComboText(anim) {
      const ctx = this.ctx;
      const t = anim.progress;
      const data = anim.data;

      const baseX = this.wallThickness + (data.col + 0.5) * this.cellSize;
      const baseY = this.wallThickness + (data.row + 0.5) * this.cellSize;
      const riseY = baseY - t * 60;

      let scale;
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

    // ===== REBOUND ANIMATION CREATION =====
    createReboundAnimation(movedBricks) {
      const offsets = {};
      for (const b of movedBricks) {
        const key = b.origRow + ',' + b.origCol;
        const dRow = b.row - b.origRow;
        const dCol = b.col - b.origCol;
        offsets[key] = {
          dx: dCol * this.cellSize,
          dy: dRow * this.cellSize
        };
      }

      const cells = movedBricks.map(b => ({ row: b.origRow, col: b.origCol }));

      this.addAnimation({
        type: 'rebound',
        cells: cells,
        duration: 380,
        easing: EASING.spring,
        data: { offsets }
      });
    }

    // ===== WALLS & BACKGROUND =====
    _drawWalls() {
      const ctx = this.ctx;
      const wall = this.wallThickness;
      const totalW = this.logicalWidth;
      const totalH = this.logicalHeight;
      const gridW = this.gridWidth;
      const gridH = this.gridHeight;
      const r = 10;

      // Outer wall background
      this._roundRect(ctx, 0, 0, totalW, totalH, r);
      ctx.fillStyle = '#3d2b1f';
      ctx.fill();

      // Inner grid area
      this._roundRect(ctx, wall - 2, wall - 2, gridW + 4, gridH + 4, 6);
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Wall bevel highlights
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(wall, wall);
      ctx.lineTo(wall + gridW, wall);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(wall, wall);
      ctx.lineTo(wall, wall + gridH);
      ctx.stroke();

      // Bottom/right shadow
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.moveTo(wall + gridW, wall);
      ctx.lineTo(wall + gridW, wall + gridH);
      ctx.lineTo(wall, wall + gridH);
      ctx.stroke();
    }
  }

  // ===== EXPORT =====
  window.CanvasRenderer = CanvasRenderer;
  window.BRICK_COLORS = COLORS;
  window.BRICK_EASING = EASING;
})();
