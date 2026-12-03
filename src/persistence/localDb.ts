/**
 * The local working database.
 *
 * Writes are journalled: the payload is written to a pending key, then to the
 * primary key, then the pending key is cleared. If the app dies between those
 * steps the next start finds the pending payload and recovers instead of
 * silently falling back to an older database (or to the seed project).
 */

export const DB_KEY = 'schematic.db.v1';
export const DB_JOURNAL_KEY = 'schematic.db.v1.pending';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LocalDb {
  /** The committed database, or null when nothing was ever written. */
  read(): string | null;
  /** The journalled payload of a write that may not have completed. */
  readJournal(): string | null;
  /** True when the last write completed and no journal is left behind. */
  isClean(): boolean;
  write(text: string): void;
  clear(): void;
}

export function createLocalDb(storage: StorageLike | null | undefined): LocalDb {
  const safe = (fn: () => void) => {
    try {
      fn();
    } catch {
      // Storage can be full or blocked; the app keeps running for this session.
    }
  };
  const get = (key: string): string | null => {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  return {
    read: () => get(DB_KEY),
    readJournal: () => get(DB_JOURNAL_KEY),
    isClean: () => get(DB_JOURNAL_KEY) === null,
    write: (text: string) => {
      if (!storage) return;
      safe(() => storage.setItem(DB_JOURNAL_KEY, text));
      safe(() => storage.setItem(DB_KEY, text));
      safe(() => storage.removeItem(DB_JOURNAL_KEY));
    },
    clear: () => {
      if (!storage) return;
      safe(() => storage.removeItem(DB_KEY));
      safe(() => storage.removeItem(DB_JOURNAL_KEY));
    },
  };
}
