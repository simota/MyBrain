import { useEffect, useRef } from 'react';

interface ShortcutHelpProps {
  onClose: () => void;
}

// Single source of truth for the canvas keyboard/pointer shortcuts. Grouped so the legend reads as
// "what can I do" rather than a flat key dump. Mirrors the handlers in App.tsx and MindMapCanvas.
const shortcutGroups: { title: string; items: { keys: string; label: string }[] }[] = [
  {
    title: 'ノード操作',
    items: [
      { keys: 'Enter', label: '選択ノードにノードを追加（そのまま名前を入力）' },
      { keys: 'F2 / ダブルクリック', label: 'ラベルを編集' },
      { keys: 'Delete / Backspace', label: '選択ノードを削除（子孫ごと・⌘/Ctrl+Zで復元）' },
      { keys: 'Alt + 矢印', label: 'ノードを微移動（Shift+Alt+矢印で大きく）' },
      { keys: 'ドラッグ', label: 'ノードを移動' },
      { keys: '右クリック / 長押し', label: 'メニュー（接続・子追加・削除）。タッチは長押し' },
    ],
  },
  {
    title: '移動・表示',
    items: [
      { keys: '矢印キー', label: '選択を移動（↑親 / ↓最初の子 / ←→兄弟）' },
      { keys: 'Tab', label: '次のノードへフォーカス移動' },
      { keys: 'Shift + Tab', label: '前のノードへフォーカス移動' },
      { keys: 'Ctrl + N / Ctrl + P', label: '次 / 前のノードへ移動' },
      { keys: 'Shift + F', label: 'フォーカスモードを切り替え（中央固定 / 中央 + ズーム）' },
      { keys: 'L', label: 'ノードを自動整列（放射状）' },
      { keys: 'F', label: '全体をウィンドウに合わせて表示' },
      { keys: 'P', label: 'Thinkingパネルを折りたたむ / 開く' },
      { keys: '空白をドラッグ', label: 'キャンバスをパン' },
      { keys: '⌘/Ctrl + ホイール', label: 'ズーム（ホイールのみでパン）' },
      { keys: '空白をダブルクリック', label: 'その場に新しい実験案を作成' },
    ],
  },
  {
    title: '候補・編集履歴',
    items: [
      { keys: 'Space', label: 'ゴースト候補を作成' },
      { keys: '⌘/Ctrl + Z', label: '元に戻す' },
      { keys: '⌘/Ctrl + Shift + Z', label: 'やり直し' },
      { keys: '⌘/Ctrl + K', label: 'コマンドバーへ移動' },
      { keys: '?', label: 'このヘルプを開閉' },
    ],
  },
];

export function ShortcutHelp({ onClose }: ShortcutHelpProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  // Open with focus on the close button so Esc/Enter are reachable immediately, and trap Esc to
  // close the overlay rather than bubbling to fullscreen/connection handlers.
  useEffect(() => {
    closeRef.current?.focus();

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    }

    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [onClose]);

  return (
    <div
      className="shortcut-help-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="キーボードショートカット一覧"
      onPointerDown={(event) => {
        // A pointer-down on the dim backdrop (but not the panel) closes the overlay.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="shortcut-help-panel">
        <header className="shortcut-help-head">
          <h2>ショートカット</h2>
          <button ref={closeRef} type="button" className="shortcut-help-close" aria-label="ヘルプを閉じる" onClick={onClose}>
            ✕
          </button>
        </header>
        <div className="shortcut-help-groups">
          {shortcutGroups.map((group) => (
            <section key={group.title} className="shortcut-help-group">
              <h3>{group.title}</h3>
              <dl>
                {group.items.map((item) => (
                  <div key={item.keys} className="shortcut-help-row">
                    <dt>
                      <kbd>{item.keys}</kbd>
                    </dt>
                    <dd>{item.label}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
