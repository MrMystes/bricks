import GameCard from '@/components/GameCard';
import ContinueBanner from '@/components/ContinueBanner';

const GAMES = [
  {
    id: 'bricks',
    title: '砖了个砖',
    subtitle: 'Bricks Match',
    description: '点击匹配相同水果，滑动拖拽消除整行。全部清空即可过关！',
    difficulty: '简单 5×5 / 困难 10×14',
    href: '/games/bricks',
    gradient: 'linear-gradient(135deg, #f7971e, #ffd200)',
    bgGradient: 'linear-gradient(135deg, #2d1f0e 0%, #1a1410 100%)',
    emoji: '🧱',
    preview: {
      cols: 3, rows: 3,
      tiles: ['🍎','🍌','🍇','🍊','🍓','🍑','🍒','🍋','🥝'],
    },
  },
  {
    id: 'coming-soon-1',
    title: '更多游戏',
    subtitle: 'Coming Soon',
    description: '新游戏正在开发中，敬请期待...',
    difficulty: '',
    href: '',
    gradient: 'linear-gradient(135deg, #667eea, #764ba2)',
    bgGradient: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 100%)',
    emoji: '🎮',
    comingSoon: true,
  },
];

export default function HomePage() {
  return (
    <div className="bg-hub min-h-dvh overflow-x-hidden">
      {/* Hero */}
      <header className="text-center pt-16 pb-10 px-5 sm:pt-[60px] sm:pb-10">
        <span className="inline-block px-4 py-1.5 rounded-full bg-white/5 border border-white/10 text-sm text-[#a0a0b8] tracking-wider mb-4">
          🎯 HTML5 Game Collection
        </span>
        <h1 className="text-[clamp(2.4rem,6vw,3.6rem)] font-black tracking-wider mb-2">
          <span>🕹️</span>{' '}
          <span className="text-gradient-gold">Game Center</span>
        </h1>
        <p className="text-[#707088] tracking-wide">
          精选小游戏合集 · 即点即玩 · 无需下载 · 持续更新
        </p>
      </header>

      {/* Continue Banner */}
      <div className="max-w-[1000px] mx-auto px-5">
        <ContinueBanner />
      </div>

      {/* Game Grid */}
      <section className="grid gap-6 max-w-[1000px] mx-auto px-5 pb-16
        grid-cols-1 sm:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]">
        {GAMES.map(game => (
          <GameCard key={game.id} game={game} />
        ))}
      </section>

      {/* Footer */}
      <footer className="text-center pb-10 px-5 text-sm text-[#505060]">
        Made with 🧡 + Canvas + Next.js
      </footer>
    </div>
  );
}
