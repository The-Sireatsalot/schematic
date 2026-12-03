import type { Program } from '../compiler/ir';

/** Capability flags an addon language declares, mirroring the built-in ones. */
export interface AddonLanguageCapabilities {
  /** Whether the importer can read this target. Addon languages may not be importable. */
  importable: boolean;
  lists: boolean;
  forEach: boolean;
  breakContinue: boolean;
  directives: string[];
  notes: string;
}

export interface AddonLanguage {
  id: string;
  label: string;
  filename: string;
  extension: string;
  color: string;
  capabilities: AddonLanguageCapabilities;
  /** Pure printer: same Program in, same source out. */
  emit(program: Program, directives: string[]): string;
}

export interface AddonTheme {
  id: string;
  label: string;
  description?: string;
  /** CSS custom properties, for example `{ '--accent': '#f2704a' }`. */
  colors: Record<string, string>;
}

export interface AddonManifest {
  apiVersion: 1;
  id: string;
  name: string;
  version: string;
  description?: string;
  /** Entry module, relative to the addon directory. */
  main?: string;
  contributes?: {
    languages?: string[];
    themes?: string[];
  };
}

export interface AddonApi {
  registerLanguage(language: AddonLanguage): void;
  registerTheme(theme: AddonTheme): void;
}

export type AddonActivate = (api: AddonApi) => void;

export interface InstalledAddon {
  manifest: AddonManifest;
  languages: AddonLanguage[];
  themes: AddonTheme[];
}

export class AddonError extends Error {
  readonly issues: string[];
  constructor(id: string, issues: string[]) {
    super(`Addon ${id} could not be loaded: ${issues.join('; ')}`);
    this.name = 'AddonError';
    this.issues = issues;
  }
}
