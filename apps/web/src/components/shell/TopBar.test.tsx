import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { TopBar } from './TopBar';

function renderTopBar(mode: '発散' | '深掘り' | '評価' | '検証', onSelectMode = vi.fn()) {
  render(<TopBar theme="default" onChangeTheme={vi.fn()} mode={mode} onSelectMode={onSelectMode} />);
  return onSelectMode;
}

describe('TopBar mode tabs', () => {
  test('marks the active tab from the current mode prop', () => {
    renderTopBar('評価');

    expect(screen.getByRole('button', { name: '評価' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '深掘り' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('calls onSelectMode when a tab is clicked', async () => {
    const user = userEvent.setup();
    const onSelectMode = renderTopBar('深掘り');

    await user.click(screen.getByRole('button', { name: '発散' }));

    expect(onSelectMode).toHaveBeenCalledWith('発散');
  });
});

describe('TopBar logo navigation', () => {
  test('clicking the logo navigates home when a home handler is provided', async () => {
    const user = userEvent.setup();
    const onBackToHome = vi.fn();
    render(
      <TopBar theme="default" onChangeTheme={vi.fn()} mode="深掘り" onSelectMode={vi.fn()} onBackToHome={onBackToHome} />,
    );

    await user.click(screen.getByRole('button', { name: 'IdeaMap Studio' }));

    expect(onBackToHome).toHaveBeenCalledTimes(1);
  });

  test('renders the logo as static text when there is nowhere to go back to', () => {
    render(<TopBar theme="default" onChangeTheme={vi.fn()} mode="深掘り" onSelectMode={vi.fn()} />);

    expect(screen.queryByRole('button', { name: 'IdeaMap Studio' })).not.toBeInTheDocument();
    expect(screen.getByText('IdeaMap Studio')).toBeInTheDocument();
  });
});
