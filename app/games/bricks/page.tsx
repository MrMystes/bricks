import Link from 'next/link';
import ContinueBanner from '@/components/ContinueBanner';

export default function BricksDifficultyPage() {
  return (
    <div className="bg-start-screen min-h-dvh flex flex-col items-center justify-center p-5 text-center">
      <h1 className="text-[clamp(2rem,6vw,3rem)] font-black mb-2 tracking-[4px] text-gradient-gold-simple">
        砖了个砖
      </h1>
      <p className="text-[#a0a0b8] mb-10">点击匹配 · 滑动消除 · 全部清空</p>
      <div className="text-[2.5rem] mb-[30px] tracking-[8px]">🧱🍎🍌🍇🍊🍓🧱</div>

      <ContinueBanner />

      <div className="flex flex-col gap-4 items-center mt-5">
        <Link href="/games/bricks/play?diff=easy"
          className="btn-green w-60 py-4 px-6 rounded-2xl text-white text-xl font-bold tracking-[2px]
            shadow-[0_4px_20px_rgba(67,233,123,0.4)] transition-transform active:scale-95 no-underline">
          <span className="text-[1.4rem] block">🌟 简单模式</span>
          <span className="text-sm opacity-85 mt-1 block">5 × 5 砖块 · 轻松入门</span>
        </Link>
        <Link href="/games/bricks/play?diff=hard"
          className="btn-red w-60 py-4 px-6 rounded-2xl text-white text-xl font-bold tracking-[2px]
            shadow-[0_4px_20px_rgba(245,87,108,0.4)] transition-transform active:scale-95 no-underline">
          <span className="text-[1.4rem] block">🔥 困难模式</span>
          <span className="text-sm opacity-85 mt-1 block">10 × 14 砖块 · 终极挑战</span>
        </Link>
      </div>

      <Link href="/" className="inline-block mt-[30px] text-sm text-[#888] no-underline hover:text-gray-300">
        ← 返回游戏中心
      </Link>
    </div>
  );
}
