import { useState } from 'react';
import { DEFAULT_THEME, isThemeId, THEME_STORAGE_KEY, type ThemeId } from './themes';

function readStoredTheme(): ThemeId {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeId(stored) ? stored : DEFAULT_THEME;
  } catch {
    // localStorage can be unavailable (private mode / disabled) — fall back to the default.
    return DEFAULT_THEME;
  }
}

// Selected colour theme, persisted across reloads in localStorage.
export function useTheme() {
  const [theme, setThemeState] = useState<ThemeId>(readStoredTheme);

  const setTheme = (next: ThemeId) => {
    setThemeState(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Storage unavailable — keep the choice in memory for this session only.
    }
  };

  return { theme, setTheme };
}
