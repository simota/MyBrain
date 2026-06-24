import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { TopBar } from './TopBar';
import type { DisplayFilterId } from '../../data/constants';

function renderTopBar(displayFilter: DisplayFilterId, onSelectDisplayFilter = vi.fn()) {
  render(
    <TopBar
      theme="default"
      onChangeTheme={vi.fn()}
      displayFilter={displayFilter}
      onSelectDisplayFilter={onSelectDisplayFilter}
    />,
  );
  return onSelectDisplayFilter;
}

describe('TopBar display filters', () => {
  test('marks the active filter from the current displayFilter prop', () => {
    renderTopBar('all');

    expect(screen.getByRole('button', { name: '正式ノードすべて' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '仮説詳細まで' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('calls onSelectDisplayFilter when a filter is clicked', async () => {
    const user = userEvent.setup();
    const onSelectDisplayFilter = renderTopBar('details');

    await user.click(screen.getByRole('button', { name: '主要仮説のみ' }));

    expect(onSelectDisplayFilter).toHaveBeenCalledWith('parents');
  });
});

describe('TopBar logo navigation', () => {
  test('clicking the logo navigates home when a home handler is provided', async () => {
    const user = userEvent.setup();
    const onBackToHome = vi.fn();
    render(
      <TopBar
        theme="default"
        onChangeTheme={vi.fn()}
        displayFilter="details"
        onSelectDisplayFilter={vi.fn()}
        onBackToHome={onBackToHome}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'IdeaMap Studio' }));

    expect(onBackToHome).toHaveBeenCalledTimes(1);
  });

  test('renders the logo as static text when there is nowhere to go back to', () => {
    render(<TopBar theme="default" onChangeTheme={vi.fn()} displayFilter="details" onSelectDisplayFilter={vi.fn()} />);

    expect(screen.queryByRole('button', { name: 'IdeaMap Studio' })).not.toBeInTheDocument();
    expect(screen.getByText('IdeaMap Studio')).toBeInTheDocument();
  });
});
