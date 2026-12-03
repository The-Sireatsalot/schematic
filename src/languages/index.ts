import { LANGUAGES, type LanguageId, type LanguageInfo } from '../types';
import type { Program } from '../compiler/ir';
import type { Emitter } from '../compiler/emitterBase';
import { addonForLanguage, addonLanguage, addonLanguages } from '../addons/state';
import type { AddonLanguageCapabilities } from '../addons/types';
import { PythonEmitter } from './python/emitter';
import { JsEmitter } from './javascript/emitter';
import { TsEmitter } from './typescript/emitter';
import { CSharpEmitter } from './csharp/emitter';
import { JavaEmitter } from './java/emitter';
import { CppEmitter } from './cpp/emitter';
import { GoEmitter } from './go/emitter';
import { RustEmitter } from './rust/emitter';

/**
 * What a target can express, declared next to its emitter and consumed by the
 * generated capability docs and the settings UI. Adding a target means adding a
 * module here, not another branch in the compiler.
 */
export interface LanguageCapabilities {
  /** Built-in targets are importable; addon targets may be emit-only. */
  importable: boolean;
  lists: boolean;
  forEach: boolean;
  breakContinue: boolean;
  /** Directives this target can keep verbatim (`import`, `#include`, …). */
  directives: string[];
  /** Prints/concat of booleans needs the generated text helper. */
  boolTextHelper: boolean;
  notes: string;
}

export interface LanguageModule {
  id: LanguageId;
  label: string;
  emitter: Emitter;
  capabilities: LanguageCapabilities;
}

const MODULES: Record<LanguageId, LanguageModule> = {
  python: {
    id: 'python',
    label: 'Python',
    emitter: new PythonEmitter(),
    capabilities: {
      importable: true,
      lists: true,
      forEach: true,
      breakContinue: true,
      directives: ['import', 'from'],
      boolTextHelper: true,
      notes: 'Division and modulo are rewritten to truncate toward zero.',
    },
  },
  javascript: {
    id: 'javascript',
    label: 'JavaScript',
    emitter: new JsEmitter(),
    capabilities: {
      importable: true,
      lists: true,
      forEach: true,
      breakContinue: true,
      directives: ['import'],
      boolTextHelper: false,
      notes: 'Runs directly on Node; no build step is needed.',
    },
  },
  typescript: {
    id: 'typescript',
    label: 'TypeScript',
    emitter: new TsEmitter(),
    capabilities: {
      importable: true,
      lists: true,
      forEach: true,
      breakContinue: true,
      directives: ['import'],
      boolTextHelper: false,
      notes: 'Shares the JavaScript emitter and adds type annotations.',
    },
  },
  csharp: {
    id: 'csharp',
    label: 'C#',
    emitter: new CSharpEmitter(),
    capabilities: {
      importable: true,
      lists: true,
      forEach: true,
      breakContinue: true,
      directives: ['using'],
      boolTextHelper: true,
      notes: 'Top-level statements target a modern .NET SDK.',
    },
  },
  java: {
    id: 'java',
    label: 'Java',
    emitter: new JavaEmitter(),
    capabilities: {
      importable: true,
      lists: true,
      forEach: true,
      breakContinue: true,
      directives: ['import'],
      boolTextHelper: false,
      notes: 'List literals use List.of, so Java 9 or newer is required.',
    },
  },
  cpp: {
    id: 'cpp',
    label: 'C++',
    emitter: new CppEmitter(),
    capabilities: {
      importable: true,
      lists: true,
      forEach: true,
      breakContinue: true,
      directives: ['#include'],
      boolTextHelper: true,
      notes: 'Builds with a C++17 compiler and no extra flags.',
    },
  },
  go: {
    id: 'go',
    label: 'Go',
    emitter: new GoEmitter(),
    capabilities: {
      importable: true,
      lists: true,
      forEach: true,
      breakContinue: true,
      directives: ['import'],
      boolTextHelper: false,
      notes: 'Unused imports are avoided so the file builds as written.',
    },
  },
  rust: {
    id: 'rust',
    label: 'Rust',
    emitter: new RustEmitter(),
    capabilities: {
      importable: true,
      lists: true,
      forEach: true,
      breakContinue: true,
      directives: ['use'],
      boolTextHelper: false,
      notes: 'Lists are Vec<i32>; for-each clones the vector.',
    },
  },
};

function builtinModule(id: string): LanguageModule | undefined {
  return Object.hasOwn(MODULES, id) ? MODULES[id as LanguageId] : undefined;
}

function builtinInfo(id: string): LanguageInfo | undefined {
  return Object.hasOwn(LANGUAGES, id) ? LANGUAGES[id as LanguageId] : undefined;
}

export function getEmitter(language: LanguageId): Emitter {
  return MODULES[language].emitter;
}

export function getLanguageModule(language: LanguageId): LanguageModule {
  return MODULES[language];
}

export function languageModules(): LanguageModule[] {
  return Object.values(MODULES);
}

/** Info for an addon language, in the same shape as a built-in one. */
export function addonLanguageInfo(id: string): LanguageInfo | null {
  const language = addonLanguage(id);
  if (!language) return null;
  return {
    id: language.id,
    label: language.label,
    filename: language.filename,
    extension: language.extension,
    color: language.color,
  };
}

/**
 * Resolve any target id — built-in or addon — to the info the UI renders. An
 * unknown id (only possible from a hand-edited project file) gets a neutral
 * fallback so the app can still show and repair the project.
 */
export function languageInfo(id: string): LanguageInfo {
  const builtin = builtinInfo(id);
  if (builtin) return builtin;
  return addonLanguageInfo(id) ?? { id, label: id, filename: `main.${id}`, extension: id, color: '#8a93a0' };
}

export function allLanguageInfos(): LanguageInfo[] {
  return [...Object.values(LANGUAGES), ...addonLanguages().map((language) => addonLanguageInfo(language.id)!)];
}

export function isKnownLanguage(id: unknown): id is string {
  return typeof id === 'string' && (Boolean(builtinModule(id)) || Boolean(addonLanguage(id)));
}

export function languageCapabilities(id: string): LanguageCapabilities | AddonLanguageCapabilities | null {
  const builtin = builtinModule(id);
  if (builtin) return builtin.capabilities;
  return addonLanguage(id)?.capabilities ?? null;
}

export function isImportableLanguage(id: string): boolean {
  return languageCapabilities(id)?.importable === true;
}

/**
 * Emit source for any registered target. Built-ins go through their emitter;
 * addons receive the same plain Program and return a string. Unknown targets
 * throw, and the compiler turns that into a diagnostic.
 */
export function emitProgramFor(language: string, program: Program, directives: string[]): string {
  const builtin = builtinModule(language);
  if (builtin) return builtin.emitter.emitProgram(program, directives);
  const addon = addonLanguage(language);
  if (addon) return addon.emit(program, directives);
  throw new Error(`Unknown target language: ${language}`);
}

/** Targets offered by the picker, honouring hidden targets and disabled addons. */
export function availableLanguageInfos(
  disabledLanguages: string[],
  disabledAddons: string[],
  keep?: string
): LanguageInfo[] {
  return allLanguageInfos().filter(
    (info) =>
      info.id === keep ||
      (!disabledLanguages.includes(info.id) &&
        !disabledAddons.includes(addonForLanguage(info.id)?.manifest.id ?? ''))
  );
}
