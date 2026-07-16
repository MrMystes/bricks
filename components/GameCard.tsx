import Link from 'next/link';

interface GameInfo {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  difficulty: string;
  href: string;
  gradient: string;
  bgGradient: string;
  emoji: string;
  comingSoon?: boolean;
  preview?: { cols: number; rows: number; tiles: string[] };
}

const TILE_COLORS = [
  '#FFB3BA', '#FFF5BA', '#E8D1FF', '#FFD4BA',
  '#FFB3C6', '#FFDAB9', '#FFB3B3', '#FFFFBA',
  '#BAFFC6', '#BAFFB3', '#FFF1BA', '#FFE5B3',
];

export default function GameCard({ game }: { game: GameInfo }) {
  const card = (
    <div className={[
      'rounded-[20px] overflow-hidden border border-white/10 bg-white/[0.03]',
      'transition-all duration-250 cursor-pointer',
      'hover:-translate-y-1 hover:border-[rgba(255,210,0,0.2)]',
      'hover:shadow-[0_12px_40px_rgba(0,0,0,0.4),0_0_0_1px_rgba(255,210,0,0.08)]',
      'active:scale-[0.97]',
      game.comingSoon ? 'opacity-60 cursor-default hover:translate-y-0 hover:border-white/10 hover:shadow-none' : '',
    ].join(' ')}>
      {/* Preview */}
      <div className="relative flex items-center justify-center p-6 min-h-[180px] border-b border-white/5"
        style={{ background: game.bgGradient }}>
        {game.preview ? (
          <div className="grid gap-[3px] w-full max-w-[140px]"
            style={{
              gridTemplateColumns: `repeat(${game.preview.cols}, 1fr)`,
              gridTemplateRows: `repeat(${game.preview.rows}, 1fr)`,
              aspectRatio: `${game.preview.cols} / ${game.preview.rows}`,
            }}>
            {game.preview.tiles.map((tile, i) => (
              <div key={i} className="flex items-center justify-center rounded text-[clamp(12px,3vw,22px)]"
                style={{
                  background: TILE_COLORS[i % TILE_COLORS.length],
                  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.3), 0 1px 2px rgba(0,0,0,0.3)',
                }}>
                {tile}
              </div>
            ))}
          </div>
        ) : (
          <div className="flex items-center justify-center opacity-40 text-5xl">{game.emoji}</div>
        )}

        {game.difficulty && (
          <span className="absolute bottom-2.5 right-3 text-xs text-white/50 bg-black/40 px-2.5 py-[3px] rounded-[10px]">
            {game.difficulty}
          </span>
        )}
        {game.comingSoon && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-sm">
            <span className="text-lg font-bold text-[#aaa] tracking-[2px]">🚧 即将上线</span>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex items-center gap-3.5 px-5 pt-4 pb-1">
        <div className="flex items-center justify-center w-12 h-12 rounded-[14px] bg-white/5 text-3xl shrink-0">
          {game.emoji}
        </div>
        <div>
          <h3 className="text-xl font-extrabold bg-clip-text text-transparent"
            style={{ backgroundImage: game.gradient }}>
            {game.title}
          </h3>
          <p className="text-xs text-[#808090] mt-0.5">{game.subtitle}</p>
        </div>
      </div>
      <p className="px-5 pb-[18px] text-sm text-[#9090a0] leading-relaxed">{game.description}</p>
    </div>
  );

  if (game.comingSoon || !game.href) return card;
  return (
    <Link href={game.href} className="no-underline text-inherit block">
      {card}
    </Link>
  );
}
