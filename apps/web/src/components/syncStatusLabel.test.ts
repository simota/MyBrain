import { describe, expect, test } from 'vitest';
import { syncStatusLabel } from './syncStatusLabel';

describe('syncStatusLabel', () => {
  test('names the in-flight save the same way on the list (syncing) and in the workspace (saving)', () => {
    expect(syncStatusLabel('syncing')).toBe(syncStatusLabel('saving'));
  });

  test('gives every state a distinct non-empty label otherwise', () => {
    const states = ['idle', 'saving', 'synced', 'conflict', 'failed', 'unconfigured', 'invalid', 'too_large'] as const;
    const labels = states.map(syncStatusLabel);
    expect(labels.every((label) => label.length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(states.length);
  });
});
