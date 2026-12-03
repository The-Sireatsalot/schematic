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
import { LANGUAGE_IDS, PROJECT_SCHEMA_VERSION } from './types';
import { allLanguageInfos, isImportableLanguage, isKnownLanguage, languageInfo } from './languages';
import { applyTheme } from './addons/theme';
import { addonForTheme, addonTheme, addonThemes, installedAddons } from './addons/state';
import './addons/installed';
import { deepClone, RESERVED_WORDS, uid, validIdentifier } from './util';
import { connectionAllowed, getNodePins, isNodeTypeEnabled, NODE_DEFS, NODE_PACKS } from './nodes';
import { canConnect } from './compiler/ir';
import { deleteGraphNodes, reconcileNodeEdges } from './graphEdges';
import { compileProject } from './compiler/compileGraph';
import { importSource } from './compiler/importProgram';
import type { SourceIssue } from './compiler/exprParser';
import { blankProject, buildSeedProject } from './seed';
import { serializeProject } from './projectFile';
import {
  addRecent,
  createLocalDb,
  detectProjectFileStore,
  recentKey,
  sanitizeRecents,
  type PersistedState,
  type ProjectFileStore,
  type RecentEntry,
  type StoreKind,
} from './persistence';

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
  | { kind: 'settings' }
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

type StoredDb = PersistedState;

interface ClipboardPayload {
  graphId: string;
  projectId: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** Copied nodes live for the session only; they are not part of the project file. */
let clipboard: ClipboardPayload | null = null;

/** The medium for explicit open/save; the working database is separate. */
const fileStore: ProjectFileStore = detectProjectFileStore();
const localDb = createLocalDb(typeof localStorage !== 'undefined' ? localStorage : undefined);

interface AppStore {
  projects: Project[];
  activeProjectId: string;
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
  /** Files the user opened or saved, newest first. */
  recentFiles: RecentEntry[];
  fileStoreKind: StoreKind;
  fileStoreLabel: string;
  canOpenFiles: boolean;
  canSaveFiles: boolean;
  /** The file the active project was last opened from or saved to. */
  filePath: string | null;
  /** Set when the previous session died mid-write and the journal was used. */
  recoveryNote: string | null;
  /** Nodes currently on the internal clipboard. */
  clipboardCount: number;
  snapToGrid: boolean;
  showMinimap: boolean;
  /** Feature packs hidden from the palette and blocked from being added. */
  disabledPacks: string[];
  /** Targets hidden from the language picker; existing projects still compile. */
  disabledLanguages: string[];
  /** Addons whose contributions (languages, themes) are switched off. */
  disabledAddons: string[];
  /** Selected addon theme, or null for the built-in palette. */
  themeId: string | null;
  /** Bumped to ask the canvas to open its node search at the viewport centre. */
  searchNonce: number;
  /** Bumped to ask the canvas to open the find-node panel. */
  findNonce: number;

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
  /** Import a project document, remembering where it came from. */
  openProjectText: (text: string, path: string | null) => boolean;
  openProjectFile: (path?: string | null) => Promise<void>;
  saveProjectFile: (path?: string | null) => Promise<void>;
  openRecent: (entry: RecentEntry) => Promise<void>;

  setActiveGraph: (id: string) => void;
  setDirectives: (lines: string[]) => void;
  /** Re-arrange the active project's nodes from its generated source. */
  relayoutProject: () => void;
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
  /** Copy the selected, non-entry nodes and the wires between them. */
  copySelection: () => number;
  /** Paste the copied nodes into the same graph, one undo step. */
  pasteClipboard: () => number;
  toggleSnapToGrid: () => void;
  toggleMinimap: () => void;
  toggleNodePack: (packId: string) => void;
  toggleLanguage: (language: string) => void;
  toggleAddon: (addonId: string) => void;
  setTheme: (themeId: string | null) => void;
  requestNodeSearch: () => void;
  requestFind: () => void;
  breakPinLinks: (nodeId: string, handle: string) => void;
  breakAllLinks: (nodeId: string) => void;
  connect: (connection: Connection) => boolean;
  applyNodeChanges: (changes: NodeChange[]) => void;
  applyEdgeChanges: (changes: EdgeChange[]) => void;
  focusNode: (nodeId: string) => void;

  requestMode: (mode: ViewMode) => void;
  enterSourceMode: () => void;
  setSourceDraft: (text: string) => void;
  revertSource: () => void;
  applySource: (nextLanguage?: string) => boolean;
  requestLanguage: (language: string) => void;
  setLanguage: (language: string) => void;
}

/* ------------------------------------------------------------------ */
/*  Persistence                                                       */
/* ------------------------------------------------------------------ */

const DATA_TYPES = new Set(['int', 'float', 'bool', 'string', 'list']);
const VALUE_TYPES = new Set([...DATA_TYPES, 'void']);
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
    !isKnownLanguage(p.targetLanguage) ||
    (p.schemaVersion !== undefined && p.schemaVersion !== PROJECT_SCHEMA_VERSION) ||
    !Array.isArray(p.graphs) ||
    p.graphs.length === 0
  ) {
    return false;
  }
  // Header directives are user code: single-line, bounded, no control chars.
  if (p.directives !== undefined) {
    if (!isRecord(p.directives)) return false;
    for (const [key, value] of Object.entries(p.directives)) {
      if (!isKnownLanguage(key)) return false;
      if (!Array.isArray(value)) return false;
      const ok = value.every(
        (line) =>
          typeof line === 'string' &&
          line.length <= 400 &&
          !line.includes('\n') &&
          !line.includes('\r') &&
          !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(line)
      );
      if (!ok) return false;
    }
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
        !DATA_TYPES.has(paramValue.type)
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
  return {
    ...project,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    graphs,
    activeGraphId,
    updatedAt: project.updatedAt || Date.now(),
  };
}

/** Parse a whole database payload; null when it is corrupt or holds no projects. */
function parseStoredDb(raw: string | null): StoredDb | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredDb>;
    const projects = Array.isArray(parsed.projects) ? parsed.projects.filter(isProject).map(normalizeProject) : [];
    if (!projects.length) return null;
    const activeProjectId = projects.some((p) => p.id === parsed.activeProjectId)
      ? parsed.activeProjectId!
      : projects[0].id;
    const sourceDraft =
      typeof parsed.sourceDraft === 'string' && parsed.sourceProjectId === activeProjectId
        ? parsed.sourceDraft
        : undefined;
    return {
      projects,
      activeProjectId,
      ...(sourceDraft !== undefined ? { sourceDraft, sourceProjectId: activeProjectId } : {}),
      recents: sanitizeRecents(parsed.recents),
      filePath: typeof parsed.filePath === 'string' ? parsed.filePath : null,
      preferences: sanitizePreferences(parsed.preferences),
    };
  } catch {
    return null;
  }
}

/**
 * Load the working database. A write that never finished leaves a journal
 * behind; using it is what makes a crash mid-save recoverable.
 */
function loadInitial(): { db: StoredDb; recovered: boolean } {
  const committed = parseStoredDb(localDb.read());
  if (committed) return { db: committed, recovered: false };
  const journalled = parseStoredDb(localDb.readJournal());
  if (journalled) return { db: journalled, recovered: true };
  const seed = buildSeedProject();
  const fresh: StoredDb = {
    projects: [seed],
    activeProjectId: seed.id,
    recents: [],
    filePath: null,
    preferences: { snapToGrid: false, showMinimap: true, disabledPacks: [], disabledLanguages: [] },
  };
  localDb.write(JSON.stringify(fresh));
  return { db: fresh, recovered: false };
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

function sanitizePreferences(value: unknown): NonNullable<PersistedState['preferences']> {
  const prefs = isRecord(value) ? value : {};
  const packIds = new Set(NODE_PACKS.map((pack) => pack.id));
  const disabledPacks = Array.isArray(prefs.disabledPacks)
    ? [
        ...new Set(
          prefs.disabledPacks.filter((id): id is string => typeof id === 'string' && packIds.has(id))
        ),
      ]
    : [];
  const disabledLanguages = Array.isArray(prefs.disabledLanguages)
    ? [
        ...new Set(
          prefs.disabledLanguages.filter((id): id is string => isKnownLanguage(id))
        ),
      ]
    : [];
  const addonIds = new Set(installedAddons().map((addon) => addon.manifest.id));
  const themeIds = new Set(addonThemes().map((theme) => theme.id));
  const disabledAddons = Array.isArray(prefs.disabledAddons)
    ? [...new Set(prefs.disabledAddons.filter((id): id is string => typeof id === 'string' && addonIds.has(id)))]
    : [];
  const themeId = typeof prefs.themeId === 'string' && themeIds.has(prefs.themeId) ? prefs.themeId : null;
  return {
    snapToGrid: prefs.snapToGrid === true,
    showMinimap: prefs.showMinimap !== false,
    disabledPacks,
    disabledLanguages,
    disabledAddons,
    themeId,
  };
}

function recentPathFor(recents: RecentEntry[], projectId: string): string | null {
  return recents.find((entry) => entry.projectId === projectId && entry.path)?.path ?? null;
}

function dbFor(state: AppStore): StoredDb {
  const active = activeProjectOf(state);
  return {
    projects: state.projects,
    activeProjectId: state.activeProjectId,
    ...(state.mode === 'source' && state.sourceDraft !== state.sourceBase
      ? { sourceDraft: state.sourceDraft, sourceProjectId: active.id }
      : {}),
    recents: state.recentFiles,
    filePath: state.filePath,
    preferences: {
      snapToGrid: state.snapToGrid,
      showMinimap: state.showMinimap,
      disabledPacks: state.disabledPacks,
      disabledLanguages: state.disabledLanguages,
      disabledAddons: state.disabledAddons,
      themeId: state.themeId,
    },
  };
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
    localDb.write(JSON.stringify(dbFor(useAppStore.getState())));
    useAppStore.setState({ saveState: 'saved' });
  } catch {
    useAppStore.setState({ saveState: 'unsaved' });
  }
}

const loaded = loadInitial();
const initial = loaded.db;
const initialDraft = initial.sourceDraft;
const restoredBase = initialDraft !== undefined ? generatedCode(activeProjectOf(initial)) : '';
const hasRestoredDraft = initialDraft !== undefined && initialDraft !== restoredBase;
const restoredDraft = hasRestoredDraft ? initialDraft! : '';

function activeThemeOf(themeId: string | null, disabledAddons: string[]) {
  if (!themeId) return null;
  const theme = addonTheme(themeId);
  if (!theme) return null;
  const owner = addonForTheme(themeId);
  if (owner && disabledAddons.includes(owner.manifest.id)) return null;
  return theme;
}

const useAppStore = create<AppStore>((set, get) => {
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
      (n) => (n.type === 'setVar' || n.type === 'getVar') && n.data.params.variableId === id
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
    recentFiles: initial.recents ?? [],
    fileStoreKind: fileStore.kind,
    fileStoreLabel: fileStore.label,
    canOpenFiles: fileStore.canOpenFiles,
    canSaveFiles: fileStore.canSaveFiles,
    filePath: initial.filePath ?? null,
    recoveryNote: loaded.recovered ? 'Recovered unsaved changes from your last session.' : null,
    clipboardCount: clipboard?.nodes.length ?? 0,
    snapToGrid: initial.preferences?.snapToGrid ?? false,
    showMinimap: initial.preferences?.showMinimap ?? true,
    disabledPacks: initial.preferences?.disabledPacks ?? [],
    disabledLanguages: initial.preferences?.disabledLanguages ?? [],
    disabledAddons: initial.preferences?.disabledAddons ?? [],
    themeId: initial.preferences?.themeId ?? null,
    searchNonce: 0,
    findNonce: 0,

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
      const activeProjectId = state.activeProjectId === id ? projects[0].id : state.activeProjectId;
      set({
        projects,
        activeProjectId,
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

    openProjectText: (text, path) => {
      let candidate: unknown;
      try {
        const parsed = JSON.parse(text) as { project?: unknown; projects?: unknown[] };
        candidate = parsed.project ?? parsed.projects?.[0] ?? parsed;
      } catch {
        get().toast('That file is not valid JSON.', 'error');
        return false;
      }
      if (!isProject(candidate)) {
        get().toast('That file is not a Schematic project.', 'error');
        return false;
      }
      if (guardSourceChanges('opening a project file', () => get().openProjectText(text, path))) return false;
      const opened = normalizeProject({ ...deepClone(candidate), updatedAt: Date.now() });
      const entry: RecentEntry = {
        key: recentKey(fileStore.kind, path, opened.id),
        projectId: opened.id,
        name: opened.name,
        path,
        openedAt: Date.now(),
        kind: fileStore.kind,
      };
      set((state) => ({
        // Reopening a saved file updates that project instead of piling up copies.
        projects: state.projects.some((p) => p.id === opened.id)
          ? state.projects.map((p) => (p.id === opened.id ? opened : p))
          : [...state.projects, opened],
        activeProjectId: opened.id,
        past: [],
        future: [],
        mode: 'graph',
        modal: null,
        sourceDraft: '',
        sourceBase: '',
        sourceIssues: [],
        focusedNodeId: null,
        fitNonce: state.fitNonce + 1,
        filePath: path,
        recentFiles: addRecent(state.recentFiles, entry),
      }));
      schedulePersist();
      get().toast(`Opened ${opened.name}.`, 'success');
      return true;
    },

    openProjectFile: async (path = null) => {
      if (!fileStore.canOpenFiles) {
        get().toast('This build cannot open files. Use Import project instead.', 'error');
        return;
      }
      try {
        const opened = await fileStore.open(path ?? get().filePath);
        if (!opened) return;
        get().openProjectText(opened.text, opened.path);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        get().toast(`Could not open that file: ${message}`, 'error');
      }
    },

    saveProjectFile: async (path = null) => {
      if (!fileStore.canSaveFiles) {
        get().toast('This build cannot save files. Use Export project instead.', 'error');
        return;
      }
      const state = get();
      const active = activeProjectOf(state);
      const target = path ?? recentPathFor(state.recentFiles, active.id);
      try {
        const saved = await fileStore.save({
          text: serializeProject(active),
          path: target,
          suggestedName: `${active.name}.schematic.json`,
        });
        if (!saved) return;
        const entry: RecentEntry = {
          key: recentKey(fileStore.kind, saved.path, active.id),
          projectId: active.id,
          name: active.name,
          path: saved.path,
          openedAt: Date.now(),
          kind: fileStore.kind,
        };
        set((current) => ({
          filePath: saved.path,
          recentFiles: addRecent(current.recentFiles, entry),
        }));
        schedulePersist();
        get().toast('Project saved.', 'success');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        get().toast(`Could not save that file: ${message}`, 'error');
      }
    },

    openRecent: async (entry) => {
      // Only the current file store can reopen a path; everything else switches projects.
      if (!entry.path || entry.kind !== fileStore.kind) {
        get().openProject(entry.projectId);
        return;
      }
      await get().openProjectFile(entry.path);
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

    setDirectives: (lines) => {
      const clean = lines.map((line) => line.replace(/\s+$/, '')).filter((line) => line.trim());
      editActive((draft) => {
        draft.directives = { ...(draft.directives ?? {}), [draft.targetLanguage]: clean };
      });
    },

    relayoutProject: () => {
      const state = get();
      const project = activeProjectOf(state);
      if (!isImportableLanguage(project.targetLanguage)) {
        get().toast('This target is emit-only, so it cannot be re-imported for a layout.', 'error');
        return;
      }
      const parsed = importSource(generatedCode(project), project.targetLanguage as LanguageId);
      if (!parsed.graphs) {
        get().toast('Could not re-layout: this project does not round-trip cleanly.', 'error');
        return;
      }
      const graphs = parsed.graphs;
      editActive((draft) => {
        draft.graphs = graphs;
        const main = graphs.find((g) => g.kind === 'main') ?? graphs[0];
        draft.activeGraphId = main.id;
      });
      set({ focusedNodeId: null, fitNonce: state.fitNonce + 1 });
      get().toast('Graph re-laid out.', 'info');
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
          if ((node.type === 'setVar' || node.type === 'getVar') && node.data.params.variableId === id) {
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
            .filter((n) => (n.type === 'setVar' || n.type === 'getVar') && n.data.params.variableId === id)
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
      if (!isNodeTypeEnabled(type, get().disabledPacks)) {
        get().toast('That node pack is disabled in Settings.', 'error');
        return null;
      }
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
      const listVariables = graph.variables.filter((v) => v.type === 'list');
      if ((type === 'listPush' || type === 'listSet') && !listVariables.length) {
        get().toast('Add a list variable before adding list nodes.', 'error');
        return null;
      }
      if (type === 'listPush' || type === 'listSet') {
        const requested = options.variableId ?? listVariables[0]?.id;
        if (!requested || !listVariables.some((v) => v.id === requested)) {
          get().toast('Choose a list variable first.', 'error');
          return null;
        }
        baseParams.variableId = requested;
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
      if (type === 'forEach') {
        const used = new Set([
          ...graph.variables.map((v) => v.name),
          ...graph.params.map((p) => p.name),
        ]);
        for (const n of graph.nodes) {
          if (n.type === 'forLoop' && typeof n.data.params.indexName === 'string') used.add(n.data.params.indexName);
          if (n.type === 'forEach' && typeof n.data.params.itemName === 'string') used.add(n.data.params.itemName);
        }
        let item = 'item';
        let n = 2;
        while (used.has(item)) item = `item${n++}`;
        baseParams.itemName = item;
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

    copySelection: () => {
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      const selected = graph.nodes.filter(
        (n) => n.selected && n.type !== 'onStart' && n.type !== 'functionEntry'
      );
      if (!selected.length) {
        get().toast('Select one or more nodes to copy.', 'info');
        return 0;
      }
      const ids = new Set(selected.map((n) => n.id));
      clipboard = {
        graphId: graph.id,
        projectId: project.id,
        nodes: deepClone(selected),
        edges: deepClone(graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target))),
      };
      set({ clipboardCount: clipboard.nodes.length });
      get().toast(
        `Copied ${clipboard.nodes.length} node${clipboard.nodes.length === 1 ? '' : 's'}.`,
        'info'
      );
      return clipboard.nodes.length;
    },

    pasteClipboard: () => {
      if (!clipboard || !clipboard.nodes.length) {
        get().toast('Nothing to paste.', 'info');
        return 0;
      }
      const state = get();
      const project = activeProjectOf(state);
      const graph = project.graphs.find((g) => g.id === project.activeGraphId) ?? project.graphs[0];
      if (project.id !== clipboard.projectId || graph.id !== clipboard.graphId) {
        get().toast('Copied nodes can be pasted into the graph they came from.', 'error');
        return 0;
      }
      const idMap = new Map<string, string>();
      const nodes: GraphNode[] = clipboard.nodes.map((node) => {
        const id = uid('n');
        idMap.set(node.id, id);
        return {
          ...deepClone(node),
          id,
          position: { x: node.position.x + 32, y: node.position.y + 32 },
          selected: true,
        };
      });
      const edges = clipboard.edges.reduce<GraphEdge[]>((acc, edge) => {
        const source = idMap.get(edge.source);
        const target = idMap.get(edge.target);
        if (source && target) {
          acc.push({ ...deepClone(edge), id: uid('e'), source, target, selected: false });
        }
        return acc;
      }, []);
      editActive((draft) => {
        const g = draft.graphs.find((x) => x.id === graph.id);
        if (!g) return false;
        for (const n of g.nodes) n.selected = false;
        g.nodes.push(...nodes);
        g.edges.push(...edges);
      });
      get().toast(`Pasted ${nodes.length} node${nodes.length === 1 ? '' : 's'}.`, 'success');
      return nodes.length;
    },

    toggleSnapToGrid: () => {
      const next = !get().snapToGrid;
      set({ snapToGrid: next });
      schedulePersist();
      get().toast(next ? 'Snap to grid on.' : 'Snap to grid off.', 'info');
    },

    toggleMinimap: () => {
      const next = !get().showMinimap;
      set({ showMinimap: next });
      schedulePersist();
      get().toast(next ? 'Minimap shown.' : 'Minimap hidden.', 'info');
    },

    toggleNodePack: (packId) => {
      const pack = NODE_PACKS.find((entry) => entry.id === packId);
      if (!pack) return;
      const disabled = get().disabledPacks;
      const next = disabled.includes(packId)
        ? disabled.filter((id) => id !== packId)
        : [...disabled, packId];
      set({ disabledPacks: next });
      schedulePersist();
      get().toast(`${pack.label} ${next.includes(packId) ? 'disabled' : 'enabled'}.`, 'info');
    },

    toggleLanguage: (language) => {
      const state = get();
      const active = activeProjectOf(state);
      const disabled = state.disabledLanguages;
      const label = languageInfo(language).label;
      if (disabled.includes(language)) {
        set({ disabledLanguages: disabled.filter((id) => id !== language) });
        schedulePersist();
        get().toast(`${label} enabled.`, 'info');
        return;
      }
      if (active.targetLanguage === language) {
        get().toast('Switch the project to another target before hiding this one.', 'error');
        return;
      }
      if (allLanguageInfos().every((info) => info.id === language || disabled.includes(info.id))) {
        get().toast('At least one target must stay enabled.', 'error');
        return;
      }
      set({ disabledLanguages: [...disabled, language] });
      schedulePersist();
      get().toast(`${label} hidden from the picker.`, 'info');
    },

    toggleAddon: (addonId) => {
      const state = get();
      const addon = installedAddons().find((entry) => entry.manifest.id === addonId);
      if (!addon) return;
      const disabling = !state.disabledAddons.includes(addonId);
      if (disabling) {
        const active = activeProjectOf(state);
        if (addon.languages.some((language) => language.id === active.targetLanguage)) {
          get().toast('Switch the project to another target before disabling this addon.', 'error');
          return;
        }
      }
      const next = disabling
        ? [...state.disabledAddons, addonId]
        : state.disabledAddons.filter((id) => id !== addonId);
      const themeId =
        disabling && state.themeId && addonForTheme(state.themeId)?.manifest.id === addonId
          ? null
          : state.themeId;
      set({ disabledAddons: next, themeId });
      applyTheme(activeThemeOf(themeId, next));
      schedulePersist();
      get().toast(`${addon.manifest.name} ${disabling ? 'disabled' : 'enabled'}.`, 'info');
    },

    setTheme: (themeId) => {
      if (themeId && !addonTheme(themeId)) return;
      set({ themeId });
      applyTheme(activeThemeOf(themeId, get().disabledAddons));
      schedulePersist();
      get().toast(themeId ? `${addonTheme(themeId)!.label} theme applied.` : 'Default theme restored.', 'info');
    },

    requestNodeSearch: () => set((state) => ({ searchNonce: state.searchNonce + 1 })),

    requestFind: () => set((state) => ({ findNonce: state.findNonce + 1 })),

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
      if (!isImportableLanguage(project.targetLanguage)) {
        get().toast(
          `${languageInfo(project.targetLanguage).label} is emit-only, so its source cannot be imported back.`,
          'error'
        );
        return false;
      }
      // The guard above only lets built-in targets through: v1 addon targets are emit-only.
      const parsed = importSource(state.sourceDraft, project.targetLanguage as LanguageId);
      if (!parsed.graphs) {
        set({ sourceIssues: parsed.issues });
        get().toast(`Source has ${parsed.issues.length} problem${parsed.issues.length === 1 ? '' : 's'}.`, 'error');
        return false;
      }
      const targetLanguage = nextLanguage ?? project.targetLanguage;
      const draft = deepClone(project);
      draft.graphs = parsed.graphs;
      draft.directives = { ...(project.directives ?? {}), [targetLanguage]: parsed.directives };
      // Preserve the arrangement the user built. Importer ids are deterministic
      // for a given function body, so (graph name, node id) matches exactly while
      // the shape is unchanged; anything new keeps the importer's position.
      const priorPositions = new Map<string, { x: number; y: number }>();
      for (const graph of project.graphs) {
        for (const node of graph.nodes) {
          priorPositions.set(`${graph.name}\u0000${node.id}`, node.position);
        }
      }
      for (const graph of parsed.graphs) {
        for (const node of graph.nodes) {
          const prior = priorPositions.get(`${graph.name}\u0000${node.id}`);
          if (prior) node.position = { x: prior.x, y: prior.y };
        }
      }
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
          message: `The ${languageInfo(project.targetLanguage).label} source has changes. Apply them now, or discard them and switch to ${languageInfo(language).label}.`,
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

export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(filename: string, text: string, mime = 'text/plain') {
  downloadBlob(filename, new Blob([text], { type: mime }));
}

applyTheme(activeThemeOf(useAppStore.getState().themeId, useAppStore.getState().disabledAddons));
export { useAppStore };
