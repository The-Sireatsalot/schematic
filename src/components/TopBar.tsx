import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  Code2,
  Download,
  FileCode2,
  FileJson,
  FilePlus2,
  FolderOpen,
  HelpCircle,
  Network,
  Pencil,
  Play,
  Redo2,
  Save,
  Trash2,
  Undo2,
  Workflow,
  X,
} from 'lucide-react';
import { LANGUAGES, type CompileOutput, type LanguageId, type Project } from '../types';
import { EXAMPLES, buildExampleProject } from '../examples';
import { desktopBridge, fileBaseName } from '../desktop';
import { downloadText, useActiveProject, useAppStore } from '../store';
import { classNames } from '../util';

interface Props {
  compiled: CompileOutput;
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'schematic-project';
}

function SaveIndicator() {
  const state = useAppStore((s) => s.saveState);
  return (
    <div className={`save-indicator ${state}`} title={state === 'saved' ? 'Saved locally' : state === 'saving' ? 'Saving locally…' : 'Not saved'}>
      {state === 'saved' ? <Save size={12} /> : <span className="save-dot" />}
      <span>{state === 'saved' ? 'Saved' : state === 'saving' ? 'Saving…' : 'Unsaved'}</span>
    </div>
  );
}

export function TopBar({ compiled }: Props) {
  const project = useActiveProject();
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
  const importProject = useAppStore((s) => s.importProject);
  const toast = useAppStore((s) => s.toast);
  const run = useAppStore((s) => s.run);
  const openFile = useAppStore((s) => s.openFile);
  const openFileAt = useAppStore((s) => s.openFileAt);
  const saveFile = useAppStore((s) => s.saveFile);
  const [projectMenu, setProjectMenu] = useState(false);
  const [exportMenu, setExportMenu] = useState(false);
  const [recentFiles, setRecentFiles] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const filesBridge = desktopBridge()?.files;
  const lang = LANGUAGES[project.targetLanguage];

  useEffect(() => {
    if (!projectMenu || !filesBridge) return;
    let alive = true;
    filesBridge
      .recent()
      .then((list) => {
        if (alive) setRecentFiles(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (alive) setRecentFiles([]);
      });
    return () => {
      alive = false;
    };
  }, [projectMenu, filesBridge]);

  const closeMenus = () => {
    setProjectMenu(false);
    setExportMenu(false);
  };

  const exportProject = (p: Project) => {
    downloadText(`${slug(p.name)}.schematic.json`, JSON.stringify(p, null, 2), 'application/json');
    toast('Project exported.', 'success');
    closeMenus();
  };

  const exportSource = () => {
    downloadText(lang.filename, compiled.code);
    toast(`Exported ${lang.filename}.`, 'success');
    closeMenus();
  };

  const addExample = (id: string) => {
    const example = EXAMPLES.find((item) => item.id === id);
    if (!example) return;
    const project = buildExampleProject(example);
    if (!project) {
      toast('Could not load that example.', 'error');
      return;
    }
    importProject(project);
    closeMenus();
  };

  const onFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { project?: unknown; projects?: unknown[] } | Project;
      const candidate =
        (parsed as { project?: Project }).project ??
        ((parsed as { projects?: Project[] }).projects?.[0]) ??
        (parsed as Project);
      importProject(candidate as Project);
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
                    <span className="project-list-lang">{LANGUAGES[p.targetLanguage].label}</span>
                  </button>
                ))}
              </div>
              <div className="popover-sep" />
              {filesBridge && (
                <>
                  <div className="popover-label">File</div>
                  <button className="menu-row" onClick={() => { void openFile(); closeMenus(); }}>
                    <FolderOpen size={14} /> Open file…
                  </button>
                  <button className="menu-row" onClick={() => { void saveFile(false); closeMenus(); }}>
                    <Save size={14} /> Save file
                  </button>
                  <button className="menu-row" onClick={() => { void saveFile(true); closeMenus(); }}>
                    <Save size={14} /> Save file as…
                  </button>
                  {recentFiles.slice(0, 4).map((file) => (
                    <button key={file} className="menu-row" title={file} onClick={() => { void openFileAt(file); closeMenus(); }}>
                      <FileJson size={14} /> {fileBaseName(file)}
                    </button>
                  ))}
                  <div className="popover-sep" />
                </>
              )}
              <button className="menu-row" onClick={() => { openModal({ kind: 'project' }); closeMenus(); }}>
                <FilePlus2 size={14} /> New project
              </button>
              <button className="menu-row" onClick={() => { openModal({ kind: 'project', projectId: project.id }); closeMenus(); }}>
                <Pencil size={14} /> Rename project
              </button>
              <button className="menu-row" onClick={() => { closeMenus(); fileRef.current?.click(); }}>
                <FileJson size={14} /> Import project…
              </button>
              <button className="menu-row" onClick={() => exportProject(project)}>
                <Download size={14} /> Export project
              </button>
              <div className="popover-sep" />
              <button className="menu-row danger" onClick={() => { requestDeleteProject(project.id); closeMenus(); }}>
                <Trash2 size={14} /> Delete project
              </button>
              <div className="popover-sep" />
              <div className="popover-label">Examples</div>
              {EXAMPLES.map((example) => (
                <button key={example.id} className="menu-row" title={example.blurb} onClick={() => addExample(example.id)}>
                  <BookOpen size={14} /> {example.name}
                </button>
              ))}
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

      <button
        className="button primary compact run-button"
        title={
          mode === 'source'
            ? 'Run is available in Graph mode'
            : compiled.diagnostics.some((d) => d.severity === 'error')
              ? 'Fix the problems before you run'
              : 'Run this program (F5)'
        }
        disabled={mode === 'source' || compiled.diagnostics.some((d) => d.severity === 'error')}
        onClick={run}
      >
        <Play size={13} /> Run
      </button>

      <label className="language-picker" title={`Target language: ${lang.label}`}>
        <span className="language-dot" style={{ background: lang.color }} />
        <select value={project.targetLanguage} onChange={(e) => requestLanguage(e.target.value as LanguageId)} aria-label="Target language">
          {Object.values(LANGUAGES).map((l) => (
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
            </div>
          </>
        )}
      </div>

      <button className="icon-button" title="Controls & shortcuts" onClick={() => openModal({ kind: 'help' })}>
        <HelpCircle size={16} />
      </button>

      <input ref={fileRef} className="hidden-input" type="file" accept=".json,application/json" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
    </header>
  );
}
