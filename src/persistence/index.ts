import type { ProjectFileStore } from './types';
import { createDesktopFileStore, hasDesktopBridge } from './desktop';
import { createWebFileStore, supportsWebFileAccess } from './web';

/** A store with no file access: projects live only in this browser profile. */
export function createLocalFileStore(): ProjectFileStore {
  return {
    kind: 'local',
    label: 'This browser',
    canOpenFiles: false,
    canSaveFiles: false,
    async open() {
      return null;
    },
    async save() {
      return null;
    },
  };
}

/**
 * Pick the best available project file store: the desktop shell if present,
 * then the File System Access API, then none (local-only persistence).
 */
export function detectProjectFileStore(target?: unknown): ProjectFileStore {
  const win =
    target ??
    (typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : undefined);
  if (!win || typeof win !== 'object') return createLocalFileStore();
  const record = win as Record<string, unknown>;
  const bridge = record.schematicDesktop;
  if (hasDesktopBridge(bridge)) return createDesktopFileStore(bridge);
  if (supportsWebFileAccess(record)) return createWebFileStore(record as never);
  return createLocalFileStore();
}

export * from './types';
export { addRecent, isRecentEntry, recentKey, sanitizeRecents, RECENTS_LIMIT } from './recents';
export { createDesktopFileStore, hasDesktopBridge } from './desktop';
export { createWebFileStore, supportsWebFileAccess } from './web';
export { createLocalDb, DB_KEY, DB_JOURNAL_KEY } from './localDb';
export type { LocalDb, StorageLike } from './localDb';
