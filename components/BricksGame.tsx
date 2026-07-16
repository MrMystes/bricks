'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CanvasRenderer } from '@/lib/canvas-renderer';
import { useGame, FRUITS, DIFFICULTY, type DifficultyKey, loadSavedGame, clearSavedGame } from '@/lib/use-game';

interface Props { difficulty: DifficultyKey; }

export default function GameBoard({ difficulty }: Props) {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boardAreaRef = useRef<HTMLDivElement>(null);
  const [renderer, setRenderer] = useState<CanvasRenderer | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (!canvasRef.current) return;
    const r = new CanvasRenderer(canvasRef.current, FRUITS);
    if (boardAreaRef.current) r.setBoardArea(boardAreaRef.current);
    setRenderer(r);
    setMounted(true);
    return () => { r.stop(); };
  }, []);

  const game = useGame(mounted ? renderer : null, difficulty);

  // Restore saved game or start fresh
  useEffect(() => {
    if (!mounted || !renderer) return;
    const saved = loadSavedGame();
    if (saved && saved.difficulty === difficulty) {
      game.restoreGame(saved);
    } else {
      game.initGame();
    }
    return () => { game.cleanup(); };
  }, [mounted, renderer]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-init on difficulty change
  useEffect(() => {
    if (!mounted || !renderer) return;
    game.initGame();
    return () => { game.cleanup(); };
  }, [difficulty]); // eslint-disable-line react-hooks/exhaustive-deps

  // Resize
  useEffect(() => {
    if (!renderer) return;
    let t: ReturnType<typeof setTimeout>;
    const h = () => { clearTimeout(t); t = setTimeout(() => renderer.resize(), 300); };
    window.addEventListener('resize', h);
    window.addEventListener('orientationchange', () => setTimeout(() => renderer.resize(), 400));
    return () => { window.removeEventListener('resize', h); window.removeEventListener('orientationchange', () => {}); };
  }, [renderer]);

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    e.preventDefault();
    const t = e.touches[0];
    game.handleTouchStart(t.clientX, t.clientY);
  }, [game]);

  const onTouchMove = useCallback((e: React.TouchEvent) => {
    e.preventDefault();
    const t = e.touches[0];
    game.handleTouchMove(t.clientX, t.clientY);
  }, [game]);

  const onTouchEnd = useCallback((e: React.TouchEvent) => {
    const t = e.changedTouches[0];
    game.handleTouchEnd(t.clientX, t.clientY);
  }, [game]);

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    game.handleTouchStart(e.clientX, e.clientY);
  }, [game]);

  const onMouseMove = useCallback((e: React.MouseEvent) => {
    if (e.buttons) game.handleTouchMove(e.clientX, e.clientY);
  }, [game]);

  const onMouseUp = useCallback((e: React.MouseEvent) => {
    game.handleTouchEnd(e.clientX, e.clientY);
  }, [game]);

  const cfg = DIFFICULTY[difficulty];

  return (
    <div className="flex flex-col min-h-dvh bg-surface2">
      {/* Header */}
      <header className="shrink-0 px-4 py-3 bg-[rgba(22,33,62,0.95)] border-b border-white/10 z-10 game-header-safe">
        <div className="flex justify-between items-center mb-2">
          <span className="text-sm font-semibold text-[#c0c0d0]">🏆 分数: <span className="text-gold text-lg">{game.score}</span></span>
          <span className="text-sm font-semibold text-[#c0c0d0]">🧱 剩余: <span className="text-gold text-lg">{game.brickCount}</span></span>
          <span className="text-sm font-semibold text-[#c0c0d0]">🔥 连击: <span className="text-gold text-lg">{game.combo}</span></span>
        </div>
        <div className="flex justify-between items-center">
          <button
            onClick={() => { game.cleanup(); clearSavedGame(); router.push('/games/bricks'); }}
            className="px-[18px] py-2 rounded-xl border border-white/20 bg-white/5 text-[#ddd] text-sm font-semibold cursor-pointer transition-all active:scale-[0.94] active:bg-white/[0.14]">
            ← 返回
          </button>
          <span className="text-[0.85rem] text-[#888]">{cfg.cols}×{cfg.rows} {difficulty === 'easy' ? '简单' : '困难'}</span>
          <button
            onClick={game.shuffleBoard}
            className="btn-gold px-[18px] py-2 rounded-xl text-surface2 text-sm font-bold cursor-pointer transition-all active:scale-[0.94]">
            🔀 洗牌
          </button>
        </div>
      </header>

      {/* Canvas Board */}
      <div className="flex-1 flex justify-center items-center overflow-hidden p-2" ref={boardAreaRef}>
        <canvas ref={canvasRef} className="block"
          onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={() => {}}
          onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={onMouseUp}
        />
      </div>

      {/* Win Modal */}
      {game.gameOver && (
        <div className="fixed inset-0 bg-black/70 flex justify-center items-center z-[100]"
          onClick={(e) => { if (e.target === e.currentTarget) { game.cleanup(); clearSavedGame(); router.push('/games/bricks'); } }}>
          <div className="bg-win-modal rounded-[20px] px-7 py-8 text-center border-2 border-[rgba(255,210,0,0.3)] shadow-[0_20px_60px_rgba(0,0,0,0.5)] max-w-[320px] w-[90%]">
            <h2 className="text-3xl mb-2 text-gradient-gold-simple">🎉 恭喜过关!</h2>
            <div className="text-5xl my-3">⭐⭐⭐</div>
            <p className="text-[#c0c0d0] my-2">最终得分: <span className="text-gold font-bold">{game.score}</span></p>
            <p className="text-[#c0c0d0] my-2">最高连击: <span className="text-gold font-bold">{game.maxCombo}</span></p>
            <button
              onClick={() => { game.cleanup(); clearSavedGame(); game.initGame(); }}
              className="btn-green mt-5 px-10 py-3.5 rounded-2xl text-surface2 text-lg font-bold tracking-[2px] cursor-pointer shadow-[0_4px_20px_rgba(67,233,123,0.4)] transition-transform active:scale-[0.94]">
              🔄 再来一局
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
