import { describe, expect, test } from 'vitest';
import { commentTimeLabel, localMinuteLabel } from './commentTime';

describe('comment time', () => {
  test('shows the written moment in the reader\'s time zone, not the stored UTC label', () => {
    const createdAt = '2026-12-16T09:31:00.000Z';
    expect(commentTimeLabel({ createdAt, createdAtLabel: '2026-12-16 09:31' })).toBe(localMinuteLabel(new Date(createdAt)));
    expect(localMinuteLabel(new Date(2026, 0, 2, 3, 4))).toBe('2026-01-02 03:04');
  });

  test('keeps a free-form label it cannot read as a time', () => {
    expect(commentTimeLabel({ createdAtLabel: 'たった今' })).toBe('たった今');
  });
});
