import type { AddonTheme } from './types';

export interface ThemeTarget {
  style: {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): void;
  };
}

let applied: string[] = [];

function defaultTarget(): ThemeTarget | null {
  if (typeof document === 'undefined') return null;
  return document.documentElement as unknown as ThemeTarget;
}

/**
 * Apply (or clear) a theme by setting CSS custom properties on the document
 * root. Variables from the previous theme are removed first, so switching back
 * to the default restores the stylesheet exactly.
 */
export function applyTheme(theme: AddonTheme | null, target: ThemeTarget | null = defaultTarget()): string[] {
  if (!target) return [];
  for (const name of applied) target.style.removeProperty(name);
  applied = [];
  if (!theme) return [];
  for (const [name, value] of Object.entries(theme.colors)) {
    target.style.setProperty(name, value);
    applied.push(name);
  }
  return [...applied];
}

/** Test-only: forget which variables were applied. */
export function resetAppliedTheme(): void {
  applied = [];
}
