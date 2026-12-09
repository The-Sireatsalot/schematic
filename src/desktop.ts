export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'unavailable'
  | 'error';

export interface UpdateStatus {
  status: UpdatePhase;
  current?: string;
  version?: string | null;
  percent?: number;
  message?: string;
  manual?: boolean;
  pendingDownload?: boolean;
}

export interface DesktopBridge {
  desktop: true;
  platform: string;
  electron: string;
  version: string | null;
  updates?: {
    check: () => Promise<UpdateStatus>;
    status: () => Promise<UpdateStatus>;
    download: () => Promise<UpdateStatus>;
    install: () => Promise<UpdateStatus>;
    onStatus: (callback: (status: UpdateStatus) => void) => void;
    offStatus: () => void;
  };
}

declare global {
  interface Window {
    schematicDesktop?: DesktopBridge;
  }
}

export function desktopBridge(): DesktopBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.schematicDesktop;
}

/** Version of the running build; the browser build has no native version. */
export function appVersion(): string {
  return desktopBridge()?.version ?? '0.1.0';
}
