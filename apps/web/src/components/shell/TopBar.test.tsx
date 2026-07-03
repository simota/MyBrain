import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { TopBar } from './TopBar';
import type { DisplayFilterId } from '../../data/constants';

function renderTopBar(displayFilter: DisplayFilterId, onSelectDisplayFilter = vi.fn(), showNodeDetails = false, onToggleNodeDetails = vi.fn(), onOpenExport = vi.fn()) {
  render(
    <TopBar
      displayFilter={displayFilter}
      showNodeDetails={showNodeDetails}
      onSelectDisplayFilter={onSelectDisplayFilter}
      onToggleNodeDetails={onToggleNodeDetails}
      onOpenExport={onOpenExport}
    />,
  );
  return { onSelectDisplayFilter, onToggleNodeDetails, onOpenExport };
}

describe('TopBar display filters', () => {
  test('marks the active filter from the current displayFilter prop', () => {
    renderTopBar('all');

    expect(screen.getByRole('button', { name: 'すべて' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByLabelText('表示フィルター')).queryByRole('button', { name: '詳細' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'シンプル' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('calls onSelectDisplayFilter when a filter is clicked', async () => {
    const user = userEvent.setup();
    const { onSelectDisplayFilter } = renderTopBar('all');

    await user.click(screen.getByRole('button', { name: '主要' }));

    expect(onSelectDisplayFilter).toHaveBeenCalledWith('parents');
  });

  test('toggles node content separately from display filters', async () => {
    const user = userEvent.setup();
    const onToggleNodeDetails = vi.fn();
    renderTopBar('all', vi.fn(), true, onToggleNodeDetails);

    expect(screen.getByRole('button', { name: '詳細' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '詳細' })).toHaveAttribute('title', 'シンプル表示に切り替え');

    await user.click(screen.getByRole('button', { name: '詳細' }));

    expect(onToggleNodeDetails).toHaveBeenCalledTimes(1);
  });
});

describe('TopBar logo navigation', () => {
  test('clicking the logo navigates home when a home handler is provided', async () => {
    const user = userEvent.setup();
    const onBackToHome = vi.fn();
    render(
      <TopBar
        displayFilter="all"
        showNodeDetails
        onSelectDisplayFilter={vi.fn()}
        onToggleNodeDetails={vi.fn()}
        onBackToHome={onBackToHome}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'MyBrain' }));

    expect(onBackToHome).toHaveBeenCalledTimes(1);
  });

  test('renders the logo as static text when there is nowhere to go back to', () => {
    render(<TopBar displayFilter="all" showNodeDetails onSelectDisplayFilter={vi.fn()} onToggleNodeDetails={vi.fn()} />);

    expect(screen.queryByRole('button', { name: 'MyBrain' })).not.toBeInTheDocument();
    expect(screen.getByText('MyBrain')).toBeInTheDocument();
  });
});

describe('TopBar chrome', () => {
  test('does not render the theme selector because it lives in settings', () => {
    render(<TopBar displayFilter="all" showNodeDetails onSelectDisplayFilter={vi.fn()} onToggleNodeDetails={vi.fn()} />);

    expect(screen.queryByLabelText('カラーテーマ')).not.toBeInTheDocument();
  });

  test('does not render the share action', () => {
    render(<TopBar displayFilter="all" showNodeDetails onSelectDisplayFilter={vi.fn()} onToggleNodeDetails={vi.fn()} />);

    expect(screen.queryByRole('button', { name: '共有' })).not.toBeInTheDocument();
  });

  test('opens export when the output action is clicked', async () => {
    const user = userEvent.setup();
    const { onOpenExport } = renderTopBar('all');

    await user.click(screen.getByRole('button', { name: '出力' }));

    expect(onOpenExport).toHaveBeenCalledTimes(1);
  });

  test('hides workspace controls while creating a new theme', () => {
    render(
      <TopBar
        title="新しい思考テーマ"
        displayFilter="all"
        showNodeDetails
        onSelectDisplayFilter={vi.fn()}
        onToggleNodeDetails={vi.fn()}
        workspaceControlsVisible={false}
        onOpenExport={vi.fn()}
      />,
    );

    expect(screen.getByText('新しい思考テーマ')).toBeInTheDocument();
    expect(screen.queryByLabelText('表示フィルター')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '詳細' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '出力' })).not.toBeInTheDocument();
  });
});

describe('TopBar remote sync', () => {
  test('renders the sync button and its status when a sync handler is provided', () => {
    render(
      <TopBar
        displayFilter="all"
        showNodeDetails
        onSelectDisplayFilter={vi.fn()}
        onToggleNodeDetails={vi.fn()}
        onSyncNow={vi.fn()}
        syncStatus="synced"
      />,
    );

    expect(screen.getByRole('button', { name: /更新/ })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('同期済み');
  });

  test('calls onSyncNow when the sync button is clicked', async () => {
    const user = userEvent.setup();
    const onSyncNow = vi.fn();
    render(
      <TopBar
        displayFilter="all"
        showNodeDetails
        onSelectDisplayFilter={vi.fn()}
        onToggleNodeDetails={vi.fn()}
        onSyncNow={onSyncNow}
        syncStatus="idle"
      />,
    );

    await user.click(screen.getByRole('button', { name: /更新/ }));

    expect(onSyncNow).toHaveBeenCalledTimes(1);
  });

  test('disables the sync button while a sync is in flight', () => {
    render(
      <TopBar
        displayFilter="all"
        showNodeDetails
        onSelectDisplayFilter={vi.fn()}
        onToggleNodeDetails={vi.fn()}
        onSyncNow={vi.fn()}
        syncStatus="saving"
      />,
    );

    expect(screen.getByRole('button', { name: /更新/ })).toBeDisabled();
  });

  test('omits the sync control for local-only canvases', () => {
    render(
      <TopBar
        displayFilter="all"
        showNodeDetails
        onSelectDisplayFilter={vi.fn()}
        onToggleNodeDetails={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /更新/ })).not.toBeInTheDocument();
  });
});
