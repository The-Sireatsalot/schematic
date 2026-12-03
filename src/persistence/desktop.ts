import type { OpenedProjectFile, ProjectFileStore, SaveRequest, SavedProjectFile } from './types';

export interface DesktopOpenResult {
  canceled?: boolean;
  path?: string;
  text?: string;
  error?: string;
}

export interface DesktopSaveResult {
  canceled?: boolean;
  path?: string;
  error?: string;
}

/** The bridge exposed by desktop/preload.cjs; absent in a browser tab. */
export interface DesktopBridge {
  desktop: true;
  platform: string;
  electron?: string;
  openProjectFile?: (path?: string | null) => Promise<DesktopOpenResult>;
  saveProjectFile?: (text: string, path?: string | null) => Promise<DesktopSaveResult>;
}

export function hasDesktopBridge(value: unknown): value is DesktopBridge {
  return Boolean(value) && typeof value === 'object' && (value as DesktopBridge).desktop === true;
}

/**
 * Desktop file access goes through IPC: the main process owns the native
 * dialogs and the filesystem, the renderer only sees text and a path.
 */
export function createDesktopFileStore(bridge: DesktopBridge): ProjectFileStore {
  const canOpen = typeof bridge.openProjectFile === 'function';
  const canSave = typeof bridge.saveProjectFile === 'function';
  return {
    kind: 'desktop',
    label: 'Desktop',
    canOpenFiles: canOpen,
    canSaveFiles: canSave,
    async open(path: string | null = null): Promise<OpenedProjectFile | null> {
      if (!canOpen) return null;
      const result = await bridge.openProjectFile!(path);
      if (result.canceled) return null;
      if (result.error) throw new Error(result.error);
      if (typeof result.text !== 'string') throw new Error('The desktop shell returned no project data.');
      return { text: result.text, path: result.path ?? path ?? null };
    },
    async save(request: SaveRequest): Promise<SavedProjectFile | null> {
      if (!canSave) return null;
      const result = await bridge.saveProjectFile!(request.text, request.path ?? null);
      if (result.canceled) return null;
      if (result.error) throw new Error(result.error);
      return { path: result.path ?? request.path ?? null };
    },
  };
}
