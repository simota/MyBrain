import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { CanvasHome } from './CanvasHome';

const baseProps = {
  canvases: [],
  theme: 'dark' as const,
  onChangeTheme: vi.fn(),
  onOpen: vi.fn(),
  onRename: vi.fn(),
  onDelete: vi.fn(),
};

describe('CanvasHome', () => {
  test('calls onCreate from the create button when DB creation is available', async () => {
    const onCreate = vi.fn();
    render(
      <CanvasHome
        {...baseProps}
        onCreate={onCreate}
        syncStatusById={{}}
        canCreate
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: /新しいマップを作る/ }));

    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  test('offers the added material themes from the home theme selector', () => {
    render(
      <CanvasHome
        {...baseProps}
        onCreate={vi.fn()}
        syncStatusById={{}}
        canCreate
      />,
    );

    const selector = screen.getByLabelText('カラーテーマ');
    expect(selector).toHaveTextContent('ペーパー');
    expect(selector).toHaveTextContent('Post-it');
    expect(selector).toHaveTextContent('ホワイトボード');
    expect(selector).toHaveTextContent('黒板');
    expect(selector).toHaveTextContent('ASCII');
    expect(selector).toHaveTextContent('E-ink');
  });

  test('disables create and explains the DB connection failure', async () => {
    const onCreate = vi.fn();
    render(
      <CanvasHome
        {...baseProps}
        onCreate={onCreate}
        syncStatusById={{ __library: 'unconfigured' }}
        canCreate={false}
      />,
    );

    const button = screen.getByRole('button', { name: /新しいマップを作る/ });
    expect(button).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('ローカルDBに接続できません');

    await userEvent.click(button);
    expect(onCreate).not.toHaveBeenCalled();
  });

  test('confirms a canvas deletion with a status message once the card is gone', async () => {
    const onDelete = vi.fn();
    render(
      <CanvasHome
        {...baseProps}
        canvases={[{ id: 'c1', title: '検証キャンバス', nodeCount: 1, createdAt: 0, updatedAt: 0 }]}
        onDelete={onDelete}
        onCreate={vi.fn()}
        syncStatusById={{}}
        canCreate
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: '削除' }));
    await userEvent.click(screen.getByRole('button', { name: '削除する' }));

    expect(onDelete).toHaveBeenCalledWith('c1');
    expect(screen.getByRole('status')).toHaveTextContent('「検証キャンバス」を削除しました。');
  });
});
