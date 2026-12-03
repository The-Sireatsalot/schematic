import type { GraphDoc, Project } from './types';
import { PROJECT_SCHEMA_VERSION } from './types';

const byId = <T extends { id: string }>(a: T, b: T) => a.id.localeCompare(b.id);

function canonicalGraph(graph: GraphDoc): GraphDoc {
  return {
    id: graph.id,
    name: graph.name,
    kind: graph.kind,
    params: graph.params,
    returnType: graph.returnType,
    variables: [...graph.variables].sort((a, b) => a.name.localeCompare(b.name)),
    // Sorted by id so a moved node produces a one-line diff, not a reshuffle.
    nodes: [...graph.nodes].sort(byId).map((node) => ({
      id: node.id,
      type: node.type,
      position: { x: node.position.x, y: node.position.y },
      data: { params: node.data.params },
    })),
    edges: [...graph.edges].sort(byId),
  };
}

/**
 * Serialise a project so that committing `.schematic.json` produces readable,
 * stable diffs: fixed key order, arrays sorted by id, every graph present.
 */
export function serializeProject(project: Project): string {
  const graphs = [...project.graphs].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'main' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const payload: Project = {
    id: project.id,
    name: project.name,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    targetLanguage: project.targetLanguage,
    ...(project.directives ? { directives: project.directives } : {}),
    graphs: graphs.map(canonicalGraph),
    activeGraphId: project.activeGraphId,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}
