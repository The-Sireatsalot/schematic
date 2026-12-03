import { describe, expect, test } from 'bun:test';
import { compileProject } from '../src/compiler/compileGraph';
import { importSource } from '../src/compiler/importProgram';
import { CAPABILITIES_DOC_PATH, renderCapabilitiesDoc } from '../src/languages/capabilities';
import {
  addonLanguages,
  addonTheme,
  addonThemes,
  installedAddons,
} from '../src/addons/state';
import { loadAddon, validateManifest } from '../src/addons/loader';
import { AddonError } from '../src/addons/types';
import { applyTheme, resetAppliedTheme } from '../src/addons/theme';
import {
  allLanguageInfos,
  availableLanguageInfos,
  isImportableLanguage,
  isKnownLanguage,
  languageInfo,
} from '../src/languages';
import type { Project } from '../src/types';

const SOURCE = `def main() -> None:
    total: int = 0
    for i in range(1, 4):
        total = total + i
    if total > 5:
        print("big")
    else:
        print(total)
`;

function importedProject(): Project {
  const imported = importSource(SOURCE, 'python');
  if (!imported.graphs) throw new Error(imported.issues.map((issue) => issue.message).join('; '));
  return {
    id: 'addon_fixture',
    name: 'Addon fixture',
    schemaVersion: 1,
    targetLanguage: 'python',
    directives: { python: imported.directives },
    graphs: imported.graphs,
    activeGraphId: imported.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  };
}

function expectAddonError(run: () => unknown, fragment: string) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(AddonError);
    expect((error as AddonError).issues.join(' ')).toContain(fragment);
    return;
  }
  throw new Error(`expected an AddonError mentioning ${fragment}`);
}

describe('installed reference addons', () => {
  test('both manifests load through the v1 loader', () => {
    expect(installedAddons().map((addon) => addon.manifest.id).sort()).toEqual(['ember-theme', 'lisp-lite']);
    for (const addon of installedAddons()) {
      expect(addon.manifest.apiVersion).toBe(1);
      expect(addon.languages.length + addon.themes.length).toBeGreaterThan(0);
    }
  });

  test('the addon language joins the language registry', () => {
    expect(isKnownLanguage('lisp-lite')).toBe(true);
    expect(languageInfo('lisp-lite').label).toBe('Lisp Lite');
    expect(languageInfo('lisp-lite').filename).toBe('main.lisp');
    expect(isImportableLanguage('lisp-lite')).toBe(false);
    expect(isImportableLanguage('python')).toBe(true);
    expect(allLanguageInfos().map((info) => info.id)).toContain('lisp-lite');
  });

  test('the theme addon contributes CSS custom properties', () => {
    expect(addonThemes().map((theme) => theme.id)).toContain('ember');
    expect(addonTheme('ember')?.colors['--accent']).toBe('#f2704a');
  });
});

describe('lisp-lite target', () => {
  test('emits the IR through the addon emitter', () => {
    const project = importedProject();
    const output = compileProject(project, 'lisp-lite');
    expect(output.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toHaveLength(0);
    expect(output.code).toContain('(defn main ()');
    expect(output.code).toContain('(for (i 1 4 1)');
    expect(output.code).toContain('(if');
    expect(output.code).toContain('(print');
    expect(output.code).toContain('(set! total');
  });

  test('emits header directives as comments', () => {
    const project = importedProject();
    project.directives = { ...project.directives, 'lisp-lite': ['(load "prelude")'] };
    const output = compileProject(project, 'lisp-lite');
    expect(output.code.startsWith(';; (load "prelude")\n')).toBe(true);
  });

  test('unknown targets become a diagnostic, not a crash', () => {
    const output = compileProject(importedProject(), 'missing-target');
    expect(output.diagnostics.some((diagnostic) => diagnostic.message.includes('Unknown target language'))).toBe(true);
    expect(output.code).toContain('Code generation failed');
  });
});

describe('manifest and contribution validation', () => {
  const base = {
    apiVersion: 1,
    id: 'demo-addon',
    name: 'Demo',
    version: '1.0.0',
    contributes: { themes: ['demo-theme'] },
  };

  test('accepts a well-formed manifest', () => {
    expect(validateManifest(base).id).toBe('demo-addon');
  });

  test('rejects a wrong apiVersion', () => {
    expectAddonError(() => validateManifest({ ...base, apiVersion: 2 }), 'apiVersion');
  });

  test('rejects a built-in id', () => {
    expectAddonError(() => validateManifest({ ...base, id: 'python' }), 'reserved');
  });

  test('rejects an undeclared contribution', () => {
    expectAddonError(
      () =>
        loadAddon({ ...base, contributes: { themes: [] } }, (api) =>
          api.registerTheme({ id: 'demo-theme', label: 'Demo', colors: { '--accent': '#123456' } })
        ),
      'at least one language or theme'
    );
    const manifest = { ...base, contributes: { languages: ['other'] } };
    expectAddonError(
      () =>
        loadAddon(manifest, (api) =>
          api.registerLanguage({
            id: 'demo-theme',
            label: 'Demo',
            filename: 'main.demo',
            extension: 'demo',
            color: '#123456',
            capabilities: {
              importable: false,
              lists: true,
              forEach: true,
              breakContinue: true,
              directives: [],
              notes: 'demo',
            },
            emit: () => '',
          })
        ),
      'not declared'
    );
  });

  test('rejects a duplicate contribution id', () => {
    expectAddonError(
      () =>
        loadAddon(
          { ...base, contributes: { themes: ['ember'] } },
          (api) => api.registerTheme({ id: 'ember', label: 'Again', colors: { '--accent': '#123456' } })
        ),
      'already registered'
    );
  });

  test('rejects an importable addon target in v1', () => {
    expectAddonError(
      () =>
        loadAddon({ ...base, contributes: { languages: ['demo-lang'] } }, (api) =>
          api.registerLanguage({
            id: 'demo-lang',
            label: 'Demo',
            filename: 'main.demo',
            extension: 'demo',
            color: '#123456',
            capabilities: {
              importable: true,
              lists: true,
              forEach: true,
              breakContinue: true,
              directives: [],
              notes: 'demo',
            },
            emit: () => '',
          })
        ),
      'emit-only'
    );
  });

  test('rejects an activation that throws or registers nothing', () => {
    expectAddonError(
      () =>
        loadAddon(base, () => {
          throw new Error('boom');
        }),
      'boom'
    );
    expectAddonError(() => loadAddon(base, () => undefined), 'registered nothing');
  });

  test('a failed addon leaves the registry untouched', () => {
    const languages = addonLanguages().length;
    const themes = addonThemes().length;
    try {
      loadAddon(base, () => undefined);
    } catch {
      // expected
    }
    expect(addonLanguages()).toHaveLength(languages);
    expect(addonThemes()).toHaveLength(themes);
  });

  test('a valid addon is registered atomically', () => {
    const before = installedAddons().length;
    loadAddon(base, (api) =>
      api.registerTheme({
        id: 'demo-theme',
        label: 'Demo theme',
        colors: { '--accent': '#123456', '--bg-0': '#000000' },
      })
    );
    expect(installedAddons()).toHaveLength(before + 1);
    expect(addonTheme('demo-theme')?.label).toBe('Demo theme');
  });
});

describe('theme application', () => {
  test('sets and then removes exactly the theme variables', () => {
    resetAppliedTheme();
    const applied = new Map<string, string>();
    const target = {
      style: {
        setProperty(name: string, value: string) {
          applied.set(name, value);
        },
        removeProperty(name: string) {
          applied.delete(name);
        },
      },
    };
    const theme = addonTheme('ember')!;
    const names = applyTheme(theme, target);
    expect(names).toEqual(Object.keys(theme.colors));
    expect(applied.get('--accent')).toBe('#f2704a');
    expect(applyTheme(null, target)).toEqual([]);
    expect(applied.size).toBe(0);
  });
});

describe('generated capabilities doc', () => {
  test('lists the reference addons', () => {
    expect(CAPABILITIES_DOC_PATH).toBe('docs/capabilities.md');
    const doc = renderCapabilitiesDoc();
    expect(doc).toContain('## Addons');
    expect(doc).toContain('Lisp Lite');
    expect(doc).toContain('Ember');
    expect(doc).toContain('emit-only');
  });
});

test('the picker hides a disabled addon but keeps the active target', () => {
  expect(availableLanguageInfos([], ['lisp-lite']).some((info) => info.id === 'lisp-lite')).toBe(false);
  expect(availableLanguageInfos([], []).some((info) => info.id === 'lisp-lite')).toBe(true);
  expect(availableLanguageInfos(['python'], [], 'python').some((info) => info.id === 'python')).toBe(true);
});
