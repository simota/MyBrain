import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, test } from 'vitest';
import { useTheme } from './useTheme';
import { DEFAULT_THEME, THEME_STORAGE_KEY } from './themes';

describe('useTheme', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('initialises to the default theme when nothing is stored', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe(DEFAULT_THEME);
  });

  test('persists the selected theme to localStorage', () => {
    const { result } = renderHook(() => useTheme());

    act(() => {
      result.current.setTheme('ocean');
    });

    expect(result.current.theme).toBe('ocean');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('ocean');
  });

  test('restores a previously stored theme across a fresh mount (reload)', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('dark');
  });

  test('falls back to the default theme for a corrupt or unknown stored value', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'neon');
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe(DEFAULT_THEME);
  });
});
