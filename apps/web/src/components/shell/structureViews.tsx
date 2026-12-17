import type { StructureView } from '../../domain/treeStructure';

export const structureViews: { id: StructureView; label: string; description: string }[] = [
  { id: 'mindmap', label: 'マインドマップ', description: 'テーマから左右に枝を伸ばし、思いつくことを広げる' },
  { id: 'logic', label: 'ロジックツリー', description: '左から右へ階層をそろえ、問いや要素を順に分ける' },
  { id: 'pyramid', label: 'ピラミッド', description: '結論を頂点に置き、それを支える根拠を下に並べる' },
  { id: 'mandala', label: 'マンダラ', description: '3×3のマスの中心から、周りの8マスを埋めて発想する' },
  { id: 'free', label: '自由配置', description: 'ノードを好きな位置に置いて眺める' },
];

export function StructureIcon({ id, size = 18 }: { id: StructureView; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: size > 24 ? 1.2 : 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: false,
  };
  switch (id) {
    case 'mindmap':
      return (
        <svg {...common}>
          <rect x="8.5" y="9.5" width="7" height="5" rx="2.5" />
          <path d="M15.5 12c2 0 1.5-6 3.5-6M15.5 12c2 0 1.5 6 3.5 6M8.5 12c-2 0-1.5-6-3.5-6M8.5 12c-2 0-1.5 6-3.5 6" />
          <path d="M19 6h3M19 18h3M2 6h3M2 18h3" />
        </svg>
      );
    case 'logic':
      return (
        <svg {...common}>
          <rect x="2" y="9.5" width="6" height="5" rx="1" />
          <path d="M8 12h7M11.5 5v14M11.5 5H15M11.5 19H15" />
          <rect x="15" y="3" width="7" height="4" rx="1" />
          <rect x="15" y="10" width="7" height="4" rx="1" />
          <rect x="15" y="17" width="7" height="4" rx="1" />
        </svg>
      );
    case 'pyramid':
      return (
        <svg {...common}>
          <rect x="8.5" y="3" width="7" height="5" rx="1" />
          <path d="M12 8v8M5 16v-4h14v4" />
          <rect x="2" y="16" width="6" height="5" rx="1" />
          <rect x="9" y="16" width="6" height="5" rx="1" />
          <rect x="16" y="16" width="6" height="5" rx="1" />
        </svg>
      );
    case 'mandala':
      return (
        <svg {...common}>
          <rect x="3" y="3" width="18" height="18" rx="1.5" />
          <path d="M9 3v18M15 3v18M3 9h18M3 15h18" />
          <rect x="9" y="9" width="6" height="6" fill="currentColor" />
        </svg>
      );
    case 'free':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="7" height="5" rx="1" />
          <rect x="14" y="8" width="7" height="5" rx="1" />
          <rect x="6" y="15" width="7" height="5" rx="1" />
        </svg>
      );
  }
}
