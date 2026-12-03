export type DataType = 'int' | 'float' | 'bool' | 'string' | 'list';
export type PinType = DataType | 'any';
export type ValueType = DataType | 'void';

export type LanguageId =
  | 'python'
  | 'javascript'
  | 'typescript'
  | 'csharp'
  | 'java'
  | 'cpp'
  | 'go'
  | 'rust';

/** Bumped when the persisted project shape changes in a way that needs migration. */
export const PROJECT_SCHEMA_VERSION = 1;

export const LANGUAGE_IDS: LanguageId[] = [
  'python',
  'javascript',
  'typescript',
  'csharp',
  'java',
  'cpp',
  'go',
  'rust',
];

export interface LanguageInfo {
  /** A built-in id or an addon language id. */
  id: string;
  label: string;
  filename: string;
  extension: string;
  color: string;
}

export const LANGUAGES: Record<LanguageId, LanguageInfo> = {
  python: { id: 'python', label: 'Python', filename: 'main.py', extension: 'py', color: '#5b9dd9' },
  javascript: { id: 'javascript', label: 'JavaScript', filename: 'main.js', extension: 'js', color: '#e6cf5b' },
  typescript: { id: 'typescript', label: 'TypeScript', filename: 'main.ts', extension: 'ts', color: '#5b9dd9' },
  csharp: { id: 'csharp', label: 'C#', filename: 'Program.cs', extension: 'cs', color: '#9d6bd6' },
  java: { id: 'java', label: 'Java', filename: 'Main.java', extension: 'java', color: '#d98a5b' },
  cpp: { id: 'cpp', label: 'C++', filename: 'main.cpp', extension: 'cpp', color: '#7b9ce0' },
  go: { id: 'go', label: 'Go', filename: 'main.go', extension: 'go', color: '#63c9d9' },
  rust: { id: 'rust', label: 'Rust', filename: 'main.rs', extension: 'rs', color: '#d99a6b' },
};

export interface Pin {
  id: string;
  label: string;
  kind: 'exec' | 'data';
  type?: PinType;
}

export interface NodeParams {
  [key: string]: unknown;
}

export interface GraphNode {
  id: string;
  type: NodeType;
  position: { x: number; y: number };
  data: { params: NodeParams };
  selected?: boolean;
  dragging?: boolean;
}

export interface GraphEdge {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  data?: { kind: 'exec' | 'data'; type?: PinType };
  selected?: boolean;
}

export interface GraphVariable {
  id: string;
  name: string;
  type: DataType;
}

export interface FunctionParam {
  id: string;
  name: string;
  type: DataType;
}

export type GraphKind = 'main' | 'function';

export interface GraphDoc {
  id: string;
  name: string;
  kind: GraphKind;
  params: FunctionParam[];
  returnType: ValueType;
  variables: GraphVariable[];
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface Project {
  id: string;
  name: string;
  /** Present on files written by 0.1.0 and later; older files are migrated on load. */
  schemaVersion?: number;
  targetLanguage: string;
  /**
   * Header lines the user wrote (imports, includes, using directives), kept
   * verbatim per target language so a round-trip cannot silently drop them.
   */
  directives?: Record<string, string[]>;
  graphs: GraphDoc[];
  activeGraphId: string;
  createdAt: number;
  updatedAt: number;
}

export type NodeType =
  | 'onStart'
  | 'functionEntry'
  | 'branch'
  | 'sequence'
  | 'forLoop'
  | 'whileLoop'
  | 'print'
  | 'literal'
  | 'binary'
  | 'unary'
  | 'math'
  | 'stringLength'
  | 'setVar'
  | 'getVar'
  | 'call'
  | 'return'
  | 'listLiteral'
  | 'listGet'
  | 'listPush'
  | 'listSet'
  | 'listLength'
  | 'forEach'
  | 'loopBreak'
  | 'loopContinue';

export type BinaryOp = '+' | '-' | '*' | '/' | '%' | '==' | '!=' | '<' | '<=' | '>' | '>=' | '&&' | '||';
export type UnaryOp = 'not' | 'neg';
export type MathFn = 'abs' | 'min' | 'max' | 'floor' | 'ceil' | 'round' | 'sqrt' | 'pow';

export interface Diagnostic {
  id: string;
  graphId: string;
  nodeId?: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface CompileOutput {
  code: string;
  diagnostics: Diagnostic[];
}

export type ViewMode = 'graph' | 'source';

export interface PromptButton {
  label: string;
  tone?: 'primary' | 'danger' | 'plain';
  action: () => void;
}

export interface PromptState {
  title: string;
  message: string;
  buttons: PromptButton[];
}
