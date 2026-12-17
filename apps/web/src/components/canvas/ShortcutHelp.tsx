import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

interface ShortcutHelpProps {
  onClose: () => void;
  // Where the overlay is drawn. The canvas clips and stacks its own children, so a dialog drawn inside
  // it ends up beneath the drawers beside it; the workspace shell (which carries the theme) is passed.
  container?: Element | null;
}

// Single source of truth for the canvas keyboard/pointer shortcuts. Grouped so the legend reads as
// "what can I do" rather than a flat key dump. Mirrors the handlers in App.tsx and MindMapCanvas.
const shortcutGroups: { title: string; items: { keys: string; label: string }[] }[] = [
  {
    title: '枝を育てる',
    items: [
      { keys: 'Tab', label: '選択ノードに子を追加（名前の入力中も可）' },
      { keys: 'Enter', label: '同じ階層にノードを追加（入力中は確定）' },
      { keys: 'Shift + Enter', label: '枝を一括入力（自由配置を除く）' },
      { keys: '⌘/Ctrl + V', label: 'ノードに複数行を貼り付けて枝をプレビュー' },
      { keys: 'F2 / ダブルクリック', label: '名前を編集' },
      { keys: 'Delete / Backspace', label: '選択ノードを枝ごと削除（⌘/Ctrl+Zで復元）' },
      { keys: '空白をダブルクリック', label: '主要な枝を追加（自由配置ではその場に追加）' },
    ],
  },
  {
    title: '枝を組み替える',
    items: [
      { keys: 'ドラッグ', label: '別のノードに重ねると子に、並ぶ向きの端に寄せると前後へ移動' },
      { keys: 'Alt + ↑ / ↓', label: '同じ階層の中で順番を入れ替え（横に並ぶ枝は ← / →）' },
      { keys: 'Alt + ← / →', label: '階層を1つ上げる / 下げる（枝の伸びる向きが下げる方向。横に並ぶ枝は ↑ / ↓）' },
      { keys: '右クリック / 長押し', label: 'メニュー（接続・追加・削除）' },
      { keys: '自由配置のとき', label: 'ドラッグとAlt + 矢印は位置の移動（Shiftで大きく）' },
    ],
  },
  {
    title: '移動・表示',
    items: [
      { keys: '矢印キー', label: 'その方向にあるノードを選択' },
      { keys: '⌘/Ctrl + ↑ / ↓', label: '親 / 最初の子へ移動' },
      { keys: 'Home', label: 'テーマ（中心のノード）へ移動' },
      { keys: '⌘/Ctrl + K', label: 'ノードを検索して移動（↑ ↓ で選択、Enter で確定）' },
      { keys: 'Space', label: '枝をたたむ / 開く。マンダラでは中心にする / 上の階層へ戻る' },
      { keys: 'Shift + Space', label: '選んだ枝の外をすべてたたむ / すべて開く' },
      { keys: 'F', label: '全体をウィンドウに合わせて表示' },
      { keys: '+ / − / 0', label: '拡大 / 縮小 / 100%で表示' },
      { keys: 'Shift + F', label: 'フォーカスモードを切り替え（中央固定 / 中央 + ズーム）' },
      { keys: 'L', label: '自由配置のノードを自動整列' },
      { keys: '1〜5', label: '表示形式を切り替え（マインドマップ / ロジックツリー / ピラミッド / マンダラ / 自由配置）' },
      { keys: '[ / ]', label: '表示する階層を減らす / 増やす' },
      { keys: 'D', label: 'ノードの詳細表示を切り替え' },
      { keys: 'P', label: 'Thinkingパネルを折りたたむ / 開く' },
      { keys: '⌘/Ctrl + Shift + F', label: '全画面表示を切り替え' },
      { keys: 'Ctrl + N / Ctrl + P', label: '次 / 前のノードへ移動' },
      { keys: '空白をドラッグ / ホイール', label: 'マップを動かす（⌘/Ctrl + ホイールでズーム）' },
    ],
  },
  {
    title: '編集履歴・その他',
    items: [
      { keys: '⌘/Ctrl + Z', label: '元に戻す' },
      { keys: '⌘/Ctrl + Shift + Z', label: 'やり直し' },
      { keys: 'Esc / Shift + Tab', label: 'マップから出て、次 / 前の操作部品へ移動' },
      { keys: '?', label: 'このヘルプを開閉' },
    ],
  },
];

export function ShortcutHelp({ onClose, container }: ShortcutHelpProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  // Open with focus on the close button so Esc/Enter are reachable immediately, and trap Esc to
  // close the overlay rather than bubbling to fullscreen/connection handlers. Closing gives the
  // keyboard back to whatever opened the help (the ? button or the selected card).
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    }

    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [onClose]);

  return createPortal(
    <div
      className="shortcut-help-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="キーボードショートカット一覧"
      onPointerDown={(event) => {
        // A pointer-down on the dim backdrop (but not the panel) closes the overlay.
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        // A modal keeps Tab inside: the close button and the scrollable list are the only stops.
        if (event.key !== 'Tab') return;
        const stops = [closeRef.current, panelRef.current].filter((stop): stop is HTMLButtonElement | HTMLDivElement => !!stop);
        const index = stops.findIndex((stop) => stop === document.activeElement);
        event.preventDefault();
        stops[(index + (event.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
      }}
    >
      <div className="shortcut-help-panel" ref={panelRef} tabIndex={-1}>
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
    </div>,
    container ?? document.body,
  );
}
