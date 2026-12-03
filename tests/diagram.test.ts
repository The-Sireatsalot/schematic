import { describe, expect, test } from 'bun:test';
import { importSource } from '../src/compiler/importProgram';
import { buildSeedProject, blankProject } from '../src/seed';
import { diagramBounds, nodeDetail, renderDiagramSvg } from '../src/export/diagram';
import { svgSize } from '../src/export/raster';
import type { Project } from '../src/types';

function projectFrom(source: string): Project {
  const imported = importSource(source, 'python');
  if (!imported.graphs) throw new Error(imported.issues.map((i) => i.message).join('; '));
  return { ...blankProject('Diagram'), graphs: imported.graphs, activeGraphId: imported.graphs[0].id };
}

describe('diagram SVG export', () => {
  test('renders every node and edge of the active graph', () => {
    const project = buildSeedProject();
    const graph = project.graphs.find((g) => g.kind === 'main')!;
    const svg = renderDiagramSvg(graph, project);
    expect(svg.startsWith('<?xml')).toBe(true);
    expect(svg).toContain('<svg');
    expect((svg.match(/class="node"/g) ?? []).length).toBe(graph.nodes.length);
    expect((svg.match(/data-edge-id=/g) ?? []).length).toBe(graph.edges.length);
    expect(svg).toContain(graph.name);
    expect(svg).not.toContain('NaN');
    expect(svg).not.toContain('undefined');
    expect(svgSize(svg).width).toBeGreaterThan(0);
  });

  test('is deterministic for the same graph', () => {
    const project = buildSeedProject();
    const graph = project.graphs[0];
    expect(renderDiagramSvg(graph, project)).toBe(renderDiagramSvg(graph, project));
  });

  test('escapes hostile text instead of emitting markup', () => {
    const project = projectFrom(
      'def main() -> None:\n    label: str = "a & <b>"\n    print(label)\n'
    );
    const svg = renderDiagramSvg(project.graphs[0], project);
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('&lt;b&gt;');
    expect(svg).toContain('&amp;');
  });

  test('bounds cover the graph and keep a minimum canvas', () => {
    const project = buildSeedProject();
    const graph = project.graphs[0];
    const bounds = diagramBounds(graph, project.graphs);
    for (const node of graph.nodes) {
      expect(node.position.x).toBeGreaterThanOrEqual(bounds.x);
      expect(node.position.y).toBeGreaterThanOrEqual(bounds.y);
    }
    expect(bounds.width).toBeGreaterThanOrEqual(640);
    expect(bounds.height).toBeGreaterThanOrEqual(360);
    const empty = diagramBounds({ ...graph, nodes: [], edges: [] }, project.graphs);
    expect(empty).toEqual({ x: 0, y: 0, width: 640, height: 360 });
  });

  test('node details describe the configured values', () => {
    const project = projectFrom(
      'def main() -> None:\n    items: list[int] = [1, 2]\n    total: int = 0\n    for value in items:\n        total = total + value\n    print(total)\n'
    );
    const graph = project.graphs[0];
    const list = graph.nodes.find((n) => n.type === 'listLiteral')!;
    const each = graph.nodes.find((n) => n.type === 'forEach')!;
    expect(nodeDetail(each, graph, project.graphs)).toContain('value');
    expect(nodeDetail(list, graph, project.graphs)).toBe('[1, 2]');
  });
});
