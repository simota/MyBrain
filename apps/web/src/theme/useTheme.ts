import { useState } from 'react';
import { DEFAULT_THEME, THEME_STORAGE_KEY, isThemeId, type ThemeId } from './themes';

// Selected colour theme persists across reloads via localStorage. Product map data is persisted
// separately through the DB layer.
function readStoredTheme(): ThemeId {
  if (typeof localStorage === 'undefined') return DEFAULT_THEME;
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  return isThemeId(stored) ? stored : DEFAULT_THEME;
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeId>(readStoredTheme);

  const setTheme = (next: ThemeId) => {
    setThemeState(next);
    if (typeof localStorage !== 'undefined') localStorage.setItem(THEME_STORAGE_KEY, next);
  };

  return { theme, setTheme };
}
