import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import App from './App';

describe('App behavior', () => {
  test('renders the initial root map and visible nodes', () => {
    render(<App />);

    expect(screen.getByRole('button', { name: /AI BtoB SaaS/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /社内FAQ AI/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '社内FAQ AI' })).toBeInTheDocument();
    expect(screen.getByLabelText('Mind-map Canvas')).toBeInTheDocument();
  });

  test('selecting a node updates canvas focus and the Thinking Panel', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /営業支援/ }));

    expect(screen.getByRole('button', { name: /営業支援/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '営業支援' })).toBeInTheDocument();
    expect(screen.getByText(/AIに依頼：営業支援で顧客像を具体化して/)).toBeInTheDocument();
  });

  test('accepting a ghost turns it into a selected confirmed node', async () => {
    const user = userEvent.setup();
    render(<App />);

    const ghost = screen.getByLabelText('競合を考える AI提案');
    await user.click(within(ghost).getByRole('button', { name: '採用' }));

    expect(screen.queryByLabelText('競合を考える AI提案')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /競合を考える/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '競合を考える' })).toBeInTheDocument();
    expect(screen.getByText('採用済み・仮説')).toBeInTheDocument();
  });

  test('requesting AI suggestions refreshes ghost candidates without confirming them', async () => {
    const user = userEvent.setup();
    render(<App />);

    const ghost = screen.getByLabelText('競合を考える AI提案');
    await user.click(within(ghost).getByRole('button', { name: '消す' }));
    expect(screen.queryByLabelText('競合を考える AI提案')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '送信' }));

    expect(await screen.findByLabelText('顧客セグメント AI提案')).toBeInTheDocument();
    expect(screen.getByText('ゴースト候補を更新しました。採用するまで正式ノードではありません。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /顧客セグメント/ })).not.toBeInTheDocument();
  });

  test('selecting a prompt chip changes the next ghost refresh action', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'MVPを小さくする' }));
    expect(screen.getByRole('button', { name: 'MVPを小さくする' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/AIに依頼：社内FAQ AIで最小MVPに絞って/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '送信' }));

    expect(await screen.findByLabelText('手動で代替 AI提案')).toBeInTheDocument();
    expect(screen.queryByLabelText('顧客セグメント AI提案')).not.toBeInTheDocument();
  });

  test('expands the next validation action into a local interview plan', async () => {
    const user = userEvent.setup();
    render(<App />);

    const nextAction = screen.getByRole('button', { name: /5社ヒアリング案を作る/ });
    expect(nextAction).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('30分で確認する質問')).not.toBeInTheDocument();

    await user.click(nextAction);

    expect(nextAction).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('30分で確認する質問')).toBeInTheDocument();
    expect(screen.getByText('成功条件')).toBeInTheDocument();
    expect(screen.getByText(/これはローカルの検証メモで、参加者記録ではありません。/)).toBeInTheDocument();
  });

  test('closes the local validation plan when selecting another node', async () => {
    const user = userEvent.setup();
    render(<App />);

    const nextAction = screen.getByRole('button', { name: /5社ヒアリング案を作る/ });
    await user.click(nextAction);
    expect(nextAction).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('30分で確認する質問')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /営業支援/ }));

    expect(screen.getByRole('button', { name: /5社ヒアリング案を作る/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('30分で確認する質問')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '営業支援' })).toBeInTheDocument();
  });
});
