import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { SlimNav } from './SlimNav';

describe('SlimNav', () => {
  test('renders every rail item plus settings as clickable buttons (no dead buttons)', () => {
    render(<SlimNav activeItem="map" onSelect={vi.fn()} />);

    for (const label of ['選択ノードに子を追加', 'マップだけを表示', 'アウトラインと検索', '選択ノードのメモ', '設定']) {
      const button = screen.getByRole('button', { name: label });
      expect(button).toHaveAttribute('type', 'button');
    }
  });

  test('marks only the active view item as pressed/current', () => {
    render(<SlimNav activeItem="search" onSelect={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'アウトラインと検索' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'アウトラインと検索' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'マップだけを表示' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('does not latch the momentary action even when no drawer is open', () => {
    render(<SlimNav activeItem="map" onSelect={vi.fn()} />);

    expect(screen.getByRole('button', { name: '選択ノードに子を追加' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('routes each click through onSelect with its id', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<SlimNav activeItem="map" onSelect={onSelect} />);

    await user.click(screen.getByRole('button', { name: '選択ノードに子を追加' }));
    await user.click(screen.getByRole('button', { name: 'アウトラインと検索' }));
    await user.click(screen.getByRole('button', { name: '設定' }));

    expect(onSelect).toHaveBeenNthCalledWith(1, 'add');
    expect(onSelect).toHaveBeenNthCalledWith(2, 'search');
    expect(onSelect).toHaveBeenNthCalledWith(3, 'settings');
  });
});
