'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import dynamic from 'next/dynamic';

const BricksGame = dynamic(() => import('@/components/BricksGame'), {
  ssr: false,
  loading: () => (
    <div className="flex flex-col items-center justify-center min-h-dvh bg-surface2 text-[#888] text-lg gap-3">
      <span className="text-5xl animate-bounce-custom">🧱</span>
      <p>加载游戏中...</p>
    </div>
  ),
});

function BricksPageInner() {
  const searchParams = useSearchParams();
  const diff = (searchParams.get('diff') || 'easy') as 'easy' | 'hard';
  return <BricksGame difficulty={diff} />;
}

export default function BricksPage() {
  return (
    <Suspense fallback={
      <div className="flex flex-col items-center justify-center min-h-dvh bg-surface2 text-[#888] text-lg gap-3">
        <span className="text-5xl animate-bounce-custom">🧱</span>
        <p>加载游戏中...</p>
      </div>
    }>
      <BricksPageInner />
    </Suspense>
  );
}
