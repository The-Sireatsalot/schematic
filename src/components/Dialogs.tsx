import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Info,
  Keyboard,
  Pencil,
  Plus,
  Settings,
  SquareFunction,
  Trash2,
  Variable,
  X,
} from 'lucide-react';
import type { DataType } from '../types';
import { useActiveGraph, useActiveProject, useAppStore } from '../store';
import { NODE_PACKS, PIN_COLORS } from '../nodes';
import { languageModules } from '../languages';
import { addonForTheme, addonThemes, installedAddons } from '../addons/state';
import { TYPE_LABELS } from './icons';

function ModalShell({
  title,
  subtitle,
  icon,
  onClose,
  children,
  width = 440,
}: {
  title: string;
  subtitle?: string;
  icon: ReactNode;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" style={{ width }} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <span className="modal-icon">{icon}</span>
          <div className="modal-heading">
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button small" onClick={onClose} aria-label="Close dialog">
            <X size={15} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const TYPES: DataType[] = ['int', 'float', 'bool', 'string', 'list'];

function TypePicker({ value, onChange }: { value: DataType; onChange: (type: DataType) => void }) {
  return (
    <div className="type-picker" role="group" aria-label="Type">
      {TYPES.map((t) => (
        <button
          type="button"
          key={t}
          className={`type-choice ${value === t ? 'active' : ''}`}
          onClick={() => onChange(t)}
          style={{ ['--pin' as string]: PIN_COLORS[t] }}
        >
          <span className="type-dot" />
          {TYPE_LABELS[t]}
        </button>
      ))}
    </div>
  );
}

function VariableDialog({ variableId, onClose }: { variableId?: string; onClose: () => void }) {
  const graph = useActiveGraph();
  const addVariable = useAppStore((s) => s.addVariable);
  const updateVariable = useAppStore((s) => s.updateVariable);
  const variable = variableId ? graph.variables.find((v) => v.id === variableId) : undefined;
  const [name, setName] = useState(variable?.name ?? '');
  const [type, setType] = useState<DataType>(variable?.type ?? 'int');
  const editing = Boolean(variable);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editing && variable) updateVariable(variable.id, { name, type });
    else addVariable(name, type);
  };

  return (
    <ModalShell
      title={editing ? 'Edit Variable' : 'New Variable'}
      subtitle={`Graph-local variable on ${graph.name}`}
      icon={<Variable size={16} />}
      onClose={onClose}
    >
      <form className="modal-form" onSubmit={submit}>
        <label className="form-field">
          <span>Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. health" spellCheck={false} />
        </label>
        <div className="form-field">
          <span>Type</span>
          <TypePicker value={type} onChange={setType} />
        </div>
        {editing && (
          <div className="form-note">
            Changing the type can invalidate wires connected to this variable. The compiler will report any mismatches.
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="button ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button primary">{editing ? 'Save Variable' : 'Add Variable'}</button>
        </div>
      </form>
    </ModalShell>
  );
}

interface ParamDraft {
  id?: string;
  name: string;
  type: DataType;
}

function FunctionDialog({ graphId, onClose }: { graphId?: string; onClose: () => void }) {
  const project = useActiveProject();
  const addFunction = useAppStore((s) => s.addFunction);
  const updateFunction = useAppStore((s) => s.updateFunction);
  const graph = graphId ? project.graphs.find((g) => g.id === graphId) : undefined;
  const editing = Boolean(graph);
  const [name, setName] = useState(graph?.name ?? '');
  const [returnType, setReturnType] = useState<'void' | DataType>((graph?.returnType as 'void' | DataType) ?? 'void');
  const [params, setParams] = useState<ParamDraft[]>(
    graph?.params.map((p) => ({ id: p.id, name: p.name, type: p.type })) ?? []
  );

  const updateParam = (index: number, patch: Partial<ParamDraft>) => {
    setParams((list) => list.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editing && graph) updateFunction(graph.id, { name, returnType, params });
    else addFunction({ name, returnType, params });
  };

  return (
    <ModalShell
      title={editing ? 'Edit Function' : 'New Function'}
      subtitle={editing ? `Update the signature of ${graph?.name}` : 'A reusable function graph with typed parameters.'}
      icon={<SquareFunction size={16} />}
      onClose={onClose}
      width={520}
    >
      <form className="modal-form" onSubmit={submit}>
        <div className="form-grid">
          <label className="form-field">
            <span>Name</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. applyDamage" spellCheck={false} />
          </label>
          <label className="form-field">
            <span>Returns</span>
            <select value={returnType} onChange={(e) => setReturnType(e.target.value as 'void' | DataType)}>
              <option value="void">Void</option>
              {TYPES.map((t) => (
                <option key={t} value={t}>{TYPE_LABELS[t]}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="form-field">
          <div className="params-label">
            <span>Parameters</span>
            <button type="button" className="mini-add labelled" onClick={() => setParams((list) => [...list, { name: `param${list.length + 1}`, type: 'int' }])}>
              <Plus size={11} /> Add
            </button>
          </div>
          <div className="param-editor">
            {params.length === 0 && <div className="empty-hint">No parameters. The function takes no inputs.</div>}
            {params.map((param, index) => (
              <div className="param-edit-row" key={param.id ?? `new-${index}`}>
                <input
                  value={param.name}
                  onChange={(e) => updateParam(index, { name: e.target.value })}
                  placeholder="name"
                  spellCheck={false}
                  aria-label={`Parameter ${index + 1} name`}
                />
                <select value={param.type} onChange={(e) => updateParam(index, { type: e.target.value as DataType })} aria-label={`Parameter ${index + 1} type`}>
                  {TYPES.map((t) => (
                    <option key={t} value={t}>{TYPE_LABELS[t]}</option>
                  ))}
                </select>
                <button type="button" className="row-action danger" onClick={() => setParams((list) => list.filter((_, i) => i !== index))} title="Remove parameter">
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
        {editing && (
          <div className="form-note">
            Removing a parameter also removes the wires connected to it. Renaming keeps existing nodes.
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="button ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button primary">{editing ? 'Save Function' : 'Create Function'}</button>
        </div>
      </form>
    </ModalShell>
  );
}

function ProjectDialog({ projectId, onClose }: { projectId?: string; onClose: () => void }) {
  const project = useActiveProject();
  const newProject = useAppStore((s) => s.newProject);
  const renameProject = useAppStore((s) => s.renameProject);
  const editing = Boolean(projectId);
  const [name, setName] = useState(editing ? project.name : '');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editing) renameProject(name);
    else newProject(name);
  };
  return (
    <ModalShell
      title={editing ? 'Rename Project' : 'New Project'}
      subtitle={editing ? 'The name is shown in the workspace and on export.' : 'Starts with an empty Main graph.'}
      icon={<Pencil size={16} />}
      onClose={onClose}
      width={420}
    >
      <form className="modal-form" onSubmit={submit}>
        <label className="form-field">
          <span>Project name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="My Schematic Project" />
        </label>
        <div className="modal-actions">
          <button type="button" className="button ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button primary">{editing ? 'Rename' : 'Create Project'}</button>
        </div>
      </form>
    </ModalShell>
  );
}

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const project = useActiveProject();
  const disabledPacks = useAppStore((s) => s.disabledPacks);
  const disabledLanguages = useAppStore((s) => s.disabledLanguages);
  const disabledAddons = useAppStore((s) => s.disabledAddons);
  const themeId = useAppStore((s) => s.themeId);
  const toggleNodePack = useAppStore((s) => s.toggleNodePack);
  const toggleLanguage = useAppStore((s) => s.toggleLanguage);
  const toggleAddon = useAppStore((s) => s.toggleAddon);
  const setTheme = useAppStore((s) => s.setTheme);
  const addons = installedAddons();
  const themes = addonThemes().filter((theme) => !disabledAddons.includes(addonForTheme(theme.id)?.manifest.id ?? ''));
  return (
    <ModalShell
      title="Settings"
      subtitle="Choose the packs and targets this editor offers."
      icon={<Settings size={16} />}
      onClose={onClose}
      width={560}
    >
      <div className="settings-sections">
        <section>
          <h3>Node packs</h3>
          <p className="settings-note">
            Disabled packs leave the palette and search. Nodes already on a canvas keep compiling.
          </p>
          {NODE_PACKS.map((pack) => (
            <label className="settings-row" key={pack.id}>
              <input
                type="checkbox"
                checked={!disabledPacks.includes(pack.id)}
                onChange={() => toggleNodePack(pack.id)}
                aria-label={`Enable ${pack.label} pack`}
              />
              <span className="settings-row-text">
                <strong>{pack.label}</strong>
                <small>{pack.description}</small>
              </span>
              <span className="settings-count">{Object.keys(pack.nodes).length}</span>
            </label>
          ))}
        </section>
        <section>
          <h3>Target languages</h3>
          <p className="settings-note">
            Hidden targets leave the picker. The current target always stays available, and existing
            projects still compile.
          </p>
          {languageModules().map((module) => (
            <label className="settings-row" key={module.id}>
              <input
                type="checkbox"
                checked={!disabledLanguages.includes(module.id)}
                disabled={module.id === project.targetLanguage}
                onChange={() => toggleLanguage(module.id)}
                aria-label={`Enable ${module.label} target`}
              />
              <span className="settings-row-text">
                <strong>{module.label}</strong>
                <small>{module.capabilities.notes}</small>
              </span>
            </label>
          ))}
        </section>
        <section>
          <h3>Addons</h3>
          <p className="settings-note">
            Installed addons contribute targets and themes. Disabling one removes its contributions;
            projects that already use an addon target keep compiling.
          </p>
          {addons.map((addon) => (
            <label className="settings-row" key={addon.manifest.id}>
              <input
                type="checkbox"
                checked={!disabledAddons.includes(addon.manifest.id)}
                onChange={() => toggleAddon(addon.manifest.id)}
                aria-label={`Enable ${addon.manifest.name} addon`}
              />
              <span className="settings-row-text">
                <strong>
                  {addon.manifest.name} <span className="settings-count">v{addon.manifest.version}</span>
                </strong>
                <small>
                  {addon.manifest.description}{' '}
                  {addon.languages.length > 0 && `Targets: ${addon.languages.map((l) => l.label).join(', ')}. `}
                  {addon.themes.length > 0 && `Themes: ${addon.themes.map((t) => t.label).join(', ')}.`}
                </small>
              </span>
              <span className="settings-count">api v{addon.manifest.apiVersion}</span>
            </label>
          ))}
          <label className="settings-row">
            <span className="settings-row-text">
              <strong>Theme</strong>
              <small>Colours come from enabled theme addons; Default restores the built-in palette.</small>
            </span>
            <select
              className="settings-select"
              value={themeId ?? ''}
              onChange={(event) => setTheme(event.target.value || null)}
              aria-label="Theme"
            >
              <option value="">Default</option>
              {themes.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.label}
                </option>
              ))}
            </select>
          </label>
        </section>
      </div>
    </ModalShell>
  );
}

function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <ModalShell title="Controls & Workflow" subtitle="A quick reference for moving around Schematic." icon={<Keyboard size={16} />} onClose={onClose} width={600}>
      <div className="help-grid">
        <section>
          <h3>Graph</h3>
          <div className="shortcut-row"><span>Add node</span><kbd>Right-click</kbd></div>
          <div className="shortcut-row"><span>Grab / move</span><kbd>Left drag</kbd></div>
          <div className="shortcut-row"><span>Marquee select</span><kbd>Left drag background</kbd></div>
          <div className="shortcut-row"><span>Pan</span><kbd>Right / middle drag</kbd></div>
          <div className="shortcut-row"><span>Zoom</span><kbd>Mouse wheel</kbd></div>
          <div className="shortcut-row"><span>Connect pin</span><kbd>Drag pin</kbd></div>
          <div className="shortcut-row"><span>Search compatible</span><kbd>Drop pin in empty space</kbd></div>
          <div className="shortcut-row"><span>Break pin links</span><kbd>Alt + click pin</kbd></div>
          <div className="shortcut-row"><span>Delete selection</span><kbd>Del</kbd></div>
          <div className="shortcut-row"><span>Copy / paste nodes</span><kbd>Ctrl/Cmd+C / Ctrl/Cmd+V</kbd></div>
          <div className="shortcut-row"><span>Search nodes</span><kbd>Ctrl/Cmd+K</kbd></div>
          <div className="shortcut-row"><span>Find node</span><kbd>Ctrl/Cmd+F</kbd></div>
          <div className="shortcut-row"><span>Snap to grid</span><kbd>Ctrl/Cmd+Shift+G</kbd></div>
          <div className="shortcut-row"><span>Minimap</span><kbd>Ctrl/Cmd+M</kbd></div>
          <div className="shortcut-row"><span>Undo / redo</span><kbd>Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z</kbd></div>
        </section>
        <section>
          <h3>Source</h3>
          <p>Switch to Source to edit the generated program directly. <strong>Apply to Graph</strong> parses the code and rebuilds every graph in one undo step. Parse errors keep the graph untouched.</p>
          <h3>Project</h3>
          <p>Projects save automatically in this browser. Export a project as JSON to move it between machines, or export the current source file for use elsewhere.</p>
          <h3>Typing</h3>
          <p>Variables, parameters and functions are checked against all eight target languages. Use the language picker in the top bar to switch between Python, JavaScript, TypeScript, C#, Java, C++, Go and Rust.</p>
        </section>
      </div>
      <div className="modal-actions">
        <button className="button primary" onClick={onClose}>Got it</button>
      </div>
    </ModalShell>
  );
}

export function Dialogs() {
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);
  const prompt = useAppStore((s) => s.prompt);
  const closePrompt = useAppStore((s) => s.closePrompt);

  if (prompt) {
    return (
      <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) closePrompt(); }}>
        <div className="modal prompt-modal" role="alertdialog" aria-modal="true" aria-label={prompt.title}>
          <div className="modal-head">
            <span className="modal-icon warning"><AlertCircle size={17} /></span>
            <div className="modal-heading">
              <h2>{prompt.title}</h2>
              <p>{prompt.message}</p>
            </div>
            <button className="icon-button small" onClick={closePrompt} aria-label="Close">
              <X size={15} />
            </button>
          </div>
          <div className="modal-actions">
            {prompt.buttons.map((b) => (
              <button key={b.label} className={`button ${b.tone === 'primary' ? 'primary' : b.tone === 'danger' ? 'danger' : 'ghost'}`} onClick={b.action}>
                {b.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!modal) return null;
  if (modal.kind === 'variable') return <VariableDialog key={modal.variableId ?? 'new'} variableId={modal.variableId} onClose={closeModal} />;
  if (modal.kind === 'function') return <FunctionDialog key={modal.graphId ?? 'new'} graphId={modal.graphId} onClose={closeModal} />;
  if (modal.kind === 'project') return <ProjectDialog key={modal.projectId ?? 'new'} projectId={modal.projectId} onClose={closeModal} />;
  if (modal.kind === 'settings') return <SettingsDialog onClose={closeModal} />;
  return <HelpDialog onClose={closeModal} />;
}
