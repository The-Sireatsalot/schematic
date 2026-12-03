import type { OpenedProjectFile, ProjectFileStore, SaveRequest, SavedProjectFile } from './types';

interface PickedFileHandle {
  name?: string;
  getFile(): Promise<{ text(): Promise<string> }>;
}

interface WritableStream {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

interface SaveFileHandle {
  name?: string;
  createWritable(): Promise<WritableStream>;
}

interface FilePickerWindow {
  showOpenFilePicker?: (options?: unknown) => Promise<PickedFileHandle[]>;
  showSaveFilePicker?: (options?: unknown) => Promise<SaveFileHandle>;
}

const PICKER_TYPES = [
  {
    description: 'Schematic project',
    accept: { 'application/json': ['.json', '.schematic.json'] },
  },
];

export function supportsWebFileAccess(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const win = target as FilePickerWindow;
  return typeof win.showOpenFilePicker === 'function' || typeof win.showSaveFilePicker === 'function';
}

/**
 * Web file access uses the File System Access API. Where it is unavailable the
 * store reports that it cannot open/save files and the UI keeps the ordinary
 * import/export path instead of pretending a picker exists.
 */
export function createWebFileStore(target: FilePickerWindow): ProjectFileStore {
  const canOpen = typeof target.showOpenFilePicker === 'function';
  const canSave = typeof target.showSaveFilePicker === 'function';
  return {
    kind: 'web-file',
    label: 'File',
    canOpenFiles: canOpen,
    canSaveFiles: canSave,
    async open(): Promise<OpenedProjectFile | null> {
      if (!canOpen) return null;
      try {
        const handles = await target.showOpenFilePicker!({ multiple: false, types: PICKER_TYPES });
        const handle = handles?.[0];
        if (!handle) return null;
        const file = await handle.getFile();
        return { text: await file.text(), path: handle.name ?? null };
      } catch (error) {
        if (isAbort(error)) return null;
        throw error;
      }
    },
    async save(request: SaveRequest): Promise<SavedProjectFile | null> {
      if (!canSave) return null;
      try {
        const handle = await target.showSaveFilePicker!({
          suggestedName: request.suggestedName,
          types: PICKER_TYPES,
        });
        const writable = await handle.createWritable();
        await writable.write(request.text);
        await writable.close();
        return { path: handle.name ?? request.suggestedName };
      } catch (error) {
        if (isAbort(error)) return null;
        throw error;
      }
    },
  };
}

function isAbort(error: unknown): boolean {
  return Boolean(error) && typeof error === 'object' && (error as { name?: string }).name === 'AbortError';
}
