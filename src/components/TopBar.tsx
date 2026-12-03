import { useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Code2,
  Download,
  FileCode2,
  FileJson,
  FilePlus2,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  HelpCircle,
  Network,
  Pencil,
  Redo2,
  Save,
  Settings,
  Trash2,
  Undo2,
  Workflow,
  X,
} from 'lucide-react';
import { type CompileOutput, type Project } from '../types';
import { availableLanguageInfos, languageInfo } from '../languages';
import { downloadBlob, downloadText, useActiveGraph, useActiveProject, useAppStore } from '../store';
import { renderDiagramSvg } from '../export/diagram';
import { svgToPngBlob } from '../export/raster';
import { serializeProject } from '../projectFile';
import { classNames } from '../util';

interface Props {
  compiled: CompileOutput;
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'schematic-project';
}

function fileNameOf(path: string | null): string | null {
  if (!path) return null;
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function SaveIndicator() {
  const state = useAppStore((s) => s.saveState);
  const filePath = useAppStore((s) => s.filePath);
  const label = useAppStore((s) => s.fileStoreLabel);
  const where = fileNameOf(filePath) ?? label;
  return (
    <div
      className={`save-indicator ${state}`}
      title={state === 'saved' ? `Saved · ${where}` : state === 'saving' ? `Saving · ${where}` : 'Not saved'}
    >
      {state === 'saved' ? <Save size={12} /> : <span className="save-dot" />}
      <span>{state === 'saved' ? 'Saved' : state === 'saving' ? 'Saving…' : 'Unsaved'}</span>
    </div>
  );
}

export function TopBar({ compiled }: Props) {
  const project = useActiveProject();
  const graph = useActiveGraph();
  const projects = useAppStore((s) => s.projects);
  const mode = useAppStore((s) => s.mode);
  const past = useAppStore((s) => s.past.length);
  const future = useAppStore((s) => s.future.length);
  const requestMode = useAppStore((s) => s.requestMode);
  const requestLanguage = useAppStore((s) => s.requestLanguage);
  const undo = useAppStore((s) => s.undo);
  const redo = useAppStore((s) => s.redo);
  const openModal = useAppStore((s) => s.openModal);
  const openProject = useAppStore((s) => s.openProject);
  const requestDeleteProject = useAppStore((s) => s.requestDeleteProject);
  const relayoutProject = useAppStore((s) => s.relayoutProject);
  const openProjectText = useAppStore((s) => s.openProjectText);
  const openProjectFile = useAppStore((s) => s.openProjectFile);
  const saveProjectFile = useAppStore((s) => s.saveProjectFile);
  const openRecent = useAppStore((s) => s.openRecent);
  const recentFiles = useAppStore((s) => s.recentFiles);
  const canOpenFiles = useAppStore((s) => s.canOpenFiles);
  const canSaveFiles = useAppStore((s) => s.canSaveFiles);
  const disabledLanguages = useAppStore((s) => s.disabledLanguages);
  const disabledAddons = useAppStore((s) => s.disabledAddons);
  const filePath = useAppStore((s) => s.filePath);
  const toast = useAppStore((s) => s.toast);
  const [projectMenu, setProjectMenu] = useState(false);
  const [exportMenu, setExportMenu] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const lang = languageInfo(project.targetLanguage);

  const closeMenus = () => {
    setProjectMenu(false);
    setExportMenu(false);
  };

  const exportProject = (p: Project) => {
    downloadText(`${slug(p.name)}.schematic.json`, serializeProject(p), 'application/json');
    toast('Project exported.', 'success');
    closeMenus();
  };

  const exportDiagramSvg = () => {
    downloadText(`${slug(project.name)}.svg`, renderDiagramSvg(graph, project), 'image/svg+xml');
    toast('Diagram exported.', 'success');
    closeMenus();
  };

  const exportDiagramPng = async () => {
    try {
      const png = await svgToPngBlob(renderDiagramSvg(graph, project), 2);
      downloadBlob(`${slug(project.name)}.png`, png);
      toast('Diagram exported as PNG.', 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not export a PNG.', 'error');
    }
    closeMenus();
  };

  const exportSource = () => {
    downloadText(lang.filename, compiled.code);
    toast(`Exported ${lang.filename}.`, 'success');
    closeMenus();
  };

  const onFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      openProjectText(text, file.name);
    } catch {
      toast('Could not read that project file.', 'error');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <header className="topbar">
      <div className="brand" title="Schematic">
        <span className="brand-mark">
          <Workflow size={17} strokeWidth={2.1} />
        </span>
        <span className="brand-name">SCHEMATIC</span>
        <span className="brand-tag">VISUAL SCRIPTS</span>
      </div>

      <div className="topbar-divider" />

      <div className="project-switcher">
        <button className={classNames('project-button', projectMenu && 'open')} onClick={() => { setProjectMenu((v) => !v); setExportMenu(false); }}>
          <FolderOpen size={14} />
          <span className="project-name">{project.name}</span>
          <ChevronDown size={12} />
        </button>
        {projectMenu && (
          <>
            <div className="menu-backdrop" onClick={closeMenus} />
            <div className="popover project-menu">
              <div className="popover-label">Projects</div>
              <div className="project-list">
                {projects.map((p) => (
                  <button
                    key={p.id}
                    className={classNames('project-list-item', p.id === project.id && 'active')}
                    onClick={() => { openProject(p.id); closeMenus(); }}
                  >
                    <span className="project-list-icon">{p.id === project.id ? <Check size={13} /> : <FolderOpen size={13} />}</span>
                    <span className="project-list-name">{p.name}</span>
                    <span className="project-list-lang">{languageInfo(p.targetLanguage).label}</span>
                  </button>
                ))}
              </div>
              <div className="popover-sep" />
              <button className="menu-row" onClick={() => { openModal({ kind: 'project' }); closeMenus(); }}>
                <FilePlus2 size={14} /> New project
              </button>
              <button className="menu-row" onClick={() => { openModal({ kind: 'project', projectId: project.id }); closeMenus(); }}>
                <Pencil size={14} /> Rename project
              </button>
              {canOpenFiles && (
                <button className="menu-row" onClick={() => { closeMenus(); void openProjectFile(); }}>
                  <FolderOpen size={14} /> Open file…
                </button>
              )}
              <button className="menu-row" onClick={() => { closeMenus(); fileRef.current?.click(); }}>
                <FileJson size={14} /> Import project…
              </button>
              {canSaveFiles && (
                <button className="menu-row" onClick={() => { closeMenus(); void saveProjectFile(); }}>
                  <Save size={14} /> Save to file{filePath ? ` (${fileNameOf(filePath)})` : '…'}
                </button>
              )}
              <button className="menu-row" onClick={() => exportProject(project)}>
                <Download size={14} /> Export project
              </button>
              {recentFiles.length > 0 && (
                <>
                  <div className="popover-sep" />
                  <div className="popover-label">Recent files</div>
                  {recentFiles.slice(0, 5).map((entry) => (
                    <button
                      key={entry.key}
                      className="menu-row"
                      title={entry.path ?? entry.name}
                      onClick={() => { closeMenus(); void openRecent(entry); }}
                    >
                      <FolderOpen size={14} />
                      <span className="recent-name">{entry.name}</span>
                      <span className="recent-path">{fileNameOf(entry.path) ?? 'in app'}</span>
                    </button>
                  ))}
                </>
              )}
              <div className="popover-sep" />
              <button className="menu-row danger" onClick={() => { requestDeleteProject(project.id); closeMenus(); }}>
                <Trash2 size={14} /> Delete project
              </button>
            </div>
          </>
        )}
      </div>

      <div className="mode-toggle" role="group" aria-label="View mode">
        <button className={classNames(mode === 'graph' && 'active')} onClick={() => requestMode('graph')}>
          <Network size={14} /> Graph
        </button>
        <button className={classNames(mode === 'source' && 'active')} onClick={() => requestMode('source')}>
          <Code2 size={14} /> Source
        </button>
      </div>

      <div className="topbar-spacer" />

      <label className="language-picker" title={`Target language: ${lang.label}`}>
        <span className="language-dot" style={{ background: lang.color }} />
        <select value={project.targetLanguage} onChange={(e) => requestLanguage(e.target.value)} aria-label="Target language">
          {availableLanguageInfos(disabledLanguages, disabledAddons, project.targetLanguage)
            .map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </label>

      <div className="icon-group">
        <button className="icon-button" title={mode === 'source' ? 'Undo is available in Graph mode' : 'Undo (Ctrl+Z)'} disabled={!past || mode === 'source'} onClick={undo}>
          <Undo2 size={15} />
        </button>
        <button className="icon-button" title={mode === 'source' ? 'Redo is available in Graph mode' : 'Redo (Ctrl+Shift+Z)'} disabled={!future || mode === 'source'} onClick={redo}>
          <Redo2 size={15} />
        </button>
        <button
          className="icon-button"
          title="Re-layout graph from the generated code"
          disabled={mode === 'source'}
          onClick={relayoutProject}
        >
          <LayoutGrid size={15} />
        </button>
      </div>

      <SaveIndicator />

      <div className="export-wrap">
        <button className={classNames('button ghost compact', exportMenu && 'open')} onClick={() => { setExportMenu((v) => !v); setProjectMenu(false); }}>
          <Download size={13} /> Export <ChevronDown size={11} />
        </button>
        {exportMenu && (
          <>
            <div className="menu-backdrop" onClick={closeMenus} />
            <div className="popover export-menu">
              <div className="popover-label">Export</div>
              <button className="menu-row" onClick={exportSource}>
                <FileCode2 size={14} /> {lang.filename}
              </button>
              <button className="menu-row" onClick={() => exportProject(project)}>
                <FileJson size={14} /> Project (.schematic.json)
              </button>
              <button className="menu-row" onClick={exportDiagramSvg} aria-label="Export diagram as SVG">
                <ImageIcon size={14} /> Diagram (SVG)
              </button>
              <button className="menu-row" onClick={() => { void exportDiagramPng(); }} aria-label="Export diagram as PNG">
                <ImageIcon size={14} /> Diagram (PNG)
              </button>
              {canSaveFiles && (
                <button className="menu-row" onClick={() => { closeMenus(); void saveProjectFile(); }}>
                  <Save size={14} /> Save to file…
                </button>
              )}
            </div>
          </>
        )}
      </div>

      <button className="icon-button" title="Settings" aria-label="Settings" onClick={() => openModal({ kind: 'settings' })}>
        <Settings size={16} />
      </button>

      <button className="icon-button" title="Controls & shortcuts" onClick={() => openModal({ kind: 'help' })}>
        <HelpCircle size={16} />
      </button>

      <input ref={fileRef} className="hidden-input" type="file" accept=".json,application/json" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
    </header>
  );
}
