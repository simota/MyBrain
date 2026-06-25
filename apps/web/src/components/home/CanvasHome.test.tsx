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

    await userEvent.click(screen.getByRole('button', { name: /思考実験を始める/ }));

    expect(onCreate).toHaveBeenCalledTimes(1);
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

    const button = screen.getByRole('button', { name: /思考実験を始める/ });
    expect(button).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('ローカルDBに接続できません');

    await userEvent.click(button);
    expect(onCreate).not.toHaveBeenCalled();
  });
});
