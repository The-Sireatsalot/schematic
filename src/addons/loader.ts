import { LANGUAGE_IDS } from '../types';
import { addonLanguage, addonTheme, commitAddon, installedAddons } from './state';
import {
  AddonError,
  type AddonActivate,
  type AddonApi,
  type AddonLanguage,
  type AddonManifest,
  type AddonTheme,
  type InstalledAddon,
} from './types';

const ADDON_ID = /^[a-z][a-z0-9-]{2,31}$/;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const CSS_VAR = /^--[a-z0-9-]+$/;
const CSS_COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\([0-9.,\s%]+\)|[a-z]+)$/;

/** Validate the parts of a manifest that do not depend on its code. */
export function validateManifest(value: unknown): AddonManifest {
  const issues: string[] = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AddonError('unknown', ['the manifest must be a JSON object']);
  }
  const manifest = value as Partial<AddonManifest>;
  const id = typeof manifest.id === 'string' ? manifest.id : 'unknown';
  if (manifest.apiVersion !== 1) issues.push('apiVersion must be exactly 1');
  if (typeof manifest.id !== 'string' || !ADDON_ID.test(manifest.id)) {
    issues.push('id must be lowercase letters, digits or dashes (3–32 characters)');
  }
  if (typeof manifest.name !== 'string' || !manifest.name.trim()) issues.push('name is required');
  if (typeof manifest.version !== 'string' || !VERSION.test(manifest.version)) {
    issues.push('version must look like 1.2.3');
  }
  if (typeof manifest.id === 'string' && (LANGUAGE_IDS as string[]).includes(manifest.id)) {
    issues.push(`id ${manifest.id} is reserved by a built-in target`);
  }
  const contributes = manifest.contributes;
  if (!contributes || typeof contributes !== 'object') {
    issues.push('contributes is required');
  } else {
    for (const kind of ['languages', 'themes'] as const) {
      const list = contributes[kind];
      if (list !== undefined && (!Array.isArray(list) || list.some((entry) => typeof entry !== 'string'))) {
        issues.push(`contributes.${kind} must be an array of ids`);
      }
    }
    const total = (contributes.languages?.length ?? 0) + (contributes.themes?.length ?? 0);
    if (total === 0) issues.push('an addon must contribute at least one language or theme');
  }
  if (issues.length) throw new AddonError(id, issues);
  return manifest as AddonManifest;
}

function validateLanguage(language: AddonLanguage, manifest: AddonManifest, issues: string[]) {
  const where = `language ${language.id}`;
  if (!language || typeof language !== 'object') {
    issues.push('a language contribution must be an object');
    return;
  }
  if (typeof language.id !== 'string' || !ADDON_ID.test(language.id)) {
    issues.push(`${where}: id must be lowercase letters, digits or dashes`);
    return;
  }
  if ((LANGUAGE_IDS as string[]).includes(language.id)) {
    issues.push(`${where}: the id is reserved by a built-in target`);
  }
  if (addonLanguage(language.id)) issues.push(`${where}: is already registered`);
  if (!manifest.contributes?.languages?.includes(language.id)) {
    issues.push(`${where}: is not declared in manifest.contributes.languages`);
  }
  if (typeof language.label !== 'string' || !language.label.trim()) issues.push(`${where}: label is required`);
  if (typeof language.filename !== 'string' || !language.filename.trim()) {
    issues.push(`${where}: filename is required`);
  }
  if (typeof language.extension !== 'string' || !/^[a-z0-9]+$/.test(language.extension)) {
    issues.push(`${where}: extension must be lowercase letters or digits`);
  }
  if (typeof language.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(language.color)) {
    issues.push(`${where}: color must be a 6-digit hex colour`);
  }
  if (typeof language.emit !== 'function') issues.push(`${where}: emit(program, directives) is required`);
  const capabilities = language.capabilities;
  if (!capabilities || typeof capabilities !== 'object') {
    issues.push(`${where}: capabilities is required`);
  } else {
    if (typeof capabilities.importable !== 'boolean') issues.push(`${where}: capabilities.importable is required`);
    else if (capabilities.importable) issues.push(`${where}: addon targets are emit-only in apiVersion 1`);
    if (typeof capabilities.notes !== 'string') issues.push(`${where}: capabilities.notes is required`);
    if (!Array.isArray(capabilities.directives)) issues.push(`${where}: capabilities.directives must be an array`);
  }
}

function validateTheme(theme: AddonTheme, manifest: AddonManifest, issues: string[]) {
  const where = `theme ${theme.id}`;
  if (!theme || typeof theme !== 'object') {
    issues.push('a theme contribution must be an object');
    return;
  }
  if (typeof theme.id !== 'string' || !ADDON_ID.test(theme.id)) {
    issues.push(`${where}: id must be lowercase letters, digits or dashes`);
    return;
  }
  if (addonTheme(theme.id)) issues.push(`${where}: is already registered`);
  if (!manifest.contributes?.themes?.includes(theme.id)) {
    issues.push(`${where}: is not declared in manifest.contributes.themes`);
  }
  if (typeof theme.label !== 'string' || !theme.label.trim()) issues.push(`${where}: label is required`);
  if (!theme.colors || typeof theme.colors !== 'object' || Array.isArray(theme.colors)) {
    issues.push(`${where}: colors is required`);
    return;
  }
  if (!Object.keys(theme.colors).length) issues.push(`${where}: colors must not be empty`);
  for (const [name, value] of Object.entries(theme.colors)) {
    if (!CSS_VAR.test(name)) issues.push(`${where}: ${name} is not a CSS custom property`);
    if (typeof value !== 'string' || !CSS_COLOR.test(value)) issues.push(`${where}: ${name} is not a CSS colour`);
  }
}

/**
 * Validate a manifest and its contributions, then activate the addon. Nothing is
 * registered until every contribution passes; a failed addon leaves the
 * registry untouched.
 */
export function loadAddon(manifestValue: unknown, activate: AddonActivate): InstalledAddon {
  const manifest = validateManifest(manifestValue);
  if (installedAddons().some((addon) => addon.manifest.id === manifest.id)) {
    throw new AddonError(manifest.id, ['an addon with this id is already installed']);
  }
  if (typeof activate !== 'function') throw new AddonError(manifest.id, ['the main module must export activate(api)']);

  const languages: AddonLanguage[] = [];
  const themes: AddonTheme[] = [];
  const api: AddonApi = {
    registerLanguage(language) {
      languages.push(language);
    },
    registerTheme(theme) {
      themes.push(theme);
    },
  };
  try {
    activate(api);
  } catch (error) {
    throw new AddonError(manifest.id, [
      `activate() threw: ${error instanceof Error ? error.message : String(error)}`,
    ]);
  }

  const issues: string[] = [];
  if (!languages.length && !themes.length) issues.push('activate() registered nothing');
  for (const language of languages) validateLanguage(language, manifest, issues);
  for (const theme of themes) validateTheme(theme, manifest, issues);
  if (issues.length) throw new AddonError(manifest.id, issues);

  const addon: InstalledAddon = { manifest, languages, themes };
  commitAddon(addon);
  return addon;
}
