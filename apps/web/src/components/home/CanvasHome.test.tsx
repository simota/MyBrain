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
  onImport: vi.fn(),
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

  test('names a map saved before its theme was written and says what to do with it', async () => {
    const onOpen = vi.fn();
    render(
      <CanvasHome
        {...baseProps}
        canvases={[{ id: 'u1', title: '無題のキャンバス', nodeCount: 1, createdAt: 0, updatedAt: 0 }]}
        branchPreview={() => ({ labels: [], total: 0, unstarted: true })}
        onOpen={onOpen}
        onCreate={vi.fn()}
        syncStatusById={{}}
        canCreate
      />,
    );

    expect(screen.getByText('開いてテーマを書くか、不要なら削除してください。')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'テーマ未入力のマップ を開く' }));
    expect(onOpen).toHaveBeenCalledWith('u1');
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

  test('cancelling a rename or a deletion returns the keyboard to the button that started it', async () => {
    const user = userEvent.setup();
    const canvases = [{ id: 'c1', title: '検証キャンバス', nodeCount: 1, createdAt: 0, updatedAt: 0 }];
    render(<CanvasHome {...baseProps} canvases={canvases} onCreate={vi.fn()} syncStatusById={{}} canCreate />);

    await user.click(screen.getByRole('button', { name: '名前変更' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: '名前変更' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: '削除' }));
    expect(screen.getByRole('button', { name: 'キャンセル' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: '削除' })).toHaveFocus();
  });

  test('finds a map by name once there are many, and offers a way back from no match', async () => {
    const user = userEvent.setup();
    const canvases = Array.from({ length: 8 }, (_, index) => ({ id: `c${index}`, title: `マップ${index}`, nodeCount: 1, createdAt: 0, updatedAt: 0 }));
    render(<CanvasHome {...baseProps} canvases={canvases} onCreate={vi.fn()} syncStatusById={{}} canCreate />);

    const search = screen.getByRole('searchbox', { name: 'マップを名前で探す' });
    await user.type(search, 'マップ３');
    expect(screen.getAllByRole('button', { name: /を開く/ })).toHaveLength(1);

    await user.type(search, 'x');
    expect(screen.queryByRole('button', { name: /を開く/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'すべてのマップを表示' }));
    expect(screen.getAllByRole('button', { name: /を開く/ })).toHaveLength(8);
  });

  test('imports a JSON file and shows why one was refused', async () => {
    const user = userEvent.setup();
    const onImport = vi.fn().mockReturnValue({ status: 'invalid', reason: '対応していない形式です。' });
    render(<CanvasHome {...baseProps} onImport={onImport} onCreate={vi.fn()} syncStatusById={{}} canCreate />);

    await user.upload(screen.getByLabelText('JSON を読み込む'), new File(['{"a":1}'], 'map.json', { type: 'application/json' }));
    expect(onImport).toHaveBeenCalledWith({ a: 1 });
    expect(await screen.findByRole('alert')).toHaveTextContent('対応していない形式です。');
  });

  test('shows the main branches of each map so similar titles can be told apart', () => {
    const canvases = [
      { id: 'a', title: '同じ名前', nodeCount: 6, createdAt: 0, updatedAt: 0 },
      { id: 'b', title: '同じ名前', nodeCount: 1, createdAt: 0, updatedAt: 0 },
    ];
    const previews: Record<string, { labels: string[]; total: number }> = {
      a: { labels: ['顧客', '課題', '打ち手'], total: 5 },
      b: { labels: [], total: 0 },
    };
    render(<CanvasHome {...baseProps} canvases={canvases} branchPreview={(id) => previews[id]} onCreate={vi.fn()} syncStatusById={{}} canCreate />);

    const [first, second] = screen.getAllByRole('button', { name: /同じ名前 を開く/ });
    expect(first).toHaveTextContent('顧客課題打ち手ほか2本');
    expect(second).toHaveTextContent('まだ枝はありません');
  });

  test('says when the saved maps could not be listed instead of claiming there are none', () => {
    const { rerender } = render(<CanvasHome {...baseProps} remoteUnavailable onCreate={vi.fn()} syncStatusById={{}} canCreate />);
    expect(screen.getByRole('status')).toHaveTextContent('保存済みのマップを読み込めていません');
    expect(screen.queryByText(/まだマップはありません/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /新しいマップを作る/ })).toBeEnabled();

    const canvases = [{ id: 'c1', title: '手元のマップ', nodeCount: 1, createdAt: 0, updatedAt: 0 }];
    rerender(<CanvasHome {...baseProps} canvases={canvases} remoteUnavailable onCreate={vi.fn()} syncStatusById={{}} canCreate />);
    expect(screen.getByRole('status')).toHaveTextContent('この端末にあるマップだけを表示しています');
  });
});

