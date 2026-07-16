# Game Center

> 精选 HTML5 小游戏合集 — Next.js SSR 游戏中心

## 项目概览

基于 Next.js 15 (App Router) 的游戏中心，集成多个 Canvas 小游戏。首页为服务端渲染的游戏 Hub，每个游戏通过 `next/dynamic` 以 `ssr: false` 按需加载，Canvas 渲染引擎完全免 SSR。

### 技术栈

- **框架**: Next.js 15 + React 19 (TypeScript)
- **渲染**: HTML5 Canvas 2D（客户端独占）
- **样式**: CSS Modules-free 全局样式表
- **部署**: 纯静态导出（`/` 和 `/games/bricks` 均为 Static）

### 文件结构

```
/
├── app/
│   ├── layout.tsx              # SSR 根布局 + metadata/viewport
│   ├── page.tsx                # SSR 游戏 Hub 首页
│   ├── globals.css             # 全局样式（Hub + Game）
│   └── games/bricks/
│       └── page.tsx            # 砖了个砖（Client: dynamic import, ssr:false）
├── components/
│   ├── GameCard.tsx            # SSR 游戏预览卡片（CSS 缩略图）
│   └── BricksGame.tsx          # Client Canvas 游戏容器（useGame hook）
├── lib/
│   ├── canvas-renderer.ts      # Canvas 渲染引擎（TypeScript 类）
│   └── use-game.ts             # 游戏逻辑 React Hook
├── vanilla-js/                 # 原始纯 JS 版本（参考实现）
│   ├── index.html
│   ├── script.js
│   ├── canvas-renderer.js
│   └── style.css
├── public/
├── package.json
├── tsconfig.json
└── next.config.ts
```

---

## 一、Canvas 渲染引擎 (`canvas-renderer.js`)

### 架构分层

```
CanvasRenderer (主控类)
├── 尺寸与 DPR 管理   → calcCellSize() / resize() / _buildCellCache()
├── 游戏循环           → start() / stop()
├── 动画系统           → Animation 类 / addAnimation() / updateAnimations()
├── 渲染管线           → render() 主入口
├── 砖块绘制           → _drawBrickFast() (静态) / _drawAnimatedBrick() (动画)
├── 视觉效果           → 选中框 / Hint 高亮 / 连击文字
└── 碰撞检测           → getCellFromPoint()
```

### 动画系统 (`Animation` 类)

| 类型 | 类名 | 持续时间 | 缓动函数 | 效果描述 |
|------|------|---------|---------|---------|
| `eliminate` | Animation | 350ms | easeOutCubic | 砖块放大至 1.35 倍 → 收缩消失 + 淡出 |
| `rebound` | Animation | 380ms | spring | 拖拽无匹配时砖块弹簧回弹 |
| `comboText` | Animation | 1000ms | 自定义分段 | 连击文字弹出 + 上升 + 淡出 |
| hint | — | 持续 | sin 脉冲 | 长按提示同类型砖块闪烁 |
| selection | — | 持续 | sin 脉冲 | 选中砖块金色呼吸框 |

消除动画时间线：
- 0% – 40%：scale 1.0 → 1.35（膨胀强调）
- 40% – 100%：scale 1.35 → 0（收缩消失）
- 50% – 100%：alpha 1.0 → 0（淡出）

### 渲染管线 (`render()`)

每次渲染按以下顺序分层绘制：

```
1. clearRect 清空画布
2. _drawWalls()              — 外层木质边框 + 内网格区域 + 斜面高光线
3. 构建 animatedCells Set     — 收集消除/回弹动画中的格子（跳过正常绘制）
4. 静态砖块批量绘制           — _drawBrickFast() 快路径，无 save/restore
5. 消除动画砖块               — _drawEliminatingBrick()，含 scale/alpha 变换
6. 选中框                     — _drawSelection()，金色脉冲
7. Hint 高亮                  — _drawHintOverlay()，橙色抖动
8. 连击文字 + 回弹砖块        — 合并遍历 animations 数组
```

### 脏标记优化（Dirty Flag）

游戏循环默认**不渲染**。仅在以下条件满足时才触发渲染：

| 条件 | 触发方式 |
|------|---------|
| `_dirty === true` | 棋盘变更、resize、选中、动画增删 |
| 动画进行中 | `_hasActiveAnims === true` |
| 拖拽进行中 | `dragPixelOffset !== 0` |
| 选中脉冲变化 | 每 ~40ms（800ms 周期的 5% 相位变化） |
| Hint 脉冲变化 | 每 ~20ms（400ms 周期的 5% 相位变化） |

### 预计算缓存

- `_cellCache[r][c]`：所有格子的 `{ x, y, cx, cy, size, br }` 在 resize 时一次性计算
- `_brickFont`：字体字符串缓存，避免每帧拼接
- `_has*Anims` 标志位：快速判断动画类型，避免遍历

---

## 二、游戏逻辑 (`script.js`)

### 状态机

```
          ┌─────────┐
          │ 开始界面 │
          └────┬─────┘
               │ 选择难度
               ▼
          ┌─────────┐
    ┌────▶│ 游戏进行 │◀─── 洗牌
    │     └────┬─────┘
    │          │ brickCount === 0
    │          ▼
    │     ┌─────────┐
    │     │ 胜利弹窗 │──→ 再来一局
    │     └─────────┘
    │
    └── 返回按钮
```

### 交互模式

```
触摸/点击事件
├── 短按 (< 500ms)        → 点击选择/匹配
├── 长按 (≥ 500ms)        → 显示同类型提示
└── 滑动 (> 3px 移动)     → 拖拽整行/列砖块
```

### 棋盘生成（五阶段）

1. **`placeGuaranteedPairs`**：随机放置相邻配对（上下或左右），保证初始有可消除项
2. **`fillRemaining`**：用随机水果填满剩余空格
3. **`punchEmptyCells`**：随机挖去少量砖块制造空格（easy: 1格, hard: 2格）
4. **`ensureEvenCounts`**：确保每种水果出现偶数次 —— 将奇数类型两两配对，互换其中一块
5. **`fixRemainingOddCounts`**：处理总数为奇数时的落单类型

### 匹配检测

- **相邻匹配（`findAllMatches`）**：逐行扫描相邻同类型砖块，再逐列扫描（跳过已被行匹配标记的砖块，防止三连消）
- **远程匹配（`canFormMatch`）**：同行或同列的两块砖之间全为空，即可匹配

### 拖拽机制（Locked Block Model）

拖拽方向的整块连续砖块作为一个"锁定块"，可在空单元格方向整体滑动：

1. **`computeBlockBounds`**：从锚点沿拖拽方向扫描，确定连续砖块的起止位置。该块在拖拽生命周期内**永不扩展**（遇到新砖块即视为墙壁）
2. **`countMaxShifts`**：统计锁定的块后方有多少连续空格（最大可滑动步数）
3. **`applyDragShifts`**：每帧根据手指偏移量驱动平滑滑动：
   - 整数部分 → 操作 board 数据（仅在整数步数变化时重建）
   - 小数部分 → 仅更新 renderer 像素偏移（流畅视觉跟随）
4. **`endDrag`**：松手后检测是否有砖块形成新匹配 → 有则消除，无则 `restoreBoard` 瞬间还原

### 连击系统

拖拽产生匹配后调用 `autoEliminate()`，循环执行连锁消除（最多 30 轮），每轮之间有 180ms 停顿让玩家看清每次消除。得分公式：`消除数量 × 10 × 连锁轮次`。

### 数据流

```
用户操作 (touch/mouse)
    │
    ▼
handleTap / startDrag / applyDragShifts
    │
    ▼
board[][] 数据变更
    │
    ▼
renderer.setBoard() / renderer.setDragVisual()
    │
    ▼
requestAnimationFrame → render() → _drawBrickFast / _drawEliminatingBrick ...
    │
    ▼
Canvas 像素输出
```

---

## 三、更新记录

### 2026-07-15 — 性能优化

**问题**：滑动和消除动画卡顿，尤其在困难模式（140 块砖）下。

**根因分析**：

| 瓶颈 | 详情 |
|------|------|
| 空闲时 60fps 持续渲染 | 画面静止时仍每帧清空+重绘全部 140 块砖 |
| 每块砖 `ctx.save/restore` × 2 | 140砖 × 60fps = 8400 次/秒 Canvas 状态栈操作 |
| 每块砖 `shadowBlur` 阴影 | GPU 开销极大，对静态砖块完全没必要 |
| 每帧重建 `animatedCells` Set | 即使无动画，也遍历 animations 数组构建 Set |
| 4 次独立遍历 `animations` | `render()` 内对同一数组做 4 次 for-of 循环 |
| `deepCopyBoard` 性能 | `map-of-map` 每次分配 140 个对象 |
| 重复 `countMaxShifts` | 同名函数定义了两次，后一个（昂贵模拟版）覆盖前一个（简单计数版） |

**优化措施**：

**canvas-renderer.js：**
- 新增脏标记系统 —— 仅在画面变化时渲染，静态时几乎零 CPU 占用
- 新增 `_cellCache[][]` —— 预计算所有格子的位置、大小、圆角，渲染时直接查表
- 新增 `_brickFont` 字体缓存 —— 避免每次绑定字体时做字符串拼接
- 新增 `_drawBrickFast()` 快路径 —— 静态砖块无 save/restore、无 shadowBlur，用简单描边替代阴影
- 新增 `_has*Anims` 动画类型标志位 —— 快速跳过不需要的动画遍历
- 合并 combo text 和 rebound 遍历为单次循环
- `animatedCells` Set 仅在存在消除/回弹动画时才构建

**script.js：**
- `deepCopyBoard()` 优先使用 `structuredClone`（快约 3 倍），保留手动回退
- `dragMovableOrigKeys` 从 `Set<string>` 改为 `Array<{row,col}>` —— 消除 `split().map(Number)` 字符串解析
- 移除重复的 `countMaxShifts()` —— 删除了 deepCopy + 模拟移位的昂贵版本，保留直接统计空单元格的高效版本

### 2026-07-15 — 拖拽启动延迟、不跟手、无法反向拖拽修复

**问题 1**：按住拖拽到砖块开始移动有明显延迟。

**问题 2**：砖块不跟手，必须拖过一整格才跟随。

**问题 3**：拖拽砖块向一个方向移动后，手指不松移回原位置，不能向反方向继续移动（实际上有空位）。

**根因分析**：

| 因素 | 详情 |
|------|------|
| `MOVE_THRESHOLD = 10px` | 手指必须移动 10px 才进入拖拽模式 |
| **`_cachedMovedKeys` 首帧为 null** | `applyDragShifts` 仅在 `intShift !== dragAppliedShift` 时计算 movedKeys。拖拽首帧 intShift=0=dragAppliedShift，movedKeys 保持 null，渲染器因 `movedKeys` 为 null 不对任何砖块施加像素偏移。**手指必须移动超过一整格 cell（30-60px）触发 intShift=1，砖块才开始跟随。** |
| **`clampedCells = Math.max(0, ...)` 阻止负向移位** | 拖拽偏移始终被夹持在 `[0, dragMaxForward]`，手指移回起点后无法继续反向。缺少反向空格数计算和负向移位逻辑。 |
| 长按取消阈值与拖拽阈值不协调 | 原始阈值 8px（长按取消）和 10px（拖拽启动）存在顺序混乱 |
| 轻微拖拽未生效时丢失 tap | 移动超过阈值进入 drag mode 但未移位，松手后 tap 被吞 |

**修复措施**：

- `MOVE_THRESHOLD` 从 10 → 3
- 长按取消阈值从 8/5 → 2
- **`applyDragShifts` 首帧 movedKeys 初始化**：当 `_cachedMovedKeys` 为 null 时直接从 `dragMovableOrigKeys` 构建
- **双向拖拽支持**：
  - 新增 `dragMaxBackward` 状态 — 记录拖拽反方向的空格数
  - `startDrag` 中调用 `countMaxShifts(row, col, oppositeDir(dir))` 计算反向空格
  - `clampedCells` 夹持范围从 `[0, dragMaxForward]` 改为 `[-dragMaxBackward, dragMaxForward]`
  - `applyDragShifts` 新增负向移位分支：`intShift < 0` 时用 `oppositeDir(dir)` 反向移位
- `handleTouchEnd` / `handleMouseUp`：拖拽无实际移位时回退为 tap

### 2026-07-15 — 拖拽偏移量计算修正

**问题**：拖拽过程中，如果手指触点距离砖块中心较远，砖块位置会有偏差，不跟手。

**根因**：`primaryOffset` 使用手指的**累积位移量**（`dx = currentX - touchStartX`），而非手指在网格上的**绝对位置**。当用户触摸砖块边缘时，`touchStartX` 与砖块中心存在偏移，该偏移在整个拖拽过程中持续存在，导致砖块与手指之间始终有一个固定偏差。

**修复**：改用手指在 Canvas 网格轴上的**绝对坐标**计算偏移：

```
// 旧：累积位移
primaryOffset = currentX - touchStartX

// 新：绝对网格坐标
fingerX = currentX - canvasRect.left - wallThickness
brickOriginX = wallThickness + anchorCol * cellSize + cellSize/2
primaryOffset = fingerX - brickOriginX
```

- `canvas-renderer.js`：`_wallThickness` → `wallThickness`（公开暴露）
- `handleTouchMove` / `handleMouseMove`：`primaryOffset` 改为基于手指绝对网格坐标与砖块锚点中心的差值计算
