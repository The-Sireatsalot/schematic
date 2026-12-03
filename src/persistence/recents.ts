import type { RecentEntry, StoreKind } from './types';

export const RECENTS_LIMIT = 8;

const KINDS: StoreKind[] = ['local', 'desktop', 'web-file'];

export function isRecentEntry(value: unknown): value is RecentEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.key === 'string' &&
    entry.key.length > 0 &&
    typeof entry.projectId === 'string' &&
    typeof entry.name === 'string' &&
    (entry.path === null || typeof entry.path === 'string') &&
    typeof entry.openedAt === 'number' &&
    Number.isFinite(entry.openedAt) &&
    typeof entry.kind === 'string' &&
    KINDS.includes(entry.kind as StoreKind)
  );
}

/** Newest first, one entry per file, bounded so the menu cannot grow forever. */
export function addRecent(list: RecentEntry[], entry: RecentEntry, limit = RECENTS_LIMIT): RecentEntry[] {
  const rest = list.filter((item) => item.key !== entry.key);
  return [entry, ...rest].slice(0, limit);
}

export function recentKey(kind: StoreKind, path: string | null, projectId: string): string {
  return `${kind}:${path ?? projectId}`;
}

/** Drop entries whose data no longer parses; used when loading the database. */
export function sanitizeRecents(value: unknown): RecentEntry[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecentEntry).slice(0, RECENTS_LIMIT);
}
