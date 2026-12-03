import type { GraphDoc, GraphNode, Project } from './types';
import { importSource } from './compiler/importProgram';

const SEED_SOURCE = `def greet(name: str) -> str:
    return "Hello, " + name

def main() -> None:
    message: str = greet("Buffy")
    print(message)
`;

function fallbackGraphs(): GraphDoc[] {
  const mainId = 'seed_main';
  const entry: GraphNode = { id: `${mainId}_entry`, type: 'onStart', position: { x: 40, y: 200 }, data: { params: {} } };
  const print: GraphNode = { id: `${mainId}_print`, type: 'print', position: { x: 360, y: 200 }, data: { params: {} } };
  const literal: GraphNode = {
    id: `${mainId}_lit`,
    type: 'literal',
    position: { x: 380, y: 40 },
    data: { params: { valueType: 'string', value: 'Hello, Schematic' } },
  };
  return [
    {
      id: mainId,
      name: 'Main',
      kind: 'main',
      params: [],
      returnType: 'void',
      variables: [],
      nodes: [entry, print, literal],
      edges: [
        { id: `${mainId}_e1`, source: entry.id, sourceHandle: 'out', target: print.id, targetHandle: 'in', data: { kind: 'exec' } },
        { id: `${mainId}_e2`, source: literal.id, sourceHandle: 'out', target: print.id, targetHandle: 'value', data: { kind: 'data', type: 'string' } },
      ],
    },
  ];
}

export function buildSeedProject(name = 'Welcome to Schematic'): Project {
  const imported = importSource(SEED_SOURCE, 'python');
  const graphs = imported.graphs ?? fallbackGraphs();
  const main = graphs.find((g) => g.kind === 'main') ?? graphs[0];
  const now = Date.now();
  return {
    id: `seed_${now.toString(36)}`,
    name,
    targetLanguage: 'python',
    graphs,
    activeGraphId: main.id,
    createdAt: now,
    updatedAt: now,
  };
}

export function blankProject(name: string): Project {
  const now = Date.now();
  const id = `proj_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const mainId = `${id}_main`;
  const entry: GraphNode = { id: `${mainId}_entry`, type: 'onStart', position: { x: 60, y: 220 }, data: { params: {} } };
  return {
    id,
    name,
    targetLanguage: 'python',
    graphs: [
      {
        id: mainId,
        name: 'Main',
        kind: 'main',
        params: [],
        returnType: 'void',
        variables: [],
        nodes: [entry],
        edges: [],
      },
    ],
    activeGraphId: mainId,
    createdAt: now,
    updatedAt: now,
  };
}
