import type { Project } from '../types';

/** Where the app keeps its working database and where it can open/save files. */
export type StoreKind = 'local' | 'desktop' | 'web-file';

/** A file the user opened or saved, kept so the menu can offer it again. */
export interface RecentEntry {
  /** Stable identity: `${kind}:${path ?? projectId}`. */
  key: string;
  projectId: string;
  name: string;
  /** Absolute path on disk, or the file name the browser used. */
  path: string | null;
  openedAt: number;
  kind: StoreKind;
}

export interface OpenedProjectFile {
  text: string;
  path: string | null;
}

export interface SaveRequest {
  text: string;
  path?: string | null;
  suggestedName: string;
}

export interface SavedProjectFile {
  path: string | null;
}

/**
 * The medium the app uses to put a project on disk. The working database is
 * separate: this only covers explicit open/save of `.schematic.json` files.
 */
export interface ProjectFileStore {
  kind: StoreKind;
  label: string;
  canOpenFiles: boolean;
  canSaveFiles: boolean;
  /**
   * Open a project file, either at a known path (recent files) or through the
   * platform picker. Returns null when the user cancels.
   */
  open(path?: string | null): Promise<OpenedProjectFile | null>;
  /** Save a project file, either to a known path or through the platform picker. */
  save(request: SaveRequest): Promise<SavedProjectFile | null>;
}

/** The shape written to the local database between sessions. */
export interface PersistedState {
  projects: Project[];
  activeProjectId: string;
  /** Unapplied Source text, saved so a reload cannot silently lose it. */
  sourceDraft?: string;
  sourceProjectId?: string;
  /** Most-recently opened files, newest first. */
  recents?: RecentEntry[];
  /** Last explicitly opened/saved file of the active project. */
  filePath?: string | null;
  /** Editor preferences and feature toggles that survive a reload. */
  preferences?: {
    snapToGrid?: boolean;
    showMinimap?: boolean;
    disabledPacks?: string[];
    disabledLanguages?: string[];
    disabledAddons?: string[];
    themeId?: string | null;
  };
}
