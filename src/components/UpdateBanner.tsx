import { useEffect, useRef, useState } from 'react';
import { DownloadCloud, RotateCw, X } from 'lucide-react';
import { desktopBridge, type UpdateStatus } from '../desktop';

/** Quiet statuses fade away on their own; only the desktop can report them. */
const AUTO_HIDE = new Set<UpdateStatus['status']>(['up-to-date', 'unavailable']);

export function UpdateBanner() {
  const updates = desktopBridge()?.updates;
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [hidden, setHidden] = useState(false);
  const phaseKey = useRef<string | null>(null);

  useEffect(() => {
    if (!updates) return;
    let alive = true;
    const apply = (next: UpdateStatus) => {
      // Progress events repeat the same phase; only a new phase reopens the banner,
      // so a dismissed download stays dismissed.
      const key = `${next.status}:${next.version ?? ''}`;
      if (phaseKey.current !== key) {
        phaseKey.current = key;
        setHidden(false);
      }
      setStatus(next);
    };
    updates.onStatus((next) => {
      if (alive) apply(next);
    });
    void updates.status().then((current) => {
      if (alive) apply(current);
    });
    return () => {
      alive = false;
      updates.offStatus();
    };
  }, [updates]);

  useEffect(() => {
    if (!status || !AUTO_HIDE.has(status.status)) return;
    const timer = window.setTimeout(() => setHidden(true), 4500);
    return () => window.clearTimeout(timer);
  }, [status]);

  if (!updates || !status || hidden) return null;
  const phase = status.status;
  if (phase === 'idle' || phase === 'checking') return null;
  // Background checks (and their failures) stay silent; only a manual check speaks.
  if ((AUTO_HIDE.has(phase) || phase === 'error') && !status.manual) return null;

  const percent = Math.max(0, Math.min(100, status.percent ?? 0));
  const version = status.version ?? '';
  const retryDownload = phase === 'error' && Boolean(status.pendingDownload);
  const canCheck = (phase === 'error' && !retryDownload) || phase === 'up-to-date' || phase === 'unavailable';
  const text =
    phase === 'available'
      ? `Schematic ${version} is available.`
      : phase === 'downloading'
        ? `Downloading Schematic ${version}… ${percent}%`
        : phase === 'downloaded'
          ? `Schematic ${version} is ready. Restart to install it.`
          : (status.message ?? 'Update check finished.');

  return (
    <div className={`update-banner ${phase}`} role="status" aria-live="polite">
      <span className="update-banner-icon">{phase === 'downloaded' ? <RotateCw size={15} /> : <DownloadCloud size={15} />}</span>
      <div className="update-banner-body">
        <span className="update-banner-text">{text}</span>
        {phase === 'downloading' && (
          <span className="update-progress">
            <span style={{ width: `${percent}%` }} />
          </span>
        )}
      </div>
      <div className="update-banner-actions">
        {phase === 'available' && (
          <button className="button primary compact" onClick={() => { void updates.download(); }}>
            Update now
          </button>
        )}
        {phase === 'downloaded' && (
          <button className="button primary compact" onClick={() => { void updates.install(); }}>
            Restart and update
          </button>
        )}
        {retryDownload && (
          <button className="button primary compact" onClick={() => { void updates.download(); }}>
            Try again
          </button>
        )}
        {canCheck && (
          <button className="button ghost compact" onClick={() => { void updates.check(); }}>
            Check again
          </button>
        )}
        <button className="toast-close" onClick={() => setHidden(true)} aria-label="Dismiss update notice">
          <X size={12} />
        </button>
      </div>
    </div>
  );
}
