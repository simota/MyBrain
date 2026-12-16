import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { TopBar } from './TopBar';
import type { StructureView } from '../../domain/treeStructure';

const baseProps = { structure: 'mindmap' as StructureView, onSelectStructure: vi.fn() };

describe('TopBar view switch', () => {
  test('marks the current view and reports the chosen one', async () => {
    const user = userEvent.setup();
    const onSelectStructure = vi.fn();
    render(<TopBar {...baseProps} onSelectStructure={onSelectStructure} />);

    expect(screen.getByRole('button', { name: 'マインドマップ' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'ロジックツリー' })).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByRole('button', { name: 'ロジックツリー' }));
    expect(onSelectStructure).toHaveBeenCalledWith('logic');
  });
});

describe('TopBar logo navigation', () => {
  test('clicking the logo navigates home when a home handler is provided', async () => {
    const user = userEvent.setup();
    const onBackToHome = vi.fn();
    render(
      <TopBar {...baseProps}
        onBackToHome={onBackToHome}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'MyBrain' }));

    expect(onBackToHome).toHaveBeenCalledTimes(1);
  });

  test('renders the logo as static text when there is nowhere to go back to', () => {
    render(<TopBar {...baseProps} />);

    expect(screen.queryByRole('button', { name: 'MyBrain' })).not.toBeInTheDocument();
    expect(screen.getByText('MyBrain')).toBeInTheDocument();
  });
});

describe('TopBar chrome', () => {
  test('does not render the theme selector because it lives in settings', () => {
    render(<TopBar {...baseProps} />);

    expect(screen.queryByLabelText('カラーテーマ')).not.toBeInTheDocument();
  });

  test('does not render the share action', () => {
    render(<TopBar {...baseProps} />);

    expect(screen.queryByRole('button', { name: '共有' })).not.toBeInTheDocument();
  });

  test('opens export when the output action is clicked', async () => {
    const user = userEvent.setup();
    const onOpenExport = vi.fn();
    render(<TopBar {...baseProps} onOpenExport={onOpenExport} />);

    await user.click(screen.getByRole('button', { name: '出力' }));

    expect(onOpenExport).toHaveBeenCalledTimes(1);
  });

  test('hides workspace controls while creating a new theme', () => {
    render(
      <TopBar
        title="新しい思考テーマ" {...baseProps}
        workspaceControlsVisible={false}
        onOpenExport={vi.fn()}
      />,
    );

    expect(screen.getByText('新しい思考テーマ')).toBeInTheDocument();
    expect(screen.queryByLabelText('マップの表示形式')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '出力' })).not.toBeInTheDocument();
  });
});

describe('TopBar remote sync', () => {
  test('renders the sync button and its status when a sync handler is provided', () => {
    render(
      <TopBar {...baseProps}
        onSyncNow={vi.fn()}
        syncStatus="synced"
      />,
    );

    expect(screen.getByRole('button', { name: /同期/ })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('同期済み');
  });

  test('calls onSyncNow when the sync button is clicked', async () => {
    const user = userEvent.setup();
    const onSyncNow = vi.fn();
    render(
      <TopBar {...baseProps}
        onSyncNow={onSyncNow}
        syncStatus="idle"
      />,
    );

    await user.click(screen.getByRole('button', { name: /同期/ }));

    expect(onSyncNow).toHaveBeenCalledTimes(1);
  });

  test('disables the sync button while a sync is in flight', () => {
    render(
      <TopBar {...baseProps}
        onSyncNow={vi.fn()}
        syncStatus="saving"
      />,
    );

    expect(screen.getByRole('button', { name: /同期/ })).toBeDisabled();
  });

  test('omits the sync control for local-only canvases', () => {
    render(
      <TopBar {...baseProps}
      />,
    );

    expect(screen.queryByRole('button', { name: /同期/ })).not.toBeInTheDocument();
  });
});
