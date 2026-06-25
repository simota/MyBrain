import { useState } from 'react';
import { DEFAULT_THEME, type ThemeId } from './themes';

// Selected colour theme is session-only. Product data is persisted through the DB layer.
export function useTheme() {
  const [theme, setThemeState] = useState<ThemeId>(DEFAULT_THEME);

  const setTheme = (next: ThemeId) => {
    setThemeState(next);
  };

  return { theme, setTheme };
}
