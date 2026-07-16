'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { loadSavedGame, clearSavedGame, type SavedGame } from '@/lib/use-game';

export default function ContinueBanner() {
  const [saved, setSaved] = useState<SavedGame | null>(null);

  useEffect(() => {
    setSaved(loadSavedGame());
  }, []);

  if (!saved) return null;

  const dateStr = new Date(saved.timestamp).toLocaleString('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });

  const cfgLabel = saved.difficulty === 'easy'
    ? `简单 ${saved.rows}×${saved.cols}`
    : `困难 ${saved.rows}×${saved.cols}`;

  return (
    <div className="flex items-center justify-between gap-4 flex-wrap p-4 px-5 mb-2
      rounded-2xl bg-[rgba(255,210,0,0.06)] border border-[rgba(255,210,0,0.15)]">
      <div className="flex items-center gap-3">
        <span className="text-[1.8rem]">💾</span>
        <div>
          <p className="text-[0.95rem] font-bold text-gold">有未完成的游戏</p>
          <p className="text-xs text-[#808090] mt-0.5">
            {cfgLabel} · 分数 {saved.score} · 剩余 {saved.brickCount} 块 · 存档于 {dateStr}
          </p>
        </div>
      </div>
      <div className="flex gap-2.5 items-center">
        <Link href={`/games/bricks/play?diff=${saved.difficulty}`}
          className="btn-gold px-[22px] py-2 rounded-xl text-surface2 font-bold text-sm
            no-underline transition-transform active:scale-95">
          继续游戏
        </Link>
        <button onClick={() => { clearSavedGame(); setSaved(null); }}
          className="px-3.5 py-2 rounded-xl border border-white/15 bg-transparent
            text-[#888] text-xs cursor-pointer hover:text-gray-200 transition-colors">
          放弃存档
        </button>
      </div>
    </div>
  );
}
