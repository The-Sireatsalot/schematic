import { describe, expect, test } from 'bun:test';
import { LANGUAGE_IDS, LANGUAGES, type LanguageId } from '../src/types';
import { getEmitter, languageModules } from '../src/languages';
import {
  isNodeTypeEnabled,
  NODE_DEFS,
  NODE_PACKS,
  NODE_PACK_BY_TYPE,
  paletteGroups,
  PALETTE_GROUPS,
  PALETTE_TYPES,
} from '../src/nodes';
import { CAPABILITIES_DOC_PATH, renderCapabilitiesDoc } from '../src/languages/capabilities';

describe('language registry', () => {
  test('every target has exactly one module and emitter', () => {
    expect(languageModules()).toHaveLength(LANGUAGE_IDS.length);
    for (const id of LANGUAGE_IDS) {
      const module = languageModules().find((entry) => entry.id === id)!;
      expect(module, id).toBeDefined();
      expect(module.label).toBe(LANGUAGES[id].label);
      expect(module.emitter.id).toBe(id);
      expect(module.emitter.filename).toBe(LANGUAGES[id].filename);
      expect(getEmitter(id)).toBe(module.emitter);
    }
  });

  test('capability flags match the subset the emitters share', () => {
    for (const module of languageModules()) {
      expect(module.capabilities.lists, module.id).toBe(true);
      expect(module.capabilities.forEach, module.id).toBe(true);
      expect(module.capabilities.breakContinue, module.id).toBe(true);
      expect(module.capabilities.directives.length, module.id).toBeGreaterThan(0);
      expect(module.capabilities.notes.length, module.id).toBeGreaterThan(0);
    }
    expect(languageModules().filter((module) => module.capabilities.boolTextHelper).map((module) => module.id).sort()).toEqual([
      'cpp',
      'csharp',
      'python',
    ]);
  });
});

describe('node packs', () => {
  test('every node type belongs to exactly one pack', () => {
    const seen = new Map<string, string>();
    for (const pack of NODE_PACKS) {
      for (const [type, def] of Object.entries(pack.nodes)) {
        expect(def.type).toBe(type as never);
        expect(seen.has(type), `${type} in ${pack.id} and ${seen.get(type)}`).toBe(false);
        seen.set(type, pack.id);
      }
    }
    expect([...seen.keys()].sort()).toEqual(Object.keys(NODE_DEFS).sort());
    expect(NODE_PACK_BY_TYPE).toEqual(Object.fromEntries(seen));
    expect(NODE_DEFS.branch.category).toBe('Flow Control');
  });

  test('palette groups follow the registry and drop disabled packs', () => {
    expect(paletteGroups([])).toEqual(PALETTE_GROUPS);
    expect(PALETTE_TYPES.length).toBeGreaterThan(0);
    const withoutLists = paletteGroups(['lists']);
    expect(withoutLists.some((group) => group.category === 'Lists')).toBe(false);
    expect(withoutLists.flatMap((group) => group.types)).not.toContain('listLiteral');
    expect(withoutLists.flatMap((group) => group.types)).toContain('print');
    expect(isNodeTypeEnabled('listLiteral', ['lists'])).toBe(false);
    expect(isNodeTypeEnabled('print', ['lists'])).toBe(true);
  });

  test('the events pack is not a palette group', () => {
    expect(NODE_PACKS.find((pack) => pack.id === 'events')?.inPalette).toBe(false);
    expect(PALETTE_TYPES).not.toContain('onStart');
    expect(PALETTE_TYPES).not.toContain('functionEntry');
  });
});

describe('generated capabilities doc', () => {
  test('lists every target and pack, and points at the generator', () => {
    const doc = renderCapabilitiesDoc();
    expect(CAPABILITIES_DOC_PATH).toBe('docs/capabilities.md');
    expect(doc).toContain('bun run docs');
    for (const id of LANGUAGE_IDS) expect(doc).toContain(LANGUAGES[id].label);
    for (const pack of NODE_PACKS) expect(doc).toContain(`| ${pack.label} |`);
    expect(doc).toContain('Go and Rust report as skipped');
    expect(doc).toContain('C#, Java and C++ are proven by byte-identical');
    expect(doc).toContain('Electron open/save/reopen pass needs a display');
  });
});
