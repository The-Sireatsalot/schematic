import { useEffect, useMemo } from 'react';
import { AlertCircle, CheckCircle2, Circle } from 'lucide-react';
import { compileProject } from './compiler/compileGraph';
import { useActiveGraph, useActiveProject, useAppStore } from './store';
import { isEditingTarget } from './util';
import { type CompileOutput } from './types';
import { version as appVersion } from '../package.json';
import { languageInfo } from './languages';
import { TopBar } from './components/TopBar';
import { GraphTabs } from './components/GraphTabs';
import { DirectivesBar } from './components/DirectivesBar';
import { SidePanel } from './components/SidePanel';
import { GraphCanvas } from './components/GraphCanvas';
import { CodePanel } from './components/CodePanel';
import { SourceMode } from './components/SourceMode';
import { Dialogs } from './components/Dialogs';
import { Toasts } from './components/Toasts';

function StatusBar({ compiled }: { compiled: CompileOutput }) {
  const project = useActiveProject();
  const graph = useActiveGraph();
  const mode = useAppStore((s) => s.mode);
  const saveState = useAppStore((s) => s.saveState);
  const errors = compiled.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = compiled.diagnostics.filter((d) => d.severity === 'warning').length;
  const language = languageInfo(project.targetLanguage);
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
        <span className="status-item muted">{saveState === 'saved' ? 'Saved locally' : saveState === 'saving' ? 'Saving…' : 'Not saved'}</span>
        <span className="status-item version">v{appVersion}</span>
      </div>
    </footer>
  );
}

export default function App() {
  const project = useActiveProject();
  const mode = useAppStore((s) => s.mode);
  const undo = useAppStore((s) => s.undo);
  const redo = useAppStore((s) => s.redo);
  const copySelection = useAppStore((s) => s.copySelection);
  const pasteClipboard = useAppStore((s) => s.pasteClipboard);
  const toggleSnapToGrid = useAppStore((s) => s.toggleSnapToGrid);
  const toggleMinimap = useAppStore((s) => s.toggleMinimap);
  const requestNodeSearch = useAppStore((s) => s.requestNodeSearch);
  const requestFind = useAppStore((s) => s.requestFind);
  const flushPersist = useAppStore((s) => s.flushPersist);
  const saveProjectFile = useAppStore((s) => s.saveProjectFile);
  const openProjectFile = useAppStore((s) => s.openProjectFile);
  const canOpenFiles = useAppStore((s) => s.canOpenFiles);
  const canSaveFiles = useAppStore((s) => s.canSaveFiles);
  const recoveryNote = useAppStore((s) => s.recoveryNote);
  const toast = useAppStore((s) => s.toast);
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
    if (recoveryNote) toast(recoveryNote, 'info');
  }, [recoveryNote, toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditor = isEditingTarget(target) || Boolean(target?.closest('.cm-editor'));
      if (inEditor) return;
      if (mode === 'source') return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === 'c') {
        if (copySelection()) e.preventDefault();
      } else if (mod && e.key.toLowerCase() === 'v') {
        if (pasteClipboard()) e.preventDefault();
      } else if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        requestNodeSearch();
      } else if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        requestFind();
      } else if (mod && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMinimap();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        toggleSnapToGrid();
      } else if (mod && e.key.toLowerCase() === 's') {
        if (!canSaveFiles) return;
        e.preventDefault();
        void saveProjectFile();
      } else if (mod && e.key.toLowerCase() === 'o') {
        if (!canOpenFiles) return;
        e.preventDefault();
        void openProjectFile();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    undo,
    redo,
    mode,
    canOpenFiles,
    canSaveFiles,
    openProjectFile,
    saveProjectFile,
    copySelection,
    pasteClipboard,
    toggleSnapToGrid,
    toggleMinimap,
    requestNodeSearch,
    requestFind,
  ]);

  return (
    <div className={`app-shell mode-${mode}`}>
      <TopBar compiled={compiled} />
      {mode === 'graph' ? (
        <>
          <GraphTabs />
          <DirectivesBar />
          <div className="workspace">
            <SidePanel />
            <GraphCanvas />
            <CodePanel compiled={compiled} />
          </div>
        </>
      ) : (
        <SourceMode compiled={compiled} />
      )}
      <StatusBar compiled={compiled} />
      <Dialogs />
      <Toasts />
    </div>
  );
}
