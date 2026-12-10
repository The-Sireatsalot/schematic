import { create } from 'zustand';
import type { Connection, EdgeChange, NodeChange } from '@xyflow/react';
import type {
  DataType,
  GraphDoc,
  GraphEdge,
  GraphNode,
  GraphVariable,
  LanguageId,
  NodeType,
  Project,
  PromptState,
  ViewMode,
} from './types';
import { LANGUAGE_IDS, LANGUAGES } from './types';
import { deepClone, RESERVED_WORDS, uid, validIdentifier } from './util';
import { connectionAllowed, getNodePins, NODE_DEFS } from './nodes';
import { canConnect } from './compiler/ir';
import { deleteGraphNodes, reconcileNodeEdges } from './graphEdges';
import { compileProgram, compileProject } from './compiler/compileGraph';
import { runProgram } from './compiler/interpreter';
import { importSource } from './compiler/importProgram';
import type { SourceIssue } from './compiler/exprParser';
import { blankProject, buildSeedProject } from './seed';
import { layoutGraph } from './layout';
import { desktopBridge, fileBaseName } from './desktop';

const DB_KEY = 'schematic.db.v1';

export type SaveState = 'saved' | 'saving' | 'unsaved';
export type ToastTone = 'info' | 'success' | 'error';

export interface Toast {
  id: string;
  message: string;
  tone: ToastTone;
}

export type ModalState =
  | { kind: 'variable'; variableId?: string }
  | { kind: 'function'; graphId?: string }
  | { kind: 'project'; projectId?: string }
  | { kind: 'help' };

export interface NewFunctionInput {
  name: string;
  returnType: 'void' | DataType;
  params: Array<{ id?: string; name: string; type: DataType }>;
}

export interface AddNodeOptions {
  variableId?: string;
  functionId?: string;
  source?: { nodeId: string; handle: string };
}

interface StoredDb {
  projects: Project[];
  activeProjectId: string;
  /** Unapplied Source text, saved so a reload cannot silently lose it. */
  sourceDraft?: string;
  sourceProjectId?: string;
  /** A project that was saved to disk keeps its link across reloads. */
  filePath?: string;
  fileProjectId?: string;
}

interface AppStore {
  projects: Project[];
  activeProjectId: string;
  filePath: string | null;
  fileName: string | null;
  mode: ViewMode;
  past: Project[];
  future: Project[];
  saveState: SaveState;
  sourceDraft: string;
  sourceBase: string;
  sourceIssues: SourceIssue[];
  prompt: PromptState | null;
  modal: ModalState | null;
  toasts: Toast[];
  focusedNodeId: string | null;
  focusNonce: number;
  fitNonce: number;
  runLines: string[];
  runError: string | null;
  runSteps: number;
  runPanelOpen: boolean;
  runRan: boolean;
  runProjectId: string | null;

  flushPersist: () => void;

  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
  toast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;
  openPrompt: (prompt: PromptState) => void;
  closePrompt: () => void;
  openModal: (modal: ModalState) => void;
  closeModal: () => void;

  newProject: (name: string) => void;
  openProject: (id: string) => void;
  renameProject: (name: string) => boolean;
  requestDeleteProject: (id: string) => void;
  deleteProject: (id: string) => void;
  importProject: (project: Project) => void;
  openFile: () => Promise<void>;
  openFileAt: (path: string) => Promise<void>;
  saveFile: (saveAs?: boolean) => Promise<void>;

  setActiveGraph: (id: string) => void;
  addVariable: (name: string, type: DataType) => boolean;
  updateVariable: (id: string, patch: { name?: string; type?: DataType }) => boolean;
  requestDeleteVariable: (id: string) => void;
  deleteVariable: (id: string) => void;
  addFunction: (input: NewFunctionInput) => boolean;
  updateFunction: (graphId: string, input: NewFunctionInput) => boolean;
  requestDeleteFunction: (graphId: string) => void;
  deleteFunction: (graphId: string) => void;

  addNode: (type: NodeType, position: { x: number; y: number }, options?: AddNodeOptions) => string | null;
  updateNodeParams: (nodeId: string, patch: Record<string, unknown>, history?: boolean) => void;
  deleteNodes: (ids: string[]) => void;
  duplicateNode: (id: string) => void;
  breakPinLinks: (nodeId: string, handle: string) => void;
  breakAllLinks: (nodeId: string) => void;
  connect: (connection: Connection) => boolean;
  applyNodeChanges: (changes: NodeChange[]) => void;
  applyEdgeChanges: (changes: EdgeChange[]) => void;
  focusNode: (nodeId: string) => void;
  run: () => void;
  clearRun: () => void;
  closeRun: () => void;
  copySelection: () => boolean;
  pasteClipboard: () => boolean;
  selectAllNodes: () => boolean;
  tidyGraph: () => void;

  requestMode: (mode: ViewMode) => void;
  enterSourceMode: () => void;
  setSourceDraft: (text: string) => void;
  revertSource: () => void;
  applySource: (nextLanguage?: LanguageId) => boolean;
  requestLanguage: (language: LanguageId) => void;
  setLanguage: (language: LanguageId) => void;
}

/* ------------------------------------------------------------------ */
/*  Persistence                                                       */
/* ------------------------------------------------------------------ */

const DATA_TYPES = new Set(['int', 'float', 'bool', 'string', 'list<int>', 'list<float>', 'list<bool>', 'list<string>']);
const VALUE_TYPES = new Set(['int', 'float', 'bool', 'string', 'void']);
const PARAM_TYPES = new Set(['int', 'float', 'bool', 'string']);
const NODE_TYPE_SET = new Set(Object.keys(NODE_DEFS));

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Validate enough structure that a hostile or damaged file cannot reach the canvas. */
function isProject(value: unknown): value is Project {
  if (!isRecord(value)) return false;
  const p = value;
  if (
    typeof p.id !== 'string' ||
    typeof p.name !== 'string' ||
    typeof p.targetLanguage !== 'string' ||
    !LANGUAGE_IDS.includes(p.targetLanguage as LanguageId) ||
    !Array.isArray(p.graphs) ||
    p.graphs.length === 0
  ) {
    return false;
  }
  let mains = 0;
  const graphIds = new Set<string>();
  for (const graphValue of p.graphs) {
    if (!isRecord(graphValue)) return false;
    const g = graphValue;
    if (
      typeof g.id !== 'string' ||
      graphIds.has(g.id) ||
      typeof g.name !== 'string' ||
      (g.kind !== 'main' && g.kind !== 'function') ||
      !Array.isArray(g.nodes) ||
      !Array.isArray(g.edges) ||
      !Array.isArray(g.variables) ||
      !Array.isArray(g.params) ||
      typeof g.returnType !== 'string' ||
      !VALUE_TYPES.has(g.returnType)
    ) {
      return false;
    }
    graphIds.add(g.id);
    if (g.kind === 'main') mains++;
    const nodeIds = new Set<string>();
    for (const nodeValue of g.nodes) {
      if (!isRecord(nodeValue)) return false;
      const n = nodeValue;
      if (
        typeof n.id !== 'string' ||
        nodeIds.has(n.id) ||
        typeof n.type !== 'string' ||
        !NODE_TYPE_SET.has(n.type) ||
        !isRecord(n.position) ||
        typeof n.position.x !== 'number' ||
        typeof n.position.y !== 'number' ||
        !Number.isFinite(n.position.x) ||
        !Number.isFinite(n.position.y) ||
        !isRecord(n.data) ||
        !isRecord(n.data.params)
      ) {
        return false;
      }
      nodeIds.add(n.id);
    }
    const edgeIds = new Set<string>();
    for (const edgeValue of g.edges) {
      if (!isRecord(edgeValue)) return false;
      const e = edgeValue;
      if (
        typeof e.id !== 'string' ||
        edgeIds.has(e.id) ||
        typeof e.source !== 'string' ||
        typeof e.target !== 'string' ||
        typeof e.sourceHandle !== 'string' ||
        typeof e.targetHandle !== 'string' ||
        !nodeIds.has(e.source) ||
        !nodeIds.has(e.target)
      ) {
        return false;
      }
      if (e.data !== undefined) {
        if (!isRecord(e.data) || (e.data.kind !== 'exec' && e.data.kind !== 'data')) return false;
      }
      edgeIds.add(e.id);
    }
    for (const variableValue of g.variables) {
      if (!isRecord(variableValue)) return false;
      if (
        typeof variableValue.id !== 'string' ||
        typeof variableValue.name !== 'string' ||
        typeof variableValue.type !== 'string' ||
        !DATA_TYPES.has(variableValue.type)
      ) {
        return false;
      }
    }
    for (const paramValue of g.params) {
      if (!isRecord(paramValue)) return false;
      if (
        typeof paramValue.id !== 'string' ||
        typeof paramValue.name !== 'string' ||
        typeof paramValue.type !== 'string' ||
        !PARAM_TYPES.has(paramValue.type)
      ) {
        return false;
      }
    }
  }
  return mains === 1;
}

function normalizeProject(project: Project): Project {
  const graphs = project.graphs.map((g) => ({
    ...g,
    nodes: g.nodes.map((n) => ({ ...n, selected: false, dragging: false })),
  }));
  const activeGraphId = graphs.some((g) => g.id === project.activeGraphId)
    ? project.activeGraphId
    : graphs.find((g) => g.kind === 'main')!.id;
  return { ...project, graphs, activeGraphId, updatedAt: project.updatedAt || Date.now() };
}

function loadInitial(): StoredDb {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(DB_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredDb>;
      const projects = Array.isArray(parsed.projects) ? parsed.projects.filter(isProject).map(normalizeProject) : [];
      if (projects.length) {
        const activeProjectId = projects.some((p) => p.id === parsed.activeProjectId)
          ? parsed.activeProjectId!
          : projects[0].id;
        const sourceDraft =
          typeof parsed.sourceDraft === 'string' && parsed.sourceProjectId === activeProjectId
            ? parsed.sourceDraft
            : undefined;
        const filePath =
          typeof parsed.filePath === 'string' && parsed.fileProjectId === activeProjectId
            ? parsed.filePath
            : undefined;
        return {
          projects,
          activeProjectId,
          ...(sourceDraft !== undefined ? { sourceDraft, sourceProjectId: activeProjectId } : {}),
          ...(filePath !== undefined ? { filePath, fileProjectId: activeProjectId } : {}),
        };
      }
    }
  } catch {
    // A corrupt local database should not prevent the app from opening.
  }
  const seed = buildSeedProject();
  try {
    localStorage.setItem(DB_KEY, JSON.stringify({ projects: [seed], activeProjectId: seed.id }));
  } catch {
    // Storage can be unavailable; the app still works for this session.
  }
  return { projects: [seed], activeProjectId: seed.id };
}

function activeProjectOf(state: { projects: Project[]; activeProjectId: string }): Project {
  return state.projects.find((p) => p.id === state.activeProjectId) ?? state.projects[0];
}

function withProject(state: AppStore, project: Project): Project[] {
  return state.projects.map((p) => (p.id === project.id ? project : p));
}

function generatedCode(project: Project): string {
  return compileProject(project, project.targetLanguage).code;
}

function dbFor(state: AppStore): StoredDb {
  const active = activeProjectOf(state);
  return {
    projects: state.projects,
    activeProjectId: state.activeProjectId,
    ...(state.mode === 'source' && state.sourceDraft !== state.sourceBase
      ? { sourceDraft: state.sourceDraft, sourceProjectId: active.id }
      : {}),
    ...(state.filePath ? { filePath: state.filePath, fileProjectId: active.id } : {}),
  };
}

let linkedWrite: Promise<unknown> = Promise.resolve();

function writeLinkedFile() {
  const state = useAppStore.getState();
  const files = desktopBridge()?.files;
  if (!state.filePath || !files) return;
  const target = state.filePath;
  const text = JSON.stringify(activeProjectOf(state), null, 2);
  // Serialize writes so a slow, older save cannot land after a newer one.
  linkedWrite = linkedWrite
    .then(() => files.save(target, text))
    .then((result) => {
      if (result?.error) useAppStore.setState({ saveState: 'unsaved' });
    })
    .catch(() => undefined);
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePersist() {
  useAppStore.setState({ saveState: 'saving' });
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writePersist();
  }, 450);
}

function writePersist() {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(dbFor(useAppStore.getState())));
    useAppStore.setState({ saveState: 'saved' });
    writeLinkedFile();
  } catch {
    useAppStore.setState({ saveState: 'unsaved' });
  }
}

interface NodeClipboard {
  nodes: GraphNode[];
  edges: GraphEdge[];
  variables: Map<string, string>;
  pastes: number;
}
let nodeClipboard: NodeClipboard | null = null;

const initial = loadInitial();
const initialDraft = initial.sourceDraft;
const restoredBase = initialDraft !== undefined ? generatedCode(activeProjectOf(initial)) : '';
const hasRestoredDraft = initialDraft !== undefined && initialDraft !== restoredBase;
const restoredDraft = hasRestoredDraft ? initialDraft! : '';

export const useAppStore = create<AppStore>((set, get) => {
  const editActive = (mutator: (draft: Project) => boolean | void, history = true): boolean => {
    const state = get();
    const current = activeProjectOf(state);
    const before = deepClone(current);
    const draft = deepClone(current);
    const result = mutator(draft);
    if (result === false) return false;
    draft.updatedAt = Date.now();
    set({
      projects: withProject(state, draft),
      past: history ? [...state.past, before].slice(-80) : state.past,
      future: history ? [] : state.future,
    });
    schedulePersist();
    return true;
  };

  const modalClose = () => set({ modal: null });

  /** Guard actions that replace the active project while Source has unapplied edits. */
  const guardSourceChanges = (label: string, proceed: () => void): boolean => {
    const state = get();
    if (state.mode !== 'source' || state.sourceDraft === state.sourceBase) return false;
    set({
      prompt: {
        title: 'Apply source changes first?',
        message: `The source editor has changes that are not on the graph yet. Apply or discard them before ${label}.`,
        buttons: [
          {
            label: 'Apply & Continue',
            tone: 'primary',
            action: () => {
              set({ prompt: null });
              if (get().applySource()) proceed();
            },
          },
          {
            label: 'Discard & Continue',
            tone: 'danger',
            action: () => {
              set({ prompt: null, sourceDraft: get().sourceBase, sourceIssues: [] });
              proceed();
            },
          },
          { label: 'Cancel', tone: 'plain', action: () => set({ prompt: null }) },
        ],
      },
    });
    return true;
  };

  const promptDeleteProject = (id: string) => {
    const project = get().projects.find((p) => p.id === id);
    if (!project) return;
    if (get().projects.length <= 1) {
      get().toast('Keep at least one project.', 'error');
      return;
    }
    set({
      prompt: {
        title: 'Delete project?',
        message: `"${project.name}" will be removed from this browser. This cannot be undone.`,
        buttons: [
          {
            label: 'Delete Project',
            tone: 'danger',
            action: () => {
              set({ prompt: null });
              get().deleteProject(id);
            },
          },
          { label: 'Cancel', tone: 'plain', action: () => set({ prompt: null }) },
        ],
      },
    });
  };

  const promptDeleteVariable = (id: string) => {
    const state = get();
    const project = activeProjectOf(state);
    const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
    const variable = graph.variables.find((v) => v.id === id);
    if (!variable) return;
    const used = graph.nodes.filter(
      (n) =>
        (n.type === 'setVar' || n.type === 'getVar' || n.type === 'listPush' || n.type === 'listSet') &&
        n.data.params.variableId === id
    ).length;
    set({
      prompt: {
        title: 'Delete variable?',
        message:
          used > 0
            ? `"${variable.name}" is used by ${used} node${used === 1 ? '' : 's'}. Deleting it also removes those nodes and their wires.`
            : `"${variable.name}" will be removed from this graph.`,
        buttons: [
          {
            label: used > 0 ? 'Delete Variable & Nodes' : 'Delete Variable',
            tone: 'danger',
            action: () => {
              set({ prompt: null });
              get().deleteVariable(id);
            },
          },
          { label: 'Cancel', tone: 'plain', action: () => set({ prompt: null }) },
        ],
      },
    });
  };

  const promptDeleteFunction = (graphId: string) => {
    const state = get();
    const project = activeProjectOf(state);
    const graph = project.graphs.find((g) => g.id === graphId);
    if (!graph || graph.kind !== 'function') return;
    const callers = project.graphs.reduce(
      (sum, g) => sum + g.nodes.filter((n) => n.type === 'call' && n.data.params.functionId === graphId).length,
      0
    );
    set({
      prompt: {
        title: 'Delete function?',
        message:
          callers > 0
            ? `"${graph.name}" and ${callers} call node${callers === 1 ? '' : 's'} that use it will be removed.`
            : `"${graph.name}" will be removed from this project.`,
        buttons: [
          {
            label: 'Delete Function',
            tone: 'danger',
            action: () => {
              set({ prompt: null });
              get().deleteFunction(graphId);
            },
          },
          { label: 'Cancel', tone: 'plain', action: () => set({ prompt: null }) },
        ],
      },
    });
  };

  const loadFileText = (text: string, filePath: string): boolean => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      get().toast('That file is not valid JSON.', 'error');
      return false;
    }
    let candidate: unknown = parsed;
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      if (record.project !== undefined) candidate = record.project;
      else if (Array.isArray(record.projects) && record.projects[0] !== undefined) candidate = record.projects[0];
    }
    if (!isProject(candidate)) {
      get().toast('That file is not a Schematic project.', 'error');
      return false;
    }
    const load = () => {
      const project = normalizeProject({
        ...deepClone(candidate),
        id: uid('proj'),
        name: candidate.name || 'Imported Project',
        updatedAt: Date.now(),
      });
      set((state) => ({
        projects: [...state.projects, project],
        activeProjectId: project.id,
        filePath,
        fileName: fileBaseName(filePath),
        past: [],
        future: [],
        mode: 'graph',
        modal: null,
        prompt: null,
        sourceDraft: '',
        sourceBase: '',
        sourceIssues: [],
        focusedNodeId: null,
        fitNonce: state.fitNonce + 1,
      }));
      schedulePersist();
      get().toast('Project opened from file.', 'success');
    };
    if (guardSourceChanges('opening a file', load)) return true;
    load();
    return true;
  };

  return {
    projects: initial.projects,
    activeProjectId: initial.activeProjectId,
    mode: hasRestoredDraft ? 'source' : 'graph',
    past: [],
    future: [],
    saveState: 'saved',
    sourceDraft: restoredDraft,
    sourceBase: hasRestoredDraft ? restoredBase : '',
    sourceIssues: [],
    prompt: null,
    modal: null,
    toasts: [],
    focusedNodeId: null,
    focusNonce: 0,
    fitNonce: 0,
    runLines: [],
    runError: null,
    runSteps: 0,
    runPanelOpen: false,
    runRan: false,
    runProjectId: null,
    filePath: initial.filePath ?? null,
    fileName: initial.filePath ? fileBaseName(initial.filePath) : null,

    flushPersist: () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      writePersist();
    },

    checkpoint: () => {
      const state = get();
      const current = activeProjectOf(state);
      set({ past: [...state.past, deepClone(current)].slice(-80), future: [] });
    },

    undo: () => {
      const state = get();
      if (!state.past.length) {
        get().toast('Nothing left to undo.', 'info');
        return;
      }
      const previous = state.past[state.past.length - 1];
      const current = deepClone(activeProjectOf(state));
      set({
        projects: withProject(state, previous),
        past: state.past.slice(0, -1),
        future: [current, ...state.future].slice(0, 80),
        activeProjectId: previous.id,
        fitNonce: state.fitNonce + 1,
      });
      schedulePersist();
    },

    redo: () => {
      const state = get();
      if (!state.future.length) {
        get().toast('Nothing left to redo.', 'info');
        return;
      }
      const next = state.future[0];
      const current = deepClone(activeProjectOf(state));
      set({
        projects: withProject(state, next),
        past: [...state.past, current].slice(-80),
        future: state.future.slice(1),
        activeProjectId: next.id,
        fitNonce: state.fitNonce + 1,
      });
      schedulePersist();
    },

    toast: (message, tone = 'info') => {
      const id = uid('toast');
      set((state) => ({ toasts: [...state.toasts.slice(-3), { id, message, tone }] }));
      setTimeout(() => {
        set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
      }, 3600);
    },
    dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
    openPrompt: (prompt) => set({ prompt }),
    closePrompt: () => set({ prompt: null }),
    openModal: (modal) => set({ modal }),
    closeModal: modalClose,

    newProject: (name) => {
      if (guardSourceChanges('creating a new project', () => get().newProject(name))) return;
      const project = blankProject(name.trim() || 'Untitled Project');
      set((state) => ({
        projects: [...state.projects, project],
        activeProjectId: project.id,
        filePath: null,
        fileName: null,
        past: [],
        future: [],
        mode: 'graph',
        modal: null,
        sourceDraft: '',
        sourceBase: '',
        sourceIssues: [],
        focusedNodeId: null,
        fitNonce: state.fitNonce + 1,
      }));
      schedulePersist();
      get().toast('New project created.', 'success');
    },

    openProject: (id) => {
      const project = get().projects.find((p) => p.id === id);
      if (!project) return;
      if (guardSourceChanges('opening another project', () => get().openProject(id))) return;
      set({
        activeProjectId: id,
        filePath: null,
        fileName: null,
        past: [],
        future: [],
        mode: 'graph',
        prompt: null,
        sourceDraft: '',
        sourceBase: '',
        sourceIssues: [],
        focusedNodeId: null,
        modal: null,
        fitNonce: get().fitNonce + 1,
      });
      schedulePersist();
    },

    renameProject: (name) => {
      const clean = name.trim();
      if (!clean) {
        get().toast('Give the project a name.', 'error');
        return false;
      }
      const ok = editActive((draft) => {
        draft.name = clean;
      });
      if (ok) {
        set({ modal: null });
        get().toast('Project renamed.', 'success');
      }
      return ok;
    },

    requestDeleteProject: promptDeleteProject,
    deleteProject: (id) => {
      const state = get();
      if (state.projects.length <= 1) {
        get().toast('Keep at least one project.', 'error');
        return;
      }
      const projects = state.projects.filter((p) => p.id !== id);
      const deletingActive = state.activeProjectId === id;
      const activeProjectId = deletingActive ? projects[0].id : state.activeProjectId;
      set({
        projects,
        activeProjectId,
        filePath: deletingActive ? null : state.filePath,
        fileName: deletingActive ? null : state.fileName,
        past: [],
        future: [],
        mode: 'graph',
        prompt: null,
        modal: null,
        focusedNodeId: null,
      });
      schedulePersist();
      get().toast('Project deleted.', 'info');
    },

    importProject: (project) => {
      if (!isProject(project)) {
        get().toast('That file is not a Schematic project.', 'error');
        return;
      }
      if (guardSourceChanges('importing a project', () => get().importProject(project))) return;
      const imported = normalizeProject({
        ...deepClone(project),
        id: uid('proj'),
        name: project.name || 'Imported Project',
        updatedAt: Date.now(),
      });
      set((state) => ({
        projects: [...state.projects, imported],
        activeProjectId: imported.id,
        filePath: null,
        fileName: null,
        past: [],
        future: [],
        mode: 'graph',
        modal: null,
        sourceDraft: '',
        sourceBase: '',
        sourceIssues: [],
        focusedNodeId: null,
        fitNonce: state.fitNonce + 1,
      }));
      schedulePersist();
      get().toast('Project imported.', 'success');
    },

    openFile: async () => {
      const bridge = desktopBridge();
      if (!bridge?.files) {
        get().toast('File opening is available in the desktop app.', 'info');
        return;
      }
      const result = await bridge.files.open();
      if (!result) return;
      if (result.error || typeof result.text !== 'string') {
        get().toast(result.error ?? 'Could not read that file.', 'error');
        return;
      }
      loadFileText(result.text, result.path);
    },

    openFileAt: async (path) => {
      const bridge = desktopBridge();
      if (!bridge?.files) return;
      const result = await bridge.files.read(path);
      if (result.error || typeof result.text !== 'string') {
        get().toast(result.error ?? 'Could not read that file.', 'error');
        return;
      }
      loadFileText(result.text, result.path ?? path);
    },

    saveFile: async (saveAs = false) => {
      const bridge = desktopBridge();
      if (!bridge?.files) {
        get().toast('File saving is available in the desktop app.', 'info');
        return;
      }
      const state = get();
      const project = activeProjectOf(state);
      const text = JSON.stringify(project, null, 2);
      try {
        const result =
          !saveAs && state.filePath
            ? await bridge.files.save(state.filePath, text)
            : await bridge.files.saveAs(project.name, text);
        if (!result) return;
        if (result.error || !result.path) {
          get().toast(result.error ?? 'Could not save that file.', 'error');
          return;
        }
        set({ filePath: result.path, fileName: fileBaseName(result.path) });
        schedulePersist();
        get().toast('Project saved to file.', 'success');
      } catch (error) {
        get().toast(`Could not save: ${error instanceof Error ? error.message : String(error)}`, 'error');
      }
    },

    setActiveGraph: (id) => {
      const state = get();
      const project = activeProjectOf(state);
      if (!project.graphs.some((g) => g.id === id) || project.activeGraphId === id) return;
      const draft = deepClone(project);
      draft.activeGraphId = id;
      draft.updatedAt = Date.now();
      set({ projects: withProject(state, draft), focusedNodeId: null, fitNonce: state.fitNonce + 1 });
      schedulePersist();
    },

    addVariable: (name, type) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const clean = name.trim();
      const error = describeVariableName(graph, clean);
      if (error) {
        get().toast(error, 'error');
        return false;
      }
      const variable: GraphVariable = { id: uid('v'), name: clean, type };
      const ok = editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        if (!g) return false;
        g.variables.push(variable);
      });
      if (ok) {
        set({ modal: null });
        get().toast(`Variable "${clean}" added.`, 'success');
      }
      return ok;
    },

    updateVariable: (id, patch) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const existing = graph.variables.find((v) => v.id === id);
      if (!existing) return false;
      const nextName = patch.name?.trim() ?? existing.name;
      const error = describeVariableName(graph, nextName, id);
      if (error) {
        get().toast(error, 'error');
        return false;
      }
      const ok = editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        const v = g?.variables.find((x) => x.id === id);
        if (!g || !v) return false;
        v.name = nextName;
        if (patch.type) v.type = patch.type;
        for (const node of g.nodes) {
          if (
            (node.type === 'setVar' || node.type === 'getVar' || node.type === 'listPush' || node.type === 'listSet') &&
            node.data.params.variableId === id
          ) {
            reconcileNodeEdges(draft, g, node);
          }
        }
      });
      if (ok) {
        set({ modal: null });
        get().toast('Variable updated.', 'success');
      }
      return ok;
    },

    requestDeleteVariable: promptDeleteVariable,
    deleteVariable: (id) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const variable = graph.variables.find((v) => v.id === id);
      if (!variable) return;
      editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        if (!g) return false;
        const nodeIds = new Set(
          g.nodes
            .filter(
              (n) =>
                (n.type === 'setVar' || n.type === 'getVar' || n.type === 'listPush' || n.type === 'listSet') &&
                n.data.params.variableId === id
            )
            .map((n) => n.id)
        );
        g.variables = g.variables.filter((v) => v.id !== id);
        deleteGraphNodes(g, nodeIds);
      });
      set({ prompt: null, modal: null });
      get().toast(`Variable "${variable.name}" deleted.`, 'info');
    },

    addFunction: (input) => {
      const state = get();
      const project = activeProjectOf(state);
      const name = input.name.trim();
      const error = describeFunctionName(project, name);
      if (error) {
        get().toast(error, 'error');
        return false;
      }
      const paramError = describeParams(input.params);
      if (paramError) {
        get().toast(paramError, 'error');
        return false;
      }
      const graphId = uid('g');
      const params = input.params.map((p) => ({ id: uid('p'), name: p.name.trim(), type: p.type }));
      const graph: GraphDoc = {
        id: graphId,
        name,
        kind: 'function',
        params,
        returnType: input.returnType,
        variables: [],
        nodes: [{ id: `entry_${graphId}`, type: 'functionEntry', position: { x: 60, y: 220 }, data: { params: {} } }],
        edges: [],
      };
      const ok = editActive((draft) => {
        draft.graphs.push(graph);
        draft.activeGraphId = graphId;
      });
      if (ok) {
        set({ modal: null, focusedNodeId: null });
        get().toast(`Function "${name}" added.`, 'success');
      }
      return ok;
    },

    updateFunction: (graphId, input) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === graphId);
      if (!graph || graph.kind !== 'function') return false;
      const name = input.name.trim();
      const error = describeFunctionName(project, name, graphId);
      if (error) {
        get().toast(error, 'error');
        return false;
      }
      const paramError = describeParams(input.params);
      if (paramError) {
        get().toast(paramError, 'error');
        return false;
      }
      const params = input.params.map((p) => ({
        id: p.id ?? uid('p'),
        name: p.name.trim(),
        type: p.type,
      }));
      const ok = editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graphId);
        if (!g) return false;
        g.name = name;
        g.params = params;
        g.returnType = input.returnType;
        const entry = g.nodes.find((node) => node.type === 'functionEntry');
        if (entry) reconcileNodeEdges(draft, g, entry, { bridgeExec: false });
        for (const node of g.nodes) {
          if (node.type === 'return') reconcileNodeEdges(draft, g, node, { bridgeExec: false });
        }
        for (const other of draft.graphs) {
          for (const node of other.nodes) {
            if (node.type === 'call' && node.data.params.functionId === graphId) {
              reconcileNodeEdges(draft, other, node);
            }
          }
        }
      });
      if (ok) {
        set({ modal: null });
        get().toast('Function updated.', 'success');
      }
      return ok;
    },

    requestDeleteFunction: promptDeleteFunction,
    deleteFunction: (graphId) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === graphId);
      if (!graph || graph.kind !== 'function') return;
      editActive((draft) => {
        const callIds = new Map<string, Set<string>>();
        for (const g of draft.graphs) {
          const ids = new Set(
            g.nodes
              .filter((n) => n.type === 'call' && n.data.params.functionId === graphId)
              .map((n) => n.id)
          );
          if (ids.size) callIds.set(g.id, ids);
        }
        draft.graphs = draft.graphs.filter((g) => g.id !== graphId);
        for (const g of draft.graphs) {
          const ids = callIds.get(g.id);
          if (!ids) continue;
          deleteGraphNodes(g, ids);
        }
        const main = draft.graphs.find((g) => g.kind === 'main');
        draft.activeGraphId = main?.id ?? draft.graphs[0]?.id ?? '';
      });
      set({ prompt: null, modal: null, focusedNodeId: null });
      get().toast(`Function "${graph.name}" deleted.`, 'info');
    },

    addNode: (type, position, options = {}) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      if (type === 'onStart' || type === 'functionEntry') return null;
      if (type === 'return' && graph.kind === 'main') {
        get().toast('Main has no return value. Add a Return node inside a function graph.', 'error');
        return null;
      }
      const functions = project.graphs.filter((g) => g.kind === 'function');
      if (type === 'call' && !functions.length) {
        get().toast('Create a function before adding a Call node.', 'error');
        return null;
      }
      if ((type === 'setVar' || type === 'getVar') && !graph.variables.length) {
        get().toast('Add a variable before adding variable nodes.', 'error');
        return null;
      }
      const baseParams = deepClone(NODE_DEFS[type].defaults);
      if (type === 'setVar' || type === 'getVar') {
        const requested = options.variableId ?? graph.variables[0]?.id;
        if (!requested || !graph.variables.some((v) => v.id === requested)) {
          get().toast('Choose a variable first.', 'error');
          return null;
        }
        baseParams.variableId = requested;
      }
      if (type === 'call') {
        const requested = options.functionId ?? functions[0]?.id;
        if (!requested || !functions.some((g) => g.id === requested)) {
          get().toast('Choose a function first.', 'error');
          return null;
        }
        baseParams.functionId = requested;
      }
      if (type === 'forLoop') {
        const used = new Set(graph.variables.map((v) => v.name));
        for (const n of graph.nodes) {
          if (n.type === 'forLoop' && typeof n.data.params.indexName === 'string') used.add(n.data.params.indexName);
        }
        let index = 'i';
        let n = 2;
        while (used.has(index)) index = `i${n++}`;
        baseParams.indexName = index;
        baseParams.step = Number(baseParams.step) > 0 ? Number(baseParams.step) : 1;
      }
      const node: GraphNode = {
        id: uid('n'),
        type,
        position: { x: Math.round(position.x), y: Math.round(position.y) },
        data: { params: baseParams },
        selected: true,
      };
      const sourceNode = options.source ? graph.nodes.find((n) => n.id === options.source!.nodeId) : undefined;
      const sourcePins = sourceNode ? getNodePins(sourceNode, graph, project.graphs) : null;
      const sourcePin = sourcePins?.outputs.find((p) => p.id === options.source?.handle);
      const newPins = getNodePins(node, graph, project.graphs);
      let targetHandle: string | null = null;
      if (sourcePin) {
        if (sourcePin.kind === 'exec') targetHandle = 'in';
        else {
          const target = newPins.inputs.find((p) => p.kind === 'data' && canConnect(sourcePin.type, p.type));
          targetHandle = target?.id ?? null;
        }
        if (!targetHandle) {
          get().toast('That node has no matching input for this pin.', 'error');
          return null;
        }
      }
      editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        if (!g) return false;
        for (const old of g.nodes) old.selected = false;
        g.nodes.push(node);
        if (options.source && targetHandle) {
          const edgeId = uid('e');
          g.edges = g.edges.filter((e) => !(e.target === node.id && e.targetHandle === targetHandle));
          if (sourcePin?.kind === 'exec') {
            g.edges = g.edges.filter((e) => !(e.source === options.source!.nodeId && e.sourceHandle === options.source!.handle));
          }
          g.edges.push({
            id: edgeId,
            source: options.source.nodeId,
            sourceHandle: options.source.handle,
            target: node.id,
            targetHandle,
            data: sourcePin?.kind === 'exec' ? { kind: 'exec' } : { kind: 'data', type: sourcePin?.type },
          });
        }
      });
      return node.id;
    },

    updateNodeParams: (nodeId, patch, history = false) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const existing = graph.nodes.find((n) => n.id === nodeId);
      if (!existing) return;
      editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        const node = g?.nodes.find((n) => n.id === nodeId);
        if (!g || !node) return false;
        node.data.params = { ...node.data.params, ...patch };
        reconcileNodeEdges(draft, g, node);
      }, history);
    },

    deleteNodes: (ids) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const entries = new Set(graph.nodes.filter((n) => n.type === 'onStart' || n.type === 'functionEntry').map((n) => n.id));
      const deletable = ids.filter((id) => !entries.has(id));
      if (!deletable.length) {
        get().toast('Entry nodes cannot be deleted.', 'error');
        return;
      }
      const doomed = new Set(deletable);
      editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        if (!g) return false;
        deleteGraphNodes(g, doomed);
      });
    },

    duplicateNode: (id) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const node = graph.nodes.find((n) => n.id === id);
      if (!node || node.type === 'onStart' || node.type === 'functionEntry') return;
      const copy: GraphNode = {
        ...deepClone(node),
        id: uid('n'),
        position: { x: node.position.x + 40, y: node.position.y + 40 },
        selected: true,
      };
      editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        if (!g) return false;
        for (const n of g.nodes) n.selected = false;
        g.nodes.push(copy);
      });
      get().toast('Node duplicated.', 'success');
    },

    breakPinLinks: (nodeId, handle) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const exists = graph.edges.some(
        (e) => (e.source === nodeId && e.sourceHandle === handle) || (e.target === nodeId && e.targetHandle === handle)
      );
      if (!exists) return;
      editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        if (!g) return false;
        g.edges = g.edges.filter(
          (e) => !((e.source === nodeId && e.sourceHandle === handle) || (e.target === nodeId && e.targetHandle === handle))
        );
      });
      get().toast('Pin links broken.', 'info');
    },

    breakAllLinks: (nodeId) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const exists = graph.edges.some((e) => e.source === nodeId || e.target === nodeId);
      if (!exists) return;
      editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        if (!g) return false;
        g.edges = g.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
      });
      get().toast('Node links cleared.', 'info');
    },

    connect: (connection) => {
      const state = get();
      if (!connection.source || !connection.target || !connection.sourceHandle || !connection.targetHandle) return false;
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const sourceNode = graph.nodes.find((n) => n.id === connection.source);
      const targetNode = graph.nodes.find((n) => n.id === connection.target);
      if (!sourceNode || !targetNode || sourceNode.id === targetNode.id) {
        get().toast('A node cannot connect to itself.', 'error');
        return false;
      }
      if (!connectionAllowed(sourceNode, connection.sourceHandle, targetNode, connection.targetHandle, graph, project.graphs)) {
        get().toast('Those pins have incompatible types.', 'error');
        return false;
      }
      const sourcePin = getNodePins(sourceNode, graph, project.graphs).outputs.find((p) => p.id === connection.sourceHandle);
      if (!sourcePin) return false;
      const kind = sourcePin.kind;
      editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        if (!g) return false;
        g.edges = g.edges.filter(
          (e) =>
            !(e.target === connection.target && e.targetHandle === connection.targetHandle) &&
            !(kind === 'exec' && e.source === connection.source && e.sourceHandle === connection.sourceHandle)
        );
        g.edges.push({
          id: uid('e'),
          source: connection.source!,
          sourceHandle: connection.sourceHandle!,
          target: connection.target!,
          targetHandle: connection.targetHandle!,
          data: kind === 'exec' ? { kind } : { kind, type: sourcePin.type },
        });
      });
      return true;
    },

    applyNodeChanges: (changes) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      if (!graph) return;
      let changed = false;
      const removed = new Set<string>();
      const positions = new Map<string, { x: number; y: number }>();
      const selected = new Map<string, boolean>();
      const entryIds = new Set(graph.nodes.filter((n) => n.type === 'onStart' || n.type === 'functionEntry').map((n) => n.id));
      for (const change of changes) {
        if (change.type === 'remove' && !entryIds.has(change.id)) removed.add(change.id);
        else if (change.type === 'position' && change.position) positions.set(change.id, change.position);
        else if (change.type === 'select' && typeof change.selected === 'boolean') selected.set(change.id, change.selected);
      }
      const removedAny = removed.size > 0;
      const editsSelection = selected.size > 0;
      const editsPosition = positions.size > 0;
      if (!removedAny && !editsSelection && !editsPosition) return;
      const draft = deepClone(project);
      const g = draft.graphs.find((x) => x.id === graph.id);
      if (!g) return;
      if (removedAny) {
        deleteGraphNodes(g, removed);
        changed = true;
      }
      for (const n of g.nodes) {
        const pos = positions.get(n.id);
        if (pos && (n.position.x !== pos.x || n.position.y !== pos.y)) {
          n.position = pos;
          changed = true;
        }
        const sel = selected.get(n.id);
        if (sel !== undefined && Boolean(n.selected) !== sel) {
          n.selected = sel;
          changed = true;
        }
      }
      if (editsSelection) {
        // React Flow also changes edge selection separately; keep node selection in sync.
        for (const n of g.nodes) {
          if (!selected.has(n.id)) n.selected = false;
        }
      }
      if (!changed) return;
      draft.updatedAt = Date.now();
      set({ projects: withProject(state, draft) });
      schedulePersist();
    },

    applyEdgeChanges: (changes) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      if (!graph) return;
      const removed = new Set<string>();
      const selected = new Map<string, boolean>();
      for (const change of changes) {
        if (change.type === 'remove') removed.add(change.id);
        else if (change.type === 'select' && typeof change.selected === 'boolean') selected.set(change.id, change.selected);
      }
      if (!removed.size && !selected.size) return;
      const draft = deepClone(project);
      const g = draft.graphs.find((x) => x.id === graph.id);
      if (!g) return;
      let changed = false;
      if (removed.size) {
        g.edges = g.edges.filter((e) => !removed.has(e.id));
        changed = true;
      }
      for (const e of g.edges) {
        if (selected.has(e.id)) {
          const next = selected.get(e.id)!;
          if (Boolean(e.selected) !== next) {
            e.selected = next;
            changed = true;
          }
        }
      }
      if (!changed) return;
      draft.updatedAt = Date.now();
      set({ projects: withProject(state, draft) });
      schedulePersist();
    },

    focusNode: (nodeId) => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.nodes.some((n) => n.id === nodeId));
      if (!graph) return;
      const draft = deepClone(project);
      const g = draft.graphs.find((x) => x.id === graph.id);
      if (!g) return;
      draft.activeGraphId = graph.id;
      for (const n of g.nodes) n.selected = n.id === nodeId;
      for (const other of draft.graphs) {
        if (other.id !== graph.id) for (const n of other.nodes) n.selected = false;
      }
      set({
        projects: withProject(state, draft),
        focusedNodeId: nodeId,
        focusNonce: state.focusNonce + 1,
      });
      schedulePersist();
    },

    run: () => {
      const state = get();
      if (state.mode !== 'graph') return;
      const project = activeProjectOf(state);
      const { program, diagnostics } = compileProgram(project);
      if (diagnostics.some((d) => d.severity === 'error')) {
        set({
          runPanelOpen: true,
          runRan: true,
          runProjectId: project.id,
          runLines: [],
          runSteps: 0,
          runError: 'Fix the problems before you run.',
        });
        return;
      }
      const result = runProgram(program);
      set({
        runPanelOpen: true,
        runRan: true,
        runProjectId: project.id,
        runLines: result.lines,
        runSteps: result.steps,
        runError: result.error,
      });
    },

    clearRun: () => set({ runLines: [], runError: null, runSteps: 0, runRan: false }),

    closeRun: () => set({ runPanelOpen: false }),

    copySelection: () => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const selected = graph.nodes.filter(
        (node) => node.selected && node.type !== 'onStart' && node.type !== 'functionEntry'
      );
      if (!selected.length) return false;
      const ids = new Set(selected.map((node) => node.id));
      nodeClipboard = {
        nodes: deepClone(selected),
        edges: deepClone(graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target))),
        variables: new Map(graph.variables.map((variable) => [variable.id, variable.name])),
        pastes: 0,
      };
      get().toast(`Copied ${selected.length} node${selected.length === 1 ? '' : 's'}.`, 'info');
      return true;
    },

    pasteClipboard: () => {
      const state = get();
      const clip = nodeClipboard;
      if (!clip) return false;
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const remapped = new Map<string, GraphNode>();
      const kept = new Set<string>();
      for (const node of clip.nodes) {
        if (node.type === 'onStart' || node.type === 'functionEntry') continue;
        if (node.type === 'return' && graph.kind === 'main') continue;
        let variableId: string | null = null;
        if (node.type === 'setVar' || node.type === 'getVar' || node.type === 'listPush' || node.type === 'listSet') {
          const name = clip.variables.get(String(node.data.params.variableId ?? ''));
          const target = name ? graph.variables.find((variable) => variable.name === name) : undefined;
          if (!target) continue;
          variableId = target.id;
        }
        kept.add(node.id);
        remapped.set(node.id, {
          ...deepClone(node),
          id: uid('n'),
          selected: true,
          data: {
            ...deepClone(node.data),
            params: { ...node.data.params, ...(variableId ? { variableId } : {}) },
          },
        });
      }
      if (!remapped.size) {
        get().toast('Nothing to paste in this graph.', 'info');
        return true;
      }
      const offset = 40 + clip.pastes * 20;
      const pasted = [...remapped.values()].map((node) => ({
        ...node,
        position: { x: node.position.x + offset, y: node.position.y + offset },
      }));
      const edges: GraphEdge[] = clip.edges
        .filter((edge) => kept.has(edge.source) && kept.has(edge.target))
        .map((edge) => ({
          ...deepClone(edge),
          id: uid('e'),
          source: remapped.get(edge.source)!.id,
          target: remapped.get(edge.target)!.id,
        }));
      clip.pastes += 1;
      editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        if (!g) return false;
        for (const node of g.nodes) node.selected = false;
        g.nodes.push(...pasted);
        g.edges.push(...edges);
      });
      get().toast(`Pasted ${pasted.length} node${pasted.length === 1 ? '' : 's'}.`, 'success');
      return true;
    },

    selectAllNodes: () => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      if (!graph.nodes.length) return false;
      const draft = deepClone(project);
      const g = draft.graphs.find((x) => x.id === graph.id);
      if (!g) return false;
      for (const node of g.nodes) node.selected = true;
      for (const edge of g.edges) edge.selected = false;
      set({ projects: withProject(state, draft) });
      schedulePersist();
      return true;
    },

    tidyGraph: () => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const positions = layoutGraph(graph, project.graphs);
      const ok = editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        if (!g) return false;
        for (const node of g.nodes) {
          const position = positions.get(node.id);
          if (position) node.position = position;
        }
      });
      if (ok) get().toast('Graph arranged.', 'success');
    },

    requestMode: (mode) => {
      const state = get();
      if (mode === state.mode) return;
      if (mode === 'source') {
        get().enterSourceMode();
        return;
      }
      const dirty = state.sourceDraft !== state.sourceBase;
      if (!dirty) {
        set({ mode: 'graph' });
        return;
      }
      set({
        prompt: {
          title: 'Apply source changes?',
          message: 'The source editor has changes that are not on the graph yet.',
          buttons: [
            {
              label: 'Apply to Graph',
              tone: 'primary',
              action: () => {
                set({ prompt: null });
                get().applySource();
              },
            },
            {
              label: 'Discard Changes',
              tone: 'danger',
              action: () => {
                set({ prompt: null, mode: 'graph', sourceDraft: state.sourceBase, sourceIssues: [] });
                schedulePersist();
              },
            },
            { label: 'Cancel', tone: 'plain', action: () => set({ prompt: null }) },
          ],
        },
      });
    },

    enterSourceMode: () => {
      const state = get();
      const project = activeProjectOf(state);
      const code = generatedCode(project);
      set({ mode: 'source', sourceDraft: code, sourceBase: code, sourceIssues: [], prompt: null });
    },

    setSourceDraft: (text) => {
      set({ sourceDraft: text });
      schedulePersist();
    },

    revertSource: () => {
      const state = get();
      set({ sourceDraft: state.sourceBase, sourceIssues: [] });
      schedulePersist();
      get().toast('Source reverted to the generated code.', 'info');
    },

    applySource: (nextLanguage) => {
      const state = get();
      const project = activeProjectOf(state);
      const parsed = importSource(state.sourceDraft, project.targetLanguage);
      if (!parsed.graphs) {
        set({ sourceIssues: parsed.issues });
        get().toast(`Source has ${parsed.issues.length} problem${parsed.issues.length === 1 ? '' : 's'}.`, 'error');
        return false;
      }
      const targetLanguage = nextLanguage ?? project.targetLanguage;
      const draft = deepClone(project);
      draft.graphs = parsed.graphs;
      const main = parsed.graphs.find((g) => g.kind === 'main') ?? parsed.graphs[0];
      draft.activeGraphId = main.id;
      draft.targetLanguage = targetLanguage;
      draft.updatedAt = Date.now();
      const code = compileProject(draft, targetLanguage).code;
      set({
        projects: withProject(state, draft),
        past: [...state.past, deepClone(project)].slice(-80),
        future: [],
        mode: 'graph',
        sourceDraft: code,
        sourceBase: code,
        sourceIssues: [],
        prompt: null,
        focusedNodeId: null,
        fitNonce: state.fitNonce + 1,
      });
      schedulePersist();
      get().toast('Source applied to the graphs.', 'success');
      return true;
    },

    requestLanguage: (language) => {
      const state = get();
      const project = activeProjectOf(state);
      if (language === project.targetLanguage) return;
      if (state.mode !== 'source' || state.sourceDraft === state.sourceBase) {
        get().setLanguage(language);
        return;
      }
      set({
        prompt: {
          title: 'Apply source before switching language?',
          message: `The ${LANGUAGES[project.targetLanguage].label} source has changes. Apply them now, or discard them and switch to ${LANGUAGES[language].label}.`,
          buttons: [
            {
              label: 'Apply & Switch',
              tone: 'primary',
              action: () => {
                set({ prompt: null });
                get().applySource(language);
              },
            },
            {
              label: 'Discard & Switch',
              tone: 'danger',
              action: () => {
                set({ prompt: null });
                set({ sourceDraft: get().sourceBase, sourceIssues: [] });
                get().setLanguage(language);
              },
            },
            { label: 'Cancel', tone: 'plain', action: () => set({ prompt: null }) },
          ],
        },
      });
    },

    setLanguage: (language) => {
      const state = get();
      const project = activeProjectOf(state);
      if (language === project.targetLanguage) return;
      const before = deepClone(project);
      const draft = deepClone(project);
      draft.targetLanguage = language;
      draft.updatedAt = Date.now();
      const next: Partial<AppStore> = {
        projects: withProject(state, draft),
        past: [...state.past, before].slice(-80),
        future: [],
        prompt: null,
      };
      if (state.mode === 'source') {
        const code = generatedCode(draft);
        next.sourceDraft = code;
        next.sourceBase = code;
        next.sourceIssues = [];
      }
      set(next as AppStore);
      schedulePersist();
    },
  };
});

function describeVariableName(graph: GraphDoc, name: string, excludeId?: string): string | null {
  if (!name) return 'Give the variable a name.';
  if (!validIdentifier(name)) return 'Use letters, numbers and underscores; start with a letter or underscore.';
  if (RESERVED_WORDS.has(name)) return `"${name}" is reserved by one of the target languages.`;
  if (graph.variables.some((v) => v.name === name && v.id !== excludeId)) return `A variable named "${name}" already exists in this graph.`;
  if (graph.params.some((p) => p.name === name)) return `"${name}" is already a function parameter.`;
  if (graph.nodes.some((n) => n.type === 'forLoop' && n.data.params.indexName === name)) return `"${name}" is used as a loop index.`;
  if (graph.nodes.some((n) => n.type === 'forEach' && n.data.params.itemName === name)) return `"${name}" is used as a loop item.`;
  return null;
}

function describeFunctionName(project: Project, name: string, excludeId?: string): string | null {
  if (!name) return 'Give the function a name.';
  if (!validIdentifier(name)) return 'Use letters, numbers and underscores; start with a letter or underscore.';
  if (RESERVED_WORDS.has(name) || name.toLowerCase() === 'main') return `"${name}" is reserved by one of the target languages.`;
  if (project.graphs.some((g) => g.kind === 'function' && g.name === name && g.id !== excludeId)) return `A function named "${name}" already exists.`;
  return null;
}

function describeParams(params: Array<{ name: string; type: DataType }>): string | null {
  const seen = new Set<string>();
  for (const p of params) {
    const name = p.name.trim();
    if (!validIdentifier(name)) return 'Each parameter needs a valid name.';
    if (RESERVED_WORDS.has(name)) return `Parameter name "${name}" is reserved.`;
    if (seen.has(name)) return `Duplicate parameter name "${name}".`;
    seen.add(name);
  }
  return null;
}

export function useActiveProject(): Project {
  return useAppStore((s) => s.projects.find((p) => p.id === s.activeProjectId) ?? s.projects[0]);
}

export function useActiveGraph(): GraphDoc {
  const project = useActiveProject();
  return project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs.find((g) => g.kind === 'main') ?? project.graphs[0];
}

export function downloadText(filename: string, text: string, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
