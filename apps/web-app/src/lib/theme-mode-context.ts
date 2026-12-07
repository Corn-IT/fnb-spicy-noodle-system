import { createContext } from 'react';

import type { ResolvedThemeMode } from '@/hooks/use-system-theme';

export const ThemeModeContext = createContext<ResolvedThemeMode>('light');
