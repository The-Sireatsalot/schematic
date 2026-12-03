import lispLiteManifest from '../../addons/lisp-lite/addon.json';
import { activate as activateLispLite } from '../../addons/lisp-lite';
import emberManifest from '../../addons/ember-theme/addon.json';
import { activate as activateEmber } from '../../addons/ember-theme';
import { loadAddon } from './loader';
import type { InstalledAddon } from './types';

/**
 * Addons shipped with the app. v1 addons are trusted code that is bundled at
 * build time; the loader validates the manifest and every contribution before
 * anything is registered. Remote installation is deliberately not part of v1.
 */
export const INSTALLED_ADDONS: InstalledAddon[] = [
  loadAddon(lispLiteManifest, activateLispLite),
  loadAddon(emberManifest, activateEmber),
];
