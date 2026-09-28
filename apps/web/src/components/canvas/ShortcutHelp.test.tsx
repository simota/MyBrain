import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { ShortcutHelp } from './ShortcutHelp';

describe('ShortcutHelp', () => {
  test('documents focus mode without replacing the F fit-view shortcut', () => {
    render(<ShortcutHelp onClose={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: 'キーボードショートカット一覧' });
    expect(within(dialog).getByText('Shift + F')).toBeInTheDocument();
    expect(within(dialog).getByText('フォーカスモードを切り替え（中央固定 / 中央 + ズーム）')).toBeInTheDocument();
    expect(within(dialog).getByText('F')).toBeInTheDocument();
    expect(within(dialog).getByText('全体をウィンドウに合わせて表示')).toBeInTheDocument();
  });

  test('does not advertise the removed ghost-candidate shortcut', () => {
    render(<ShortcutHelp onClose={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: 'キーボードショートカット一覧' });
    expect(within(dialog).queryByText('Space')).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/ゴースト/)).not.toBeInTheDocument();
  });

  test('closes with Escape', () => {
    const onClose = vi.fn();
    render(<ShortcutHelp onClose={onClose} />);

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
