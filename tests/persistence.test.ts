import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import {
  addRecent,
  createDesktopFileStore,
  createLocalDb,
  createLocalFileStore,
  createWebFileStore,
  DB_JOURNAL_KEY,
  DB_KEY,
  detectProjectFileStore,
  RECENTS_LIMIT,
  recentKey,
  sanitizeRecents,
  type RecentEntry,
} from '../src/persistence';

const require = createRequire(import.meta.url);

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    },
  };
}

function recent(overrides: Partial<RecentEntry> = {}): RecentEntry {
  return {
    key: recentKey('desktop', '/tmp/one.schematic.json', 'p1'),
    projectId: 'p1',
    name: 'One',
    path: '/tmp/one.schematic.json',
    openedAt: 1,
    kind: 'desktop',
    ...overrides,
  };
}

describe('local database journal', () => {
  test('a completed write leaves no journal behind', () => {
    const { map, storage } = memoryStorage();
    const db = createLocalDb(storage);
    db.write('{"projects":[]}');
    expect(db.read()).toBe('{"projects":[]}');
    expect(map.has(DB_JOURNAL_KEY)).toBe(false);
    expect(db.isClean()).toBe(true);
  });

  test('an interrupted write can be recovered from the journal', () => {
    const { map, storage } = memoryStorage();
    map.set(DB_KEY, '{"old":true}');
    map.set(DB_JOURNAL_KEY, '{"new":true}');
    const db = createLocalDb(storage);
    expect(db.read()).toBe('{"old":true}');
    expect(db.readJournal()).toBe('{"new":true}');
    expect(db.isClean()).toBe(false);
  });

  test('a corrupt primary and a valid journal recovers the newer payload', () => {
    const { map, storage } = memoryStorage();
    map.set(DB_KEY, '{not json');
    map.set(DB_JOURNAL_KEY, '{"projects":[]}');
    const db = createLocalDb(storage);
    expect(() => JSON.parse(db.read()!)).toThrow();
    expect(JSON.parse(db.readJournal()!)).toEqual({ projects: [] });
  });

  test('storage that throws does not crash the app', () => {
    const db = createLocalDb({
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    expect(db.read()).toBeNull();
    expect(() => db.write('x')).not.toThrow();
  });

  test('no storage at all is a no-op', () => {
    const db = createLocalDb(undefined);
    db.write('x');
    expect(db.read()).toBeNull();
  });
});

describe('recent files', () => {
  test('newest first, de-duplicated by key', () => {
    const first = recent();
    const second = recent({ key: recentKey('desktop', '/tmp/two.json', 'p2'), projectId: 'p2', path: '/tmp/two.json' });
    const list = addRecent(addRecent([], first), second);
    expect(list.map((entry) => entry.key)).toEqual([second.key, first.key]);
    const reopened = addRecent(list, { ...first, openedAt: 10 });
    expect(reopened).toHaveLength(2);
    expect(reopened[0].openedAt).toBe(10);
  });

  test('bounded so the menu cannot grow forever', () => {
    let list: RecentEntry[] = [];
    for (let i = 0; i < RECENTS_LIMIT + 5; i++) {
      list = addRecent(list, recent({ key: `desktop:${i}`, path: `/tmp/${i}.json` }));
    }
    expect(list).toHaveLength(RECENTS_LIMIT);
    expect(list[0].key).toBe(`desktop:${RECENTS_LIMIT + 4}`);
  });

  test('malformed stored entries are dropped', () => {
    const good = recent();
    expect(sanitizeRecents([good, { key: 1 }, null, { ...good, kind: 'network' }])).toEqual([good]);
    expect(sanitizeRecents('nope')).toEqual([]);
  });
});

describe('project file stores', () => {
  test('local-only builds report that they cannot touch files', async () => {
    const store = createLocalFileStore();
    expect(store.canOpenFiles).toBe(false);
    expect(store.canSaveFiles).toBe(false);
    expect(await store.open()).toBeNull();
    expect(await store.save({ text: 'x', suggestedName: 'x.json' })).toBeNull();
  });

  test('detection picks desktop, then web file access, then local', () => {
    expect(detectProjectFileStore(undefined).kind).toBe('local');
    expect(detectProjectFileStore({}).kind).toBe('local');
    expect(
      detectProjectFileStore({
        schematicDesktop: { desktop: true, platform: 'linux', openProjectFile: async () => ({}) },
      }).kind
    ).toBe('desktop');
    expect(
      detectProjectFileStore({ showOpenFilePicker: async () => [], showSaveFilePicker: async () => ({}) }).kind
    ).toBe('web-file');
  });

  test('desktop adapter passes text and paths across the bridge', async () => {
    const calls: Array<{ kind: string; path?: string | null; text?: string }> = [];
    const store = createDesktopFileStore({
      desktop: true,
      platform: 'linux',
      openProjectFile: async (path) => {
        calls.push({ kind: 'open', path });
        return { path: '/tmp/p.schematic.json', text: '{"hello":true}' };
      },
      saveProjectFile: async (text, path) => {
        calls.push({ kind: 'save', text, path });
        return { path: path ?? '/tmp/new.schematic.json' };
      },
    });
    expect(store.canOpenFiles).toBe(true);
    expect(await store.open()).toEqual({ text: '{"hello":true}', path: '/tmp/p.schematic.json' });
    expect(await store.save({ text: '{}', suggestedName: 'x.json' })).toEqual({ path: '/tmp/new.schematic.json' });
    expect(calls).toEqual([
      { kind: 'open', path: null },
      { kind: 'save', text: '{}', path: null },
    ]);
  });

  test('desktop adapter treats a cancel as no change and surfaces errors', async () => {
    const store = createDesktopFileStore({
      desktop: true,
      platform: 'linux',
      openProjectFile: async () => ({ canceled: true }),
      saveProjectFile: async () => ({ canceled: false, error: 'disk full' }),
    });
    expect(await store.open()).toBeNull();
    await expect(store.save({ text: '{}', suggestedName: 'x.json' })).rejects.toThrow('disk full');
  });

  test('web adapter reads and writes through File System Access handles', async () => {
    let written = '';
    const store = createWebFileStore({
      showOpenFilePicker: async () => [{ name: 'picked.json', getFile: async () => ({ text: async () => '{"ok":1}' }) }],
      showSaveFilePicker: async (options) => {
        expect((options as { suggestedName?: string }).suggestedName).toBe('x.json');
        return {
          name: 'x.json',
          createWritable: async () => ({
            write: async (data: string) => {
              written = data;
            },
            close: async () => undefined,
          }),
        };
      },
    });
    expect(await store.open()).toEqual({ text: '{"ok":1}', path: 'picked.json' });
    expect(await store.save({ text: '{"saved":1}', suggestedName: 'x.json' })).toEqual({ path: 'x.json' });
    expect(written).toBe('{"saved":1}');
  });

  test('web adapter treats the picker abort as a cancel', async () => {
    const abort = Object.assign(new Error('cancelled'), { name: 'AbortError' });
    const store = createWebFileStore({
      showOpenFilePicker: async () => {
        throw abort;
      },
      showSaveFilePicker: async () => {
        throw abort;
      },
    });
    expect(await store.open()).toBeNull();
    expect(await store.save({ text: '{}', suggestedName: 'x.json' })).toBeNull();
  });
});

describe('desktop file helpers', () => {
  const { readProjectFile, writeProjectFile } = require('../desktop/projectFiles.cjs') as {
    readProjectFile: (path: string) => Promise<string>;
    writeProjectFile: (path: string, text: string) => Promise<string>;
  };

  test('a saved project reads back byte-for-byte', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'schematic-test-'));
    try {
      const file = join(dir, 'project.schematic.json');
      const text = '{\n  "schemaVersion": 1\n}\n';
      const written = await writeProjectFile(file, text);
      expect(written).toBe(file);
      expect(await readProjectFile(file)).toBe(text);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('relative and empty paths are rejected', async () => {
    await expect(readProjectFile('relative.json')).rejects.toThrow('absolute');
    await expect(readProjectFile('')).rejects.toThrow('No project path');
    await expect(writeProjectFile('/tmp/x.json', 42 as unknown as string)).rejects.toThrow('No project data');
  });
});
