import type { AddonLanguage, AddonTheme, InstalledAddon } from './types';

const languages = new Map<string, AddonLanguage>();
const themes = new Map<string, AddonTheme>();
const installed: InstalledAddon[] = [];

export function addonLanguage(id: string): AddonLanguage | undefined {
  return languages.get(id);
}

export function addonLanguages(): AddonLanguage[] {
  return [...languages.values()];
}

export function addonTheme(id: string): AddonTheme | undefined {
  return themes.get(id);
}

export function addonThemes(): AddonTheme[] {
  return [...themes.values()];
}

export function installedAddons(): InstalledAddon[] {
  return [...installed];
}

/** Commit a fully validated addon. Called by the loader, never by addons. */
export function commitAddon(addon: InstalledAddon): void {
  for (const language of addon.languages) languages.set(language.id, language);
  for (const theme of addon.themes) themes.set(theme.id, theme);
  installed.push(addon);
}

/** Test-only: clear the runtime registry between cases. */
export function resetAddonRegistry(): void {
  languages.clear();
  themes.clear();
  installed.length = 0;
}

export function addonForLanguage(id: string): InstalledAddon | undefined {
  return installed.find((addon) => addon.languages.some((language) => language.id === id));
}

export function addonForTheme(id: string): InstalledAddon | undefined {
  return installed.find((addon) => addon.themes.some((theme) => theme.id === id));
}
