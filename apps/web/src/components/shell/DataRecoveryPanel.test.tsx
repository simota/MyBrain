import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { DataRecoveryPanel } from './DataRecoveryPanel';

const recovery = { id: 'r1', title: '壊れたキャンバス', raw: '{"version":1}', reason: '保存データの形式が正しくありません。' };

describe('DataRecoveryPanel', () => {
  test('renders nothing when there is nothing to protect', () => {
    const { container } = render(<DataRecoveryPanel storageError={null} recoveries={[]} backups={[]} onRecover={vi.fn()} onDiscard={vi.fn()} theme="default" />);
    expect(container).toBeEmptyDOMElement();
  });

  test('restores an edited draft into a separate canvas and reports the outcome', async () => {
    const onRecover = vi.fn(() => ({ status: 'ok' as const, title: '壊れたキャンバス' }));
    render(<DataRecoveryPanel storageError={null} recoveries={[recovery]} backups={[]} onRecover={onRecover} onDiscard={vi.fn()} theme="dark" />);

    await userEvent.click(screen.getByRole('button', { name: '確認・修正' }));
    expect(screen.getByText(recovery.reason)).toBeInTheDocument();
    expect(screen.getByLabelText('復元するJSON')).toHaveValue(recovery.raw);

    await userEvent.click(screen.getByRole('button', { name: '別のマップとして復元' }));
    expect(onRecover).toHaveBeenCalledWith(recovery.raw);
    expect(screen.getByRole('status')).toHaveTextContent('別のマップとして復元しました。');
  });

  test('keeps the editor open and shows the reason when recovery is refused', async () => {
    const onRecover = vi.fn(() => ({ status: 'invalid' as const, reason: '親ノードの参照が循環しています。' }));
    render(<DataRecoveryPanel storageError={null} recoveries={[recovery]} backups={[]} onRecover={onRecover} onDiscard={vi.fn()} theme="default" />);

    await userEvent.click(screen.getByRole('button', { name: '確認・修正' }));
    await userEvent.click(screen.getByRole('button', { name: '別のマップとして復元' }));

    expect(screen.getByRole('status')).toHaveTextContent('親ノードの参照が循環しています。');
    expect(screen.getByLabelText('復元するJSON')).toBeInTheDocument();
  });

  test('deletes only after a confirmation that can be called off', async () => {
    const onDiscard = vi.fn();
    render(<DataRecoveryPanel storageError={null} recoveries={[recovery]} backups={[]} onRecover={vi.fn()} onDiscard={onDiscard} theme="default" />);

    await userEvent.click(screen.getByText('復元が必要な保存データがあります'));
    await userEvent.click(screen.getByRole('button', { name: '削除' }));
    expect(screen.getByRole('button', { name: 'キャンセル' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'キャンセル' }));
    expect(onDiscard).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: '削除' }));
    await userEvent.click(screen.getByRole('button', { name: '削除する' }));
    expect(onDiscard).toHaveBeenCalledWith(recovery.id, recovery.raw);
  });

  test('announces a storage failure and carries the theme variables onto the fixed panel', () => {
    render(<DataRecoveryPanel storageError="容量が不足しています。" recoveries={[]} backups={[{ id: 'b1', title: '控え', raw: '{}' }]} onRecover={vi.fn()} onDiscard={vi.fn()} theme="dark" />);

    expect(screen.getByRole('alert')).toHaveTextContent('容量が不足しています。');
    expect(screen.getByRole('button', { name: 'JSONを保存' })).toBeInTheDocument();
    expect(screen.getByLabelText('保存データの保護').style.getPropertyValue('--color-surface')).not.toBe('');
  });
});
