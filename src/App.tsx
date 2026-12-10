import { useEffect, useMemo } from 'react';
import { AlertCircle, CheckCircle2, Circle } from 'lucide-react';
import { compileProject } from './compiler/compileGraph';
import { useActiveGraph, useActiveProject, useAppStore } from './store';
import { isEditingTarget } from './util';
import { LANGUAGES, type CompileOutput } from './types';
import { TopBar } from './components/TopBar';
import { GraphTabs } from './components/GraphTabs';
import { SidePanel } from './components/SidePanel';
import { GraphCanvas } from './components/GraphCanvas';
import { CodePanel } from './components/CodePanel';
import { SourceMode } from './components/SourceMode';
import { Dialogs } from './components/Dialogs';
import { Toasts } from './components/Toasts';
import { UpdateBanner } from './components/UpdateBanner';
import { RunPanel } from './components/RunPanel';
import { appVersion, desktopBridge } from './desktop';

function VersionBadge() {
  const updates = desktopBridge()?.updates;
  return (
    <button
      className="status-item version"
      title={updates ? 'Check for updates' : `Version ${appVersion()}`}
      onClick={() => { void updates?.check(); }}
      disabled={!updates}
    >
      v{appVersion()}
    </button>
  );
}

function StatusBar({ compiled }: { compiled: CompileOutput }) {
  const project = useActiveProject();
  const graph = useActiveGraph();
  const mode = useAppStore((s) => s.mode);
  const saveState = useAppStore((s) => s.saveState);
  const filePath = useAppStore((s) => s.filePath);
  const fileName = useAppStore((s) => s.fileName);
  const errors = compiled.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = compiled.diagnostics.filter((d) => d.severity === 'warning').length;
  const language = LANGUAGES[project.targetLanguage];
  return (
    <footer className="statusbar">
      <div className="status-left">
        <span className="status-item mode">
          <Circle size={7} className="status-dot" />
          {mode === 'graph' ? 'GRAPH' : 'SOURCE'}
        </span>
        <span className="status-sep" />
        <span className="status-item">{graph.kind === 'main' ? 'Main graph' : `Function · ${graph.name}`}</span>
        <span className="status-item muted">{graph.nodes.length} nodes · {graph.edges.length} wires</span>
        <span className="status-sep" />
        <span className="status-item">{language.filename}</span>
        <span className="status-item muted">{language.label}</span>
      </div>
      <div className="status-right">
        {errors > 0 ? (
          <span className="status-item error"><AlertCircle size={11} /> {errors} error{errors === 1 ? '' : 's'}</span>
        ) : (
          <span className="status-item ok"><CheckCircle2 size={11} /> Graph compiles</span>
        )}
        {warnings > 0 && <span className="status-item warning">{warnings} warning{warnings === 1 ? '' : 's'}</span>}
        <span className="status-sep" />
        <span className="status-item muted">
          {filePath
            ? saveState === 'saved'
              ? `Saved to ${fileName}`
              : saveState === 'saving'
                ? 'Saving to file…'
                : 'File not saved'
            : saveState === 'saved'
              ? 'Saved locally'
              : saveState === 'saving'
                ? 'Saving…'
                : 'Not saved'}
        </span>
        <VersionBadge />
      </div>
    </footer>
  );
}

export default function App() {
  const project = useActiveProject();
  const mode = useAppStore((s) => s.mode);
  const undo = useAppStore((s) => s.undo);
  const redo = useAppStore((s) => s.redo);
  const run = useAppStore((s) => s.run);
  const copySelection = useAppStore((s) => s.copySelection);
  const pasteClipboard = useAppStore((s) => s.pasteClipboard);
  const selectAllNodes = useAppStore((s) => s.selectAllNodes);
  const saveFile = useAppStore((s) => s.saveFile);
  const flushPersist = useAppStore((s) => s.flushPersist);
  const compiled = useMemo(() => compileProject(project, project.targetLanguage), [project]);

  useEffect(() => {
    // Source drafts are persisted separately from graph edits. Flush the last
    // few keystrokes synchronously so a reload cannot lose them.
    const onBeforeUnload = () => flushPersist();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [flushPersist]);

  useEffect(() => {
    document.title = `${project.name} — Schematic`;
  }, [project.name]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditor = isEditingTarget(target) || Boolean(target?.closest('.cm-editor'));
      if (inEditor) return;
      if (mode === 'source') return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'c') {
        if (copySelection()) e.preventDefault();
      } else if (mod && e.key.toLowerCase() === 'v') {
        if (pasteClipboard()) e.preventDefault();
      } else if (mod && e.key.toLowerCase() === 'a') {
        if (selectAllNodes()) e.preventDefault();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveFile();
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (e.key === 'F5' || (mod && e.key === 'Enter')) {
        e.preventDefault();
        run();
      } else if (!mod && !e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('schematic:search-node'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, mode, run, copySelection, pasteClipboard, selectAllNodes, saveFile]);

  return (
    <div className={`app-shell mode-${mode}`}>
      <TopBar compiled={compiled} />
      {mode === 'graph' ? (
        <>
          <GraphTabs />
          <div className="workspace">
            <SidePanel />
            <div className="canvas-column">
              <GraphCanvas />
              <RunPanel />
            </div>
            <CodePanel compiled={compiled} />
          </div>
        </>
      ) : (
        <SourceMode compiled={compiled} />
      )}
      <StatusBar compiled={compiled} />
      <UpdateBanner />
      <Dialogs />
      <Toasts />
    </div>
  );
}
