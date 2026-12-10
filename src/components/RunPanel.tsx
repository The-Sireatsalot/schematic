import { useEffect, useRef } from 'react';
import { Play, Trash2, X } from 'lucide-react';
import { useActiveProject, useAppStore } from '../store';

export function RunPanel() {
  const open = useAppStore((s) => s.runPanelOpen);
  const lines = useAppStore((s) => s.runLines);
  const error = useAppStore((s) => s.runError);
  const steps = useAppStore((s) => s.runSteps);
  const ran = useAppStore((s) => s.runRan);
  const runProjectId = useAppStore((s) => s.runProjectId);
  const run = useAppStore((s) => s.run);
  const clearRun = useAppStore((s) => s.clearRun);
  const closeRun = useAppStore((s) => s.closeRun);
  const project = useActiveProject();
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const body = bodyRef.current;
    if (body) body.scrollTop = body.scrollHeight;
  }, [lines, error, open]);

  if (!open) return null;
  const stale = runProjectId !== null && runProjectId !== project.id;

  return (
    <section className="run-panel" aria-label="Program output">
      <div className="run-head">
        <span className="run-title">
          <Play size={11} /> Output
        </span>
        <span className="run-tag" title="Simulated in the app. Integer division truncates toward zero.">
          runs in the app
        </span>
        <span className="run-steps">{ran && !stale ? `${steps.toLocaleString()} steps` : ''}</span>
        <div className="run-actions">
          <button className="icon-button small" title="Run again (F5)" onClick={run}>
            <Play size={12} />
          </button>
          <button className="icon-button small" title="Clear output" onClick={clearRun}>
            <Trash2 size={12} />
          </button>
          <button className="icon-button small" title="Close output" onClick={closeRun}>
            <X size={13} />
          </button>
        </div>
      </div>
      <div className="run-body" ref={bodyRef}>
        {stale ? (
          <div className="run-empty">Press Run to test this project.</div>
        ) : !ran ? (
          <div className="run-empty">Press Run to test this graph.</div>
        ) : (
          <>
            {lines.map((line, index) => (
              <div className="run-line" key={`${index}-${line}`}>
                {line}
              </div>
            ))}
            {error && <div className="run-line error">{error}</div>}
            {!error && lines.length === 0 && <div className="run-empty">Program finished with no output.</div>}
            {!error && lines.length > 0 && <div className="run-done">Program finished.</div>}
          </>
        )}
      </div>
    </section>
  );
}
